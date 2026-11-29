/* Màn Số hóa: hàng chờ và đối chiếu dữ liệu AI trích xuất */
(function ($) {
  'use strict';

  var esc = UI.esc, icon = UI.icon, button = UI.button;
  var id = new URLSearchParams(location.search).get('id');
  var filter = 'wait', s, c, app;

  function queue() {
    var groups = {
      wait: s.list.filter(function (o) { return o.status === 'review' && !o.unreadable; }),
      unreadable: s.list.filter(function (o) { return o.status === 'review' && o.unreadable; }),
      confirmed: s.list.filter(function (o) { return o.status !== 'review' && o.status !== 'duplicate'; })
    };
    var tiles = [['wait', 'Chờ rà soát', 'warning', 'clipboard-list'], ['unreadable', 'AI không đọc được', 'danger', 'eye-slash'], ['confirmed', 'Đã xác nhận', 'success', 'check-circle']];

    var rows = groups[filter].map(function (o) {
      var confirmed = o.status !== 'review', state;
      var flags = Object.keys(o.flags).length;
      if (confirmed) state = UI.badge(o.status);
      else if (o.unreadable) state = '<span class="badge badge-danger">Ảnh quá mờ</span>';
      else if (Store.duplicate(s, o)) state = '<span class="badge badge-warning">Có thể trùng</span>';
      else if (flags) state = '<span class="badge badge-info">' + flags + ' ô cần xem</span>';
      else state = '<span class="badge badge-success">Đọc đủ</span>';

      if (o.del) state = '<span class="badge badge-danger">Chờ duyệt xóa</span>';
      return [
        '<b class="text-gray-800">' + (esc(o.fields.name) || '(chưa rõ tên)') + '</b><div class="small">' + o.id + '</div>',
        esc(Store.job(s, o.job).title), esc(o.source), state,
        confirmed || o.del
          ? '<a class="btn btn-sm btn-outline-primary" href="ho-so-chi-tiet.html?id=' + o.id + '">Xem hồ sơ</a>'
          : '<button class="btn btn-sm btn-primary" data-open="' + o.id + '">' + (o.unreadable ? 'Nhập tay' : 'Rà soát') + '</button>'];
    });

    $('#main').html(
      '<div class="d-sm-flex align-items-center justify-content-between mb-4"><h1 class="h3 mb-3 mb-sm-0 text-gray-800">Số hóa hồ sơ</h1>' +
        button('openUpload', 'Tải hồ sơ giấy', 'primary', 'upload') + '</div>' +
      '<div class="row">' + tiles.map(function (t) {
        return '<div class="col-md-4 mb-4"><a href="#" class="card border-left-' + t[2] + ' shadow h-100 py-2 text-decoration-none" data-filter="' + t[0] + '">' +
          '<div class="card-body"><div class="row no-gutters align-items-center"><div class="col mr-2">' +
          '<div class="text-xs font-weight-bold text-' + t[2] + ' text-uppercase mb-1">' + t[1] + '</div>' +
          '<div class="h5 mb-0 font-weight-bold text-gray-800">' + groups[t[0]].length + '</div></div>' +
          '<div class="col-auto">' + icon(t[3], 'fa-2x text-gray-300') + '</div></div></div></a></div>';
      }).join('') + '</div>' +
      UI.card(tiles.filter(function (t) { return t[0] === filter; })[0][1],
        UI.table(['Ứng viên', 'Vị trí', 'Nguồn', 'Tình trạng', ''], rows, 'Không có hồ sơ.')) +
      uploadModal());
  }

  function uploadModal() {
    var jobs = s.jobs.filter(function (j) { return Store.accepting(s, j); });
    return '<div class="modal fade" id="uploadModal" tabindex="-1"><div class="modal-dialog"><div class="modal-content">' +
      '<div class="modal-header"><h5 class="modal-title">Tải hồ sơ giấy</h5><button class="close" data-dismiss="modal" aria-label="Đóng">&times;</button></div>' +
      '<div class="modal-body"><div class="form-group"><label for="upJob">Vị trí đã được duyệt *</label><select class="custom-select" id="upJob">' +
        jobs.map(function (j) { return '<option value="' + j.id + '">' + esc(j.title) + ' · ' + esc(j.dept) + '</option>'; }).join('') + '</select></div>' +
      '<div class="form-group"><label for="upCv">CV * (PDF, JPG, PNG, tối đa 10 MB)</label><input class="form-control-file" type="file" id="upCv" accept=".pdf,.jpg,.jpeg,.png"></div>' +
      '<div class="form-group"><label for="upDegree">Bằng cấp</label><input class="form-control-file" type="file" id="upDegree" accept=".pdf,.jpg,.jpeg,.png"></div>' +
      '<div class="alert alert-info small">Không scan CCCD chung với CV. CCCD chỉ thu sau khi trúng tuyển.</div>' +
      '<div class="custom-control custom-checkbox small"><input type="checkbox" class="custom-control-input" id="upConsent">' +
        '<label class="custom-control-label" for="upConsent">Ứng viên đã đồng ý cho xử lý dữ liệu cá nhân, bao gồm phân tích bằng AI *</label></div></div>' +
      '<div class="modal-footer"><button class="btn btn-secondary btn-sm" data-dismiss="modal">Hủy</button>' + button('upload', 'Bắt đầu số hóa', 'primary', 'magic') + '</div></div></div></div>';
  }

  function review() {
    var job = Store.job(s, c.job);
    var inputs = Store.FIELDS.map(function (f) {
      var key = f[0], why = c.flags[key], star = key === 'name' ? ' *' : key === 'phone' || key === 'email' ? ' **' : '';
      return '<div class="form-group row mb-2"><label class="col-sm-4 col-form-label col-form-label-sm" for="f-' + key + '">' + f[1] + star + '</label><div class="col-sm-8">' +
        '<input class="form-control form-control-sm' + (why ? ' border-left-warning' : '') + '" id="f-' + key + '" data-field="' + key + '" value="' + esc(c.fields[key]) + '">' +
        (why ? '<div class="custom-control custom-checkbox small mt-1"><input class="custom-control-input" type="checkbox" id="ok-' + key + '" data-check="' + key + '"' +
          (c.checked && c.checked[key] ? ' checked' : '') + '><label class="custom-control-label" for="ok-' + key + '">' + esc(why) + ' · đã kiểm tra</label></div>' : '') +
        '</div></div>';
    }).join('');

    $('#main').html(
      '<div class="d-sm-flex align-items-center justify-content-between mb-4"><h1 class="h3 mb-2 mb-sm-0 text-gray-800">Rà soát ' + c.id + '</h1>' +
        '<button class="btn btn-sm btn-light border" data-act="back">' + icon('arrow-left', 'mr-1') + 'Về hàng chờ</button></div>' +
      '<p>' + esc(job.title) + ' · Phòng ' + esc(job.dept) + ' · ' + esc(c.source) + '</p><div id="dup"></div>' +
      '<div class="row"><div class="col-lg-6 order-2 order-lg-1">' +
        UI.card('Tài liệu gốc', '<div class="doc-view">' + UI.paper(c, 'cv') + '</div><div class="small mt-2 text-break">' + esc(c.file) + '</div>') + '</div>' +
      '<div class="col-lg-6 order-1 order-lg-2"><div class="card shadow mb-4"><div class="card-header py-3 d-flex justify-content-between">' +
        '<h6 class="m-0 font-weight-bold text-primary">' + (c.unreadable ? 'Nhập tay' : 'Dữ liệu AI trích xuất') + '</h6><span class="badge badge-warning" id="left"></span></div>' +
        '<div class="card-body">' + inputs + '<p class="small mb-0">* Bắt buộc. ** Cần ít nhất điện thoại hoặc email. Bấm vào một ô để xem vị trí trong CV.</p></div>' +
        '<div class="card-footer bg-white text-right action-bar">' + button('draft', 'Lưu nháp', 'secondary', 'save') +
          button('confirm', 'Xác nhận và chuyển phòng ban', 'primary', 'check') + '</div></div></div></div>' +
      '<div class="modal fade" id="compareModal" tabindex="-1"><div class="modal-dialog modal-lg"><div class="modal-content">' +
        '<div class="modal-header"><h5 class="modal-title">So sánh hồ sơ</h5><button class="close" data-dismiss="modal" aria-label="Đóng">&times;</button></div>' +
        '<div class="modal-body table-responsive" id="compareBody"></div><div class="modal-footer">' +
          button('notDuplicate', 'Không trùng', 'secondary', 'not-equal') + button('closeDuplicate', 'Đóng bản trùng', 'danger', 'clone') + '</div></div></div></div>');
    check();
  }

  function values() {
    var v = {};
    $('[data-field]').each(function () { v[$(this).data('field')] = this.value.trim(); });
    return v;
  }

  function checks() {
    var v = {};
    $('[data-check]').each(function () { v[$(this).data('check')] = this.checked; });
    return v;
  }

  function pendingDuplicate() {
    var d = Store.duplicate(s, c, values());
    return d && c.notDuplicateOf !== d.id ? d : null;
  }

  function check() {
    var n = $('[data-check]:not(:checked)').length, d = pendingDuplicate();
    $('#left').text(n ? n + ' ô cần kiểm tra' : '');
    $('#dup').html(d ? '<div class="alert alert-warning d-flex align-items-center justify-content-between"><span>' + icon('clone', 'mr-2') +
      'Có thể trùng ' + d.id + ' (cùng điện thoại hoặc email)</span><button class="btn btn-sm btn-warning ml-2" data-act="compare">So sánh</button></div>' : '');
  }

  function closeModal() {
    $('.modal').modal('hide');
    $('.modal-backdrop').remove();
    $('body').removeClass('modal-open').css('padding-right', '');
  }

  function render(state) {
    s = state;
    if (s.role !== 'hr') {
      $('#main').html(UI.denied('Chỉ Hành chính-HR được số hóa và rà soát hồ sơ.'));
      return;
    }
    c = id && Store.find(s, id);
    if (c && c.status === 'review' && !c.del) review(); else queue();
  }

  app = UI.mount('digitize', render);
  app.refresh();

  window.addEventListener('storage', function (e) {
    // Không vẽ lại khi HR đang nhập liệu hoặc đang chọn file.
    if (e.key === Store.KEY && !id && !$('.modal.show').length) app.refresh();
  });

  $('#main')
    .on('click', '[data-filter]', function (e) { e.preventDefault(); filter = $(this).data('filter'); queue(); })
    .on('click', '[data-open]', function () { id = $(this).data('open'); app.refresh(); window.scrollTo(0, 0); })
    .on('input', '[data-field]', check)
    .on('change', '[data-check]', check)
    .on('focus', '[data-field]', function () {
      $('[data-src]').removeClass('hit');
      $('[data-src="' + $(this).data('field') + '"]').addClass('hit');
    })
    .on('click', '[data-act]', function () {
      var act = $(this).data('act'), target = id;

      if (act === 'back') { id = null; app.refresh(); }
      if (act === 'openUpload') $('#uploadModal').modal('show');

      if (act === 'upload') {
        var file = $('#upCv')[0].files[0], degree = $('#upDegree')[0].files[0], jobId = $('#upJob').val();
        var bad = [file, degree].filter(Boolean).some(function (f) { return !/\.(pdf|jpe?g|png)$/i.test(f.name) || f.size > 10485760 || !f.size; });
        if (!jobId || !file || bad) return UI.toast('Cần chọn vị trí và file PDF, JPG, PNG hợp lệ, tối đa 10 MB.', 'danger');
        if (!$('#upConsent').prop('checked')) return UI.toast('Cần xác nhận ứng viên đã đồng ý.', 'danger');
        var now = Store.load();
        var created = Store.addCandidate(now, { job: jobId, source: 'HR tải', file: file.name, diploma: degree });
        if (!Store.save(now)) return UI.toast('Trình duyệt không cho lưu dữ liệu.', 'danger');
        id = created;
        closeModal();
        app.refresh();
        UI.toast('AI mô phỏng đã trích xuất xong.');
      }

      if (act === 'draft') {
        var draft = values(), ticked = checks();
        app.update(id, 'review', 'Đã lưu nháp rà soát', function (x) { x.fields = draft; x.checked = ticked; });
      }

      if (act === 'confirm') {
        var v = values();
        if (!v.name || (!v.phone && !v.email)) return UI.toast('Cần họ tên và điện thoại hoặc email.', 'danger');
        if ($('[data-check]:not(:checked)').length) return UI.toast('Còn ô AI đánh dấu chưa được kiểm tra.', 'danger');
        if (pendingDuplicate()) return UI.toast('Cần xử lý cảnh báo trùng trước.', 'danger');
        id = null;
        app.update(target, 'review', 'Đã xác nhận và chuyển phòng ban', function (x, state) {
          x.fields = v;
          x.status = 'cv';
          x.ai = Store.score(v, Store.job(state, x.job));
        });
      }

      if (act === 'compare') {
        var d = pendingDuplicate(), mine = values();
        $('#compareBody').html('<table class="table table-sm table-bordered"><thead><tr><th>Thông tin</th><th>' + c.id + '</th><th>' + d.id + '</th></tr></thead><tbody>' +
          Store.FIELDS.map(function (f) {
            return '<tr><th>' + f[1] + '</th><td>' + esc(mine[f[0]]) + '</td><td>' + esc(d.fields[f[0]]) + '</td></tr>';
          }).join('') + '</tbody></table>');
        $('#compareModal').modal('show');
      }

      if (act === 'notDuplicate' || act === 'closeDuplicate') {
        var other = pendingDuplicate(), current = values(), currentChecks = checks(), closing = act === 'closeDuplicate';
        if (!other) return;
        closeModal();
        if (closing) id = null;
        app.update(target, 'review', closing ? 'Đã đóng vì trùng ' + other.id : 'Xác nhận không trùng ' + other.id, function (x) {
          x.fields = current;
          x.checked = currentChecks;
          if (closing) x.status = 'duplicate'; else x.notDuplicateOf = other.id;
        });
      }
    });
})(jQuery);
