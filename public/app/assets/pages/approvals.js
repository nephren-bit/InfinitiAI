/* Màn Chờ duyệt của Giám đốc: mở từng mục, không duyệt hàng loạt */
(function ($) {
  'use strict';

  var esc = UI.esc, button = UI.button;
  var key = new URLSearchParams(location.search).get('item'), filter = '', s, item, app;
  var TYPES = [['', 'Tất cả'], ['contract', 'Hồ sơ nhân viên'], ['account', 'Cấp quyền'], ['disposal', 'Tiêu hủy hồ sơ']];

  function waited(at) {
    var min = Math.max(0, Math.floor((new Date() - new Date(at)) / 60000));
    return min < 60 ? min + ' phút' : min < 1440 ? Math.floor(min / 60) + ' giờ' : Math.floor(min / 1440) + ' ngày';
  }

  function list() {
    var all = Store.approvals(s);
    var shown = all.filter(function (a) { return !filter || a.type === filter; });

    $('#main').html(UI.head('Chờ duyệt') +
      '<ul class="nav nav-pills mb-3">' + TYPES.map(function (t) {
        var n = all.filter(function (a) { return !t[0] || a.type === t[0]; }).length;
        return '<li class="nav-item"><a href="#" class="nav-link py-1 mb-1' + (t[0] === filter ? ' active' : '') + '" data-type="' + t[0] + '">' + t[1] + ' (' + n + ')</a></li>';
      }).join('') + '</ul>' +
      UI.card('Mở từng mục để xem rồi quyết định', UI.table(['Loại', 'Nội dung', 'Cần chú ý', 'Đã chờ', ''], shown.map(function (a) {
        return [esc(a.kind), '<b class="text-gray-800">' + esc(a.text) + '</b>',
          a.warn ? '<span class="text-danger">' + esc(a.warn) + '</span>' : '—', waited(a.at),
          a.type === 'contract'
            ? '<a class="btn btn-sm btn-primary" href="' + a.url + '">Mở</a>'
            : '<button class="btn btn-sm btn-primary" data-item="' + a.key + '">Mở</button>'];
      }), 'Không còn mục nào chờ duyệt.')));
  }

  function detail() {
    var id = item.id, body;
    if (item.type === 'disposal') {
      var k = Contracts.find(s, id), d = k.disposal || {};
      body = '<dl class="row">' + [
        ['Hồ sơ', k.id + ' · ' + Contracts.TYPES[k.fields.type]],
        ['Nhân viên', k.fields.name + ' (' + k.fields.code + ')'],
        ['Phòng ban', k.fields.dept],
        ['Lý do HR đề xuất', d.reason || '—']
      ].map(function (r) { return '<dt class="col-sm-4">' + r[0] + '</dt><dd class="col-sm-8 text-break">' + esc(r[1]) + '</dd>'; }).join('') + '</dl>' +
        '<div class="alert alert-danger small">Duyệt tiêu hủy sẽ <b>xóa vĩnh viễn</b> mọi file của hồ sơ này (file gốc và bản xem, cả các phiên bản cũ). Không khôi phục được.</div>';
    } else {
      var u = Store.account(s, id), p = u.pending;
      body = '<dl class="row">' + [
        ['Họ tên', u.name], ['Email', u.email],
        ['Quyền hiện tại', u.role ? Store.roleText(u.role, u.dept) : 'Tài khoản mới'],
        ['Quyền đề nghị', Store.roleText(p.role, p.dept)]
      ].map(function (r) { return '<dt class="col-sm-4">' + r[0] + '</dt><dd class="col-sm-8 text-break">' + esc(r[1]) + '</dd>'; }).join('') + '</dl>' +
        '<div class="alert alert-warning small">' + esc(item.warn) + '</div>';
    }

    $('#main').html(UI.head(esc(item.kind), '<button class="btn btn-sm btn-light border" data-act="back">' + UI.icon('arrow-left', 'mr-1') + 'Về Chờ duyệt</button>') +
      '<div class="card shadow mb-4"><div class="card-body">' + body +
        '<div class="form-group mt-3 mb-0"><label for="reason">Ý kiến (bắt buộc khi từ chối)</label><textarea class="form-control" id="reason"></textarea></div></div>' +
      '<div class="card-footer bg-white text-right action-bar" id="actions">' +
        button('reject', 'Từ chối', 'danger', 'times') +
        button('approve', 'Duyệt', 'success', 'check') +
      '</div></div>');
  }

  function render(state) {
    s = state;
    if (s.role !== 'gd') {
      $('#main').html(UI.denied('Chỉ Giám đốc được duyệt.', Store.home(s.role)));
      return;
    }
    item = Store.approvals(s).filter(function (a) { return a.key === key && a.type !== 'contract'; })[0];
    if (item) detail(); else list();
  }

  app = UI.mount('approve', render);
  app.refresh();

  $('#main')
    .on('click', '[data-type]', function (e) { e.preventDefault(); filter = String($(this).data('type')); list(); })
    .on('click', '[data-item]', function () { key = $(this).data('item'); app.refresh(); })
    .on('click', '[data-act]', function () {
      var act = $(this).data('act');
      if (act === 'back') { key = null; app.refresh(); return; }

      var reason = $('#reason').val().trim(), current = item, ok = act === 'approve';
      if (!ok && !reason) return UI.toast('Cần ghi ý kiến.', 'danger');

      var text = { approve: 'Đã duyệt ', reject: 'Đã từ chối ' }[act] + current.kind.toLowerCase() + ' · ' + current.id;
      key = null;
      if (current.type === 'disposal') {
        $('#actions button').prop('disabled', true);
        Backend.decideDisposal(current.id, ok, reason).then(function () {
          if (!ok) { app.refresh(); UI.toast(text); return; }
          // 168B: duyệt xong thì xóa file thật ngay. Lỗi thì hồ sơ vẫn ở "Đã duyệt tiêu hủy", bấm "Xóa file" ở Kho để làm lại.
          return Backend.purgeRecord(current.id).then(function (r) {
            app.refresh();
            UI.toast(text + ': đã xóa ' + ((r && r.removed) || 0) + ' file');
          }, function (e) {
            app.refresh();
            UI.toast('Đã duyệt tiêu hủy ' + current.id + ' nhưng chưa xóa được file: ' + Backend.message(e) + '. Thử lại bằng nút "Xóa file" ở Kho hồ sơ.', 'danger');
          });
        }).catch(function (e) { app.refresh(); UI.toast(Backend.message(e), 'danger'); });
        return;
      }
      app.commit(text, function (now) {
        var still = Store.approvals(now).filter(function (a) { return a.key === current.key && a.at === current.at; })[0];
        if (!still) return false;
        var u = Store.account(now, current.id);
        if (ok) {
          u.role = u.pending.role; u.dept = u.pending.dept; u.active = true;
          // Vừa thành Trưởng phòng thì hồ sơ của chính người đó không chờ họ tự duyệt.
          if (u.role === 'tp') now.contracts.forEach(function (k) {
            if (k.status === 'tp' && k.fields.code === u.code) { k.status = 'gd'; k.self = true; }
          });
        }
        delete u.pending;
      });
    });
})(jQuery);
