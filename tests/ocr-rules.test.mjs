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
