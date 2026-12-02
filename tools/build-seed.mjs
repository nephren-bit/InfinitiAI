// Sinh supabase/seed.sql, file của các hồ sơ seed (tools/out/seed-files) và bộ file thử tải lên (public/app/du-lieu-mau).
// Chạy: node tools/build-seed.mjs   (cần Chrome)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {launch} from './cdp.mjs';
import {documentHtml, scanHtml, skillsOf, personOf, PAID, INFO_KEYS} from './docs.mjs';
import {CATALOG} from './skills.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'public', 'app');
const OUT = path.join(ROOT, 'tools', 'out', 'seed-files');
const SAMPLE = path.join(APP, 'du-lieu-mau');
const PASSWORD = 'Demo@2026';
const ONLY_SQL = process.argv.includes('--sql');

// Nạp luật nghiệp vụ và dữ liệu mẫu của prototype.
const ctx = {console, Date, Math, JSON, Object, String, Number, Array, RegExp, localStorage: {getItem: () => null, setItem() {}, removeItem() {}}};
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['contract-rules.js', 'store.js']) vm.runInContext(fs.readFileSync(path.join(APP, 'assets', 'core', f), 'utf8'), ctx);
const base = ctx.Store.seed();

const COPY = {idcard: 'cccd', info: 'phieu'};
const records = base.contracts.map(k => {
  const r = JSON.parse(JSON.stringify(k));
  if (r.status === 'mask') r.status = 'review';
  delete r.simulated;
  // Bản xem: bản sao CCCD (ban-cccd), phiếu thông tin (ban-phieu) chỉ HR, Giám đốc; loại khác ở kho ban-luu. Không che (103B).
  const copy = COPY[r.fields.type] || 'luu';
  r.files = {[copy]: r.id + '/' + copy + '.jpg', goc: r.id + '/goc.pdf'};
  r.skills = skillsOf(r.fields);
  // Ô có trên giấy mẫu: lương (108B) và các ô của phiếu thông tin.
  const p = personOf(r.fields.code, r.fields);
  const extra = PAID.includes(r.fields.type) ? {salary: p.salary} : r.fields.type === 'info' ? Object.fromEntries(INFO_KEYS.map(k => [k, p[k]])) : {};
  Object.assign(r.fields, extra);
  Object.assign(r.doc, extra);
  return r;
});
const byId = Object.fromEntries(records.map(r => [r.id, r]));

// Ô mật để ở bảng records_secret, chỉ HR và Giám đốc đọc (108B, 109A). Danh sách lấy từ luật nghiệp vụ của app.
const SECRET = ctx.Contracts.SECRET;
function split(r) {
  const pub = JSON.parse(JSON.stringify(r)), sec = {fields: {}, doc: {}};
  let any = false;
  for (const part of ['fields', 'doc']) for (const k of SECRET) {
    if (k in pub[part]) { if (pub[part][k]) { sec[part][k] = pub[part][k]; any = true; } delete pub[part][k]; }
  }
  return {pub, sec: any ? sec : null};
}

const q = v => v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`;
const sql = [];
sql.push('-- Sinh tự động bởi tools/build-seed.mjs. Dữ liệu giả cho demo.');
sql.push(`-- Mật khẩu mọi tài khoản demo: ${PASSWORD}`);
sql.push('begin;');

for (const u of base.accounts) {
  sql.push(`insert into public.accounts (id, code, name, email, role, dept, active, pending) values (${q(u.id)}, ${q(u.code || null)}, ${q(u.name)}, ${q(u.email)}, ${q(u.role || null)}, ${q(u.dept || '')}, ${u.active}, ${u.pending ? q(JSON.stringify(u.pending)) + '::jsonb' : 'null'});`);
}
// Tài khoản đăng nhập Supabase Auth cho mọi email trên.
sql.push(`do $$
declare e text; uid uuid;
begin
  foreach e in array array[${base.accounts.map(u => q(u.email)).join(', ')}] loop
    if not exists (select 1 from auth.users where email = e) then
      uid := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
      values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e,
        extensions.crypt(${q(PASSWORD)}, extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true), 'email', now(), now(), now());
    end if;
  end loop;
end $$;`);

for (const r of records) {
  const {pub, sec} = split(r);
  sql.push(`insert into public.records (id, data) values (${q(r.id)}, ${q(JSON.stringify(pub))}::jsonb);`);
  if (sec) sql.push(`insert into public.records_secret (id, data) values (${q(r.id)}, ${q(JSON.stringify(sec))}::jsonb);`);
}
for (const s of CATALOG) sql.push(`insert into public.skills (name, grp, synonyms) values (${q(s[0])}, ${q(s[1])}, ${q('{' + (s[2] || []).map(x => '"' + x + '"').join(',') + '}')});`);
sql.push(`insert into public.audit (who, text) values ('Hệ thống', 'Khởi tạo dữ liệu demo');`);
sql.push('commit;');
fs.writeFileSync(path.join(ROOT, 'supabase', 'seed.sql'), sql.join('\n') + '\n');
// Một file duy nhất để dán vào SQL Editor của project Supabase trên cloud: lược đồ + dữ liệu demo.
const migrations = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations')).sort()
  .map(f => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8'));
fs.writeFileSync(path.join(ROOT, 'supabase', 'cai-dat-cloud.sql'), migrations.join('\n') + '\n' + sql.join('\n') + '\n');
console.log('seed.sql:', base.accounts.length, 'tài khoản,', records.length, 'hồ sơ,', CATALOG.length, 'kỹ năng');
if (ONLY_SQL) process.exit(0);

// ---------- File giấy tờ ----------
const c = await launch();
await c.size(794, 1123, 1.5);

async function render(rec, parentNo) {
  await c.setHtml(documentHtml(rec, {parentNo}));
}
const parentNoOf = r => r.fields.parent ? (byId[r.fields.parent] || {fields: {}}).fields.no : '';

fs.rmSync(OUT, {recursive: true, force: true});
for (const r of records) {
  const dir = path.join(OUT, r.id);
  fs.mkdirSync(dir, {recursive: true});
  await render(r, parentNoOf(r));
  fs.writeFileSync(path.join(dir, 'goc.pdf'), await c.pdf());
  fs.writeFileSync(path.join(dir, (COPY[r.fields.type] || 'luu') + '.jpg'), await c.shot('jpeg', 80));
}
// Danh mục để upload-seed-files tìm đúng file khi mã hồ sơ trên máy chủ khác máy (cloud đã có hồ sơ tải thêm).
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(records.map(r => ({id: r.id, code: r.fields.code, type: r.fields.type, no: r.fields.no})), null, 1));
console.log('seed files:', records.length);

// Bộ file thử tải lên: 5 người mới × 7 loại (94B, 104A, 113A), bản sạch và bản scan, kèm đáp án.
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const year = new Date().getFullYear();
const people = [
  ['NV-0031', 'Trần Minh Khôi', 'CNTT', 'Lập trình viên'],
  ['NV-0032', 'Lê Thu Trang', 'Kinh doanh', 'Nhân viên kinh doanh'],
  ['NV-0033', 'Phạm Đức Anh', 'Kế toán', 'Kế toán viên'],
  ['NV-0034', 'Võ Ngọc Hân', 'Hành chính-HR', 'Chuyên viên nhân sự'],
  ['NV-0035', 'Đặng Quốc Bảo', 'CNTT', 'Kỹ sư kiểm thử']
];
const TYPES = [['trial', 'HĐTV', 5, 65], ['labor', 'HĐLĐ', 66, 431], ['cv', 'SYLL', -3, null], ['health', 'GKSK', -10, 355], ['degree', 'BC', -900, null], ['idcard', '', -1200, 4600], ['info', '', -2, null]];
fs.rmSync(SAMPLE, {recursive: true, force: true});
fs.mkdirSync(path.join(SAMPLE, 'sach'), {recursive: true});
fs.mkdirSync(path.join(SAMPLE, 'scan'), {recursive: true});
const answers = [];
let n = 100;
for (const [code, name, dept, title] of people) {
  // 118A: thêm một quyết định chấm dứt hợp đồng cho người cuối để thử luồng nghỉ việc.
  for (const [type, suffix, from, to] of TYPES.concat(code === 'NV-0035' ? [['termination', 'QĐCD', 40, null]] : [])) {
    n++;
    const p = personOf(code, {dept, name});
    const card = type === 'idcard' || type === 'info';
    const fields = {type, no: card ? '' : `${n}/${year}/${suffix}`, code, name, dept, title: card ? '' : title, start: day(from), end: to === null ? '' : day(to), parent: '',
      dob: type === 'cv' ? p.dob : '', phone: type === 'cv' ? p.phone : '', email: type === 'cv' ? p.email : ''};
    const p0 = personOf(code, {dept, name});
    if (PAID.includes(type)) fields.salary = p0.salary;
    if (type === 'info') INFO_KEYS.forEach(k => { fields[k] = p0[k]; });
    const rec = {id: '', fields};
    const file = `${code}-${type}.pdf`;
    await render(rec, '');
    fs.writeFileSync(path.join(SAMPLE, 'sach', file), await c.pdf());
    const pages = await c.ev('document.querySelectorAll(".page").length');
    const urls = [];
    for (let i = 0; i < pages; i++) {
      await c.ev(`(() => { const ps = [...document.querySelectorAll('.page')]; ps.forEach((e, j) => e.style.display = j === ${i} ? '' : 'none'); document.body.style.background = '#fff'; return 1 })()`);
      urls.push('data:image/jpeg;base64,' + (await c.shot('jpeg', 72)).toString('base64'));
    }
    // Hiệu ứng scan được chụp thành JPEG rồi mới in PDF, để file nhẹ như bản scan thật.
    const scanned = [];
    for (const u of urls) {
      await c.setHtml(scanHtml([u]));
      await c.ev('Promise.all([...document.images].map(i => i.decode())).then(() => 1)');
      scanned.push('data:image/jpeg;base64,' + (await c.shot('jpeg', 60)).toString('base64'));
    }
    await c.setHtml(`<!doctype html><html><head><style>@page{size:A4;margin:0}body{margin:0}img{display:block;width:794px;height:1123px;page-break-after:always}img:last-child{page-break-after:auto}</style></head><body>${scanned.map(u => `<img src="${u}">`).join('')}</body></html>`);
    await c.ev('Promise.all([...document.images].map(i => i.decode())).then(() => 1)');
    fs.writeFileSync(path.join(SAMPLE, 'scan', file), await c.pdf());
    answers.push({file, fields: Object.assign({}, fields, {dob: p.dob}), cccd: ['trial', 'labor', 'cv', 'idcard'].includes(type) ? p.cccd : '',
      salary: ['trial', 'labor'].includes(type) ? p.salary : '', skills: skillsOf(fields)});
  }
}
fs.writeFileSync(path.join(SAMPLE, 'dap-an.json'), JSON.stringify(answers, null, 1));
const TNAME = {trial: 'Hợp đồng thử việc', labor: 'Hợp đồng lao động', cv: 'Sơ yếu lý lịch, CV', health: 'Giấy khám sức khỏe', degree: 'Bằng cấp, chứng chỉ', idcard: 'Bản sao CCCD', info: 'Phiếu thông tin nhân viên', termination: 'Quyết định chấm dứt hợp đồng'};
fs.writeFileSync(path.join(SAMPLE, 'index.html'), `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>File mẫu để thử</title><link rel="icon" href="data:,"><link href="../../css/sb-admin-2.min.css" rel="stylesheet"></head>
<body class="bg-light"><main class="container py-4"><h1 class="h3 text-gray-800">File hồ sơ mẫu để thử tải lên</h1>
<p>Toàn bộ là <b>dữ liệu giả</b>, có chữ chìm "MẪU". 5 nhân viên mới × 7 loại hồ sơ, thêm 1 quyết định chấm dứt hợp đồng. Bản sao CCCD chọn loại "Bản sao CCCD" khi tải lên: ảnh chỉ HR và Giám đốc xem, HR xác nhận là lưu kho. Phiếu thông tin nhân viên cũng vậy; tài khoản, bảo hiểm trên phiếu và mức lương trên hợp đồng chỉ HR, Giám đốc thấy. Bản <b>sạch</b> là PDF tạo từ máy tính; bản <b>scan</b> là ảnh nghiêng, nhòe như máy scan, để thử độ chính xác khi đọc chữ.
Đáp án đúng ở <a href="dap-an.json">dap-an.json</a>.</p>
<div class="table-responsive"><table class="table table-bordered bg-white"><thead><tr><th>Nhân viên</th><th>Loại hồ sơ</th><th>Bản sạch</th><th>Bản scan</th></tr></thead><tbody>
${answers.map(a => `<tr><td>${a.fields.name}<div class="small">${a.fields.code} · ${a.fields.dept}</div></td><td>${TNAME[a.fields.type]}</td><td><a href="sach/${a.file}" download>Tải</a></td><td><a href="scan/${a.file}" download>Tải</a></td></tr>`).join('\n')}
</tbody></table></div><a href="../hop-dong.html">Về màn tải hồ sơ</a></main></body></html>`);
console.log('sample files:', answers.length, '× 2');
console.log('errors:', c.errors);
await c.close();
