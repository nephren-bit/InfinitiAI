// Supabase Edge Function: xóa file vật lý trong Storage cho hồ sơ đã được Giám đốc duyệt tiêu hủy (167B, 168B).
// App gọi ngay sau khi Giám đốc duyệt; HR hoặc Giám đốc gọi lại được nếu lần trước lỗi.
// Khóa service_role chỉ có trong môi trường Edge Function do Supabase cấp, không nằm trong code hay giao diện.
// Deploy: supabase functions deploy dispose-record --project-ref <ref>
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

// Chỉ trang của mình được gọi từ trình duyệt.
// 176B: trang chính chạy trên VPS infiniti-ai.xyz; Vercel giữ song song tới khi VPS ổn định.
const ORIGINS = ['https://infiniti-ai.xyz', 'https://www.infiniti-ai.xyz', 'https://ho-so-nhan-vien-two.vercel.app', 'http://127.0.0.1:5500', 'http://127.0.0.1:5501'];
const BUCKETS = ['ban-goc', 'ban-luu', 'ban-cccd', 'ban-phieu'];

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function reply(req: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  if (req.method !== 'POST') return reply(req, 405, { error: 'Method not allowed' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
  const { data: userData, error: authErr } = await userClient.auth.getUser();
  if (authErr || !userData?.user?.email) return reply(req, 401, { error: 'Unauthorized' });

  const adminClient = createClient(url, serviceKey);
  const { data: acc } = await adminClient.from('accounts').select('role, active, email').ilike('email', userData.user.email).maybeSingle();
  if (!acc || !acc.active || !['hr', 'gd'].includes(acc.role)) return reply(req, 403, { error: 'Forbidden' });

  const { recordId } = await req.json().catch(() => ({ recordId: '' }));
  if (!/^HS-\d+$/.test(String(recordId || ''))) return reply(req, 400, { error: 'Mã hồ sơ không hợp lệ' });
  const { data: rec } = await adminClient.from('records').select('id, data').eq('id', recordId).maybeSingle();
  if (!rec || rec.data?.disposal?.status !== 'approved') return reply(req, 409, { error: 'Hồ sơ chưa được Giám đốc duyệt tiêu hủy' });

  // Xóa mọi file của hồ sơ ở cả 4 kho, gồm các phiên bản cũ (HS-xxxx/v2/...), không chỉ file đang ghi trong hồ sơ.
  let removed = 0;
  for (const bucket of BUCKETS) {
    const paths: string[] = [];
    const walk = async (dir: string, depth: number) => {
      const { data: items } = await adminClient.storage.from(bucket).list(dir, { limit: 1000 });
      for (const it of items || []) {
        const p = dir + '/' + it.name;
        if (it.id) paths.push(p);
        else if (depth < 2) await walk(p, depth + 1);
      }
    };
    await walk(rec.id, 0);
    if (paths.length) {
      const { error } = await adminClient.storage.from(bucket).remove(paths);
      if (error) return reply(req, 500, { error: 'Không xóa được file ở kho ' + bucket + ': ' + error.message });
      removed += paths.length;
    }
  }

  const nextData = {
    ...rec.data,
    status: 'cancelled',
    disposal: { ...rec.data.disposal, status: 'purged', purged_at: new Date().toISOString(), purged_by: acc.email, files_removed: removed },
  };
  const { error: upErr } = await adminClient.from('records').update({ data: nextData }).eq('id', recordId);
  if (upErr) return reply(req, 500, { error: 'Đã xóa file nhưng chưa cập nhật được hồ sơ: ' + upErr.message });
  await adminClient.from('audit').insert({ who: acc.role === 'gd' ? 'Giám đốc' : 'Hành chính-HR', email: acc.email, text: `[Edge] Đã tiêu hủy ${removed} file của hồ sơ ${recordId}` });

  return reply(req, 200, { ok: true, recordId, removed });
});
