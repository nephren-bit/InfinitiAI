// Test trang nhân viên trên Chrome thật (179A–195A). Chạy sau db reset + upload-seed-files, khi web đang chạy.
// node tests/e2e-nv.mjs [http://127.0.0.1:5500/app/]
import path from 'node:path';
import {launch, sleep} from '../tools/cdp.mjs';
import {PUBLIC, CONFIG, as} from '../tools/supa.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:5500/app/';
const SAMPLE = path.join(PUBLIC, 'app', 'du-lieu-mau', 'sach');
const EMAIL = 'nv0012@example.com', PASS = 'NhanVien@2026';
const c = await launch();
let pass = 0, fail = 0;
const T0 = Date.now();
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4), cond ? 'ok  ' : 'FAIL', name, extra); };
const wait = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await c.ev(expr).catch(() => false)) return true; await sleep(200); } return false; };
const text = q => c.ev(`(document.querySelector(${JSON.stringify(q)})||{}).innerText||''`);
const click = async q => { await c.ev(`document.querySelector(${JSON.stringify(q)}).click()`); await sleep(400); };
const go = async u => { await c.go(BASE + u); await sleep(600); };

async function login(email, password = CONFIG.password, first = false) {
  await c.go(BASE + 'dang-nhap.html');
  await c.ev('Backend.db.auth.signOut().then(() => 1)');
  await c.go(BASE + 'dang-nhap.html');
  if (first) await click('#activate');
  await c.ev(`(() => { document.querySelector('#email').value = ${JSON.stringify(email)}; document.querySelector('#password').value = ${JSON.stringify(password)}; document.querySelector('#loginForm').requestSubmit(); return 1 })()`);
  return wait("!/dang-nhap/.test(location.pathname) && document.readyState === 'complete' && !/Đang tải/.test(document.body.innerText)", 20000);
}

try {
  await c.size(420, 900);

  // HR mời từ hồ sơ cá nhân (179A)
  ok('HR đăng nhập', await login('hr@example.com'));
  await go('ho-so-nhan-vien.html?code=NV-0012');
  await wait("!!document.querySelector('#inviteEmail')");
  await c.ev(`(() => { document.querySelector('#inviteEmail').value = ${JSON.stringify(EMAIL)}; return 1 })()`);
  await click('#inviteBtn');
  ok('HR mời nhân viên từ hồ sơ cá nhân', await wait("/Đã mời/.test((document.querySelector('#portalBox')||{}).innerText||'')"), await text('#portalBox'));

  // Nhân viên tạo mật khẩu lần đầu, vào trang cá nhân
  ok('Nhân viên tạo mật khẩu lần đầu và vào trang cá nhân', await login(EMAIL, PASS, true) && /nhan-vien/.test(await c.ev('location.pathname')));
  await wait("!!document.querySelector('#nvName')");
  ok('Trang nhân viên hiện đúng người', /Nguyễn Văn A/.test(await text('#nvName')) && /NV-0012/.test(await text('#main')));
  ok('Trang nhân viên báo đủ giấy tờ bắt buộc', /Đủ giấy tờ/.test(await text('#nvMissing')), await text('#nvMissing'));
  ok('Nhân viên thấy ô mật của chính mình (183A)', /\d{8,}/.test(await text('#nvInfo')) && /đồng\/tháng/.test(await text('#nvInfo')));
  ok('Nhân viên thấy kỹ năng của mình (185A)', (await c.ev("document.querySelectorAll('#nvSkills .skill-chip').length")) > 0);
  ok('Trang nhân viên không có ảnh giấy tờ (182A)', await c.ev("!document.querySelector('#main img')"));
  await go('kho-hop-dong.html');
  ok('Nhân viên mở màn nội bộ thì về trang cá nhân', await wait("/nhan-vien/.test(location.pathname)"));

  // Gửi 2 file cập nhật
  await wait("!!document.querySelector('#nvFiles')");
  await c.ev("(() => { $('#nvType').val('degree').trigger('change'); return 1 })()");
  await c.file('#nvFiles', [path.join(SAMPLE, 'NV-0031-degree.pdf')]);
  await c.ev("(() => { $('#nvFiles').trigger('change'); return 1 })()");
  await sleep(300);
  await click('#nvSend');
  ok('Nhân viên gửi bằng cấp mới', await wait("/Đã nộp/.test((document.querySelector('#nvSent')||{}).innerText||'')", 20000), await text('#nvSent'));
  await c.ev("(() => { $('#nvType').val('cv').trigger('change'); return 1 })()");
  await c.file('#nvFiles', [path.join(SAMPLE, 'NV-0031-cv.pdf')]);
  await c.ev("(() => { $('#nvFiles').trigger('change'); return 1 })()");
  await sleep(300);
  await click('#nvSend');
  ok('Nhân viên gửi thêm CV', await wait("document.querySelectorAll('#nvSent .badge').length === 2", 20000));

  // HR nạp bằng cấp vào lượt đọc, tạo hồ sơ; trả lại CV kèm lý do
  await c.size(1366, 900);
  ok('HR đăng nhập lại', await login('hr@example.com'));
  await go('hop-dong.html');
  ok('HR thấy hộp nhân viên gửi cập nhật', await wait("document.querySelectorAll('#subInbox [data-subret]').length === 2"), await text('#subInbox'));
  const ids = await c.ev("[...document.querySelectorAll('#subInbox [data-subret]')].map(b => ({id: b.dataset.subret, t: b.parentElement.innerText}))");
  const cvSub = ids.find(x => /Sơ yếu/.test(x.t)), degSub = ids.find(x => /Bằng cấp/.test(x.t));
  await c.ev(`document.querySelector('[data-subret="${cvSub.id}"]').click()`);
  await sleep(600);
  // 218A-221A: lý do chọn sẵn; chưa chọn thì không trả được; "Lý do khác" mới hiện ô gõ chữ.
  ok('HR thấy danh sách lý do mẫu khi trả lại (219A)', await c.ev("[...document.querySelectorAll('#subNote option')].some(o => o.text === 'Ảnh mờ, không đọc được') && [...document.querySelectorAll('#subNote option')].pop().text === 'Lý do khác…'"));
  await click('#subReturnOk'); await sleep(400);
  ok('Chưa chọn lý do thì không trả lại được', await c.ev("document.querySelectorAll('#subInbox [data-subret]').length === 2 && /Cần chọn lý do/.test(document.body.innerText)"));
  await c.ev("(() => { $('#subNote').val('__other').trigger('change'); return 1 })()");
  ok('Chọn "Lý do khác" thì hiện ô gõ chữ, ẩn ô ghi chú thêm', await c.ev("!document.querySelector('#subNoteOther').hidden && document.querySelector('#subNoteMore').hidden"));
  await click('#subReturnOk'); await sleep(400);
  ok('Lý do khác mà để trống thì không trả lại được', await c.ev("document.querySelectorAll('#subInbox [data-subret]').length === 2 && /Cần ghi lý do khác/.test(document.body.innerText)"));
  await c.ev("(() => { $('#subNote').val('Thiếu trang hoặc thiếu mặt sau').trigger('change'); document.querySelector('#subNoteMore').value = 'CV thiếu trang 2'; return 1 })()");
  ok('Chọn lý do mẫu thì có ô ghi chú thêm (221A)', await c.ev("document.querySelector('#subNoteOther').hidden && !document.querySelector('#subNoteMore').hidden"));
  await click('#subReturnOk');
  ok('HR trả lại CV kèm lý do', await wait("document.querySelectorAll('#subInbox [data-subret]').length === 1", 15000));
  await click('[data-subbatch]');
  ok('HR nạp file nhân viên gửi vào ô tải hồ sơ', await wait("document.querySelectorAll('#fileList li').length === 1", 30000), await text('#uploadCard'));
  await click('[data-act=read]');
  await wait("!!document.querySelector('[data-ftype]')", 180000);
  ok('Loại hồ sơ lấy theo loại nhân viên khai (bằng cấp)', (await c.ev("$('[data-ftype=0]').val()")) === 'degree');
  ok('Mã nhân viên của lượt là NV-0012', /NV-0012/.test(await text('#batchInfo')), await text('#batchInfo'));
  await click('[data-act=send]');
  ok('HR tải lên, sang màn rà soát', await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('#cf-code')", 30000));
  const rid = await c.ev("new URLSearchParams(location.search).get('id')");
  const hr = await as('hr@example.com');
  const sub = (await hr.from('submissions').select('status, record_id').eq('id', degSub.id).single()).data;
  ok('Mục nhân viên gửi nối với hồ sơ mới', sub.status === 'processing' && sub.record_id === rid, JSON.stringify(sub));
  // File mẫu ghi tên người khác (Trần Minh Khôi): hồ sơ cập nhật phải mang tên trong hồ sơ của NV-0012, gửi duyệt không bị báo trùng mã.
  const recName = await c.ev(`(() => { const s = Store.load(); return Contracts.find(s, '${rid}').fields.name; })()`);
  ok('Hồ sơ cập nhật lấy họ tên theo hồ sơ nhân viên, không theo chữ đọc được', recName === 'Nguyễn Văn A', recName);
  await c.ev("document.querySelectorAll('[data-check]').forEach(e => e.checked = true)");
  await click('[data-act=submit]');
  await sleep(1500);
  const st = await c.ev(`(() => { const s = Store.load(); return Contracts.find(s, '${rid}').status; })()`);
  ok('Gửi duyệt hồ sơ cập nhật không bị báo "mã đang thuộc về người khác"', st === 'tp', st + ' · ' + await text('#notice'));

  // Nhân viên thấy trạng thái rút gọn và lý do trả lại
  await c.size(420, 900);
  ok('Nhân viên đăng nhập lại', await login(EMAIL, PASS));
  await wait("!!document.querySelector('#nvSent')");
  const sent = await text('#nvSent');
  ok('Nhân viên thấy bằng cấp "Đang duyệt" sau khi HR gửi duyệt (186A)', /Đang duyệt/.test(sent), sent);
  ok('Nhân viên thấy CV "Cần bổ sung" kèm lý do (187A)', /Cần bổ sung/.test(sent) && /Thiếu trang hoặc thiếu mặt sau – CV thiếu trang 2/.test(sent), sent);
  ok('Chuông báo có mục mới (194A)', (await c.ev("+((document.querySelector('#bellCount')||{}).innerText||0)")) >= 1);
  ok('Nhân viên không thấy góp ý nội bộ, đường dẫn file', !/HS-\d{4}\/|goc\.|luu\.jpg/.test(await text('#main')));

  // Nộp lại CV sau khi bị trả: mục cũ thành "Đã nộp lại", tắt cảnh báo.
  await c.ev("(() => { $('#nvType').val('cv').trigger('change'); return 1 })()");
  await c.file('#nvFiles', [path.join(SAMPLE, 'NV-0031-cv.pdf')]);
  await c.ev("(() => { $('#nvFiles').trigger('change'); return 1 })()");
  await sleep(300);
  await click('#nvSend');
  await wait("document.querySelectorAll('#nvSent .badge').length === 3", 20000);
  const sent2 = await text('#nvSent');
  ok('Nộp lại sau khi bị trả thì mục cũ thành "Đã nộp lại", không còn cảnh báo', /Đã nộp lại/.test(sent2) && !/Cần bổ sung/.test(sent2) && !(await c.ev("!!document.querySelector('#nvRedo')")), sent2.replace(/\s+/g, ' '));

  // Nhân viên tự sửa thông tin liên hệ (207A–211A)
  const setSe = (k, v) => c.ev(`(() => { $('#se-${k}').val(${JSON.stringify(v)}).trigger('input'); return 1 })()`);
  await click('#nvEdit');
  ok('Nhân viên mở form sửa thông tin liên hệ, chỉ 6 ô', (await c.ev("document.querySelectorAll('#nvEditForm [data-se]').length")) === 6);
  await setSe('phone', '12345');
  await c.ev("document.querySelector('#nvEditForm').requestSubmit()"); await sleep(400);
  ok('Báo lỗi SĐT sai dạng ngay trên form (211A)', /Số điện thoại không đúng dạng/.test(await text('#nvEditError')));
  await setSe('phone', '0912 345 678');
  await setSe('addr', 'Số 5 ngõ 10 Láng Hạ, Hà Nội');
  await setSe('sos_name', 'Trần Thị Bình');
  await setSe('sos_phone', '');
  await c.ev("document.querySelector('#nvEditForm').requestSubmit()"); await sleep(400);
  ok('Có người liên hệ khẩn cấp thì bắt nhập SĐT khẩn cấp (211A)', /SĐT khẩn cấp/.test(await text('#nvEditError')));
  await setSe('sos_phone', '0909 111 222');
  await setSe('sos_rel', 'Mẹ');
  await c.ev("document.querySelector('#nvEditForm').requestSubmit()");
  ok('Lưu xong có hiệu lực ngay trên trang nhân viên (208A)', await wait("!document.querySelector('#nvEditForm') && /0912 345 678/.test(document.querySelector('#nvInfo').innerText)"), await text('#nvInfo'));
  ok('Trang nhân viên ghi đã tự cập nhật', /tự cập nhật/.test(await text('#nvSelfAt')));
  ok('Ô ngoài danh sách vẫn giữ theo hồ sơ (ngân hàng)', /\d{8,}/.test(await text('#nvInfo')));

  // HR được báo và thấy giá trị mới, lịch sử
  await c.size(1366, 900);
  ok('HR đăng nhập lại lần 3', await login('hr@example.com'));
  ok('HR có việc "Nhân viên tự cập nhật thông tin" (208A)', /Nhân viên tự cập nhật thông tin[\s\S]*NV-0012/.test(await c.ev("document.querySelector('#taskList').innerText")));
  await go('ho-so-nhan-vien.html?code=NV-0012');
  await wait("!!document.querySelector('[data-info=phone]')");
  ok('HR thấy SĐT mới, ghi nguồn nhân viên tự cập nhật (209A)', /0912 345 678/.test(await text('[data-info=phone]')) && !!(await c.ev("document.querySelector('[data-self-edit]')")));
  ok('HR thấy chỗ ở và liên hệ khẩn cấp mới', /Láng Hạ/.test(await text('[data-info=addr]')) && /Trần Thị Bình/.test(await text('[data-info=sos_name]')));
  ok('HR thấy lịch sử tự sửa, giá trị cũ và mới', /Số điện thoại[\s\S]*→ 0912 345 678/.test(await text('#selfEdits')));
  await go('tong-quan.html');
  await wait("/Việc cần làm/.test((document.querySelector('#taskList')||{}).innerText||'')");
  ok('Mở hồ sơ rồi thì thôi báo', !/Nhân viên tự cập nhật thông tin/.test(await c.ev("document.querySelector('#taskList').innerText")));
  // Giấy khám sức khỏe (212A–215A)
  // Chuông chỉ hiện 6 việc đầu; xem danh sách việc đầy đủ.
  const tl = (await c.ev("Store.tasks(Store.load()).map(t => t.kind + ' ' + t.text).join(' | ')"));
  ok('HR có việc nhắc giấy khám sức khỏe hết hạn / sắp hết hạn (215A)', /Giấy khám sức khỏe (đã|sắp) hết hạn/.test(tl), tl.replace(/\s+/g, ' ').slice(0, 200));
  await go('ho-so-nhan-vien.html?code=NV-0012');
  await wait("!!document.querySelector('[data-info=health]')");
  ok('Hồ sơ cá nhân có dòng Sức khỏe: kết luận hoặc thời hạn', /hạn đến|Chưa có giấy khám|kết luận/i.test(await text('[data-info=health]')), await text('[data-info=health]'));
  const hid = await c.ev("(() => { const s = Store.load(); const k = s.contracts.filter(x => x.status === 'stored' && x.fields.type === 'health' && x.fields.code === 'NV-0012' && x.files)[0]; return k ? k.id + '|' + k.fields.dept : ''; })()");
  ok('HR mở được ảnh giấy khám', !!hid && (await go('chi-tiet-hop-dong.html?id=' + hid.split('|')[0] + '&from=kho'), await wait("!!document.querySelector('#docImg img')", 20000)));
  const tpMail = {CNTT: 'tp.cntt@example.com', 'Kinh doanh': 'tp.kinhdoanh@example.com', 'Kế toán': 'tp.ketoan@example.com', 'Hành chính-HR': 'tp.hanhchinh@example.com'}[hid.split('|')[1]];
  ok('Trưởng phòng đăng nhập', await login(tpMail));
  await go('chi-tiet-hop-dong.html?id=' + hid.split('|')[0] + '&from=kho');
  ok('Trưởng phòng không xem được ảnh giấy khám, chỉ thấy form (212A)', await wait("!!document.querySelector('#fileLocked') && !document.querySelector('#docImg img')", 20000), await text('#main').then(t => t.slice(0, 120)));
} catch (e) {
  fail++;
  console.log('LỖI', e.message);
} finally {
  if (c.errors.length) console.log('Lỗi trên trang:', c.errors.filter(e => !/grant_type=password/.test(e)));
  await c.close();
  console.log(`\n${pass} ok, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
}
