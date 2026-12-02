/* Màn Hồ sơ cá nhân: ghép tự động từ các hồ sơ đã lưu kho, không nhập tay (64A) */
(function ($) {
  'use strict';

  var esc = UI.esc, icon = UI.icon, C = Contracts;
  var code = new URLSearchParams(location.search).get('code') || '';

  function info(rows) {
    return '<dl class="row mb-0">' + rows.map(function (r) {
      return '<dt class="col-sm-5 small font-weight-bold">' + r[0] + '</dt><dd class="col-sm-7 text-break" data-info="' + r[2] + '">' + (r[1] || '—') + '</dd>';
    }).join('') + '</dl>';
  }

  function link(k) { return 'chi-tiet-hop-dong.html?id=' + k.id + '&amp;from=kho'; }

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
      ['Tình trạng', '<span class="badge badge-' + p.state[1] + '">' + p.state[0] + '</span>', 'state']]);

    var c = p.contact;
    var contact = c ? info([
      ['Ngày sinh', C.date(c.dob), 'dob'],
      ['Số điện thoại', esc(c.phone), 'phone'], ['Email', esc(c.email), 'email']]) +
      '<p class="small mt-2 mb-0">Lấy từ sơ yếu lý lịch <a href="chi-tiet-hop-dong.html?id=' + c.from + '&amp;from=kho">' + c.from + '</a>.</p>'
      : '<p class="mb-0" id="noContact">Chưa có sơ yếu lý lịch trong kho nên chưa có thông tin liên hệ.</p>';

    // Phiếu thông tin mới nhất (112A): liên hệ khẩn cấp, địa chỉ cho HR, Trưởng phòng, Giám đốc (109A).
    var inf = p.info, infoLink = function (id) { return '<p class="small mt-2 mb-0">Lấy từ <a href="chi-tiet-hop-dong.html?id=' + id + '&amp;from=kho">' + id + '</a>.</p>'; };
    var sos = inf ? info([
      ['Người liên hệ khẩn cấp', esc(inf.sos_name) + (inf.sos_rel ? ' (' + esc(inf.sos_rel) + ')' : ''), 'sos_name'],
      ['SĐT người liên hệ', esc(inf.sos_phone), 'sos_phone'],
      ['Địa chỉ thường trú', esc(inf.home), 'home'], ['Chỗ ở hiện tại', esc(inf.addr), 'addr']]) + infoLink(inf.from)
      : '<p class="mb-0" id="noInfo">Chưa có phiếu thông tin nhân viên trong kho.</p>';

    // Lương, tài khoản, bảo hiểm: chỉ HR và Giám đốc (108B, 109A). Trưởng phòng không nhận được các ô này từ máy chủ.
    var money = s.role === 'tp' ? '' : UI.card('Lương, tài khoản, bảo hiểm · chỉ HR và Giám đốc', '<div id="secretInfo">' + info([
      ['Mức lương', p.salary ? esc(p.salary.value) + ' đồng/tháng' : '', 'salary'],
      ['Ngân hàng', inf && esc(inf.bank), 'bank'], ['Số tài khoản', inf && esc(inf.account), 'account'], ['Chủ tài khoản', inf && esc(inf.holder), 'holder'],
      ['Dùng CCCD làm mã số thuế, mã BHXH', inf && esc(inf.taxid), 'taxid'],
      ['Nơi khám chữa bệnh ban đầu', inf && esc(inf.clinic), 'clinic'], ['Số người phụ thuộc', inf && esc(inf.deps), 'deps']]) +
      '<p class="small mt-2 mb-0">Lương theo ' + (p.salary ? '<a href="chi-tiet-hop-dong.html?id=' + p.salary.from + '&amp;from=kho">' + p.salary.from + '</a>' : 'hồ sơ có lương mới nhất') +
      ', các ô còn lại theo ' + (inf ? '<a href="chi-tiet-hop-dong.html?id=' + inf.from + '&amp;from=kho">' + inf.from + '</a>' : 'phiếu thông tin mới nhất') + '.</p></div>');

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

    $('#main').html(
      UI.head('Hồ sơ cá nhân', '<a class="btn btn-sm btn-light border" href="kho-hop-dong.html?by=person&amp;a=' + encodeURIComponent(p.code) + '">' + icon('arrow-left', 'mr-1') + 'Về kho</a>') +
      '<div class="row"><div class="col-lg-6">' + UI.card('Thông tin cơ bản', basic) + money + '</div>' +
        '<div class="col-lg-6">' + UI.card('Thông tin liên hệ', contact) + UI.card('Liên hệ khẩn cấp, địa chỉ', '<div id="sosInfo">' + sos + '</div>') +
          UI.card('Cảnh báo', warn ? '<ul class="list-group list-group-flush" id="warnings">' + warn + '</ul>' : '<p class="mb-0 text-success" id="warnings">' + icon('check-circle', 'mr-1') + 'Đủ giấy tờ, không có hồ sơ sắp hết hạn.</p>') +
      '</div></div>' +
      '<div class="row"><div class="col-xl-8">' + UI.card('Hồ sơ đã lưu kho · ' + records.length, '<div id="records">' + groups + '</div>') + '</div>' +
        '<div class="col-xl-4">' + UI.card('Kỹ năng', skills) + UI.card('Mốc thời gian', timeline) + '</div></div>' +
      '<p class="small">Thông tin tự ghép từ hồ sơ đã lưu kho: phòng ban và chức danh theo hồ sơ mới nhất, ngày vào làm theo hợp đồng đầu tiên.</p>');
  }

  UI.mount('archive', render).refresh();
})(jQuery);
