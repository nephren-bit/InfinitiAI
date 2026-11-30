// Kiểm tra phân quyền phía máy chủ bằng tài khoản demo. Chạy sau khi db reset + upload-seed-files.
// --read-only: bỏ các phép thử có ghi dữ liệu, dùng cho bản demo trên cloud.
import {as} from './supa.mjs';

const READ_ONLY = process.argv.includes('--read-only');

let pass = 0, fail = 0;
const ok = (name, c, extra = '') => { c ? pass++ : fail++; console.log(c ? 'ok  ' : 'FAIL', name, extra); };
const rows = async (c, t = 'records_v') => (await c.from(t).select('*')).data || [];

const hr = await as('hr@example.com');
const tp = await as('tp.kinhdoanh@example.com');
const tpc = await as('tp.cntt@example.com');
const gd = await as('giamdoc@example.com');
const ad = await as('admin@example.com');

const all = await rows(hr);
ok('HR thấy mọi hồ sơ', all.length === 26, all.length);
const g = await rows(gd);
ok('GĐ không thấy hồ sơ HR chưa gửi', g.length > 0 && g.every(r => !['mask', 'review', 'cancelled'].includes(r.data.status)), g.length);
const t = await rows(tp);
ok('TP Kinh doanh chỉ thấy phòng mình', t.length > 0 && t.every(r => r.data.fields.dept === 'Kinh doanh'), t.length);
ok('TP nhận ngày sinh như mọi người (100B)', t.some(r => r.data.fields.type === 'cv' && r.data.fields.dob));
const tc = await rows(tpc);
ok('TP CNTT thấy hồ sơ Nguyễn Văn A (NV-0012)', tc.some(r => r.data.fields.code === 'NV-0012'), tc.length);
ok('Admin không thấy hồ sơ', (await rows(ad)).length === 0);
ok('Admin thấy nhật ký', (await rows(ad, 'audit')).length > 0);
ok('HR không thấy nhật ký', (await rows(hr, 'audit')).length === 0);

let r;
const st = all.find(x => x.data.status === 'stored');
if (!READ_ONLY) {
// TP sửa form khi xác nhận: máy chủ giữ nguyên form.
const k = t.find(r => r.data.status === 'tp');
const changed = JSON.parse(JSON.stringify(k.data));
changed.fields.title = 'SỬA TRÁI PHÉP';
changed.status = 'gd';
r = await tp.from('records').update({data: changed}).eq('id', k.id).select();
ok('TP chuyển bước được', !r.error && r.data.length === 1, r.error?.message);
const after = (await hr.from('records').select('data').eq('id', k.id).single()).data.data;
ok('TP không sửa được form', after.fields.title !== 'SỬA TRÁI PHÉP' && after.status === 'gd' && 'dob' in after.fields);

// GĐ không được nhảy từ "chờ TP" sang lưu kho.
const wait = (await rows(gd)).find(x => x.data.status === 'tp');
if (wait) {
  const skip = Object.assign({}, wait.data, {status: 'stored'});
  r = await gd.from('records').update({data: skip}).eq('id', wait.id).select();
  ok('GĐ không bỏ qua bước TP', !!r.error || r.data.length === 0, r.error?.message);
}
// HR không tự lưu kho.
const rv = all.find(x => x.data.status === 'review');
r = await hr.from('records').update({data: Object.assign({}, rv.data, {status: 'stored'})}).eq('id', rv.id).select();
ok('HR không tự lưu kho', !!r.error || r.data.length === 0, r.error?.message);
// Hồ sơ đã lưu kho không sửa được.
r = await hr.from('records').update({data: Object.assign({}, st.data, {note: 'x'})}).eq('id', st.id).select();
ok('Không sửa hồ sơ đã lưu kho', !!r.error || r.data.length === 0);
// TP không tạo hồ sơ.
r = await tp.from('records').insert({id: 'HS-9999', data: {status: 'review', fields: {dept: 'Kinh doanh'}}});
ok('TP không tạo hồ sơ', !!r.error);
}

// Kho file.
const luu = await gd.storage.from('ban-luu').createSignedUrl(st.id + '/luu.jpg', 300);
ok('GĐ lấy link bản che CCCD', !luu.error, luu.error?.message);
const tpStored = t.find(x => x.data.status === 'stored');
ok('TP lấy link bản che CCCD phòng mình', !(await tp.storage.from('ban-luu').createSignedUrl(tpStored.id + '/luu.jpg', 300)).error);
const other = all.find(x => x.data.status === 'stored' && x.data.fields.dept === 'Kế toán');
ok('TP không lấy bản che phòng khác', !!(await tp.storage.from('ban-luu').createSignedUrl(other.id + '/luu.jpg', 300)).error);
ok('TP không đọc được file gốc', !!(await tp.storage.from('ban-goc').createSignedUrl(tpStored.id + '/goc.pdf', 300)).error);
ok('HR không đọc được file gốc', !!(await hr.storage.from('ban-goc').createSignedUrl(st.id + '/goc.pdf', 300)).error);
ok('GĐ không đọc được file gốc', !!(await gd.storage.from('ban-goc').createSignedUrl(st.id + '/goc.pdf', 300)).error);
ok('TP không tải file lên', !!(await tp.storage.from('ban-luu').upload('HS-0001/x.jpg', new Blob(['x']), {contentType: 'image/jpeg'})).error);

// Tài khoản: Admin không tự cấp quyền.
if (!READ_ONLY) {
r = await ad.from('accounts').update({role: 'gd'}).eq('id', 'TK1').select();
ok('Admin không tự đổi quyền', (r.data?.[0]?.role || 'hr') === 'hr', r.error?.message);
}

console.log(`\n${pass} ok, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
