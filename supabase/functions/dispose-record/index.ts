// Supabase Edge Function: xóa file vật lý trong Storage cho hồ sơ đã được Giám đốc duyệt tiêu hủy.
// Deploy: supabase functions deploy dispose-record
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }
  const authHeader = req.headers.get('Authorization') || '';
  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: authErr } = await userClient.auth.getUser();
  if (authErr || !userData?.user?.email) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  const adminClient = createClient(url, serviceKey);
  const { data: acc } = await adminClient
    .from('accounts')
    .select('role, active, email')
    .ilike('email', userData.user.email)
    .maybeSingle();

  if (!acc || !acc.active || !['hr', 'gd'].includes(acc.role)) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
  }

  const { recordId } = await req.json();
  const { data: rec } = await adminClient
    .from('records')
    .select('id, data')
    .eq('id', recordId)
    .maybeSingle();

  if (!rec || rec.data?.disposal?.status !== 'approved') {
    return new Response(JSON.stringify({ error: 'Record disposal is not approved' }), { status: 409 });
  }

  const files = rec.data?.files || {};
  const bucketMap: Record<string, string> = {
    goc: 'ban-goc',
    luu: 'ban-luu',
    cccd: 'ban-cccd',
    phieu: 'ban-phieu',
  };

  for (const [key, path] of Object.entries(files)) {
    const bucket = bucketMap[key];
    if (bucket && typeof path === 'string' && path) {
      await adminClient.storage.from(bucket).remove([path]);
    }
  }

  const nextData = {
    ...rec.data,
    status: 'cancelled',
    disposal: { ...rec.data.disposal, status: 'purged', purged_at: new Date().toISOString(), purged_by: acc.email },
  };
  await adminClient.from('records').update({ data: nextData }).eq('id', recordId);
  await adminClient.from('audit').insert({ who: acc.role.toUpperCase(), email: acc.email, text: `[Edge] Đã tiêu hủy file hồ sơ ${recordId}` });

  return new Response(JSON.stringify({ ok: true, recordId }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
