// Đọc URL và anon key từ public/app/assets/core/config.js, tạo client đăng nhập bằng tài khoản demo.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createClient} from '@supabase/supabase-js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC = path.join(ROOT, 'public');
const src = fs.readFileSync(path.join(PUBLIC, 'app', 'assets', 'core', 'config.js'), 'utf8');
export const CONFIG = {
  url: src.match(/url:\s*'([^']+)'/)[1],
  anonKey: src.match(/anonKey:\s*'([^']+)'/)[1],
  password: src.match(/demoPassword:\s*'([^']+)'/)[1]
};

export async function as(email) {
  const c = createClient(CONFIG.url, CONFIG.anonKey, {auth: {persistSession: false}});
  const {error} = await c.auth.signInWithPassword({email, password: CONFIG.password});
  if (error) throw new Error(email + ': ' + error.message);
  return c;
}
