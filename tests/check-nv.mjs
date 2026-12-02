// Kiểm tra phân quyền trang nhân viên (179A–195A) trên Supabase local. Có ghi dữ liệu: chỉ chạy trên local sau db reset.
// node tests/check-nv.mjs
import {createClient} from '@supabase/supabase-js';
import {as, CONFIG} from '../tools/supa.mjs';

if (!/127\.0\.0\.1|localhost/.test(CONFIG.url)) { console.error('Chỉ chạy trên Supabase local.'); process.exit(1); }
let pass = 0, fail = 0;
const ok = (name, c, extra = '') => { c ? pass++ : fail++; console.log(c ? 'ok  ' : 'FAIL', name, extra); };
const anon = () => createClient(CONFIG.url, CONFIG.anonKey, {auth: {persistSession: false}});
const EMAIL = 'nv0039@example.com', PASS = 'NhanVien@2026';

const hr = await as('hr@example.com'), tp = await as('tp.kinhdoanh@example.com'), ad = await as('admin@example.com');

// Mời
let r = await tp.rpc('invite_employee', {p_code: 'NV-0039', p_email: EMAIL});
ok('TP không mời được nhân viên', !!r.error, r.error?.message);
r = await hr.rpc('invite_employee', {p_code: 'NV-9999', p_email: 'x@example.com'});
ok('Không mời được mã chưa có hồ sơ lưu kho (180B)', !!r.error, r.error?.message);
r = await hr.rpc('invite_employee', {p_code: 'NV-0041', p_email: 'nv0041@example.com'});
ok('Không mời được người đã nghỉ việc', !!r.error, r.error?.message);
r = await hr.rpc('invite_employee', {p_code: 'NV-0039', p_email: EMAIL});
ok('HR mời NV-0039', !r.error, r.error?.message || r.data);
r = await hr.rpc('invite_employee', {p_code: 'NV-0039', p_email: 'khac@example.com'});
ok('Không mời trùng nhân viên', !!r.error, r.error?.message);

// Nhân viên tạo mật khẩu rồi đăng nhập
const nv = anon();
r = await nv.auth.signUp({email: EMAIL, password: PASS});
ok('Nhân viên tạo mật khẩu lần đầu', !r.error && !!r.data.session, r.error?.message);

r = await nv.from('accounts').select('email, role');
ok('Nhân viên chỉ đọc được tài khoản của mình', !r.error && r.data.length === 1 && r.data[0].role === 'nv', JSON.stringify(r.data));
r = await nv.from('records_v').select('id');
ok('Nhân viên không đọc trực tiếp bảng hồ sơ', !r.error && r.data.length === 0, r.data?.length);
r = await nv.from('records_secret').select('id');
ok('Nhân viên không đọc bảng ô mật', !r.error && r.data.length === 0);
r = await nv.from('audit').select('id');
ok('Nhân viên không đọc nhật ký', !r.error && r.data.length === 0);

r = await nv.rpc('my_profile');
const prof = r.data;
ok('my_profile trả hồ sơ của chính mình', !r.error && prof.code === 'NV-0039' && prof.records.length > 0 && prof.records.every(k => k.fields.code === 'NV-0039'), r.error?.message);
ok('my_profile không có góp ý, nhật ký, file, bản đọc chữ (184A, 182A)', prof && prof.records.every(k => !('comments' in k) && !('log' in k) && !('files' in k) && !('doc' in k)));
ok('my_profile có ô mật của chính mình (183A)', prof && prof.records.some(k => k.fields.account || k.fields.salary));
r = await tp.rpc('my_profile');
ok('Người không phải nhân viên không gọi được my_profile', !!r.error, r.error?.message);

// Gửi file cập nhật vào kho chờ xử lý
const pdf = new Blob(['%PDF-1.4 thu'], {type: 'application/pdf'});
r = await nv.storage.from('ban-cho').upload('NV-0039/b1/1.pdf', pdf, {contentType: 'application/pdf'});
ok('Nhân viên tải file vào thư mục của mình', !r.error, r.error?.message);
r = await nv.storage.from('ban-cho').upload('NV-0012/b1/1.pdf', pdf, {contentType: 'application/pdf'});
ok('Nhân viên không tải được vào thư mục người khác', !!r.error);
r = await nv.storage.from('ban-luu').upload('HS-0010/x.jpg', pdf, {contentType: 'image/jpeg'});
ok('Nhân viên không tải được vào kho chính', !!r.error);
r = await nv.storage.from('ban-cho').createSignedUrl('NV-0039/b1/1.pdf', 60);
ok('Nhân viên không mở lại được file đã gửi (182A)', !!r.error);
r = await nv.from('submissions').insert({code: 'NV-0039', type: 'degree', file_name: 'bang.pdf', path: 'NV-0039/b1/1.pdf', size: 12, batch: 'b1'}).select('id');
ok('Nhân viên ghi được mục gửi cập nhật', !r.error, r.error?.message);
const subId = r.data?.[0]?.id;
r = await nv.from('submissions').insert({code: 'NV-0012', type: 'degree', file_name: 'x.pdf', path: 'NV-0012/b1/1.pdf', batch: 'b1'});
ok('Nhân viên không gửi thay người khác', !!r.error);
r = await nv.from('submissions').insert({code: 'NV-0039', type: 'labor', file_name: 'hd.pdf', path: 'NV-0039/b1/2.pdf', batch: 'b1'});
ok('Nhân viên không gửi được hợp đồng (189B)', !!r.error);
r = await nv.from('submissions').insert({code: 'NV-0039', type: 'cv', file_name: 'cv.pdf', path: 'NV-0039/b1/3.pdf', batch: 'b1', status: 'processing'});
ok('Nhân viên không tự đặt trạng thái', !!r.error);
r = await nv.from('submissions').update({status: 'cancelled'}).eq('id', subId).select('id');
ok('Nhân viên không sửa được mục đã gửi', !!r.error || r.data.length === 0);
const many = Array.from({length: 10}, (_, i) => ({code: 'NV-0039', type: 'cv', file_name: i + '.pdf', path: 'NV-0039/b2/' + i + '.pdf', batch: 'b2'}));
r = await nv.from('submissions').insert(many);
ok('Gửi được 10 file một lượt', !r.error, r.error?.message);
r = await nv.from('submissions').insert({code: 'NV-0039', type: 'cv', file_name: '11.pdf', path: 'NV-0039/b2/11.pdf', batch: 'b2'});
ok('Không gửi quá 10 file một lượt (193B)', !!r.error, r.error?.message);

// HR xử lý
r = await hr.from('submissions').select('id, status').eq('code', 'NV-0039');
ok('HR thấy mục nhân viên gửi', !r.error && r.data.length === 11);
r = await tp.from('submissions').select('id');
ok('TP không thấy mục nhân viên gửi', !r.error && r.data.length === 0);
r = await hr.storage.from('ban-cho').createSignedUrl('NV-0039/b1/1.pdf', 60);
ok('HR mở được file nhân viên gửi', !r.error, r.error?.message);
r = await tp.storage.from('ban-cho').createSignedUrl('NV-0039/b1/1.pdf', 60);
ok('TP không mở được file nhân viên gửi', !!r.error);
r = await hr.from('submissions').update({status: 'returned', note: 'Ảnh mờ, chụp lại', path: 'NV-0012/hack.pdf'}).eq('id', subId).select('status, note, path');
ok('HR trả lại kèm lý do, không đổi được đường dẫn file', !r.error && r.data[0].status === 'returned' && r.data[0].path === 'NV-0039/b1/1.pdf', JSON.stringify(r.data));
r = await nv.rpc('my_profile');
ok('Nhân viên thấy lý do trả lại, không thấy đường dẫn file', !r.error && r.data.submissions.some(x => x.status === 'returned' && x.note === 'Ảnh mờ, chụp lại' && !('path' in x)));

// Nhân viên tự cập nhật thông tin liên hệ (207A–211A)
const GOOD = {phone: '0912 345 678', email: 'nam.moi@example.com', addr: 'Số 5 ngõ 10 Láng Hạ, Hà Nội', sos_name: 'Phạm Văn Hùng', sos_rel: 'Chồng', sos_phone: '0959 799 601'};
const OLD = {phone: '0987 654 321', email: 'nam.ngo@example.com', addr: '', sos_name: 'Phạm Văn Hùng', sos_rel: 'Chồng', sos_phone: '0959 799 601'};
r = await nv.from('contact_edits').insert({code: 'NV-0012', data: GOOD, old: OLD});
ok('Nhân viên không sửa được thông tin người khác', !!r.error, r.error?.message);
r = await nv.from('contact_edits').insert({code: 'NV-0039', data: {...GOOD, account: '999999'}, old: OLD});
ok('Không tự sửa được số tài khoản (207A)', !!r.error && /account/.test(r.error.message), r.error?.message);
r = await nv.from('contact_edits').insert({code: 'NV-0039', data: {...GOOD, phone: '12345'}, old: OLD});
ok('Máy chủ chặn SĐT sai dạng (211A)', !!r.error && /điện thoại/.test(r.error.message), r.error?.message);
r = await nv.from('contact_edits').insert({code: 'NV-0039', data: {...GOOD, email: 'abc@'}, old: OLD});
ok('Máy chủ chặn email sai dạng (211A)', !!r.error && /Email/.test(r.error.message), r.error?.message);
r = await nv.from('contact_edits').insert({code: 'NV-0039', data: {...GOOD, sos_phone: ''}, old: OLD});
ok('Có người liên hệ khẩn cấp thì phải có SĐT khẩn cấp (211A)', !!r.error && /khẩn cấp/.test(r.error.message), r.error?.message);
r = await nv.from('contact_edits').insert({code: 'NV-0039', data: OLD, old: OLD});
ok('Không lưu khi không có thay đổi', !!r.error && /thay đổi/.test(r.error.message), r.error?.message);
r = await hr.from('contact_edits').insert({code: 'NV-0039', data: GOOD, old: OLD});
ok('HR không ghi thay nhân viên', !!r.error, r.error?.message);
r = await nv.from('contact_edits').insert({code: 'NV-0039', data: GOOD, old: OLD, email: 'gia@example.com'}).select('id, email, data');
const editId = r.data?.[0]?.id;
ok('Nhân viên tự sửa được, email người sửa do máy chủ ghi', !r.error && r.data[0].email === EMAIL && r.data[0].data.phone === GOOD.phone, r.error?.message || JSON.stringify(r.data));
r = await nv.from('contact_edits').update({data: {...GOOD, phone: '0900000000'}}).eq('id', editId).select('id');
ok('Không sửa được dòng đã ghi', !r.error && r.data.length === 0);
r = await nv.from('contact_edits').delete().eq('id', editId).select('id');
ok('Không xóa được dòng đã ghi', !r.error && r.data.length === 0);
r = await hr.from('contact_edits').select('id').eq('code', 'NV-0039');
ok('HR đọc được lần tự sửa (208A)', !r.error && r.data.length === 1);
r = await (await as('giamdoc@example.com')).from('contact_edits').select('id').eq('code', 'NV-0039');
ok('Giám đốc đọc được (210A)', !r.error && r.data.length === 1);
r = await tp.from('contact_edits').select('id').eq('code', 'NV-0039');
ok('Trưởng phòng cùng phòng đọc được (210A)', !r.error && r.data.length === 1);
r = await (await as('tp.ketoan@example.com')).from('contact_edits').select('id');
ok('Trưởng phòng khác phòng không đọc được', !r.error && r.data.length === 0);
r = await ad.from('audit').select('text').ilike('text', '%NV-0039 tự cập nhật%');
ok('Nhật ký ghi ô đã đổi', !r.error && r.data.length === 1 && /Số điện thoại, Email, Chỗ ở hiện tại/.test(r.data[0].text), JSON.stringify(r.data));

// Admin khóa thì mất quyền
r = await ad.from('accounts').update({active: false}).eq('email', EMAIL).select('active');
ok('Admin khóa được tài khoản nhân viên', !r.error && r.data[0]?.active === false, r.error?.message);
r = await nv.rpc('my_profile');
ok('Tài khoản bị khóa thì không xem được hồ sơ', !!r.error);
r = await nv.from('contact_edits').insert({code: 'NV-0039', data: {...GOOD, phone: '0911 222 333'}, old: GOOD});
ok('Tài khoản bị khóa thì không tự sửa được', !!r.error);
await ad.from('accounts').update({active: true}).eq('email', EMAIL);

console.log(`\n${pass} ok, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
