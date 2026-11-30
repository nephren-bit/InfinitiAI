// Tải file của các hồ sơ seed lên Supabase Storage bằng tài khoản HR demo (không cần service key).
// Chạy sau khi đã nạp supabase/seed.sql:  node tools/upload-seed-files.mjs
// Đọc hồ sơ trên máy chủ rồi tải đúng file cho từng hồ sơ. Mã hồ sơ trên máy chủ có thể khác bản sinh trên máy
// (cloud đã có hồ sơ tải thêm), nên khi lệch mã thì tìm theo mã nhân viên, loại và số văn bản.
import fs from 'node:fs';
import path from 'node:path';
import {as, ROOT} from './supa.mjs';

const DIR = path.join(ROOT, 'tools', 'out', 'seed-files');
const BUCKET = {goc: 'ban-goc', luu: 'ban-luu', cccd: 'ban-cccd', phieu: 'ban-phieu'};
const local = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));
const hr = await as('hr@example.com');
const {data: rows, error: e} = await hr.from('records_v').select('id, data');
if (e) throw e;

let done = 0, skipped = 0;
for (const {id, data} of rows) {
  const f = data.fields;
  const same = local.filter(l => l.code === f.code && l.type === f.type && l.no === f.no);
  const src = same.find(l => l.id === id) || (same.length === 1 ? same[0] : null);
  if (!src || !data.files) continue;
  for (const [key, p] of Object.entries(data.files)) {
    const name = key === 'goc' ? 'goc.pdf' : key + '.jpg';
    const file = path.join(DIR, src.id, name);
    if (!BUCKET[key] || !fs.existsSync(file)) continue;
    const {error} = await hr.storage.from(BUCKET[key]).upload(p, fs.readFileSync(file), {contentType: key === 'goc' ? 'application/pdf' : 'image/jpeg', upsert: false});
    if (!error) done++;
    else if (/exists|Duplicate/i.test(error.message)) skipped++;
    else throw new Error(`${BUCKET[key]}/${p}: ${error.message}`);
  }
}
console.log(`Đã tải ${done} file, bỏ qua ${skipped} file đã có.`);
