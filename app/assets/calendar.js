/* Màn Lịch phỏng vấn */
(function ($) {
  'use strict';

  var esc = UI.esc;
  var when = new URLSearchParams(location.search).get('when') || 'active', target = null, s, app;

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không xem lịch phỏng vấn.', 'tai-khoan.html'));
      return;
    }
    var list = s.list.filter(function (c) {
      if (!Store.canView(s, c)) return false;
      if (when === 'past') return !!c.interviewAt && c.status !== 'interview';
      if (when === 'today') return c.status === 'interview' && UI.isToday(c.interviewAt);
      return c.status === 'interview' || c.status === 'schedule';
    }).sort(function (a, b) { return new Date(a.interviewAt || 0) - new Date(b.interviewAt || 0); });

    var tabs = [['active', 'Sắp tới và chờ xếp'], ['today', 'Hôm nay'], ['past', 'Đã phỏng vấn']];
    $('#main').html(UI.head('Lịch phỏng vấn') +
      '<ul class="nav nav-pills mb-3">' + tabs.map(function (t) {
        return '<li class="nav-item"><a href="#" class="nav-link py-1 mb-1' + (t[0] === when ? ' active' : '') + '" data-when="' + t[0] + '">' + t[1] + '</a></li>';
      }).join('') + '</ul>' +
      UI.card('Danh sách lịch', UI.table(['Thời gian', 'Ứng viên', 'Vị trí', 'Trưởng phòng', ''], list.map(function (c) {
        var act = '', live = !c.del && (c.status === 'schedule' || c.status === 'interview');
        if (live && s.role === 'hr') act = '<button class="btn btn-sm btn-primary" data-plan="' + c.id + '">' + (c.status === 'schedule' ? 'Xếp lịch' : 'Đổi lịch') + '</button>';
        if (live && s.role === 'tp' && c.status === 'interview' && !c.confirmed) act = '<button class="btn btn-sm btn-success" data-confirm="' + c.id + '">Xác nhận lịch</button>';

        var state = c.status === 'schedule' ? '—'
          : c.status !== 'interview' ? UI.badge(c.status)
          : c.confirmed ? '<span class="badge badge-success">Đã xác nhận</span>' : '<span class="badge badge-warning">Chưa xác nhận</span>';
        return [
          c.interviewAt ? UI.dateTime(c.interviewAt) : '<span class="text-warning font-weight-bold">Chưa xếp</span>',
          '<a href="ho-so-chi-tiet.html?id=' + c.id + '">' + esc(c.fields.name) + '</a><div class="small">' + c.id + '</div>',
          esc(Store.job(s, c.job).title), state, act];
      }), 'Không có lịch.')) +
      UI.modal('planModal', 'Lịch phỏng vấn',
        '<p id="planWho" class="font-weight-bold"></p><label for="planAt">Ngày giờ *</label><input class="form-control" id="planAt" type="datetime-local">' +
        '<p class="small mt-2 mb-0">Đổi lịch thì Trưởng phòng cần xác nhận lại.</p>',
        UI.button('savePlan', 'Lưu lịch', 'primary', 'calendar-check')));
  }

  app = UI.mount('calendar', render);
  app.refresh();

  $('#main')
    .on('click', '[data-when]', function (e) { e.preventDefault(); when = $(this).data('when'); app.refresh(); })
    .on('click', '[data-plan]', function () {
      var c = Store.find(s, $(this).data('plan'));
      target = { id: c.id, status: c.status };
      $('#planWho').text(c.fields.name + ' · ' + c.id);
      $('#planModal').modal('show');
    })
    .on('click', '[data-act=savePlan]', function () {
      var at = $('#planAt').val();
      if (!at || new Date(at) <= new Date()) return UI.toast('Chọn ngày giờ trong tương lai.', 'danger');
      UI.closeModal();
      app.update(target.id, target.status, target.status === 'schedule' ? 'Đã xếp lịch phỏng vấn' : 'Đã đổi lịch phỏng vấn', function (c) {
        c.status = 'interview';
        c.interviewAt = at;
        c.confirmed = false;
      });
    })
    .on('click', '[data-confirm]', function () {
      app.update($(this).data('confirm'), 'interview', 'Trưởng phòng đã xác nhận lịch', function (c) { c.confirmed = true; });
    });
})(jQuery);
