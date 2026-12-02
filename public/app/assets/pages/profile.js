/* Màn Hồ sơ cá nhân: ghép tự động từ các hồ sơ đã lưu kho, không nhập tay (64A) */
(function ($) {
  'use strict';

  var esc = UI.esc, icon = UI.icon, C = Contracts;
  var q = new URLSearchParams(location.search), code = q.get('code') || '';
  // Quay lại kết quả lọc kỹ năng trong Kho nếu được mở từ đó; chỉ nhận đường dẫn tới Kho của app.
  var backTo = /^kho-hop-dong\.html\?skills=[^#<>"']*$/.test(q.get('back') || '') ? q.get('back') : '';
  var backArg = backTo ? '&amp;back=' + encodeURIComponent(backTo) : '';

  function info(rows) {
    return '<dl class="row mb-0">' + rows.map(function (r) {
      return '<dt class="col-sm-5 small font-weight-bold">' + r[0] + '</dt><dd class="col-sm-7 text-break" data-info="' + r[2] + '">' + (r[1] || '—') + '</dd>';
    }).join('') + '</dl>';
  }

  function link(k) { return 'chi-tiet-hop-dong.html?id=' + k.id + '&amp;from=kho' + backArg; }

  function render(s) {
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ nhân viên.', 'tai-khoan.html'));
      return;
    }
    var p = C.person(s, code);
    if (!C.canViewPerson(s, p)) {
      $('#main').html(UI.denied('Nhân viên chưa có hồ sơ lưu kho hoặc ngoài phạm vi của bạn.', 'kho-hop-dong.html'));
      return;
    }
    var records = p.records.filter(function (k) { return C.canView(s, k); });

    var basic = info([
      ['Họ tên', esc(p.name), 'name'], ['Mã nhân viên', esc(p.code), 'code'], ['Phòng ban', esc(p.dept), 'dept'],
      ['Chức danh hiện tại', esc(p.title), 'title'], ['Ngày vào làm', C.date(p.joined), 'joined'],
      ['Tình trạng', '<span class="badge badge-' + p.state[1] + '">' + p.state[0] + '</span>', 'state'],
      // 212A, 214A: mọi vai trò thấy kết luận và thời hạn; ảnh giấy khám chỉ HR và Giám đốc mở được.
      ['Sức khỏe', p.health ? esc(p.health.fit || 'Chưa ghi kết luận') + (p.health.end ? ' · hạn đến ' + C.date(p.health.end) : '') +
        ' · <a href="' + link({ id: p.health.id }) + '">' + p.health.id + '</a>' : '<span class="text-gray-500">Chưa có giấy khám</span>', 'health']]);

    // 207A–209A: ô nhân viên tự sửa ghi rõ nguồn; các ô còn lại vẫn theo hồ sơ lưu kho.
    var recLink = function (id) { return '<a href="chi-tiet-hop-dong.html?id=' + id + '&amp;from=kho">' + id + '</a>'; };
    var selfNote = function (at, from, rest) {
      return '<p class="small mt-2 mb-0" data-self-edit>' + icon('user-edit', 'mr-1 text-info') + 'Nhân viên tự cập nhật ' + esc(UI.dateTime ? UI.dateTime(at) : at) +
        (from ? ', ' + rest + ' theo ' + recLink(from) : '') + '.</p>';
    };
    var c = p.contact;
    var contact = c ? info([
      ['Ngày sinh', C.date(c.dob), 'dob'],
      ['Số điện thoại', esc(c.phone), 'phone'], ['Email', esc(c.email), 'email']]) +
      (c.selfAt ? selfNote(c.selfAt, c.from, 'ngày sinh') : '<p class="small mt-2 mb-0">Lấy từ sơ yếu lý lịch ' + recLink(c.from) + '.</p>')
      : '<p class="mb-0" id="noContact">Chưa có sơ yếu lý lịch trong kho nên chưa có thông tin liên hệ.</p>';

    // Phiếu thông tin mới nhất (112A): liên hệ khẩn cấp, địa chỉ cho HR, Trưởng phòng, Giám đốc (109A).
    var inf = p.info, infoLink = function (id) { return '<p class="small mt-2 mb-0">Lấy từ <a href="chi-tiet-hop-dong.html?id=' + id + '&amp;from=kho">' + id + '</a>.</p>'; };
    var sos = inf ? info([
      ['Người liên hệ khẩn cấp', esc(inf.sos_name) + (inf.sos_rel ? ' (' + esc(inf.sos_rel) + ')' : ''), 'sos_name'],
      ['SĐT người liên hệ', esc(inf.sos_phone), 'sos_phone'],
      ['Địa chỉ thường trú', esc(inf.home), 'home'], ['Chỗ ở hiện tại', esc(inf.addr), 'addr']]) +
      (inf.selfAt ? selfNote(inf.selfAt, inf.from, 'địa chỉ thường trú') : infoLink(inf.from))
      : '<p class="mb-0" id="noInfo">Chưa có phiếu thông tin nhân viên trong kho.</p>';

    // Lương, tài khoản, bảo hiểm: chỉ HR và Giám đốc (108B, 109A). Trưởng phòng không nhận được các ô này từ máy chủ.
    var money = s.role === 'tp' ? '' : UI.card('Lương, tài khoản, bảo hiểm · chỉ HR và Giám đốc', '<div id="secretInfo">' + info([
      ['Mức lương', p.salary ? esc(p.salary.value) + ' đồng/tháng' : '', 'salary'],
      ['Ngân hàng', inf && esc(inf.bank), 'bank'], ['Số tài khoản', inf && esc(inf.account), 'account'], ['Chủ tài khoản', inf && esc(inf.holder), 'holder'],
      ['Dùng CCCD làm mã số thuế, mã BHXH', inf && esc(inf.taxid), 'taxid'],
      ['Nơi khám chữa bệnh ban đầu', inf && esc(inf.clinic), 'clinic'], ['Số người phụ thuộc', inf && esc(inf.deps), 'deps']]) +
      '<p class="small mt-2 mb-0">Lương theo ' + (p.salary ? '<a href="chi-tiet-hop-dong.html?id=' + p.salary.from + '&amp;from=kho">' + p.salary.from + '</a>' : 'hồ sơ có lương mới nhất') +
      ', các ô còn lại theo ' + (inf && inf.from ? '<a href="chi-tiet-hop-dong.html?id=' + inf.from + '&amp;from=kho">' + inf.from + '</a>' : 'phiếu thông tin mới nhất') + '.</p></div>');

    var warn = p.missing.map(function (m) {
      return '<li class="list-group-item px-0 py-2 text-danger" data-missing>' + icon('exclamation-circle', 'mr-2') + 'Thiếu ' + esc(m) + '</li>';
    }).concat(p.expired ? ['<li class="list-group-item px-0 py-2 text-danger" data-expired>' + icon('exclamation-circle', 'mr-2') + 'Giấy khám sức khỏe đã hết hạn ngày ' + C.date(p.expired.fields.end) + '</li>'] : [])
      .concat(p.soon.map(function (k) {
        return '<li class="list-group-item px-0 py-2 text-warning" data-soon>' + icon('hourglass-half', 'mr-2') +
          '<a class="text-warning" href="' + link(k) + '">' + esc(C.TYPES[k.fields.type]) + ' ' + esc(k.fields.no) + '</a> hết hạn ngày ' + C.date(k.fields.end) + '</li>';
      })).join('');

    var groups = Object.keys(C.TYPES).map(function (t) {
      var list = records.filter(function (k) { return k.fields.type === t; });
      if (!list.length) return '';
      return '<h6 class="font-weight-bold text-gray-800 mt-3" data-group="' + t + '">' + esc(C.TYPES[t]) + ' (' + list.length + ')</h6>' +
        UI.table(['Số văn bản', 'Chức danh', 'Thời hạn', 'Tình trạng', ''], list.map(function (k) {
          var f = k.fields, v = C.status(s, k);
          return [esc(f.no) + (f.parent ? '<div class="small">gốc ' + esc(C.text(s, 'parent', f.parent)) + '</div>' : ''), esc(f.title),
            C.undated(f.type) ? 'Ngày ' + C.date(f.start) : C.date(f.start) + (f.end ? ' đến ' + C.date(f.end) : ', không thời hạn'),
            '<span class="badge badge-' + v[1] + '">' + v[0] + '</span>',
            '<a class="btn btn-sm btn-outline-primary" href="' + link(k) + '">Xem</a>'];
        }), '');
    }).join('');

    // Lịch sử nhân viên tự sửa (208A: có hiệu lực ngay, HR xem để biết).
    var edits = (s.selfEdits || []).filter(function (e) { return e.code === p.code; }).sort(function (a, b) { return b.id - a.id; });
    var history = edits.length ? UI.card('Nhân viên tự cập nhật · ' + edits.length, '<ul class="list-group list-group-flush" id="selfEdits">' + edits.slice(0, 10).map(function (e) {
      return '<li class="list-group-item px-0 py-2"><div class="small text-gray-500">' + esc(UI.dateTime ? UI.dateTime(e.created_at) : e.created_at) + '</div>' +
        C.selfChanged(e).map(function (label) {
          var key = C.SELF_EDIT.filter(function (f) { return f[1] === label; })[0][0];
          return '<div class="small"><span class="text-gray-600">' + esc(label) + ':</span> <s class="text-gray-500">' + esc((e.old || {})[key] || '—') + '</s> → ' + esc(e.data[key] || '—') + '</div>';
        }).join('') + '</li>';
    }).join('') + '</ul>') : '';
    if (s.role === 'hr' && edits.length) Backend.markEditsSeen(edits.map(function (e) { return e.id; }));

    var timeline = '<ul class="list-group list-group-flush" id="timeline">' + records.map(function (k) {
      return '<li class="list-group-item px-0 py-2"><div class="small text-gray-500">' + C.date(k.fields.start) + '</div>' +
        '<a href="' + link(k) + '">' + esc(C.TYPES[k.fields.type]) + '</a> · ' + esc(k.fields.title) + '</li>';
    }).join('') + '</ul>';

    // Kỹ năng ghép từ CV, bằng cấp đã lưu kho, kèm hồ sơ nguồn.
    var from = {};
    records.forEach(function (k) { (k.skills || []).forEach(function (n) { (from[n] = from[n] || []).push(k.id); }); });
    var skills = Object.keys(from).length ? '<div id="profileSkills">' + Object.keys(from).sort().map(function (n) {
      return '<span class="skill-chip">' + esc(n) + '<a class="ml-1 small" href="chi-tiet-hop-dong.html?id=' + from[n][0] + '&amp;from=kho" title="Hồ sơ nguồn">' + from[n][0] + '</a></span>';
    }).join('') + '</div>' : '<p class="mb-0" id="profileSkills">Chưa có kỹ năng từ CV hoặc bằng cấp đã lưu kho.</p>';

    // 179A, 180B: HR mời nhân viên đã có hồ sơ lưu kho dùng trang cá nhân; người đã nghỉ việc thì không mời.
    var nvAcc = s.accounts.filter(function (u) { return u.code === p.code && u.role === 'nv'; })[0];
    var portal = s.role !== 'hr' ? '' : UI.card('Trang cá nhân của nhân viên', '<div id="portalBox">' + (nvAcc
      ? '<p class="mb-1">Đã mời <b>' + esc(nvAcc.email) + '</b> · ' + (nvAcc.active ? '<span class="text-success">đang hoạt động</span>' : '<span class="text-danger">đã khóa</span>') + '</p>' +
        '<p class="small mb-0">Nhân viên vào trang đăng nhập, bấm "Lần đầu đăng nhập? Tạo mật khẩu" bằng email này. Tài khoản tự khóa từ ngày nghỉ việc.</p>'
      : p.gone ? '<p class="mb-0 small">Nhân viên đã nghỉ việc, không mời được.</p>'
      : '<p class="small">Nhân viên xem giấy tờ, trạng thái, thông tin của mình và gửi giấy tờ cập nhật cho HR.</p>' +
        '<div class="input-group input-group-sm"><input class="form-control" type="email" id="inviteEmail" placeholder="Email của nhân viên" aria-label="Email của nhân viên" value="' + esc(c && c.email || '') + '">' +
        '<div class="input-group-append"><button type="button" class="btn btn-primary" id="inviteBtn">' + icon('paper-plane', 'mr-1') + 'Mời</button></div></div>') + '</div>');

    $('#main').html(
      UI.head('Hồ sơ cá nhân', '<a class="btn btn-sm btn-light border" id="backLink" href="' + (backTo ? esc(backTo) : 'kho-hop-dong.html?by=person&amp;a=' + encodeURIComponent(p.code)) + '">' + icon('arrow-left', 'mr-1') + (backTo ? 'Về kết quả lọc kỹ năng' : 'Về kho') + '</a>') +
      '<div class="row"><div class="col-lg-6">' + UI.card('Thông tin cơ bản', basic) + money + portal + '</div>' +
        '<div class="col-lg-6">' + UI.card('Thông tin liên hệ', contact) + UI.card('Liên hệ khẩn cấp, địa chỉ', '<div id="sosInfo">' + sos + '</div>') +
          UI.card('Cảnh báo', warn ? '<ul class="list-group list-group-flush" id="warnings">' + warn + '</ul>' : '<p class="mb-0 text-success" id="warnings">' + icon('check-circle', 'mr-1') + 'Đủ giấy tờ, không có hồ sơ sắp hết hạn.</p>') +
      '</div></div>' +
      '<div class="row"><div class="col-xl-8">' + UI.card('Hồ sơ đã lưu kho · ' + records.length, '<div id="records">' + groups + '</div>') + '</div>' +
        '<div class="col-xl-4">' + UI.card('Kỹ năng', skills) + history + UI.card('Mốc thời gian', timeline) + '</div></div>' +
      '<p class="small">Thông tin tự ghép từ hồ sơ đã lưu kho: phòng ban và chức danh theo hồ sơ mới nhất, ngày vào làm theo hợp đồng đầu tiên.</p>');
  }

  var app = UI.mount('archive', render);
  app.refresh();

  $('#main').on('click', '#inviteBtn', function () {
    var email = ($('#inviteEmail').val() || '').trim(), btn = $(this).prop('disabled', true);
    Backend.inviteEmployee(code, email).then(function () {
      app.refresh();
      UI.toast('Đã mời ' + email + '. Nhân viên vào trang đăng nhập, bấm "Lần đầu đăng nhập? Tạo mật khẩu".');
    }).catch(function (e) { btn.prop('disabled', false); UI.toast(Backend.message(e), 'danger'); });
  });
})(jQuery);
