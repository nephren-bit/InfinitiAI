// Test end-to-end trên Chrome thật với Supabase. Chạy sau db reset + upload-seed-files, khi web đang chạy.
// node tests/e2e.mjs [http://127.0.0.1:5500/app/] [thư mục lưu ảnh chụp]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {launch, sleep} from '../tools/cdp.mjs';
import {PUBLIC, CONFIG} from '../tools/supa.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:5500/app/';
const SHOTS = process.argv[3];
const SAMPLE = path.join(PUBLIC, 'app', 'du-lieu-mau');
const answers = JSON.parse(fs.readFileSync(path.join(SAMPLE, 'dap-an.json'), 'utf8'));
const c = await launch();
let pass = 0, fail = 0;
const T0 = Date.now();
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4), cond ? 'ok  ' : 'FAIL', name, extra); };
const wait = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await c.ev(expr).catch(() => false)) return true; await sleep(200); } return false; };
const go = async u => { await c.go(BASE + u); await wait("!!document.querySelector('#main') && !!document.querySelector('#sideItems li')", 15000); await sleep(400); };
const text = q => c.ev(`(document.querySelector(${JSON.stringify(q)})||{}).innerText||''`);
const click = async q => { await c.ev(`document.querySelector(${JSON.stringify(q)}).click()`); await sleep(400); };
const state = e => c.ev(`(() => { const s = Store.load(); return ${e} })()`);
const shot = async name => { if (SHOTS) { fs.mkdirSync(SHOTS, {recursive: true}); fs.writeFileSync(path.join(SHOTS, name + '.png'), await c.shot()); } };

async function login(email) {
  await c.go(BASE + 'dang-nhap.html');
  await c.ev('Backend.db.auth.signOut().then(() => 1)');
  await c.go(BASE + 'dang-nhap.html');
  await c.ev(`(() => { document.querySelector('#email').value = ${JSON.stringify(email)}; document.querySelector('#password').value = ${JSON.stringify(CONFIG.password)}; document.querySelector('#loginForm').requestSubmit(); return 1 })()`);
  return wait("!/dang-nhap/.test(location.pathname) && !!document.querySelector('#sideItems li')", 15000);
}

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

try {
  await c.size(1366, 900);

  // Đăng nhập
  await c.go(BASE + 'dang-nhap.html');
  await c.ev(`(() => { document.querySelector('#email').value = 'hr@example.com'; document.querySelector('#password').value = 'sai-mat-khau'; document.querySelector('#loginForm').requestSubmit(); return 1 })()`);
  ok('Sai mật khẩu bị từ chối', await wait("!document.querySelector('#error').hidden && /Sai email/.test(document.querySelector('#error').innerText)"));
  await c.go(BASE + 'tong-quan.html');
  ok('Chưa đăng nhập thì về trang đăng nhập', await wait("/dang-nhap/.test(location.pathname)"));
  ok('HR đăng nhập', await login('hr@example.com'));
  ok('Topbar hiện tên thật', /Nguyễn Thanh Hà/.test(await text('#roleName')));
  ok('Menu có Kỹ năng', /Kỹ năng/.test(await text('#sideItems')));
  await shot('01-tong-quan-hr');

  // Xem file đã lưu
  await go('chi-tiet-hop-dong.html?id=HS-0014&from=kho');
  ok('HR xem bản lưu (ảnh tải được)', await wait("(document.querySelector('#docImg img')||{}).naturalWidth > 500", 15000));
  ok('Có chữ chìm tên người xem', /Nguyễn Thanh Hà/.test(await c.ev("document.querySelector('.doc-mark').innerText")));
  ok('HR xem bản lưu, có nút tải về', await c.ev("!!document.querySelector('[data-doc=luu]') && !!document.querySelector('#downloadDoc')"));
  await shot('02-xem-ban-luu');

  // Tải file mẫu: hợp đồng lao động bản sạch
  async function upload(file, type, dept, label) {
    await go('hop-dong.html');
    await c.file('#contractFile', [path.join(SAMPLE, file)]);
    await c.ev(`(() => { $('#contractFile').trigger('change'); $('#cDept').val('${dept}').trigger('change'); return 1 })()`);
    const t = Date.now();
    await click('[data-act=read]');
    const done = await wait("!!document.querySelector('#copyTitle')", 180000);
    ok(`${label}: đọc xong`, done, ((Date.now() - t) / 1000).toFixed(0) + ' giây');
    // 150A: loại hồ sơ tự nhận từ tiêu đề file.
    if (done) ok(`${label}: tự nhận đúng loại`, (await c.ev("$('[data-ftype=0]').val()")) === type, await c.ev("$('[data-ftype=0]').val()"));
    if (done) await c.ev(`(() => { $('[data-ftype=0]').val('${type}').trigger('change'); return 1 })()`);
    return done;
  }
  function compare(label, f, ans) {
    const keys = Object.keys(ans.fields).filter(k => k !== 'type' && ans.fields[k] && (ans.fields.type === 'cv' || !['dob', 'phone', 'email'].includes(k)));
    const wrong = keys.filter(k => !same(f[k], ans.fields[k]));
    ok(`${label}: ${keys.length - wrong.length}/${keys.length} trường đúng`, wrong.length <= Math.max(1, Math.floor(keys.length / 7)), wrong.map(k => `${k}: "${f[k]}" ≠ "${ans.fields[k]}"`).join('; '));
    return wrong;
  }

  const labor = answers.find(a => a.file === 'NV-0031-labor.pdf');
  if (await upload('sach/NV-0031-labor.pdf', 'labor', 'CNTT', 'HĐLĐ bản sạch')) {
    await shot('03-xem-truoc');
    ok('Không che nội dung: một ảnh xem trước, không còn ô xác nhận che', await c.ev("document.querySelectorAll('.ocr-stage img').length === 1 && !document.querySelector('#maskOk')"));
    ok('Bản lưu cho HR, Trưởng phòng, Giám đốc', /Bản lưu/.test(await text('#copyTitle')));
    await click('[data-act=send]');
    ok('Tải lên xong, sang màn rà soát', await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('#cf-no')", 30000));
    const id = await c.ev("new URLSearchParams(location.search).get('id')");
    const k = await state(`Contracts.find(s, '${id}')`);
    ok('Hồ sơ mới ở bước rà soát, có file gốc và bản lưu', k && k.status === 'review' && k.files && k.files.goc && k.files.luu && !k.files.cccd, id);
    compare('HĐLĐ bản sạch', k.fields, labor);
    await wait("(document.querySelector('#docImg img')||{}).naturalWidth > 500", 15000);
    await shot('04-ra-soat');

    // Gửi duyệt: CNTT → Trưởng phòng CNTT
    await c.ev("document.querySelectorAll('[data-check]').forEach(e => e.checked = true)");
    await click('[data-act=submit]');
    await sleep(1500);
    ok('HR xác nhận, chuyển Trưởng phòng', (await state(`Contracts.find(s, '${id}').status`)) === 'tp', await text('#notice'));

    ok('TP CNTT đăng nhập', await login('tp.cntt@example.com'));
    await go('chi-tiet-hop-dong.html?id=' + id);
    ok('TP xem bản lưu, không có nút tải về', await c.ev("!!document.querySelector('[data-doc=luu]') && !document.querySelector('#downloadDoc')"));
    ok('TP xem được bản lưu', await wait("(document.querySelector('#docImg img')||{}).naturalWidth > 500", 15000));
    await shot('05-tp-xac-nhan');
    // 218A, 220A: lý do trả lại HR chọn sẵn; chưa chọn thì không trả được; đã chọn lý do thì không bấm xác nhận được.
    ok('TP thấy danh sách lý do trả lại mẫu (220A)', await c.ev("[...document.querySelectorAll('#returnReason option')].some(o => o.text === 'Thông tin AI đọc sai, chưa sửa') && [...document.querySelectorAll('#returnReason option')].pop().text === 'Lý do khác…'"));
    await click('[data-act=returnBack]'); await sleep(800);
    ok('TP chưa chọn lý do thì không trả lại được', (await state(`Contracts.find(s, '${id}').status`)) === 'tp' && /Cần chọn lý do/.test(await text('body')));
    await c.ev("(() => { $('#returnReason').val('Bản scan không rõ').trigger('change'); return 1 })()");
    await click('[data-act=approve]'); await sleep(800);
    ok('TP đã chọn lý do trả lại thì không bấm xác nhận được', (await state(`Contracts.find(s, '${id}').status`)) === 'tp');
    await c.ev("(() => { $('#returnReason').val('').trigger('change'); return 1 })()");
    await click('[data-act=approve]');
    await sleep(1500);
    ok('TP xác nhận, chuyển Giám đốc', (await state(`Contracts.find(s, '${id}').status`)) === 'gd');

    ok('GĐ đăng nhập', await login('giamdoc@example.com'));
    await go('chi-tiet-hop-dong.html?id=' + id);
    await click('[data-act=approve]');
    await sleep(1500);
    ok('GĐ đồng ý, đã lưu kho', (await state(`Contracts.find(s, '${id}').status`)) === 'stored');
  }

  // CV bản scan: đọc chữ, gợi ý kỹ năng
  ok('HR đăng nhập lại', await login('hr@example.com'));
  const cv = answers.find(a => a.file === 'NV-0032-cv.pdf');
  if (await upload('scan/NV-0032-cv.pdf', 'cv', 'Kinh doanh', 'CV bản scan')) {
    await click('[data-act=send]');
    await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('#cf-no')", 30000);
    const id = await c.ev("new URLSearchParams(location.search).get('id')");
    const k = await state(`Contracts.find(s, '${id}')`);
    compare('CV bản scan', k.fields, cv);
    const hit = cv.skills.filter(n => (k.skills || []).includes(n));
    ok('CV scan: gợi ý kỹ năng', hit.length >= cv.skills.length - 1, `${hit.length}/${cv.skills.length}: ${(k.skills || []).join(', ')}`);
    ok('Có mục kỹ năng để tick', await c.ev("document.querySelectorAll('[data-skill]').length > 0"));
    // Thêm kỹ năng viết sai: hệ thống hỏi lại
    await c.ev("$('#skillInput').val('Exel'); 1");
    await click('#skillAdd');
    ok('Gõ "Exel" thì hỏi có phải Excel', /Có phải/.test(await text('#skillGuess')) && /Excel/.test(await text('#skillGuess')));
    await shot('06-ky-nang');
  }

  // Bản sao CCCD (101B, 102B, 104A): ảnh chỉ HR và Giám đốc xem, HR xác nhận là lưu kho.
  const card = answers.find(a => a.file === 'NV-0031-idcard.pdf');
  if (await upload('sach/NV-0031-idcard.pdf', 'idcard', 'CNTT', 'Bản sao CCCD')) {
    ok('Bản sao CCCD: báo chỉ HR và Giám đốc xem', /chỉ HR và Giám đốc/.test(await text('#copyTitle')));
    await click('[data-act=send]');
    ok('Bản sao CCCD: sang màn rà soát', await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('#cf-code')", 30000));
    const id = await c.ev("new URLSearchParams(location.search).get('id')");
    const k = await state(`Contracts.find(s, '${id}')`);
    ok('Bản sao CCCD: ảnh ở kho riêng', k.files && k.files.cccd && !k.files.luu, JSON.stringify(k.files));
    compare('Bản sao CCCD', k.fields, card);
    ok('Bản sao CCCD: không có ô số văn bản, chức danh', await c.ev("document.querySelector('[data-row=no]').hidden && document.querySelector('[data-row=title]').hidden"));
    ok('Bản sao CCCD: báo lưu kho luôn', /lưu kho luôn/.test(await text('#routeInfo')));
    await c.ev("document.querySelectorAll('[data-check]').forEach(e => e.checked = true)");
    await click('[data-act=submit]');
    await sleep(1500);
    ok('Bản sao CCCD: HR xác nhận là lưu kho', (await state(`Contracts.find(s, '${id}').status`)) === 'stored', await text('#notice'));
    await go('chi-tiet-hop-dong.html?id=' + id + '&from=kho');
    ok('HR xem ảnh bản sao CCCD', await wait("(document.querySelector('#docImg img')||{}).naturalWidth > 500", 15000));
    await shot('07-ban-sao-cccd');

    ok('TP CNTT đăng nhập lại', await login('tp.cntt@example.com'));
    await go('chi-tiet-hop-dong.html?id=' + id + '&from=kho');
    ok('TP thấy thông tin nhưng không thấy ảnh CCCD', (await c.ev("!!document.querySelector('#fileLocked') && !document.querySelector('#docImg')")) && /NV-0031/.test(await text('#main')));
    ok('GĐ đăng nhập lại', await login('giamdoc@example.com'));
    await go('chi-tiet-hop-dong.html?id=' + id + '&from=kho');
    ok('GĐ xem ảnh bản sao CCCD', await wait("(document.querySelector('#docImg img')||{}).naturalWidth > 500", 15000));
    ok('HR đăng nhập lần ba', await login('hr@example.com'));
  }

  // Phiếu thông tin nhân viên (105A–113A): ô mật chỉ HR, Giám đốc; liên hệ khẩn cấp cả Trưởng phòng.
  const form = answers.find(a => a.file === 'NV-0031-info.pdf');
  if (await upload('sach/NV-0031-info.pdf', 'info', 'CNTT', 'Phiếu thông tin')) {
    ok('Phiếu: báo chỉ HR và Giám đốc xem ảnh', /chỉ HR và Giám đốc/.test(await text('#copyTitle')));
    await click('[data-act=send]');
    ok('Phiếu: sang màn rà soát', await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('#cf-account')", 30000));
    const id = await c.ev("new URLSearchParams(location.search).get('id')");
    const k = await state(`Contracts.find(s, '${id}')`);
    ok('Phiếu: ảnh ở kho riêng', k.files && k.files.phieu && !k.files.luu, JSON.stringify(k.files));
    compare('Phiếu thông tin', k.fields, form);
    await c.ev("document.querySelectorAll('[data-check]').forEach(e => e.checked = true)");
    await click('[data-act=submit]');
    await sleep(1500);
    ok('Phiếu: HR xác nhận là lưu kho', (await state(`Contracts.find(s, '${id}').status`)) === 'stored', await text('#notice'));
    ok('Phiếu: máy chủ lưu ô mật riêng', await c.ev(`Backend.db.from('records_secret').select('data').eq('id', '${id}').single().then(r => !!(r.data && r.data.data.fields.account))`));

    ok('TP CNTT đăng nhập xem phiếu', await login('tp.cntt@example.com'));
    await go('chi-tiet-hop-dong.html?id=' + id + '&from=kho');
    ok('TP: không thấy ảnh phiếu', await c.ev("!!document.querySelector('#fileLocked')"));
    ok('TP: thấy liên hệ khẩn cấp, không thấy tài khoản', (await text('[data-value=sos_phone]')).length > 5 && /Ẩn với Trưởng phòng/.test(await text('[data-value=account]')));
    ok('TP: máy chủ không gửi số tài khoản', await state(`!('account' in Contracts.find(s, '${id}').fields)`));
    await go('ho-so-nhan-vien.html?code=NV-0012');
    ok('TP: hồ sơ cá nhân có liên hệ khẩn cấp, không có khung lương', /\d/.test(await text('#sosInfo')) && !(await c.ev("!!document.querySelector('#secretInfo')")));
    ok('HR đăng nhập lần bốn', await login('hr@example.com'));
    await go('ho-so-nhan-vien.html?code=NV-0012');
    ok('HR: hồ sơ cá nhân có mức lương và tài khoản', /đồng\/tháng/.test(await text('#secretInfo')) && /\d{8,}/.test(await text('#secretInfo')));
  }

  // Tải nhiều file một lúc (149A–155A): bộ hồ sơ của một nhân viên, tự nhận loại, dùng chung mã nhân viên.
  {
    await go('hop-dong.html');
    const batch = ['sach/NV-0033-cv.pdf', 'sach/NV-0033-degree.pdf', 'scan/NV-0033-idcard.pdf'];
    await c.file('#contractFile', batch.map(f => path.join(SAMPLE, f)));
    await c.ev("(() => { $('#contractFile').trigger('change'); $('#cDept').val('Kế toán').trigger('change'); return 1 })()");
    ok('Nhiều file: danh sách có 3 file', (await c.ev("document.querySelectorAll('#fileList li').length")) === 3);
    const t = Date.now();
    await click('[data-act=read]');
    const read = await wait("document.querySelectorAll('[data-ftype]').length === 3", 300000);
    ok('Nhiều file: đọc xong cả 3 file', read, ((Date.now() - t) / 1000).toFixed(0) + ' giây');
    const types = await c.ev("[...document.querySelectorAll('[data-ftype]')].map(e => e.value).join(',')");
    ok('Nhiều file: tự nhận đúng loại từng file', types === 'cv,degree,idcard', types);
    ok('Nhiều file: mã nhân viên chung NV-0033', /NV-0033/.test(await text('#batchInfo')), await text('#batchInfo'));
    await shot('06b-nhieu-file');
    await click('[data-act=send]');
    ok('Nhiều file: tải lên xong, có 3 hồ sơ để rà soát', await wait("document.querySelectorAll('[data-review]').length === 3", 90000), await text('#uploadCard'));
    const ids = await c.ev("[...document.querySelectorAll('[data-review]')].map(a => new URL(a.href).searchParams.get('id'))");
    const recs = await state(`${JSON.stringify(ids)}.map(id => Contracts.find(s, id))`);
    ok('Nhiều file: cả 3 hồ sơ ở bước rà soát, cùng mã NV-0033', recs.length === 3 && recs.every(k => k && k.status === 'review' && k.fields.code === 'NV-0033'), recs.map(k => k && k.id + ':' + k.fields.type + ':' + k.fields.code).join(' '));
    ok('Nhiều file: CCCD vào kho riêng', recs.some(k => k && k.fields.type === 'idcard' && k.files.cccd && !k.files.luu));

    // 153A: tải lại file đã có thì báo trùng số văn bản, không tải lên.
    await go('hop-dong.html');
    await c.file('#contractFile', [path.join(SAMPLE, 'sach/NV-0033-cv.pdf')]);
    await c.ev("(() => { $('#contractFile').trigger('change'); $('#cDept').val('Kế toán').trigger('change'); return 1 })()");
    await click('[data-act=read]');
    await wait("!!document.querySelector('[data-ftype]')", 180000);
    ok('Nhiều file: file trùng số văn bản bị báo lỗi, không cho tải', /đã có ở HS-/.test(await text('#uploadCard')) && await c.ev("document.querySelector('[data-act=send]').disabled"));
  }

  // Cấp mã nhân viên (156A–159B): CV không ghi mã, HR để trống ô mã.
  {
    const cvNoCode = async (name, no) => {
      const f = path.join(os.tmpdir(), `cv-khong-ma-${no}.png`);
      await c.setHtml(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>body{margin:0;background:#fff;font:22px 'Times New Roman',serif;padding:60px 80px;width:1100px}h1{text-align:center;font-size:30px}p{margin:0 0 14px}</style></head><body>
        <h1>SƠ YẾU LÝ LỊCH</h1><p style="text-align:center">Số: ${no}/2026/SYLL</p>
        <p>Họ và tên: ${name}</p><p>Ngày sinh: 14/07/1998</p><p>Điện thoại: 0936 214 587</p><p>Email: ungvien${no}@example.com</p>
        <p>Phòng ban: Kinh doanh</p><p>Chức danh: Nhân viên kinh doanh</p><p>Ngày lập: 28/11/2026</p></body></html>`);
      fs.writeFileSync(f, await c.shot());
      return f;
    };
    const readOne = async file => {
      await go('hop-dong.html');
      await c.file('#contractFile', [file]);
      await c.ev("(() => { $('#contractFile').trigger('change'); $('#cDept').val('Kinh doanh').trigger('change'); return 1 })()");
      await click('[data-act=read]');
      return wait("!!document.querySelector('[data-ftype]')", 180000);
    };
    const used = await state("s.contracts.map(k => k.fields.code).concat(s.accounts.map(u => u.code)).map(c => Number((/^NV-(\\d+)$/.exec(c || '') || [])[1]) || 0)");
    const files = {chau: await cvNoCode('Hoàng Minh Châu', 901), nam: await cvNoCode('Ngô Hải Nam', 902), a: await cvNoCode('Nguyễn Văn A', 903)};

    await readOne(files.chau);
    ok('Cấp mã: người mới thì chọn sẵn "Nhân viên mới", bảng ghi Mã mới', (await c.ev("$('#batchWho').val()")) === 'new' && /Mã mới/.test(await text('#uploadCard')));
    await click('[data-act=send]');
    ok('Cấp mã: tải lên xong, sang màn rà soát', await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('#cf-code')", 30000));
    const nid = await c.ev("new URLSearchParams(location.search).get('id')");
    const nk = await state(`Contracts.find(s, '${nid}')`);
    ok('Cấp mã: máy chủ cấp mã mới lớn hơn mọi mã đang có, ô mã tô vàng', nk && /^NV-\d{4,}$/.test(nk.fields.code) && Number(nk.fields.code.slice(3)) > Math.max(...used) && /tự cấp/.test(nk.flags.code || ''), nk && nk.fields.code + ' · ' + nk.flags.code);

    await readOne(files.nam);
    ok('Cấp mã: trùng họ tên đúng một người thì gợi ý mã người đó (NV-0039)', (await c.ev("$('#batchWho').val()")) === 'NV-0039' && /NV-0039/.test(await text('#uploadCard tbody')));

    await readOne(files.a);
    const opts = await c.ev("[...document.querySelectorAll('#batchWho option')].map(o => o.value).join(',')");
    ok('Cấp mã: trùng họ tên nhiều người thì HR phải chọn', (await c.ev("$('#batchWho').val()")) === '' && /NV-0012/.test(opts) && /NV-0013/.test(opts), opts);
    await click('[data-act=send]');
    await sleep(600);
    ok('Cấp mã: chưa chọn người thì không tải lên', !!(await c.ev("document.querySelector('#batchWho')")) && /hop-dong/.test(await c.ev('location.pathname')));
  }

  // Giấy tờ bắt buộc có bản sao CCCD (104A)
  await go('ho-so-nhan-vien.html?code=NV-0013');
  ok('Hồ sơ cá nhân báo thiếu bản sao CCCD', /Thiếu Bản sao CCCD/.test(await text('#warnings')));
  ok('Hồ sơ cá nhân báo thiếu phiếu thông tin', /Thiếu Phiếu thông tin nhân viên/.test(await text('#warnings')));
  // 213A: giấy khám không bắt buộc khi nhận hồ sơ, nhưng NV-0013 vào làm quá 30 ngày nên báo cần bổ sung.
  ok('Bằng cấp bắt buộc; giấy khám báo thiếu khi quá 30 ngày từ ngày vào làm (213A)', /Bằng cấp|Đủ giấy tờ/.test(await text('#warnings')) && /Thiếu Giấy khám sức khỏe \(quá 30 ngày/.test(await text('#warnings')), await text('#warnings'));
  await go('ho-so-nhan-vien.html?code=NV-0012');
  ok('NV-0012 có bản sao CCCD, chức danh lấy từ hồ sơ công việc', !/Bản sao CCCD/.test(await text('#warnings')) && /Trưởng nhóm phát triển/.test(await text('[data-info=title]')));

  // Kho: lọc kết hợp (117A), xuất Excel (115A), tải zip một người (116B)
  await go('kho-hop-dong.html?by=type');
  await c.ev("(() => { $('[data-flt=type]').val('labor').trigger('change'); return 1 })()");
  await sleep(400);
  await go('kho-hop-dong.html?by=person&a=NV-0012');
  await c.ev("(() => { $('[data-flt=type]').val('labor').trigger('change'); return 1 })()");
  await sleep(400);
  ok('Kho: lọc theo loại chỉ còn hợp đồng lao động', await c.ev("[...document.querySelectorAll('#store tbody tr')].length > 0 && [...document.querySelectorAll('#store tbody tr')].every(r => /Hợp đồng lao động/.test(r.innerText))"));
  await click('#exportXlsx');
  ok('Kho: xuất Excel đúng số hồ sơ đang xem', await wait("document.querySelector('#exportXlsx').dataset.exported === document.querySelector('#storeCount').innerText", 20000), await c.ev("document.querySelector('#exportXlsx').dataset.exported"));
  await click('#clearFilters');
  await click('#zipPerson');
  ok('Kho: tải zip toàn bộ hồ sơ NV-0012', await wait("+(document.querySelector('#zipPerson')||{dataset:{}}).dataset.zipped >= 10", 60000), await c.ev("(document.querySelector('#zipPerson')||{dataset:{}}).dataset.zipped"));

  // Nghỉ việc (118A) và thời hạn lưu trữ (119A)
  await go('ho-so-nhan-vien.html?code=NV-0041');
  ok('NV-0041 hiện Đã nghỉ việc, không còn cảnh báo thiếu giấy tờ', /Đã nghỉ việc/.test(await text('[data-info=state]')) && !(await c.ev("!!document.querySelector('[data-missing]')")));
  await go('kho-hop-dong.html?left=1');
  ok('Kho: mục Đã nghỉ việc có NV-0041', /NV-0041/.test(await text('#store')));
  await go('kho-hop-dong.html?by=dept&a=Kinh doanh');
  ok('Kho: thư mục phòng không còn người đã nghỉ', !/NV-0041/.test(await text('#store')));
  await go('kho-hop-dong.html?due=1');
  ok('Kho: chưa đặt thời hạn thì chưa có hồ sơ đến hạn', await c.ev("!!document.querySelector('#noDue')"));
  await c.ev("(() => { document.querySelector('[data-ret=trial]').value = '0'; return 1 })()");
  await click('#saveRetention');
  await sleep(1500);
  await go('kho-hop-dong.html?due=1');
  ok('Kho: đặt 0 năm cho thử việc thì HĐTV của NV-0041 đến hạn tiêu hủy', /NV-0041/.test(await text('#store')) && /Đến hạn tiêu hủy/.test(await text('#store')) && /Đã chấm dứt/.test(await text('#store')) && (await c.ev("document.querySelector('[data-ret=trial]').value")) === '0');
  const qd = answers.find(a => a.file === 'NV-0035-termination.pdf');
  if (await upload('sach/NV-0035-termination.pdf', 'termination', 'CNTT', 'Quyết định chấm dứt')) {
    await click('[data-act=send]');
    await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('#cf-no')", 30000);
    const id = await c.ev("new URLSearchParams(location.search).get('id')");
    compare('Quyết định chấm dứt', (await state(`Contracts.find(s, '${id}')`)).fields, qd);
    ok('Quyết định chấm dứt: ô ngày ghi Ngày nghỉ việc, đi qua Trưởng phòng', /Ngày nghỉ việc/.test(await text('[data-row=start]')) && /Trưởng phòng/.test(await text('#routeInfo')));
  }

  // Các màn khác
  await go('ky-nang.html?q=tieng anh');
  ok('Tra kỹ năng không dấu ra người', await c.ev("document.querySelectorAll('#skillResult tbody tr td a').length > 0"), await text('#skillCount'));
  await shot('08-tra-ky-nang');

  // Tìm theo bộ kỹ năng (196B–198B): gõ không dấu, Enter để thêm; ra người có ít nhất một kỹ năng, nhiều khớp đứng trước.
  const addSkill = async (id, word) => {
    await c.ev(`(() => { const el = document.getElementById('${id}'); el.value = ${JSON.stringify(word)}; el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return 1 })()`);
    await sleep(500);
  };
  await go('ky-nang.html');
  await addSkill('skillQ', 'excel');
  await addSkill('skillQ', 'sql');
  const chips = await c.ev("[...document.querySelectorAll('[data-skill-rm]')].map(b => b.dataset.skillRm).join(',')");
  ok('Bộ kỹ năng: gõ không dấu rồi Enter thêm được 2 kỹ năng', chips === 'Excel,SQL', chips);
  const marks = await c.ev("[...document.querySelectorAll('#skillResult [data-match]')].map(b => b.innerText)");
  ok('Bộ kỹ năng: có cột khớp x/2, người khớp nhiều đứng trước', marks.length > 0 && marks.every(m => /^[12]\/2$/.test(m)) && marks.join(',') === [...marks].sort().reverse().join(','), marks.join(' '));
  ok('Bộ kỹ năng: báo số người có đủ 2/2', /người có đủ 2\/2/.test(await text('#skillCount')), await text('#skillCount'));
  await go('ky-nang.html');
  await c.ev("(() => { const el = document.getElementById('skillQ'); el.value = 'toeic'; el.dispatchEvent(new Event('input', {bubbles: true})); return 1 })()");
  await sleep(700);
  ok('Bộ kỹ năng: gõ tên gọi khác (TOEIC) gợi ý Tiếng Anh', /Tiếng Anh/.test(await text('#skillQHints')), await text('#skillQHints'));

  // Lọc kỹ năng trong Kho (199A, 200B): mọi hồ sơ của người khớp, ẩn ô tìm, bộ lọc khác và xuất Excel.
  await go('kho-hop-dong.html');
  await addSkill('storeSkill', 'excel');
  ok('Kho: lọc kỹ năng ra danh sách người trước, chưa liệt kê hồ sơ', /NV-0012/.test(await text('#store')) && (await c.ev("document.querySelectorAll('#store [data-match]').length")) > 0 && (await c.ev("!document.querySelector('#store [data-skrecords]')")), await text('#crumbs'));
  await click('[data-skopen="NV-0012"]');
  ok('Kho: bấm tên thì hiện hồ sơ của người đó ngay bên dưới', await c.ev("(() => { const b = document.querySelector('[data-skrecords=\"NV-0012\"]'); return !!b && b.querySelectorAll('tbody tr').length > 3 && /NV-0012/.test(b.innerText) && !/NV-0039/.test(b.innerText); })()"));
  // Từ kết quả lọc kỹ năng mở hồ sơ, rồi quay lại đúng kết quả (người đang mở vẫn mở).
  await c.ev("document.querySelector('[data-skrecords=\"NV-0012\"] a[href*=\"chi-tiet-hop-dong\"]').click()");
  await wait("/chi-tiet-hop-dong/.test(location.pathname) && !!document.querySelector('.btn-light.border')");
  ok('Kho: hồ sơ mở từ kết quả lọc kỹ năng có nút Về kết quả lọc kỹ năng', /Về kết quả lọc kỹ năng/.test(await text('#main')));
  await c.ev("[...document.querySelectorAll('a')].find(a => /Về kết quả lọc kỹ năng/.test(a.innerText)).click()");
  await wait("/kho-hop-dong/.test(location.pathname) && !!document.querySelector('[data-skrecords]')");
  ok('Kho: quay lại đúng kết quả, vẫn lọc Excel và NV-0012 vẫn mở', /Excel/.test(await text('#crumbs')) && await c.ev("!!document.querySelector('[data-skrecords=\"NV-0012\"]')"));
  await c.ev("document.querySelector('[data-skrecords=\"NV-0012\"] a#openProfile, [data-skrecords=\"NV-0012\"] a[href*=\"ho-so-nhan-vien\"]').click()");
  await wait("/ho-so-nhan-vien/.test(location.pathname) && !!document.querySelector('#backLink')");
  ok('Kho: trang cá nhân mở từ kết quả lọc có nút quay lại kết quả', /Về kết quả lọc kỹ năng/.test(await text('#backLink')) && /skills=/.test(await c.ev("document.querySelector('#backLink').getAttribute('href')")));
  await click('#backLink');
  await wait("/kho-hop-dong/.test(location.pathname) && !!document.querySelector('#storeSkill')");
  // 216A: đang lọc kỹ năng thì ẩn ô tìm, bộ lọc hồ sơ và các tab; chỉ lọc thêm phòng ban, tình trạng làm việc.
  ok('Kho: đang lọc kỹ năng thì ẩn ô tìm, bộ lọc hồ sơ và các tab (216A)', await c.ev("!document.querySelector('#filters') && !document.querySelector('#storeSearch') && !document.querySelector('#storeViews') && !!document.querySelector('#skillFilters')"));
  const skPeople = () => c.ev("[...document.querySelectorAll('#store [data-skperson]')].map(e => e.innerText)");
  await c.ev("(() => { $('[data-skf=dept]').val('Kế toán').trigger('change'); return 1 })()"); await sleep(500);
  const ktPeople = await skPeople();
  ok('Kho: lọc kỹ năng + phòng ban, chỉ còn người phòng Kế toán (216A)', ktPeople.length > 0 && ktPeople.every(t => /Kế toán/.test(t)) && /phòng Kế toán/.test(await text('#crumbs')), ktPeople.length);
  ok('Kho: đường dẫn giữ bộ lọc phòng ban để quay lại đúng kết quả', /skdept=/.test(await c.ev('location.search')));
  await c.ev("(() => { $('[data-skf=dept]').val('').trigger('change'); return 1 })()"); await sleep(400);
  await c.ev("(() => { $('[data-skf=work]').val('left').trigger('change'); return 1 })()"); await sleep(500);
  const leftPeople = await skPeople();
  ok('Kho: lọc kỹ năng + đã nghỉ việc, chỉ còn người đã nghỉ (216A)', leftPeople.length > 0 && leftPeople.every(t => /Đã nghỉ việc/.test(t)), leftPeople.length);
  await c.ev("(() => { $('[data-skf=work]').val('').trigger('change'); return 1 })()"); await sleep(400);
  await click('#exportXlsx');
  ok('Kho: xuất Excel danh sách người theo kỹ năng, đúng số người (217A)', await wait("document.querySelector('#exportXlsx').dataset.exported === document.querySelector('#skillPeopleCount').innerText", 20000), await c.ev("document.querySelector('#exportXlsx').dataset.exported"));
  await click('#skillClear');
  ok('Kho: bấm Bỏ lọc kỹ năng thì ô tìm, bộ lọc và các tab hiện lại', await c.ev("!!document.querySelector('#filters') && !!document.querySelector('#storeViews') && !!document.querySelector('#storeSearch') && !document.querySelector('[data-skill-rm]')"));

  // Theo dõi hồ sơ gom theo nhân viên (203A–205A): mỗi người một dòng, bấm mới mở bộ hồ sơ.
  await go('hop-dong.html');
  const groups = await c.ev("[...document.querySelectorAll('#tracking [data-tperson]')].map(e => e.dataset.tperson)");
  ok('Theo dõi hồ sơ: mỗi nhân viên một dòng, không trùng', groups.length > 1 && new Set(groups).size === groups.length && !(await c.ev("!!document.querySelector('#tracking tbody')")), groups.join(','));
  await click('[data-tgroup="' + groups[0] + '"]');
  ok('Theo dõi hồ sơ: bấm người thì mở bộ hồ sơ của người đó', await c.ev("(() => { const b = document.querySelector('[data-tperson]'); return b.querySelectorAll('tbody tr').length > 0 && !!b.querySelector('a[href*=\"chi-tiet-hop-dong\"]'); })()"));
  await go('ho-so-nhan-vien.html?code=NV-0012');
  ok('Hồ sơ cá nhân có kỹ năng', /Excel|SQL|JavaScript|Python|Git|React|Docker|Tiếng Anh/.test(await text('#profileSkills')));
  await go('kho-hop-dong.html');
  ok('Kho hồ sơ mở được', /Kho hồ sơ/.test(await text('#main')));

  ok('TP Kinh doanh đăng nhập', await login('tp.kinhdoanh@example.com'));
  await go('ho-so-nhan-vien.html?code=NV-0012');
  ok('TP khác phòng không xem được NV-0012', /Không có quyền/.test(await text('#main')));
  await go('ky-nang.html');
  ok('TP chỉ thấy kỹ năng phòng mình', await c.ev("[...document.querySelectorAll('#skillResult tbody tr')].every(r => /Kinh doanh|Không có/.test(r.innerText))"));

  ok('Admin đăng nhập', await login('admin@example.com'));
  ok('Admin vào màn tài khoản', /tai-khoan/.test(await c.ev('location.pathname')));
  await click('[data-view=audit]');
  const log = await text('#main');
  ok('Nhật ký có lượt xem bản lưu, bản sao CCCD và đăng nhập', /Xem bản lưu/.test(log) && /Xem bản sao CCCD/.test(log) && /Đăng nhập/.test(log));
  ok('Nhật ký có xuất Excel, tải zip, đặt thời hạn lưu trữ', /Xuất Excel/.test(log) && /Tải về toàn bộ hồ sơ NV-0012/.test(log) && /Đặt thời hạn lưu trữ/.test(log));
  await shot('09-nhat-ky');
} catch (e) {
  fail++;
  console.log('ABORT', e.message);
}
console.log('Lỗi trên trang:', [...new Set(c.errors)].slice(0, 10));
console.log(`\n${pass} ok, ${fail} lỗi`);
await c.close();
process.exit(fail ? 1 : 0);
