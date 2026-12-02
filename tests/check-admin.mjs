// Kiểm tra phân quyền Admin kỹ thuật trên Supabase local (có ghi dữ liệu: chỉ chạy trên local sau db reset).
// Admin: quản lý tài khoản, xem nhật ký; không xem, không sửa hồ sơ; không tự cấp quyền.
// node tests/check-admin.mjs
import {as, CONFIG} from '../tools/supa.mjs';

if (!/127\.0\.0\.1|localhost/.test(CONFIG.url)) { console.error('Chỉ chạy trên Supabase local.'); process.exit(1); }
let pass = 0, fail = 0;
const ok = (name, c, extra = '') => { c ? pass++ : fail++; console.log(c ? 'ok  ' : 'FAIL', name, extra); };
const none = r => !!r.error || (Array.isArray(r.data) && r.data.length === 0);

const ad = await as('admin@example.com'), gd = await as('giamdoc@example.com'), hr = await as('hr@example.com');
let r;

// Được phép
r = await ad.from('accounts').select('id, email, role');
ok('Admin đọc danh sách tài khoản', !r.error && r.data.length >= 8, r.data?.length);
r = await ad.from('audit').select('id, text').limit(5);
ok('Admin đọc nhật ký', !r.error && r.data.length > 0);
r = await ad.rpc('next_account_id');
ok('Admin được cấp mã tài khoản mới', !r.error && /^TK\d+$/.test(r.data), r.data);
const newId = r.data;
r = await ad.from('accounts').insert({id: newId, code: 'NV-0050', name: 'Thử Admin', email: 'thu.admin@example.com', role: null, active: false, pending: {role: 'hr', dept: '', at: new Date().toISOString()}}).select('id');
ok('Admin đề nghị tài khoản mới (chưa có quyền, chờ GĐ)', !r.error, r.error?.message);

// Không tự cấp quyền
r = await ad.from('accounts').insert({id: 'TK999', code: 'NV-0051', name: 'Tự cấp', email: 'tucap@example.com', role: 'hr', active: true});
ok('Admin không tạo được tài khoản có quyền ngay', !!r.error);
r = await ad.from('accounts').update({role: 'gd'}).eq('email', 'admin@example.com').select('role');
ok('Admin không tự đổi quyền của mình', (r.data?.[0]?.role || 'admin') === 'admin', r.error?.message);
r = await ad.from('accounts').update({role: 'tp', dept: 'CNTT'}).eq('email', 'hr@example.com').select('role, dept');
ok('Admin không đổi trực tiếp quyền người khác', (r.data?.[0]?.role || 'hr') === 'hr', JSON.stringify(r.data));
r = await ad.from('accounts').update({active: false}).eq('email', 'giamdoc@example.com').select('active');
ok('Admin không khóa được Giám đốc', r.data?.[0]?.active !== false, JSON.stringify(r.data));
r = await ad.from('accounts').update({email: 'doi@example.com', name: 'Đổi tên', code: 'NV-0099'}).eq('email', 'hr@example.com').select('email, name, code');
ok('Admin không đổi được email, tên, mã NV của tài khoản', !r.error && r.data[0]?.email === 'hr@example.com' && r.data[0]?.code === 'NV-0001', JSON.stringify(r.data));
r = await ad.from('accounts').delete().eq('id', newId).select('id');
ok('Admin không xóa được tài khoản', none(r));
r = await ad.from('accounts').update({active: false}).eq('email', 'tp.cntt@example.com').select('active');
ok('Admin khóa được tài khoản Trưởng phòng', !r.error && r.data[0]?.active === false, r.error?.message);
await ad.from('accounts').update({active: true}).eq('email', 'tp.cntt@example.com');
r = await gd.from('accounts').update({role: 'hr', dept: '', active: true, pending: null}).eq('id', newId).select('role, active');
ok('Giám đốc duyệt đề nghị của Admin thì tài khoản mới có quyền', !r.error && r.data[0]?.role === 'hr', r.error?.message);

// Không xem, không sửa hồ sơ
r = await ad.from('records_v').select('id');
ok('Admin không đọc được hồ sơ', none(r), r.data?.length);
r = await ad.from('records').update({data: {}}).eq('id', 'HS-0001').select('id');
ok('Admin không sửa được hồ sơ', none(r));
r = await ad.from('records').insert({id: 'HS-9999', data: {status: 'review', fields: {}}});
ok('Admin không tạo được hồ sơ', !!r.error);
r = await ad.from('records_secret').select('id');
ok('Admin không đọc được ô mật', none(r));
r = await ad.from('submissions').select('id');
ok('Admin không thấy giấy tờ nhân viên gửi', none(r));
r = await ad.from('settings').select('key');
ok('Admin không đọc cài đặt thời hạn lưu', none(r));
// Lấy đường dẫn file thật (HR mở được) rồi thử bằng Admin.
const {data: all} = await hr.from('records_v').select('data');
const pick = t => all.find(x => x.data.status === 'stored' && x.data.fields.type === t).data.files;
const one = pick('cv'), card = pick('idcard'), info = pick('info');
for (const [b, p] of [['ban-luu', one.luu], ['ban-goc', one.goc], ['ban-cccd', card.cccd], ['ban-phieu', info.phieu]]) {
  const h = await hr.storage.from(b).createSignedUrl(p, 60);
  r = await ad.storage.from(b).createSignedUrl(p, 60);
  ok(`Admin không mở được file kho ${b}`, !!r.error, b === 'ban-goc' ? '(kho gốc: HR cũng không mở được)' : 'HR mở được: ' + !h.error);
}
r = await ad.storage.from('ban-luu').upload('HS-0001/x.jpg', new Blob(['x'], {type: 'image/jpeg'}), {contentType: 'image/jpeg'});
ok('Admin không tải file lên kho', !!r.error);
for (const [fn, args] of [['next_record_id', {}], ['next_employee_code', {}], ['invite_employee', {p_code: 'NV-0039', p_email: 'a@example.com'}],
  ['request_disposal', {p_id: 'HS-0010', p_reason: 'x'}], ['decide_disposal', {p_id: 'HS-0010', p_approve: true}], ['merge_skills', {p_source: 'Excel', p_target: 'Word'}], ['my_profile', {}]]) {
  r = await ad.rpc(fn, args);
  ok(`Admin không gọi được ${fn}`, !!r.error, r.error?.message);
}
r = await ad.rpc('records_page', {p_limit: 50});
ok('Admin phân trang hồ sơ ra 0 dòng', !r.error && r.data.total === 0, JSON.stringify(r.data?.total));
r = await ad.functions.invoke('dispose-record', {body: {recordId: 'HS-0010'}});
ok('Admin không gọi được hàm xóa file', !!r.error);

// Nhật ký: không giả danh người khác
r = await ad.from('audit').insert({who: 'Giám đốc · Võ Hoàng Long', text: 'Thử giả danh'}).select('who, email');
ok('Admin ghi nhật ký thì máy chủ tự đóng tên Admin, không giả danh được', !r.error && /Admin/.test(r.data?.[0]?.who || '') && r.data?.[0]?.email === 'admin@example.com', JSON.stringify(r.data));
r = await ad.from('audit').delete().gt('id', 0).select('id');
ok('Admin không xóa được nhật ký', none(r));
r = await ad.from('audit').update({text: 'sửa'}).gt('id', 0).select('id');
ok('Admin không sửa được nhật ký', none(r));

console.log(`\n${pass} ok, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
