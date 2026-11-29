/* Màn Chờ duyệt của Giám đốc: mở từng mục, không duyệt hàng loạt */
(function ($) {
  'use strict';

  var esc = UI.esc, button = UI.button;
  var key = new URLSearchParams(location.search).get('item'), filter = '', s, item, app;
  var TYPES = [['', 'Tất cả'], ['job', 'Yêu cầu tuyển'], ['hire', 'Tuyển dụng'], ['contract', 'Hồ sơ nhân viên'], ['account', 'Cấp quyền'], ['del', 'Xóa hồ sơ']]
    .filter(function (t) { return Store.RECRUIT || ['job', 'hire', 'del'].indexOf(t[0]) < 0; });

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
          a.type === 'hire' || a.type === 'contract'
            ? '<a class="btn btn-sm btn-primary" href="' + a.url + '">Mở</a>'
            : '<button class="btn btn-sm btn-primary" data-item="' + a.key + '">Mở</button>'];
      }), 'Không còn mục nào chờ duyệt.')));
  }

  function detail() {
    var id = item.id, body, checkbox = '', canReturn = false;

    if (item.type === 'job') {
      var j = Store.job(s, id);
      if (j.proposed) {
        var affected = s.list.filter(function (c) { return c.job === j.id && c.status === 'cv'; }).length;
        body = '<p><b>' + esc(j.title) + '</b> · ' + esc(j.dept) + '</p><div class="row"><div class="col-lg-6"><h6 class="font-weight-bold">Hiện tại</h6>' + UI.criteria(j.criteria) +
          '</div><div class="col-lg-6"><h6 class="font-weight-bold">Đề nghị</h6>' + UI.criteria(j.proposed) + '</div></div>' +
          '<div class="alert alert-warning small">Duyệt xong, AI chấm lại ' + affected + ' hồ sơ đang chờ duyệt CV. Hồ sơ đã qua vòng CV giữ nguyên điểm.</div>';
      } else {
        canReturn = true;
        body = UI.jobInfo(s, j) + UI.criteria(j.criteria);
      }
    } else if (item.type === 'account') {
      var u = Store.account(s, id), p = u.pending;
      body = '<dl class="row">' + [
        ['Họ tên', u.name], ['Email', u.email],
        ['Quyền hiện tại', u.role ? Store.roleText(u.role, u.dept) : 'Tài khoản mới'],
        ['Quyền đề nghị', Store.roleText(p.role, p.dept)]
      ].map(function (r) { return '<dt class="col-sm-4">' + r[0] + '</dt><dd class="col-sm-8 text-break">' + esc(r[1]) + '</dd>'; }).join('') + '</dl>' +
        '<div class="alert alert-warning small">' + esc(item.warn) + '</div>';
    } else {
      var c = Store.find(s, id);
      body = '<p><b>' + c.id + ' · ' + esc(c.fields.name) + '</b><br>' + esc(Store.job(s, c.job).title) + ' · ' + Store.STATUS[c.status][0] + '</p>' +
        '<p class="text-break"><b>Lý do HR đề nghị:</b> ' + esc(c.del.reason) + '</p>' +
        '<a href="ho-so-chi-tiet.html?id=' + c.id + '">Xem hồ sơ</a><div class="alert alert-danger small mt-3">Xóa xong không khôi phục được.</div>';
      checkbox = '<div class="custom-control custom-checkbox mt-3"><input class="custom-control-input" type="checkbox" id="sure">' +
        '<label class="custom-control-label" for="sure">Tôi hiểu hồ sơ sẽ bị xóa vĩnh viễn</label></div>';
    }

    $('#main').html(UI.head(esc(item.kind), '<button class="btn btn-sm btn-light border" data-act="back">' + UI.icon('arrow-left', 'mr-1') + 'Về Chờ duyệt</button>') +
      '<div class="card shadow mb-4"><div class="card-body">' + body + checkbox +
        '<div class="form-group mt-3 mb-0"><label for="reason">Ý kiến (bắt buộc khi ' + (canReturn ? 'trả lại, ' : '') + 'từ chối)</label><textarea class="form-control" id="reason"></textarea></div></div>' +
      '<div class="card-footer bg-white text-right action-bar" id="actions">' +
        button('reject', 'Từ chối', 'danger', 'times') +
        (canReturn ? button('return', 'Trả lại', 'secondary', 'undo') : '') +
        button('approve', item.type === 'del' ? 'Duyệt xóa' : 'Duyệt', item.type === 'del' ? 'danger' : 'success', 'check') +
      '</div></div>');
  }

  function render(state) {
    s = state;
    if (s.role !== 'gd') {
      $('#main').html(UI.denied('Chỉ Giám đốc được duyệt.', Store.home(s.role)));
      return;
    }
    item = Store.approvals(s).filter(function (a) { return a.key === key && a.type !== 'hire' && a.type !== 'contract'; })[0];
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
      if (ok && current.type === 'del' && !$('#sure').prop('checked')) return UI.toast('Cần tích xác nhận xóa vĩnh viễn.', 'danger');

      var text = { approve: 'Đã duyệt ', reject: 'Đã từ chối ', 'return': 'Đã trả lại ' }[act] + current.kind.toLowerCase() + ' · ' + current.id;
      key = null;
      app.commit(text, function (now) {
        var still = Store.approvals(now).filter(function (a) { return a.key === current.key && a.at === current.at; })[0];
        if (!still) return false;

        if (current.type === 'job') {
          var j = Store.job(now, current.id);
          if (j.proposed) {
            if (ok) {
              j.criteria = j.proposed;
              now.list.forEach(function (c) {
                if (c.job !== j.id || c.status !== 'cv') return;
                c.ai = Store.score(c.fields, j);
                c.log.push({ at: new Date().toISOString(), who: 'Hệ thống', text: 'AI chấm lại theo tiêu chí mới' });
              });
            }
            delete j.proposed;
          } else {
            j.status = ok ? 'open' : act === 'return' ? 'draft' : 'rejected';
          }
          j.note = reason;
        } else if (current.type === 'account') {
          var u = Store.account(now, current.id);
          if (ok) {
            u.role = u.pending.role; u.dept = u.pending.dept; u.active = true;
            // Vừa thành Trưởng phòng thì hồ sơ của chính người đó không chờ họ tự duyệt.
            if (u.role === 'tp') now.contracts.forEach(function (k) {
              if (k.status === 'tp' && k.fields.code === u.code) { k.status = 'gd'; k.self = true; }
            });
          }
          delete u.pending;
        } else {
          var c = Store.find(now, current.id);
          if (ok) {
            if (Contracts.ofCandidate(now, current.id).length) return false;
            now.list = now.list.filter(function (x) { return x.id !== current.id; });
          } else {
            delete c.del;
            c.log.push({ at: new Date().toISOString(), who: 'Giám đốc', text: 'Từ chối xóa hồ sơ: ' + reason });
          }
        }
      });
    });
})(jQuery);
