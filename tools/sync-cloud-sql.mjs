// Đồng bộ supabase/cai-dat-cloud.sql từ supabase/migrations/*.sql + supabase/seed.sql.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrations = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations'))
  .filter(f => f.endsWith('.sql'))
  .sort()
  .map(f => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8').trimEnd());

const seed = fs.readFileSync(path.join(ROOT, 'supabase', 'seed.sql'), 'utf8').trimEnd();
const out = migrations.join('\n\n') + '\n\n' + seed + '\n';
fs.writeFileSync(path.join(ROOT, 'supabase', 'cai-dat-cloud.sql'), out);
console.log('Synced supabase/cai-dat-cloud.sql from', migrations.length, 'migrations + seed.sql');
