// Tải file của các hồ sơ seed lên Supabase Storage bằng tài khoản HR demo (không cần service key).
// Chạy sau khi đã nạp supabase/seed.sql:  node tools/upload-seed-files.mjs
import fs from 'node:fs';
import path from 'node:path';
import {as, ROOT} from './supa.mjs';

const DIR = path.join(ROOT, 'tools', 'out', 'seed-files');
const hr = await as('hr@example.com');
const map = {'goc.pdf': ['ban-goc', 'application/pdf'], 'luu.jpg': ['ban-luu', 'image/jpeg'], 'tp.jpg': ['ban-tp', 'image/jpeg']};
let done = 0, skipped = 0;
for (const id of fs.readdirSync(DIR)) {
  for (const [name, [bucket, type]] of Object.entries(map)) {
    const body = fs.readFileSync(path.join(DIR, id, name));
    const {error} = await hr.storage.from(bucket).upload(`${id}/${name}`, body, {contentType: type, upsert: false});
    if (!error) done++;
    else if (/exists|Duplicate/i.test(error.message)) skipped++;
    else throw new Error(`${bucket}/${id}/${name}: ${error.message}`);
  }
}
console.log(`Đã tải ${done} file, bỏ qua ${skipped} file đã có.`);
