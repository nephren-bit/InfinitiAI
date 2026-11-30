/* Màn Tổng quan, kiêm báo cáo, theo từng vai trò (60A).
   Phần tuyển dụng đang ẩn nên chỉ tính hồ sơ nhân viên. */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, LIST = 'hop-dong.html?status=';

  function render(s) {
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật làm việc ở màn Tài khoản và nhật ký.', 'tai-khoan.html'));
      return;
    }
    var mine = s.contracts.filter(function (k) { return C.canView(s, k); });
    var stored = mine.filter(function (k) { return k.status === 'stored'; });
    // Người đã nghỉ việc không còn nhắc hết hạn (118A).
    var gone = C.leftCodes(s), soon = stored.filter(function (k) { return C.soon(k) && !gone[k.fields.code]; });
    var tasks = Store.tasks(s);

    function count(st) { return mine.filter(function (k) { return k.status === st; }).length; }
    var month = stored.filter(function (k) { return C.thisMonth(k.storedAt); }).length;
    var tiles;

    if (s.role === 'hr') {
      tiles = [
        ['Chờ kiểm tra che', count('mask'), LIST + 'mask', 'info', 'user-shield'],
        ['Chờ rà soát', count('review'), LIST + 'review', 'warning', 'clipboard-list'],
        ['Bị trả lại', count('returned'), LIST + 'returned', 'danger', 'undo'],
        ['Đã lưu kho trong tháng', month, 'kho-hop-dong.html?month=1', 'success', 'archive']];
    } else if (s.role === 'tp') {
      tiles = [
        ['Chờ tôi xác nhận', count('tp'), LIST + 'tp', 'warning', 'check'],
        ['Đang chờ Giám đốc', count('gd'), LIST + 'gd', 'primary', 'hourglass-half'],
        ['Đã lưu kho của phòng', stored.length, LIST + 'stored', 'success', 'archive'],
        ['Sắp hết hạn', soon.length, 'kho-hop-dong.html?soon=1', 'danger', 'calendar-times']];
    } else {
      tiles = [
        ['Chờ tôi duyệt', tasks.length, 'cho-duyet.html', 'warning', 'check-double'],
        ['Chờ Trưởng phòng', count('tp'), LIST + 'tp', 'primary', 'user-tie'],
        ['Đã lưu kho trong tháng', month, 'kho-hop-dong.html?month=1', 'success', 'archive'],
        ['Sắp hết hạn', soon.length, 'kho-hop-dong.html?soon=1', 'danger', 'calendar-times']];
    }

    var todo = tasks.length ? '<div class="list-group list-group-flush">' + tasks.map(function (t) {
      return '<a class="list-group-item list-group-item-action px-0 d-flex justify-content-between align-items-center" href="' + t.url + '">' +
        '<span class="mr-2 text-break"><span class="d-block small text-gray-500">' + esc(t.kind) + '</span>' + esc(t.text) + '</span>' +
        UI.icon('chevron-right', 'text-gray-400') + '</a>';
    }).join('') + '</div>' : '<p class="mb-0">Không có việc chờ xử lý.</p>';

    var groups = [['Chờ Trưởng phòng', 'tp'], ['Chờ Giám đốc', 'gd'], ['Đã lưu kho', 'stored']];
    if (s.role === 'hr') groups.unshift(['HR cần xử lý', 'mask,review,returned']);
    var summary = '<div class="list-group list-group-flush" id="contractSummary">' + groups.map(function (g) {
      var keys = g[1].split(','), n = mine.filter(function (k) { return keys.indexOf(k.status) >= 0; }).length;
      var link = g[1] === 'stored' ? 'kho-hop-dong.html' : LIST + encodeURIComponent(g[1]);
      return '<a class="list-group-item list-group-item-action px-0 py-2 d-flex justify-content-between" href="' + link + '">' + g[0] + '<b>' + n + '</b></a>';
    }).join('') + '</div>';

    var expiring = soon.length ? '<ul class="list-group list-group-flush" id="soonList">' + soon.sort(function (a, b) { return a.fields.end.localeCompare(b.fields.end); }).map(function (k) {
      return '<li class="list-group-item px-0 py-2"><a href="chi-tiet-hop-dong.html?id=' + k.id + '&amp;from=kho">' + esc(k.fields.name) + '</a>' +
        '<div class="small">' + esc(C.TYPES[k.fields.type]) + ' · hết hạn ' + C.date(k.fields.end) + '</div></li>';
    }).join('') + '</ul>' : '<p class="mb-0" id="soonList">Không có hồ sơ hết hạn trong 30 ngày tới.</p>';

    var scope = s.role === 'tp' ? 'Phòng ' + Store.dept(s) : 'Toàn công ty';
    $('#main').html(UI.head('Tổng quan', '<span class="small">' + esc(scope) + ' · ' + UI.date(new Date()) + '</span>') +
      '<div class="row">' + tiles.map(function (t) { return UI.tile(t[0], t[1], t[2], t[3], t[4]); }).join('') + '</div>' +
      '<div class="row"><div class="col-lg-7">' + UI.card(s.role === 'gd' ? 'Việc chờ duyệt' : 'Việc cần làm', todo) + '</div>' +
      '<div class="col-lg-5">' + UI.card('Hồ sơ nhân viên', summary) + UI.card('Sắp hết hạn (30 ngày)', expiring) + '</div></div>');
  }

  UI.mount('overview', render).refresh();
})(jQuery);
