/* Màn Chi tiết hồ sơ */
(function ($) {
  'use strict';

  var esc = UI.esc, icon = UI.icon, button = UI.button;
  var id = new URLSearchParams(location.search).get('id') || 'UV-0042';
  var tab = new URLSearchParams(location.search).get('tab') === 'cv' ? 'cv' : '', doc = 'cv', s, c, job, app;

  function defaultTab() {
    return { cv: 'cv', schedule: 'interview', interview: 'interview', ivRejected: 'interview', returned: 'decision', director: 'decision', hired: 'decision' }[c.status] || 'info';
  }

  function steps() {
    var at = Store.STATUS[c.status][2];
    var failed = /Rejected|declined|duplicate/.test(c.status);
    return '<ol class="steps">' + ['Số hóa', 'Vòng CV', 'Phỏng vấn', 'GĐ duyệt', 'Xong'].map(function (name, i) {
      var cls = i < at ? 'ok' : i === at ? (failed ? 'fail' : 'now') : '';
      return '<li class="' + cls + '"><b>' + (i < at ? icon('check') : i === at && failed ? icon('times') : i + 1) + '</b>' + name + '</li>';
    }).join('') + '</ol>';
  }

  function info() {
    return '<dl class="row mb-0">' + Store.FIELDS.map(function (f) {
      return '<dt class="col-sm-5 small font-weight-bold">' + f[1] + '</dt><dd class="col-sm-7 text-gray-800 text-break">' + (esc(c.fields[f[0]]) || '—') + '</dd>';
    }).join('') + '<dt class="col-sm-5 small font-weight-bold">Nguồn</dt><dd class="col-sm-7">' + esc(c.source) + '</dd></dl>';
  }

  function cv() {
    if (!c.ai) return '<p class="mb-0">AI chỉ tóm tắt và chấm sau khi HR xác nhận dữ liệu.</p>';
    // Sau khi đổi tiêu chí, chỉ xếp hạng chung những hồ sơ được chấm cùng bộ tiêu chí.
    var basis = function (o) { return o.ai.items.map(function (x) { return x.name + x.weight + x.must; }).join('|'); };
    var peers = s.list.filter(function (o) { return o.job === c.job && o.ai && basis(o) === basis(c); });
    var rank = peers.filter(function (o) { return o.ai.score > c.ai.score; }).length + 1;
    var missing = c.ai.items.some(function (x) { return x.must && !x.proof; });
    var color = c.ai.score >= 70 ? 'success' : c.ai.score >= 40 ? 'warning' : 'danger';

    return '<div class="card border-left-' + color + ' mb-3"><div class="card-body py-3">' +
        '<div class="text-xs font-weight-bold text-' + color + ' text-uppercase mb-1">Điểm AI · hạng ' + rank + '/' + peers.length + '</div>' +
        '<div class="row no-gutters align-items-center"><div class="col-auto h5 mb-0 mr-3 font-weight-bold text-gray-800" id="aiScore">' + c.ai.score + '/100</div>' +
        '<div class="col"><div class="progress progress-sm"><div class="progress-bar bg-' + color + '" style="width:' + c.ai.score + '%"></div></div></div></div></div></div>' +
      (missing ? '<div class="alert alert-warning small">Chưa thấy tiêu chí bắt buộc. AI chỉ cảnh báo, không tự loại.</div>' : '') +
      '<h6 class="font-weight-bold text-gray-800">Tóm tắt</h6><p>' + esc(c.ai.summary) + '</p>' +
      '<h6 class="font-weight-bold text-gray-800">Đối chiếu yêu cầu</h6><div class="table-responsive"><table class="table table-sm table-bordered">' +
      '<thead><tr><th>Tiêu chí</th><th>Trọng số</th><th>Căn cứ trong CV</th></tr></thead><tbody>' +
      c.ai.items.map(function (x) {
        return '<tr><td>' + esc(x.name) + (x.must ? ' <span class="badge badge-light border">Bắt buộc</span>' : '') + '</td><td>' + x.weight + '%</td><td>' +
          (x.proof ? icon('check', 'text-success mr-1') + esc(x.proof) : icon('times', 'text-danger mr-1') + 'Không tìm thấy') + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="small mb-0">AI không dùng tên, ngày sinh, giới tính, ảnh và địa chỉ để chấm.</p>' +
      (c.status === 'cv' && s.role === 'tp'
        ? '<div class="form-group mt-3 mb-0"><label for="reason">Lý do (bắt buộc khi loại)</label><textarea class="form-control" id="reason"></textarea></div>'
        : c.cvReason ? '<p class="mt-3 mb-0"><b>Lý do loại:</b> ' + esc(c.cvReason) + '</p>' : '');
  }

  function decided() { return typeof c.verdict === 'boolean'; }

  function interview() {
    if (c.status === 'schedule') {
      return s.role === 'hr'
        ? '<div class="form-group mb-0"><label for="when">Ngày giờ phỏng vấn *</label><input type="datetime-local" class="form-control" id="when"></div>'
        : '<p class="mb-0">Chờ HR xếp lịch.</p>';
    }
    if (!c.interviewAt) return '<p class="mb-0">Hồ sơ chưa tới vòng phỏng vấn.</p>';

    var body;
    if (c.status === 'interview' && s.role === 'tp') {
      body = '<fieldset><legend class="small font-weight-bold">Kết quả *</legend>' + [[true, 'Đạt'], [false, 'Không đạt']].map(function (o) {
        return '<div class="custom-control custom-radio custom-control-inline"><input class="custom-control-input" type="radio" name="pass" id="pass' + o[0] + '" value="' + o[0] + '">' +
          '<label class="custom-control-label" for="pass' + o[0] + '">' + o[1] + '</label></div>';
      }).join('') + '</fieldset><p class="small mt-2 mb-0">Đạt: chuyển Giám đốc duyệt cuối. Không đạt: loại hồ sơ, kết thúc quy trình.</p>';
    } else if (decided()) {
      body = '<span class="badge badge-' + (c.verdict ? 'success">Đạt' : 'danger">Không đạt') + '</span>';
    } else {
      body = '<p class="small mb-0">Chờ Trưởng phòng duyệt.</p>';
    }
    return '<p class="small">' + icon('calendar-alt', 'mr-1') + UI.dateTime(c.interviewAt) + '</p>' +
      '<div class="card border-left-primary" id="verdict"><div class="card-body py-3">' +
      '<div class="text-xs font-weight-bold text-uppercase mb-2">Trưởng phòng duyệt phỏng vấn</div>' + body + '</div></div>';
  }

  function rejectModal() {
    return '<div class="modal fade" id="rejectModal" tabindex="-1" role="dialog" aria-labelledby="rejectTitle" aria-hidden="true">' +
      '<div class="modal-dialog modal-dialog-centered" role="document"><div class="modal-content">' +
        '<div class="modal-header"><h5 class="modal-title" id="rejectTitle">Xác nhận loại ứng viên này?</h5>' +
          '<button type="button" class="close" data-dismiss="modal" aria-label="Đóng">&times;</button></div>' +
        '<div class="modal-body text-break"><p class="font-weight-bold text-gray-800 mb-1">' + esc(c.fields.name) + ' · ' + c.id + '</p>' +
          '<p>' + esc(job.title) + '</p>' +
          '<p class="mb-0">Kết quả <b class="text-danger">Không đạt</b> sẽ kết thúc quy trình, không chuyển Giám đốc và không thể hoàn tác.</p></div>' +
        '<div class="modal-footer"><button type="button" class="btn btn-secondary btn-sm" data-dismiss="modal" id="cancelReject">Hủy</button>' +
          button('confirmReject', 'Loại ứng viên', 'danger', 'times') + '</div>' +
      '</div></div></div>';
  }

  function decision() {
    if (!decided()) return '<p class="mb-0">Hồ sơ chưa tới bước quyết định.</p>';

    var html = '<div class="alert alert-' + (c.verdict ? 'success' : 'danger') + '" id="verdictAlert">' +
      '<div class="small">Trưởng phòng duyệt phỏng vấn</div><b>' +
      icon(c.verdict ? 'check-circle' : 'times-circle', 'mr-1') + (c.verdict ? 'ĐẠT' : 'KHÔNG ĐẠT') + '</b></div>';

    if (c.gdNote) html += '<div class="alert alert-info small text-break"><b>Ý kiến Giám đốc:</b> ' + esc(c.gdNote) + '</div>';

    if (c.status === 'director' && Store.hired(s, job) >= job.need) html += '<div class="alert alert-warning small">Vị trí đã tuyển đủ người.</div>';
    if (c.status === 'returned' && s.role === 'hr') {
      html += '<div class="form-group mb-0"><label for="hrNote">Phản hồi của HR *</label><textarea class="form-control" id="hrNote"></textarea></div>';
    } else if (c.hrNote) {
      html += '<div class="alert alert-light border small text-break"><b>Phản hồi của HR:</b> ' + esc(c.hrNote) + '</div>';
    }
    if (c.status === 'director' && s.role === 'gd') {
      html += '<div class="form-group mb-0"><label for="reason">Ý kiến (bắt buộc khi trả lại, từ chối)</label><textarea class="form-control" id="reason"></textarea></div>';
    }
    if (c.status === 'hired' && s.role === 'hr') {
      html += c.cccd
        ? '<p class="small text-success">' + icon('check', 'mr-1') + 'Đã thu CCCD. Hồ sơ thành Đã nhận việc khi hợp đồng thử việc hoặc lao động được lưu kho.</p>'
        : '<div class="form-group"><label for="cccdFile">Ảnh CCCD (không gửi qua AI)</label><input type="file" class="form-control-file" id="cccdFile" accept="image/png,image/jpeg"></div>';
    }
    var linked = Contracts.ofCandidate(s, c.id);
    if (linked.length) {
      html += '<div id="linkedContracts"><div class="text-xs font-weight-bold text-uppercase mb-2">Hợp đồng</div>' + linked.map(function (k) {
        var name = esc(Contracts.TYPES[k.fields.type]) + ' · ' + k.id;
        return '<div class="small mb-2">' + (Contracts.canView(s, k) ? '<a href="chi-tiet-hop-dong.html?id=' + k.id + '">' + name + '</a>' : name) + ' ' + UI.contractBadge(k.status) + '</div>';
      }).join('') + '</div>';
    }
    return html;
  }

  function history() {
    return '<ul class="list-group list-group-flush">' + c.log.slice().reverse().map(function (l) {
      return '<li class="list-group-item px-0"><div class="small text-gray-500">' + UI.dateTime(l.at) + ' · ' + esc(l.who) + '</div>' + esc(l.text) + '</li>';
    }).join('') + '</ul>';
  }

  function actions() {
    var r = s.role, st = c.status;
    if (c.del) return '';
    if (r === 'hr') {
      if (st === 'review') return '<a class="btn btn-primary btn-sm" href="so-hoa.html?id=' + c.id + '">Mở màn rà soát</a>';
      if (st === 'schedule') return button('schedule', 'Xếp lịch', 'primary', 'calendar-check');
      if (st === 'returned') return button('resubmit', 'Trình lại Giám đốc', 'primary', 'paper-plane');
      if (st === 'hired') {
        return button('askDecline', 'Ứng viên từ chối', 'secondary', 'user-times') + (c.cccd
          ? '<a class="btn btn-primary btn-sm ml-2 my-1" id="createContract" href="hop-dong.html?uv=' + c.id + '">' + icon('file-signature', 'mr-1') + 'Tạo hợp đồng</a>'
          : button('saveCccd', 'Lưu CCCD', 'success', 'id-card'));
      }
    }
    if (r === 'tp' && st === 'cv') return button('cvReject', 'Loại', 'danger', 'times') + button('cvPass', 'Đạt, vào phỏng vấn', 'success', 'check');
    if (r === 'tp' && st === 'interview') return button('evaluate', 'Xác nhận kết quả', 'primary', 'check');
    if (r === 'gd' && st === 'director') return button('gdReject', 'Từ chối', 'danger', 'times') + button('gdReturn', 'Trả lại HR', 'secondary', 'undo') + button('gdApprove', 'Duyệt tuyển', 'success', 'check');
    return '';
  }

  function render(state) {
    s = state;
    var visible = s.list.filter(function (o) { return Store.canView(s, o); });
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ ứng viên.'));
      return;
    }

    var picker = '<div class="d-sm-flex align-items-center justify-content-between mb-4"><h1 class="h3 mb-3 mb-sm-0 text-gray-800">Chi tiết hồ sơ</h1>' +
      '<select class="custom-select custom-select-sm w-auto mw-100" id="picker" aria-label="Chọn hồ sơ"><option value="">Chọn hồ sơ…</option>' +
      visible.map(function (o) {
        return '<option value="' + o.id + '"' + (o.id === id ? ' selected' : '') + '>' + o.id + ' · ' + (esc(o.fields.name) || 'Chưa rõ tên') + ' · ' + Store.STATUS[o.status][0] + '</option>';
      }).join('') + '</select></div>';

    c = Store.find(s, id);
    if (!c || !Store.canView(s, c)) {
      $('#main').html(picker + UI.denied('Hồ sơ không tồn tại hoặc ngoài phạm vi của bạn. Hãy chọn hồ sơ khác.'));
      return;
    }
    job = Store.job(s, c.job);

    var docs = [['cv', 'CV']];
    if (c.diploma) docs.push(['degree', 'Bằng cấp']);
    if (s.role !== 'tp' && (c.status === 'hired' || c.status === 'done')) docs.push(['cccd', 'CCCD']);
    if (!docs.some(function (d) { return d[0] === doc; })) doc = 'cv';

    tab = tab || defaultTab();
    var panes = [['info', 'Thông tin', info], ['cv', 'CV', cv], ['interview', 'Phỏng vấn', interview], ['decision', 'Quyết định', decision], ['history', 'Lịch sử', history]];
    var act = actions();

    $('#main').html(picker +
      '<div class="d-flex justify-content-between align-items-center mb-3"><a class="small" href="danh-sach.html">' + icon('arrow-left', 'mr-1') + 'Về danh sách</a>' +
        (s.role === 'hr' && !c.del && !Contracts.ofCandidate(s, c.id).length ? '<button class="btn btn-link btn-sm text-danger p-0" data-act="askDelete">' + icon('trash', 'mr-1') + 'Đề nghị xóa hồ sơ</button>' : '') + '</div>' +
      (c.del ? '<div class="alert alert-danger" id="delAlert">Hồ sơ đang chờ Giám đốc duyệt xóa, tạm dừng mọi thao tác. Lý do: ' + esc(c.del.reason) +
        (s.role === 'gd' ? ' <a class="alert-link" href="cho-duyet.html?item=del:' + c.id + '">Mở để duyệt</a>' : '') + '</div>' : '') +
      '<div class="card shadow mb-4"><div class="card-body"><div class="row align-items-center"><div class="col-xl-5 mb-3 mb-xl-0">' +
        '<div class="text-xs font-weight-bold text-primary text-uppercase mb-1">' + c.id + '</div>' +
        '<h2 class="h4 font-weight-bold text-gray-800 text-break">' + (esc(c.fields.name) || 'Chưa rõ tên') + '</h2>' +
        '<div class="mb-2">' + esc(job.title) + ' · Phòng ' + esc(job.dept) + '</div><span id="status">' + UI.badge(c.status) + '</span>' +
        '</div><div class="col-xl-7">' + steps() + '</div></div></div></div>' +
      '<div class="row"><div class="col-lg-6 order-2 order-lg-1"><div class="card shadow mb-4">' +
        '<div class="card-header py-3 d-flex align-items-center justify-content-between"><h6 class="m-0 font-weight-bold text-primary">Tài liệu gốc</h6>' +
          '<button class="btn btn-link btn-sm p-0" data-act="zoom">' + icon('search-plus', 'mr-1') + 'Phóng to</button></div>' +
        '<div class="card-body"><ul class="nav nav-pills mb-3" id="docs">' + docs.map(function (d) {
          return '<li class="nav-item"><a href="#" class="nav-link py-1' + (d[0] === doc ? ' active' : '') + '" data-doc="' + d[0] + '">' + d[1] + '</a></li>';
        }).join('') + '</ul><div class="doc-view">' + UI.paper(c, doc) + '</div><div class="small mt-2 text-break">' + esc(c.file) + '</div></div></div></div>' +
      '<div class="col-lg-6 order-1 order-lg-2"><div class="card shadow mb-4"><div class="card-header pb-0 border-bottom-0"><ul class="nav nav-tabs">' +
        panes.map(function (p) {
          return '<li class="nav-item"><a href="#" class="nav-link px-2' + (p[0] === tab ? ' active' : '') + '" data-tab="' + p[0] + '">' + p[1] + '</a></li>';
        }).join('') + '</ul></div><div class="card-body">' + panes.map(function (p) {
          return '<section data-pane="' + p[0] + '"' + (p[0] === tab ? '' : ' hidden') + '>' + p[2]() + '</section>';
        }).join('') + '</div>' +
        (act ? '<div class="card-footer bg-white text-right action-bar" id="actions">' + act + '</div>' : '') +
      '</div></div></div>' + (s.role === 'tp' && c.status === 'interview' ? rejectModal() : '') +
      (s.role === 'hr' && c.status === 'hired' ? UI.modal('declineModal', 'Ứng viên từ chối nhận việc?',
        '<p class="mb-0">Hồ sơ kết thúc. Mọi hợp đồng chưa lưu kho của ứng viên này cũng bị hủy.</p>',
        button('declined', 'Xác nhận từ chối', 'danger', 'user-times')) : '') +
      (s.role === 'hr' && !c.del ? UI.modal('deleteModal', 'Đề nghị xóa hồ sơ',
        '<label for="deleteReason">Lý do *</label><textarea class="form-control" id="deleteReason"></textarea><p class="small mt-2 mb-0">Hồ sơ chỉ bị xóa khi Giám đốc duyệt.</p>',
        button('requestDelete', 'Gửi đề nghị', 'danger', 'paper-plane')) : ''));
  }

  function showTab(name) {
    tab = name;
    $('[data-tab]').each(function () { $(this).toggleClass('active', $(this).data('tab') === name); });
    $('[data-pane]').each(function () { this.hidden = $(this).data('pane') !== name; });
  }

  function need(selector, pane, message) {
    showTab(pane);
    $(selector).first().trigger('focus');
    UI.toast(message, 'danger');
  }

  app = UI.mount('detail', render);
  app.refresh();

  $('body').on('click', '[data-role]', function () { tab = ''; app.refresh(); });

  $('#main')
    .on('change', '#picker', function () {
      if (!this.value) return;
      id = this.value; tab = ''; doc = 'cv';
      try { window.history.replaceState(null, '', '?id=' + id); } catch (e) { /* một số trình duyệt chặn với file:// */ }
      app.refresh();
    })
    .on('click', '[data-tab]', function (e) { e.preventDefault(); showTab($(this).data('tab')); })
    .on('click', '[data-doc]', function (e) {
      e.preventDefault();
      doc = $(this).data('doc');
      $('[data-doc]').removeClass('active');
      $(this).addClass('active');
      $('.doc-view').html(UI.paper(c, doc));
    })
    .on('click', '[data-act]', function () {
      var act = $(this).data('act'), from = c.status;
      var reason = ($('#reason').val() || '').trim();
      var picked = $('input[name=pass]:checked').val();

      function move(to, text, extra) {
        tab = '';
        app.update(id, from, text, function (x, now) { x.status = to; if (extra) extra(x, now); });
      }

      switch (act) {
        case 'zoom': $('.paper').toggleClass('zoom'); break;
        case 'askDelete': $('#deleteModal').modal('show'); break;
        case 'requestDelete':
          var why = ($('#deleteReason').val() || '').trim();
          if (!why) return UI.toast('Cần ghi lý do xóa.', 'danger');
          UI.closeModal();
          if (Contracts.ofCandidate(Store.load(), id).length) return UI.toast('Không xóa được hồ sơ đã có hợp đồng.', 'danger');
          app.update(id, from, 'Đã đề nghị xóa hồ sơ', function (x) { x.del = { reason: why, at: new Date().toISOString() }; }); break;
        case 'cvPass': move('schedule', 'Đã duyệt CV, chờ HR xếp lịch'); break;
        case 'cvReject':
          if (!reason) return need('#reason', 'cv', 'Cần ghi lý do loại.');
          move('cvRejected', 'Đã loại ở vòng CV', function (x) { x.cvReason = reason; }); break;
        case 'schedule':
          var when = $('#when').val();
          if (!when || new Date(when) <= new Date()) return need('#when', 'interview', 'Chọn ngày giờ trong tương lai.');
          move('interview', 'Đã xếp lịch phỏng vấn', function (x) { x.interviewAt = when; x.confirmed = false; }); break;
        case 'evaluate':
          if (picked === undefined) return need('input[name=pass]', 'interview', 'Cần chọn Đạt hoặc Không đạt.');
          if (picked === 'false') {
            // Đặt focus ở Hủy để bấm Enter liên tiếp không loại nhầm.
            $('#rejectModal').one('shown.bs.modal', function () { $('#cancelReject').trigger('focus'); }).modal('show');
            break;
          }
          move('director', 'Phỏng vấn Đạt, chuyển Giám đốc duyệt cuối', function (x) { x.verdict = true; }); break;
        case 'confirmReject':
          // render() thay toàn bộ #main nên phải tự gỡ lớp nền của modal.
          $('#rejectModal').modal('hide');
          $('.modal-backdrop').remove();
          $('body').removeClass('modal-open').css('padding-right', '');
          move('ivRejected', 'Phỏng vấn Không đạt, loại hồ sơ', function (x) { x.verdict = false; }); break;
        case 'resubmit':
          var reply = ($('#hrNote').val() || '').trim();
          if (!reply) return need('#hrNote', 'decision', 'Cần ghi phản hồi cho Giám đốc.');
          move('director', 'Đã phản hồi và trình lại Giám đốc', function (x) { x.hrNote = reply; }); break;
        case 'gdApprove':
          move('hired', 'Giám đốc đã duyệt tuyển', function (x) { x.gdNote = reason; }); break;
        case 'gdReturn':
        case 'gdReject':
          if (!reason) return need('#reason', 'decision', 'Cần ghi ý kiến.');
          move(act === 'gdReturn' ? 'returned' : 'gdRejected', act === 'gdReturn' ? 'Giám đốc trả lại HR' : 'Giám đốc từ chối',
            function (x) { x.gdNote = reason; }); break;
        case 'askDecline': $('#declineModal').modal('show'); break;
        case 'declined':
          UI.closeModal();
          move('declined', 'Ghi nhận ứng viên từ chối', function (x, now) {
            Contracts.ofCandidate(now, x.id).forEach(function (k) {
              if (k.status === 'stored') return;
              k.status = 'cancelled';
              k.log.push({ at: new Date().toISOString(), who: 'Hệ thống', text: 'Hủy vì ứng viên từ chối nhận việc' });
            });
          }); break;
        case 'saveCccd':
          var file = $('#cccdFile')[0].files[0];
          if (!file || !/\.(jpe?g|png)$/i.test(file.name)) return need('#cccdFile', 'decision', 'Cần chọn ảnh CCCD (JPG hoặc PNG).');
          app.update(id, from, 'Đã thu CCCD', function (x) { x.cccd = file.name; }); break;
      }
    });
})(jQuery);
