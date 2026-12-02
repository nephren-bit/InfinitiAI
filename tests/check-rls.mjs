// Kiểm tra phân quyền phía máy chủ bằng tài khoản demo. Chạy sau khi db reset + upload-seed-files.
// --read-only: bỏ các phép thử có ghi dữ liệu, dùng cho bản demo trên cloud.
import {as} from '../tools/supa.mjs';

const READ_ONLY = process.argv.includes('--read-only');
const SECRET = ['salary', 'bank', 'account', 'holder', 'taxid', 'clinic', 'deps'];

let pass = 0, fail = 0;
const ok = (name, c, extra = '') => { c ? pass++ : fail++; console.log(c ? 'ok  ' : 'FAIL', name, extra); };
const rows = async (c, t = 'records_v') => (await c.from(t).select('*')).data || [];

const hr = await as('hr@example.com');
const tp = await as('tp.kinhdoanh@example.com');
const tpc = await as('tp.cntt@example.com');
const gd = await as('giamdoc@example.com');
const ad = await as('admin@example.com');

const all = await rows(hr);
const g = await rows(gd);
ok('HR thấy mọi hồ sơ, kể cả hồ sơ chưa gửi', all.length > g.length && all.some(r => r.data.status === 'review'), all.length);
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
const st = all.find(x => x.data.status === 'stored' && x.data.files?.luu);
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
// HR không tự lưu kho (trừ bản sao CCCD có ảnh trong kho ban-cccd).
const rv = all.find(x => x.data.status === 'review' && x.data.fields.type !== 'idcard');
r = await hr.from('records').update({data: Object.assign({}, rv.data, {status: 'stored'})}).eq('id', rv.id).select();
ok('HR không tự lưu kho', !!r.error || r.data.length === 0, r.error?.message);
// Hồ sơ đã lưu kho không sửa được.
r = await hr.from('records').update({data: Object.assign({}, st.data, {note: 'x'})}).eq('id', st.id).select();
ok('Không sửa hồ sơ đã lưu kho', !!r.error || r.data.length === 0);
// TP không tạo hồ sơ.
r = await tp.from('records').insert({id: 'HS-9999', data: {status: 'review', fields: {dept: 'Kinh doanh'}}});
ok('TP không tạo hồ sơ', !!r.error);
// Ô mật của hồ sơ đã lưu kho không sửa được.
r = await hr.from('records_secret').update({data: {fields: {salary: '1.000'}}}).eq('id', st.id).select();
ok('HR không sửa ô mật của hồ sơ đã lưu kho', !!r.error || r.data.length === 0, r.error?.message);

// 102B: bản sao CCCD chỉ được HR lưu kho thẳng khi đã có ảnh trong kho ban-cccd.
const card = {id: 'HS-9990', status: 'review', fields: {type: 'idcard', code: 'NV-0012', name: 'Nguyễn Văn A', dept: 'CNTT', start: '2020-01-01'}, files: {cccd: 'HS-9990/cccd.jpg'}};
await hr.from('records').insert({id: card.id, data: card});
r = await hr.from('records').update({data: Object.assign({}, card, {status: 'stored'})}).eq('id', card.id).select();
ok('HR không lưu kho bản sao CCCD chưa có ảnh', !!r.error || r.data.length === 0, r.error?.message);
ok('HR tải ảnh bản sao CCCD', !(await hr.storage.from('ban-cccd').upload('HS-9990/cccd.jpg', new Blob(['x']), {contentType: 'image/jpeg'})).error);
r = await hr.from('records').update({data: Object.assign({}, card, {status: 'stored'})}).eq('id', card.id).select();
ok('HR lưu kho thẳng bản sao CCCD', !r.error && r.data.length === 1, r.error?.message);
}

// Kho file.
const luu = await gd.storage.from('ban-luu').createSignedUrl(st.id + '/luu.jpg', 300);
ok('GĐ lấy link bản lưu', !luu.error, luu.error?.message);
const tpStored = t.find(x => x.data.status === 'stored' && x.data.files?.luu);
ok('TP lấy link bản lưu phòng mình', !(await tp.storage.from('ban-luu').createSignedUrl(tpStored.id + '/luu.jpg', 300)).error);
const other = all.find(x => x.data.status === 'stored' && x.data.files?.luu && x.data.fields.dept === 'Kế toán');
ok('TP không lấy bản lưu phòng khác', !!(await tp.storage.from('ban-luu').createSignedUrl(other.id + '/luu.jpg', 300)).error);
// 212A: ảnh giấy khám sức khỏe chỉ HR và Giám đốc, kể cả hồ sơ phòng mình.
const tpHealth = t.find(x => x.data.status === 'stored' && x.data.fields.type === 'health' && x.data.files?.luu);
ok('TP thấy form giấy khám phòng mình nhưng không lấy được ảnh (212A)', !!tpHealth && !!(await tp.storage.from('ban-luu').createSignedUrl(tpHealth.id + '/luu.jpg', 300)).error);
ok('HR, GĐ lấy được ảnh giấy khám', !(await hr.storage.from('ban-luu').createSignedUrl(tpHealth.id + '/luu.jpg', 300)).error && !(await gd.storage.from('ban-luu').createSignedUrl(tpHealth.id + '/luu.jpg', 300)).error);
ok('TP không đọc được file gốc', !!(await tp.storage.from('ban-goc').createSignedUrl(tpStored.id + '/goc.pdf', 300)).error);
ok('HR không đọc được file gốc', !!(await hr.storage.from('ban-goc').createSignedUrl(st.id + '/goc.pdf', 300)).error);
ok('GĐ không đọc được file gốc', !!(await gd.storage.from('ban-goc').createSignedUrl(st.id + '/goc.pdf', 300)).error);
ok('TP không tải file lên', !!(await tp.storage.from('ban-luu').upload('HS-0001/x.jpg', new Blob(['x']), {contentType: 'image/jpeg'})).error);

// 101B: ảnh bản sao CCCD chỉ HR và Giám đốc xem.
const idc = all.find(x => x.data.status === 'stored' && x.data.fields.type === 'idcard' && x.data.fields.dept === 'CNTT');
ok('Có bản sao CCCD trong kho', !!idc);
if (idc) {
  ok('HR xem ảnh bản sao CCCD', !(await hr.storage.from('ban-cccd').createSignedUrl(idc.data.files.cccd, 300)).error);
  ok('GĐ xem ảnh bản sao CCCD', !(await gd.storage.from('ban-cccd').createSignedUrl(idc.data.files.cccd, 300)).error);
  ok('TP cùng phòng thấy thông tin bản sao CCCD', tc.some(x => x.id === idc.id));
  ok('TP cùng phòng không xem được ảnh CCCD', !!(await tpc.storage.from('ban-cccd').createSignedUrl(idc.data.files.cccd, 300)).error);
  ok('Admin không xem được ảnh CCCD', !!(await ad.storage.from('ban-cccd').createSignedUrl(idc.data.files.cccd, 300)).error);
}

// 108B, 109A: lương, tài khoản, bảo hiểm chỉ HR và Giám đốc đọc.
ok('Bảng hồ sơ chung không chứa ô mật', all.every(x => SECRET.every(k => !(k in x.data.fields))));
ok('TP không đọc được ô mật', (await rows(tp, 'records_secret')).length === 0 && (await rows(tpc, 'records_secret')).length === 0);
ok('Admin không đọc được ô mật', (await rows(ad, 'records_secret')).length === 0);
const hs = await rows(hr, 'records_secret');
ok('HR đọc được lương, tài khoản', hs.some(x => x.data.fields?.salary) && hs.some(x => x.data.fields?.account));
ok('GĐ đọc được lương, tài khoản', (await rows(gd, 'records_secret')).some(x => x.data.fields?.salary));
const inf = all.find(x => x.data.status === 'stored' && x.data.fields.type === 'info' && x.data.fields.dept === 'CNTT');
ok('Có phiếu thông tin trong kho', !!inf);
if (inf) {
  ok('TP cùng phòng thấy liên hệ khẩn cấp', tc.some(x => x.id === inf.id && x.data.fields.sos_phone));
  ok('GĐ xem ảnh phiếu thông tin', !(await gd.storage.from('ban-phieu').createSignedUrl(inf.data.files.phieu, 300)).error);
  ok('TP không xem được ảnh phiếu thông tin', !!(await tpc.storage.from('ban-phieu').createSignedUrl(inf.data.files.phieu, 300)).error);
}

// 119A: thời hạn lưu trữ chỉ HR đặt; mọi vai trò nghiệp vụ đọc được.
ok('TP đọc được cài đặt', !(await tp.from('settings').select('key')).error);
if (!READ_ONLY) {
  r = await hr.from('settings').upsert({key: 'retention', value: {trial: 5}}).select();
  ok('HR đặt được thời hạn lưu trữ', !r.error && r.data.length === 1, r.error?.message);
  r = await tp.from('settings').upsert({key: 'retention', value: {trial: 0}}).select();
  ok('TP không đặt được thời hạn lưu trữ', !!r.error || r.data.length === 0);
  r = await gd.from('settings').update({value: {trial: 0}}).eq('key', 'retention').select();
  ok('GĐ không sửa được thời hạn lưu trữ', !!r.error || r.data.length === 0);
}

// Cấp mã nhân viên mới ở máy chủ (159B): chỉ HR, mỗi lần một mã mới, lớn hơn mọi mã đang có.
{
  const used = (await hr.from('records_v').select('data')).data.map(x => x.data.fields.code)
    .concat((await hr.from('accounts').select('code')).data.map(x => x.code))
    .map(c => Number((/^NV-(\d+)$/.exec(c || '') || [])[1]) || 0);
  if (!READ_ONLY) {
    const a = await hr.rpc('next_employee_code'), b = await hr.rpc('next_employee_code');
    ok('HR được cấp mã nhân viên mới, hai lần hai mã khác nhau', !a.error && !b.error && /^NV-\d{4,}$/.test(a.data) && a.data !== b.data, `${a.data} ${b.data} ${a.error?.message || ''}`);
    ok('Mã mới lớn hơn mọi mã đang có', Number(a.data?.slice(3)) > Math.max(...used), a.data);
  }
  for (const [who, c] of [['TP', tp], ['GĐ', gd], ['Admin', ad]]) {
    r = await c.rpc('next_employee_code');
    ok(`${who} không được cấp mã nhân viên`, !!r.error, r.error?.message);
  }
}

// Tài khoản: Admin không tự cấp quyền.
if (!READ_ONLY) {
r = await ad.from('accounts').update({role: 'gd'}).eq('id', 'TK1').select();
ok('Admin không tự đổi quyền', (r.data?.[0]?.role || 'hr') === 'hr', r.error?.message);

// P0: Cấp mã hồ sơ và mã tài khoản trên server.
const [rid1, rid2] = await Promise.all([hr.rpc('next_record_id'), hr.rpc('next_record_id')]);
ok('HR cấp mã hồ sơ không trùng khi gọi song song', !rid1.error && !rid2.error && /^HS-\d{4,}$/.test(rid1.data) && rid1.data !== rid2.data, `${rid1.data} ${rid2.data}`);
ok('TP không được cấp mã hồ sơ', !!(await tp.rpc('next_record_id')).error);
const aid1 = await ad.rpc('next_account_id');
ok('Admin cấp được mã tài khoản mới', !aid1.error && /^TK\d+$/.test(aid1.data), aid1.data);
ok('HR không được cấp mã tài khoản', !!(await hr.rpc('next_account_id')).error);

// P0: Optimistic locking (_expectedRev) chặn ghi đè stale.
const rv2 = all.find(x => x.data.status === 'review');
if (rv2) {
  const stale = Object.assign({}, rv2.data, {_expectedRev: -1});
  r = await hr.from('records').update({data: stale}).eq('id', rv2.id).select();
  ok('Chặn cập nhật hồ sơ bằng phiên bản cũ (_expectedRev)', !!r.error || r.data.length === 0, r.error?.message);
}

// P0: Chống trùng số văn bản (no) cho hồ sơ chưa hủy.
const existingNo = st?.data?.fields?.no;
if (existingNo) {
  const dup = {id: rid1.data, status: 'review', fields: {type: 'labor', no: existingNo, code: 'NV-0012', name: 'Nguyễn Văn A', dept: 'CNTT', start: '2026-01-01'}};
  r = await hr.from('records').insert({id: dup.id, data: dup}).select();
  ok('DB chặn trùng số văn bản đang hiệu lực', !!r.error, r.error?.message);
}

// P0: Nhật ký audit không cho giả mạo trường who và tự ghi dấu vết DB.
await hr.from('audit').insert({who: 'Giám đốc giả mạo', text: 'Test P0 audit'});
const logs = await rows(ad, 'audit');
ok('audit_stamp ghi đè who bằng danh tính thật từ accounts', logs.some(l => l.text === 'Test P0 audit' && /Hành chính-HR/.test(l.who) && !/giả mạo/.test(l.who)));

// P0: Dọn file mồ côi chỉ áp dụng cho folder chưa có record.
await hr.storage.from('ban-luu').upload('HS-ORPHAN-TEST/luu.jpg', new Blob(['x']), {contentType: 'image/jpeg'});
ok('HR xóa được file mồ côi chưa gắn record', !(await hr.storage.from('ban-luu').remove(['HS-ORPHAN-TEST/luu.jpg'])).error);
const delStored = await hr.storage.from('ban-luu').remove([st.id + '/luu.jpg']);
ok('HR không xóa được file của record đã lưu', !!delStored.error || !(delStored.data && delStored.data.length));

// P1: Phân trang, KPI RPC, gộp kỹ năng & đề xuất tiêu hủy.
const pg = await tp.rpc('records_page', {p_limit: 5, p_offset: 0});
ok('TP gọi records_page chỉ nhận hồ sơ phòng mình', !pg.error && (pg.data?.rows || []).every(x => x.data.fields.dept === 'Kinh doanh'));
const sum = await gd.rpc('dashboard_summary');
ok('GĐ gọi dashboard_summary thành công', !sum.error && typeof sum.data?.month_stored === 'number');
ok('TP không được gọi merge_skills', !!(await tp.rpc('merge_skills', {p_source: 'Excel', p_target: 'Word'})).error);
ok('TP không được đề xuất tiêu hủy', !!(await tp.rpc('request_disposal', {p_id: st.id, p_reason: 'test'})).error);
ok('HR không được duyệt tiêu hủy', !!(await hr.rpc('decide_disposal', {p_id: st.id, p_approve: true, p_note: ''})).error);
}

console.log(`\n${pass} ok, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
