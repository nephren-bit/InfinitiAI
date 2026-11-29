/* Màn Hồ sơ nhân viên: tải hồ sơ và theo dõi.
   Luồng tải: chọn file → đọc chữ trên máy HR → quy tắc điền form → tạo 2 bản che → HR kiểm tra vùng che → tải lên.
   File gốc chưa che vào kho khóa, app không mở lại được. */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, q = new URLSearchParams(location.search);
  var filter = q.get('status') || 'active', replaceId = q.get('replace'), s, app;
  // Trạng thái lượt tải đang làm, giữ qua các lần vẽ lại màn.
  var job = { step: 'pick', file: null, type: '', dept: '' };

  function options(list, selected) {
    return list.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === selected ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('');
  }

  function target() { return replaceId ? C.find(s, replaceId) : null; }

  function pickStep() {
    var old = target();
    return '<div class="row"><div class="col-lg-5 mb-3 mb-lg-0"><label class="drop-zone mb-0" id="drop">' +
        '<input type="file" id="contractFile" accept=".pdf,.jpg,.jpeg,.png">' + UI.icon('file-upload', 'fa-3x text-gray-300 mb-3') +
        '<span class="d-block font-weight-bold text-primary" id="contractFileName">' + (job.file ? esc(job.file.name) : 'Đẩy file hồ sơ (bản cuối)') + '</span>' +
        '<span class="d-block small mt-2">PDF, JPG, PNG · tối đa 10 MB</span></label>' +
        '<p class="small mt-2 mb-0">Chưa có file? <a href="du-lieu-mau/" target="_blank" rel="noopener">Tải file mẫu để thử</a> (dữ liệu giả).</p></div>' +
      '<div class="col-lg-7"><div class="form-row">' +
        '<div class="form-group col-md-6"><label for="cType">Loại hồ sơ *</label><select class="custom-select" id="cType"' + (old ? ' disabled' : '') + '>' +
          options([['', 'Chọn loại…']].concat(Object.keys(C.TYPES).map(function (t) { return [t, C.TYPES[t]]; })), old ? old.fields.type : job.type) + '</select></div>' +
        '<div class="form-group col-md-6"><label for="cDept">Phòng ban *</label><select class="custom-select" id="cDept">' +
          options([['', 'Chọn phòng ban…']].concat(Store.DEPTS.map(function (d) { return [d, d]; })), old ? old.fields.dept : job.dept) + '</select></div>' +
      '</div><p class="small">Chữ được đọc ngay trên máy của bạn, file không gửi tới dịch vụ AI bên ngoài. Sau khi đọc, bạn kiểm tra vùng che rồi mới tải lên.</p>' +
      '<div class="text-right">' + (old ? '<a class="btn btn-sm btn-light border mr-1" href="chi-tiet-hop-dong.html?id=' + old.id + '">Hủy</a>' : '') +
        UI.button('read', 'Đọc file và che dữ liệu', 'primary', 'search') + '</div></div></div>';
  }

  function readingStep() {
    return '<p class="mb-2" id="ocrText">' + esc(job.text || 'Đang chuẩn bị…') + '</p>' +
      '<div class="progress mb-2"><div class="progress-bar" id="ocrBar" role="progressbar" style="width:' + (job.pct || 0) + '%" aria-valuenow="' + (job.pct || 0) + '" aria-valuemin="0" aria-valuemax="100"></div></div>' +
      '<p class="small mb-0">' + esc(job.file.name) + ' · ' + esc(C.TYPES[job.type]) + '</p>';
  }

  // Ảnh xem trước; ở bản Trưởng phòng, mỗi dòng chữ là một vùng bấm để che hoặc bỏ che.
  function preview(copy) {
    var img = job[copy], lines = '';
    if (copy === 'tp') {
      job.result.pages.forEach(function (p, pi) {
        p.lines.forEach(function (l, li) {
          var key = pi + ':' + li, on = job.tpLines.indexOf(key) >= 0;
          var r = OCR.lineRect(job.result, { page: pi, index: li });
          lines += '<button type="button" class="ocr-line' + (on ? ' on' : '') + '" data-line="' + key + '" title="' + (on ? 'Bỏ che dòng này' : 'Che dòng này') + '" aria-pressed="' + on + '" style="left:' +
            (r.x / img.width * 100) + '%;top:' + ((img.offsets[pi] + r.y) / img.height * 100) + '%;width:' + (r.w / img.width * 100) + '%;height:' + (r.h / img.height * 100) + '%"></button>';
        });
      });
    }
    return '<div class="doc-view p-2"><div class="ocr-preview"><div class="ocr-stage"><img src="' + img.url + '" alt="Xem trước ' + (copy === 'luu' ? 'bản lưu' : 'bản Trưởng phòng') + '">' + lines + '</div></div></div>';
  }

  function checkStep() {
    var x = job.extracted, p = job.plan, found = [];
    if (p.found.id) found.push('ảnh CCCD');
    if (p.found.salary) found.push('mức lương (' + p.found.salary + ' dòng)');
    if (p.found.dob) found.push('ngày sinh');
    var notes = p.warnings.concat(x.notes);
    return '<div class="alert alert-' + (notes.length ? 'warning' : 'info') + ' small">' +
        '<b>Đã đọc ' + job.result.pages.length + ' trang</b>, độ tin cậy trung bình ' + x.confidence + '%. Đã tự che: ' + (found.join(', ') || 'chưa tìm thấy vùng nào') + '.' +
        (job.result.skipped ? '<br>File dài hơn 4 trang, chỉ đọc 4 trang đầu.' : '') +
        notes.map(function (n) { return '<br>' + UI.icon('exclamation-triangle', 'mr-1') + esc(n); }).join('') + '</div>' +
      '<div class="row"><div class="col-lg-6"><h3 class="h6 font-weight-bold">Bản lưu · HR, Giám đốc xem</h3><p class="small">Che ảnh CCCD.</p>' + preview('luu') + '</div>' +
        '<div class="col-lg-6"><h3 class="h6 font-weight-bold mt-3 mt-lg-0">Bản Trưởng phòng</h3><p class="small">Che thêm lương và ngày sinh. Bấm vào một dòng để che hoặc bỏ che.</p>' + preview('tp') + '</div></div>' +
      '<div class="custom-control custom-checkbox mt-3"><input class="custom-control-input" type="checkbox" id="maskOk">' +
        '<label class="custom-control-label" for="maskOk">Đã kiểm tra: ảnh CCCD đã che ở cả hai bản; lương, ngày sinh không lộ ở bản Trưởng phòng</label></div>' +
      '<div class="text-right mt-2">' + UI.button('again', 'Chọn file khác', 'secondary', 'redo') + UI.button('send', job.sending ? 'Đang tải lên…' : 'Tải lên', 'success', 'upload', job.sending ? 'disabled' : '') + '</div>';
  }

  function uploadCard() {
    var old = target();
    var title = old ? 'Tải bản mới cho ' + old.id + ' · ' + C.TYPES[old.fields.type] : 'Tải hồ sơ nhân viên';
    var body = job.step === 'reading' ? readingStep() : job.step === 'check' ? checkStep() : pickStep();
    return '<div id="uploadCard">' + UI.card(title, body) + '</div>';
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ nhân viên.', 'tai-khoan.html'));
      return;
    }
    var old = target();
    if (replaceId && (!old || s.role !== 'hr' || ['review', 'returned'].indexOf(old.status) < 0)) {
      $('#main').html(UI.denied('Chỉ tải bản mới cho hồ sơ đang chờ rà soát hoặc bị trả lại.', 'hop-dong.html'));
      return;
    }
    var visible = s.contracts.filter(function (k) { return C.canView(s, k); });
    var shown = visible.filter(function (k) {
      if (filter === 'active') return k.status !== 'stored' && k.status !== 'cancelled';
      return filter === 'all' || filter.split(',').indexOf(k.status) >= 0;
    }).sort(function (a, b) { return b.id.localeCompare(a.id); });

    var statuses = Object.keys(C.STATUS).filter(function (key) {
      return key !== 'mask' && (s.role === 'hr' || ['review', 'cancelled'].indexOf(key) < 0);
    }).map(function (key) { return [key, C.STATUS[key][0]]; });

    $('#main').html(
      UI.head('Hồ sơ nhân viên', '<a class="btn btn-sm btn-outline-primary" href="kho-hop-dong.html">' + UI.icon('folder-open', 'mr-1') + 'Mở Kho hồ sơ</a>') +
      (s.role === 'hr' ? uploadCard() : '') +
      (replaceId ? '' : UI.card('Theo dõi hồ sơ',
        '<div class="form-group"><select class="custom-select custom-select-sm w-auto mw-100" id="contractFilter" aria-label="Lọc trạng thái">' +
          options([['active', 'Đang xử lý'], ['all', 'Tất cả']].concat(statuses), filter) + '</select></div>' +
        UI.table(['Hồ sơ', 'Nhân viên', 'Phòng ban', 'Trạng thái', ''], shown.map(function (k) {
          return [
            '<b class="text-gray-800">' + esc(C.TYPES[k.fields.type]) + '</b><div class="small">' + k.id + ' · v' + k.version + '</div>',
            esc(k.fields.name) + '<div class="small">' + (esc(k.fields.code) || 'Chưa có mã') + '</div>',
            esc(k.fields.dept), UI.contractBadge(k.status),
            '<a class="btn btn-sm btn-outline-primary" href="chi-tiet-hop-dong.html?id=' + k.id + '">Mở</a>'];
        }), 'Không có hồ sơ phù hợp.'))));
  }

  function redrawUpload() { $('#uploadCard').replaceWith(uploadCard()); }

  function choose(f) {
    job.file = null;
    $('#contractFileName').text('Đẩy file hồ sơ (bản cuối)');
    if (!f) return;
    if (!UI.validFile(f)) return UI.toast('Chỉ nhận PDF, JPG, PNG, tối đa 10 MB.', 'danger');
    job.file = f;
    $('#contractFileName').text(f.name);
  }

  function makeCopies() {
    var luu = job.plan.luu;
    var tp = luu.concat(job.tpLines.map(function (key) {
      var p = key.split(':');
      return OCR.lineRect(job.result, { page: Number(p[0]), index: Number(p[1]) });
    }));
    return Promise.all([OCR.render(job.result, luu), OCR.render(job.result, tp)]).then(function (r) {
      [job.luu, job.tp].forEach(function (old) { if (old) URL.revokeObjectURL(old.url); });
      r[0].url = URL.createObjectURL(r[0].blob);
      r[1].url = URL.createObjectURL(r[1].blob);
      job.luu = r[0];
      job.tp = r[1];
    });
  }

  function startRead() {
    var old = target();
    job.type = old ? old.fields.type : $('#cType').val();
    job.dept = $('#cDept').val();
    if (!job.file) return UI.toast('Cần chọn file hồ sơ.', 'danger');
    if (!job.type || !job.dept) return UI.toast('Cần chọn loại hồ sơ và phòng ban.', 'danger');
    job.step = 'reading';
    job.text = 'Đang chuẩn bị…';
    job.pct = 0;
    redrawUpload();
    OCR.read(job.file, function (text, pct) {
      job.text = text; job.pct = pct;
      $('#ocrText').text(text);
      $('#ocrBar').css('width', pct + '%').attr('aria-valuenow', pct);
    }).then(function (result) {
      job.result = result;
      job.extracted = OCR.extract(result, job.type, job.dept, s);
      job.plan = OCR.plan(result, job.type);
      job.tpLines = job.plan.tpLines.map(function (r) { return r.page + ':' + r.index; });
      return makeCopies();
    }).then(function () {
      job.step = 'check';
      redrawUpload();
    }).catch(function (e) {
      job.step = 'pick';
      redrawUpload();
      UI.toast('Không đọc được file: ' + Backend.message(e), 'danger');
    });
  }

  function send() {
    if (!$('#maskOk').prop('checked')) return UI.toast('Cần xác nhận đã kiểm tra vùng che.', 'danger');
    var old = target(), x = job.extracted;
    var id = old ? old.id : 'HS-' + String(s.nextContract).padStart(4, '0');
    var version = old ? old.version + 1 : 1;
    var dir = id + '/' + (version > 1 ? 'v' + version + '/' : '');
    var ext = (job.file.name.match(/\.(pdf|jpe?g|png)$/i) || ['', 'pdf'])[1].toLowerCase();
    var files = { goc: dir + 'goc.' + ext, luu: dir + 'luu.jpg', tp: dir + 'tp.jpg' };
    job.sending = true;
    redrawUpload();

    Backend.upload('ban-goc', files.goc, job.file, job.file.type || 'application/octet-stream')
      .then(function () { return Backend.upload('ban-luu', files.luu, job.luu.blob, 'image/jpeg'); })
      .then(function () { return Backend.upload('ban-tp', files.tp, job.tp.blob, 'image/jpeg'); })
      .then(function () {
        var now = new Date().toISOString(), fields = $.extend({}, x.fields, { dept: x.fields.dept || job.dept });
        var text = 'Tải hồ sơ v' + version + ': đọc chữ trên máy HR, che ảnh CCCD (bản lưu), lương và ngày sinh (bản Trưởng phòng)';
        var done = app.commit(old ? 'Đã tải bản mới v' + version + ', hồ sơ quay lại bước rà soát' : 'Đã tải hồ sơ, mời rà soát form', function (st) {
          if (st.role !== 'hr') return false;
          if (old) {
            var k = C.find(st, id);
            if (!k || k.version !== old.version) return false;
            $.extend(k, { status: 'review', version: version, file: job.file.name, fields: fields, doc: $.extend({}, fields), flags: x.flags, checked: {}, masks: [],
              files: files, skills: x.skills, ocr: { confidence: x.confidence, pages: job.result.pages.length }, self: false, at: now });
            delete k.tpOk; delete k.gdOk;
            k.log.push({ at: now, who: 'Hành chính-HR', text: text });
          } else {
            if (C.find(st, id)) return false;
            st.contracts.push({
              id: id, candidate: '', status: 'review', at: now, file: job.file.name, version: 1,
              fields: fields, doc: $.extend({}, fields), flags: x.flags, checked: {}, masks: [], comments: [],
              files: files, skills: x.skills, ocr: { confidence: x.confidence, pages: job.result.pages.length },
              log: [{ at: now, who: 'Hành chính-HR', text: text }]
            });
            st.nextContract++;
          }
        }, 'Tải hồ sơ nhân viên ' + id);
        if (!done) throw new Error('Dữ liệu đã thay đổi, hãy tải lại trang.');
        return Backend.flush();
      })
      .then(function () {
        var k = C.find(Store.load(), id);
        if (k && k.version === version) location.href = 'chi-tiet-hop-dong.html?id=' + id;
        else { job.sending = false; redrawUpload(); }
      })
      .catch(function (e) {
        job.sending = false;
        redrawUpload();
        UI.toast('Tải lên chưa xong: ' + Backend.message(e), 'danger');
      });
  }

  app = UI.mount('contract', render);
  app.refresh();

  $('#main')
    .on('change', '#contractFilter', function () { filter = this.value; app.refresh(); })
    .on('change', '#contractFile', function () { choose(this.files[0]); })
    .on('change', '#cType', function () { job.type = this.value; })
    .on('change', '#cDept', function () { job.dept = this.value; })
    .on('dragover', '#drop', function (e) { e.preventDefault(); $(this).addClass('over'); })
    .on('dragleave', '#drop', function () { $(this).removeClass('over'); })
    .on('drop', '#drop', function (e) { e.preventDefault(); $(this).removeClass('over'); choose(e.originalEvent.dataTransfer.files[0]); })
    .on('click', '[data-line]', function () {
      var key = String($(this).data('line')), i = job.tpLines.indexOf(key);
      if (i < 0) job.tpLines.push(key); else job.tpLines.splice(i, 1);
      makeCopies().then(function () { redrawUpload(); UI.toast(i < 0 ? 'Đã che thêm một dòng ở bản Trưởng phòng' : 'Đã bỏ che một dòng', 'info'); });
    })
    .on('click', '[data-act]', function () {
      var act = $(this).data('act');
      if (act === 'read') startRead();
      if (act === 'again') { job = { step: 'pick', file: null, type: job.type, dept: job.dept }; redrawUpload(); }
      if (act === 'send' && !job.sending) send();
    });
})(jQuery);
