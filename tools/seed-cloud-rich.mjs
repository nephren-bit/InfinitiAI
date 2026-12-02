// Đẩy bộ dữ liệu mở rộng (nhiều nhân sự, đủ mọi trạng thái & phòng ban) lên Supabase hiện tại trong config.js,
// kèm file PDF/JPEG thật sinh từ tools/docs.mjs. Chạy qua tài khoản demo, tuân thủ 100% RLS và trigger.
// Chạy: node tools/seed-cloud-rich.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {launch} from './cdp.mjs';
import {documentHtml, skillsOf, personOf, PAID, INFO_KEYS} from './docs.mjs';
import {as, PUBLIC} from './supa.mjs';

const CORE = path.join(PUBLIC, 'app', 'assets', 'core');
const ctx = {console, Date, Math, JSON, Object, String, Number, Array, RegExp, localStorage: {getItem: () => null, setItem() {}, removeItem() {}}};
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['contract-rules.js', 'store.js']) vm.runInContext(fs.readFileSync(path.join(CORE, f), 'utf8'), ctx);

const SECRET = ctx.Contracts.SECRET;
const DIRECT = ['idcard', 'info'];
const COPY = {idcard: ['cccd', 'ban-cccd'], info: ['phieu', 'ban-phieu']};

function split(r) {
  const pub = JSON.parse(JSON.stringify(r)), sec = {fields: {}, doc: {}};
  let any = false;
  for (const part of ['fields', 'doc']) {
    for (const k of SECRET) {
      if (k in pub[part]) {
        if (pub[part][k]) { sec[part][k] = pub[part][k]; any = true; }
        delete pub[part][k];
      }
    }
  }
  return {pub, sec: any ? sec : null};
}

const clients = {
  hr: await as('hr@example.com'),
  gd: await as('giamdoc@example.com'),
  'Kinh doanh': await as('tp.kinhdoanh@example.com'),
  'Kế toán': await as('tp.ketoan@example.com'),
  'CNTT': await as('tp.cntt@example.com'),
  'Hành chính-HR': await as('tp.hanhchinh@example.com')
};

const {data: existing, error: exErr} = await clients.hr.from('records_v').select('id, data');
if (exErr) throw exErr;

const usedNos = new Set();
const existingKeys = new Set();
let maxNo = 500;
for (const row of existing) {
  const d = row.data || {}, f = d.fields || {};
  if (d.status !== 'cancelled' && f.no) {
    usedNos.add(String(f.no).trim().toLowerCase());
    const m = /^(\d+)\//.exec(f.no);
    if (m) maxNo = Math.max(maxNo, Number(m[1]));
  }
  existingKeys.add(`${f.code}|${f.type}|${d.status}`);
}

// Bỏ qua 31 hồ sơ gốc ban đầu; chỉ đẩy phần mở rộng (NV-0051..NV-0070 và pipeline bổ sung) chưa có trên server.
const allSeed = ctx.Contracts.seed().slice(31);
const todo = allSeed.filter(k => !existingKeys.has(`${k.fields.code}|${k.fields.type}|${k.status}`));
console.log(`Hồ sơ hiện có: ${existing.length}. Cần thêm: ${todo.length} hồ sơ.`);
if (!todo.length) process.exit(0);

// Sắp xếp stored labor trước annex để lấy được ID hợp đồng gốc thật trên server.
const sortedTodo = [
  ...todo.filter(k => k.status === 'stored' && k.fields.type !== 'annex'),
  ...todo.filter(k => k.status === 'stored' && k.fields.type === 'annex'),
  ...todo.filter(k => k.status !== 'stored')
];

const c = await launch();
await c.size(794, 1123, 1.3);
const storedLaborByCode = new Map();
for (const row of existing) {
  const d = row.data || {}, f = d.fields || {};
  if (d.status === 'stored' && (f.type === 'labor' || f.type === 'trial')) storedLaborByCode.set(f.code, {id: row.id, no: f.no});
}

let created = 0;
try {
  for (const baseRec of sortedTodo) {
    const r = JSON.parse(JSON.stringify(baseRec));
    const targetStatus = r.status;
    const f = r.fields;

    // Gán số văn bản duy nhất.
    if (f.no) {
      let cand = f.no;
      if (usedNos.has(cand.toLowerCase())) {
        maxNo++;
        const parts = cand.split('/');
        cand = String(maxNo).padStart(3, '0') + '/' + parts.slice(1).join('/');
      }
      f.no = r.doc.no = cand;
      if (targetStatus !== 'cancelled') usedNos.add(cand.toLowerCase());
    }

    // Gán hợp đồng gốc thật cho phụ lục.
    let parentNo = '';
    if (f.type === 'annex') {
      const pInfo = storedLaborByCode.get(f.code);
      if (pInfo) { f.parent = r.doc.parent = pInfo.id; parentNo = pInfo.no; }
    }

    // Điền lương & ô phiếu thông tin (nếu có) + kỹ năng.
    const p = personOf(f.code, f);
    if (PAID.includes(f.type)) { f.salary = r.doc.salary = p.salary; }
    if (f.type === 'info') { INFO_KEYS.forEach(k => { f[k] = r.doc[k] = p[k]; }); }
    r.skills = skillsOf(f);

    // Xin ID thật từ server.
    const {data: newId, error: idErr} = await clients.hr.rpc('next_record_id');
    if (idErr) throw idErr;
    r.id = newId;

    // Render PDF & JPEG thật bằng Chrome CDP.
    await c.setHtml(documentHtml(r, {parentNo}));
    const pdfBuf = await c.pdf();
    const jpgBuf = await c.shot('jpeg', 78);

    const [copyKey, copyBucket] = COPY[f.type] || ['luu', 'ban-luu'];
    r.files = {goc: `${newId}/goc.pdf`, [copyKey]: `${newId}/${copyKey}.jpg`};

    const up1 = await clients.hr.storage.from('ban-goc').upload(r.files.goc, pdfBuf, {contentType: 'application/pdf', upsert: false});
    if (up1.error) throw up1.error;
    const up2 = await clients.hr.storage.from(copyBucket).upload(r.files[copyKey], jpgBuf, {contentType: 'image/jpeg', upsert: false});
    if (up2.error) throw up2.error;

    // Insert ở trạng thái review (RLS records_add yêu cầu mask/review).
    const {pub, sec} = split(r);
    const initPub = Object.assign({}, pub, {status: 'review', storedAt: '', comments: []});
    delete initPub.tpOk;
    const ins = await clients.hr.from('records').insert({id: newId, data: initPub}).select('id').single();
    if (ins.error) throw ins.error;
    if (sec) {
      const secUp = await clients.hr.from('records_secret').upsert({id: newId, data: sec});
      if (secUp.error) throw secUp.error;
    }

    // Chuyển trạng thái bằng đúng tài khoản vai trò.
    const tp = clients[f.dept];
    if (targetStatus === 'cancelled') {
      await clients.hr.from('records').update({data: Object.assign({}, initPub, {status: 'cancelled'})}).eq('id', newId);
    } else if (targetStatus === 'stored' && DIRECT.includes(f.type)) {
      const u = await clients.hr.from('records').update({data: Object.assign({}, initPub, {status: 'stored', storedAt: pub.storedAt || new Date().toISOString()})}).eq('id', newId);
      if (u.error) throw u.error;
    } else if (['tp', 'gd', 'stored', 'returned'].includes(targetStatus)) {
      const nextStep = r.self ? 'gd' : 'tp';
      let cur = Object.assign({}, initPub, {status: nextStep});
      let u = await clients.hr.from('records').update({data: cur}).eq('id', newId);
      if (u.error) throw u.error;

      if (targetStatus === 'returned' && (pub.comments?.[0]?.who === 'Trưởng phòng' || !pub.comments?.length)) {
        cur = Object.assign({}, cur, {status: 'returned', comments: pub.comments || []});
        u = await tp.from('records').update({data: cur}).eq('id', newId);
        if (u.error) throw u.error;
      } else if (targetStatus === 'gd' || targetStatus === 'stored' || targetStatus === 'returned') {
        if (!r.self) {
          cur = Object.assign({}, cur, {status: 'gd', tpOk: pub.tpOk || new Date().toISOString()});
          u = await tp.from('records').update({data: cur}).eq('id', newId);
          if (u.error) throw u.error;
        }
        if (targetStatus === 'returned') {
          cur = Object.assign({}, cur, {status: 'returned', comments: pub.comments || []});
          u = await clients.gd.from('records').update({data: cur}).eq('id', newId);
          if (u.error) throw u.error;
        } else if (targetStatus === 'stored') {
          cur = Object.assign({}, cur, {status: 'stored', storedAt: pub.storedAt || new Date().toISOString()});
          u = await clients.gd.from('records').update({data: cur}).eq('id', newId);
          if (u.error) throw u.error;
        }
      }
    }

    if (targetStatus === 'stored' && f.type === 'labor') {
      storedLaborByCode.set(f.code, {id: newId, no: f.no});
    }
    created++;
    if (created % 10 === 0 || created === sortedTodo.length) {
      console.log(`Đã đẩy ${created}/${sortedTodo.length} hồ sơ (mới nhất: ${newId} · ${f.code} · ${targetStatus})`);
    }
  }

  // Tạo thêm 1 đề xuất tiêu hủy mẫu cho Giám đốc duyệt (với nhân viên đã nghỉ việc NV-0062).
  const {data: termRows} = await clients.hr.from('records_v').select('id, data');
  const leftRec = (termRows || []).find(x => x.data?.status === 'stored' && x.data?.fields?.code === 'NV-0062' && x.data?.fields?.type === 'idcard' && !x.data?.disposal);
  if (leftRec) {
    const disp = await clients.hr.rpc('request_disposal', {p_id: leftRec.id, p_reason: 'Nhân viên đã nghỉ việc, quá thời hạn lưu trữ mẫu'});
    console.log('Tạo đề xuất tiêu hủy mẫu:', leftRec.id, disp.error ? disp.error.message : 'OK');
  }
} finally {
  await c.close().catch(() => {});
}

console.log(`Hoàn tất: đã thêm ${created} hồ sơ kèm file thật lên Supabase.`);
