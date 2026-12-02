import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'public', 'app', 'assets', 'core');

function loadCore() {
  const jqueryMock = {
    extend(target, ...sources) {
      return Object.assign(target || {}, ...sources);
    }
  };
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Object,
    String,
    Number,
    Array,
    RegExp,
    $: jqueryMock,
    jQuery: jqueryMock,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['contract-rules.js', 'store.js', 'ocr.js']) {
    vm.runInContext(fs.readFileSync(path.join(CORE, f), 'utf8'), ctx);
  }
  return ctx;
}

const ctx = loadCore();
const { Contracts, OCR, Store } = ctx;

test('Contracts.plain folds Vietnamese diacritics and đ/Đ', () => {
  assert.equal(Contracts.plain('  Nguyễn   Đức   Anh '), 'nguyen duc anh');
  assert.equal(Contracts.plain('Hợp Đồng Lao Động'), 'hop dong lao dong');
});

test('Contracts.hidden isolates SECRET fields for Trưởng phòng', () => {
  for (const k of ['salary', 'bank', 'account', 'holder', 'taxid', 'clinic', 'deps']) {
    assert.equal(Contracts.hidden({ role: 'tp' }, k), true, k);
    assert.equal(Contracts.hidden({ role: 'hr' }, k), false, k);
    assert.equal(Contracts.hidden({ role: 'gd' }, k), false, k);
  }
  assert.equal(Contracts.hidden({ role: 'tp' }, 'sos_phone'), false);
});

test('Contracts.validate enforces required fields, formats, duplicates, and annex parent', () => {
  const s = Store.seed();
  const storedLabor = s.contracts.find(k => k.status === 'stored' && k.fields.type === 'labor');
  assert.ok(storedLabor);

  const valid = {
    id: 'HS-9001',
    fields: {
      type: 'annex',
      no: '999/2026/PLHĐ',
      code: storedLabor.fields.code,
      name: storedLabor.fields.name,
      dept: storedLabor.fields.dept,
      title: 'Kỹ sư chính',
      start: '2026-12-10',
      end: '',
      parent: storedLabor.id,
      salary: '18.000.000'
    }
  };
  assert.equal(Contracts.validate(s, valid, valid.fields), '');

  const missingParent = { ...valid, fields: { ...valid.fields, parent: '' } };
  assert.match(Contracts.validate(s, missingParent, missingParent.fields), /bắt buộc|Phụ lục/);

  const dupNo = { ...valid, fields: { ...valid.fields, no: storedLabor.fields.no } };
  assert.match(Contracts.validate(s, dupNo, dupNo.fields), /Số văn bản đã tồn tại/);

  const badSalary = { ...valid, fields: { ...valid.fields, salary: '18tr' } };
  assert.match(Contracts.validate(s, badSalary, badSalary.fields), /Mức lương/);
});

test('OCR.extract handles annex, nda, decision, and flags low confidence (< 80%)', () => {
  const s = Store.seed();
  const storedLabor = s.contracts.find(k => k.status === 'stored' && k.fields.type === 'labor');

  const mkRes = (lines, conf = 90) => ({
    pages: [{
      lines: lines.map(text => ({ text, conf, box: { x0: 0, y0: 0, x1: 100, y1: 20 } }))
    }]
  });

  // Annex
  const annexRes = OCR.extract(mkRes([
    'PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG',
    'Số: 101/2026/PLHĐ',
    `Họ và tên: ${storedLabor.fields.name}`,
    `Mã nhân viên: ${storedLabor.fields.code}`,
    `Phòng ban: ${storedLabor.fields.dept}`,
    'Chức danh: Trưởng nhóm',
    'Thời hạn: từ ngày 01/01/2026',
    'Mức lương: 20.000.000 đồng/tháng',
    `Kèm theo hợp đồng số: ${storedLabor.fields.no}`
  ]), 'annex', storedLabor.fields.dept, s);
  assert.equal(annexRes.fields.type, 'annex');
  assert.equal(annexRes.fields.parent, storedLabor.id);
  assert.equal(annexRes.fields.salary, '20.000.000');
  assert.equal(annexRes.notes.some(n => /Độ tin cậy OCR thấp/.test(n)), false);

  // NDA + low confidence check
  const ndaRes = OCR.extract(mkRes([
    'THỎA THUẬN BẢO MẬT THÔNG TIN',
    'Số: 102/2026/BMTT',
    `Họ và tên: ${storedLabor.fields.name}`,
    `Mã nhân viên: ${storedLabor.fields.code}`,
    `Phòng ban: ${storedLabor.fields.dept}`,
    'Chức danh: Lập trình viên',
    'Thời hạn: từ ngày 01/01/2026 đến ngày 01/01/2028'
  ], 55), 'nda', storedLabor.fields.dept, s);
  assert.equal(ndaRes.fields.no, '102/2026/BMTT');
  assert.equal(ndaRes.fields.start, '2026-01-01');
  assert.equal(ndaRes.fields.end, '2028-01-01');
  assert.equal(ndaRes.notes.some(n => /Độ tin cậy OCR thấp/.test(n)), true);

  // Decision
  const decRes = OCR.extract(mkRes([
    'QUYẾT ĐỊNH NHÂN SỰ',
    'Số: 103/2026/QĐ',
    `Họ và tên: ${storedLabor.fields.name}`,
    `Mã nhân viên: ${storedLabor.fields.code}`,
    `Phòng ban: ${storedLabor.fields.dept}`,
    'Chức danh: Quản lý kỹ thuật',
    'Thời hạn: từ ngày 15/03/2026',
    'Mức lương: 25.000.000 đồng/tháng'
  ]), 'decision', storedLabor.fields.dept, s);
  assert.equal(decRes.fields.no, '103/2026/QĐ');
  assert.equal(decRes.fields.salary, '25.000.000');
});

test('giấy khám sức khỏe: kết luận, thời hạn 12 tháng, cần bổ sung sau 30 ngày, nhắc HR (212A–215A)', () => {
  const C = Contracts, day = C.day;
  const rec = (id, type, code, start, end, extra = {}) => ({id, status: 'stored', storedAt: '', fields: Object.assign({type, code, name: 'Người ' + code, dept: 'CNTT', title: 'Kỹ sư', start, end: end || ''}, extra), skills: []});
  const s = {role: 'hr', contracts: [
    rec('HS-1', 'labor', 'NV-0901', day(-60), day(300)),
    rec('HS-2', 'labor', 'NV-0902', day(-10), day(300)),
    rec('HS-3', 'labor', 'NV-0903', day(-200), day(300)), rec('HS-4', 'health', 'NV-0903', day(-350), day(15), {fit: 'Đủ sức khỏe'}),
    rec('HS-5', 'labor', 'NV-0904', day(-400), day(300)), rec('HS-6', 'health', 'NV-0904', day(-380), day(-15), {fit: 'Đủ sức khỏe'}),
    rec('HS-7', 'labor', 'NV-0905', day(-400), day(300)), rec('HS-8', 'health', 'NV-0905', day(-10), day(355), {fit: 'Đủ sức khỏe'})
  ], accounts: [{id: 'TK7', code: 'NV-0007', role: 'tp', dept: 'CNTT', active: true}]};
  assert.ok(C.person(s, 'NV-0901').missing.some(m => /Giấy khám sức khỏe/.test(m)), 'vào làm quá 30 ngày chưa có giấy khám thì báo thiếu');
  assert.ok(!C.person(s, 'NV-0902').missing.some(m => /Giấy khám/.test(m)), 'chưa quá 30 ngày thì chưa báo');
  assert.equal(C.person(s, 'NV-0903').health.fit, 'Đủ sức khỏe');
  assert.deepEqual(C.healthDue(s).map(h => [h.k.fields.code, h.expired]), [['NV-0904', true], ['NV-0903', false]]);
  const kinds = C.tasks(s).map(t => t.kind);
  assert.ok(kinds.includes('Giấy khám sức khỏe đã hết hạn') && kinds.includes('Giấy khám sức khỏe sắp hết hạn'));
  assert.equal(C.tasks(Object.assign({}, s, {role: 'tp', dept: 'CNTT'})).some(t => /Giấy khám/.test(t.kind)), false);
  assert.equal(C.copyOf('health').restricted, true);
  assert.ok(C.need('health', 'fit') && C.need('health', 'end') && !C.uses('labor', 'fit'));
  const f = {type: 'health', no: '9/2026/GKSK', code: 'NV-0903', name: 'Người NV-0903', dept: 'CNTT', title: 'Kỹ sư', start: day(-1), end: day(364), fit: ''};
  assert.match(C.validate(s, {id: 'HS-x'}, f), /Cần nhập đủ|kết luận/);
  assert.equal(C.validate(s, {id: 'HS-x'}, Object.assign({}, f, {fit: 'Đủ sức khỏe'})), '');
});

test('OCR giấy khám: đọc kết luận, tự tính hạn 12 tháng', () => {
  const lines = ['GIẤY KHÁM SỨC KHỎE', 'Số: 023/2026/GKSK', 'Họ và tên: Ngô Hải Nam', 'Mã nhân viên: NV-0039', 'Phòng ban: Kinh doanh',
    'Chức danh: Nhân viên kinh doanh', 'Thời hạn: từ ngày 19/10/2026', 'Kết luận: Đủ sức khỏe để làm việc.'];
  const res = OCR.extract({pages: [{lines: lines.map(text => ({text, conf: 95}))}]}, 'health', 'Kinh doanh', {contracts: [], skills: []});
  assert.equal(res.fields.fit, 'Đủ sức khỏe');
  assert.equal(res.fields.end, '2027-10-19');
  const bad = OCR.extract({pages: [{lines: lines.slice(0, -1).concat('Kết luận: Không đủ sức khỏe').map(text => ({text, conf: 95}))}]}, 'health', 'Kinh doanh', {contracts: [], skills: []});
  assert.equal(bad.fields.fit, 'Không đủ sức khỏe');
});

test('supabase/cai-dat-cloud.sql stays synchronized with migrations + seed.sql', () => {
  const migrations = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations'))
    .filter(f => f.endsWith('.sql'))
    .sort()
    .map(f => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8').trimEnd());
  const seed = fs.readFileSync(path.join(ROOT, 'supabase', 'seed.sql'), 'utf8').trimEnd();
  const expected = migrations.join('\n\n') + '\n\n' + seed + '\n';
  const actual = fs.readFileSync(path.join(ROOT, 'supabase', 'cai-dat-cloud.sql'), 'utf8');
  assert.equal(actual, expected);
});
