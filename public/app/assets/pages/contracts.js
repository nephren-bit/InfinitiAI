/* Màn Hồ sơ nhân viên: tải hồ sơ và theo dõi.
   Luồng tải: chọn một hoặc nhiều file → đọc chữ lần lượt trên máy HR → tự nhận loại hồ sơ, quy tắc điền form
   → HR xem lại bảng hàng chờ → tải lên. Mỗi file thành một hồ sơ "Chờ rà soát", HR rà soát từng hồ sơ như cũ.
   Tải nhiều file (149A–155A): bộ hồ sơ của một nhân viên, tối đa 10 file, dùng chung phòng ban và mã nhân viên;
   file lỗi thì bỏ qua và báo lại. Tải bản mới cho hồ sơ bị trả lại vẫn một file.
   Không che nội dung (103B). File gốc vào kho khóa, app không mở lại được. Bản xem trong app:
   bản lưu (kho ban-luu) cho HR, Trưởng phòng, Giám đốc; bản sao CCCD (kho ban-cccd) và phiếu thông tin (kho ban-phieu)
   chỉ HR và Giám đốc xem (101B, 109A). */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, q = new URLSearchParams(location.search);
  var filter = q.get('status') || 'active', replaceId = q.get('replace'), s, app;
  // Theo dõi hồ sơ gom theo nhân viên; các nhóm đang mở (theo mã NV, '' là nhóm chưa có mã).
  var openGroups = {};
  var MAX_FILES = 10;
  // Hai loại nhân viên tự khai, ưu tiên khi lấy họ tên, mã nhân viên chung cho cả lượt.
  var SELF = ['cv', 'info'];
  // Trạng thái lượt tải đang làm, giữ qua các lần vẽ lại màn.
  // items: [{ file, type, result, view, extracted, error, dup, id, sent }]
  var job = fresh();

  function fresh(keep) {
    // who: nhân viên của lượt khi file không ghi mã ('' chưa chọn, 'new' nhân viên mới, hoặc mã đã có); newCode: mã máy chủ cấp.
    return { step: 'pick', items: [], dept: keep ? keep.dept : '', code: keep ? keep.code : '', sel: 0, sending: false, who: '', newCode: '', people: [] };
  }

  function options(list, selected) {
    return list.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === selected ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('');
  }

  function typeOptions(selected) {
    return options([['', 'Chọn loại…']].concat(Object.keys(C.TYPES).map(function (t) { return [t, C.TYPES[t]]; })), selected);
  }

  function target() { return replaceId ? C.find(s, replaceId) : null; }

  /* ---------- Bước 1: chọn file ---------- */

  function pickStep() {
    var old = target(), n = job.items.length;
    var list = n ? '<ul class="list-unstyled small mt-2 mb-0" id="fileList">' + job.items.map(function (it, i) {
      return '<li class="d-flex align-items-center border-bottom py-1"><span class="flex-grow-1 text-truncate">' + UI.icon('file', 'mr-1 text-gray-400') + esc(it.file.name) + '</span>' +
        '<button type="button" class="btn btn-link btn-sm text-danger p-0 ml-2" data-rm="' + i + '" aria-label="Bỏ ' + esc(it.file.name) + '">Bỏ</button></li>';
    }).join('') + '</ul>' : '';
    return '<div class="row"><div class="col-lg-5 mb-3 mb-lg-0"><label class="drop-zone mb-0" id="drop">' +
        '<input type="file" id="contractFile" accept=".pdf,.jpg,.jpeg,.png"' + (old ? '' : ' multiple') + '>' + UI.icon('file-upload', 'fa-3x text-gray-300 mb-3') +
        '<span class="d-block font-weight-bold text-primary" id="contractFileName">' +
          (old ? (n ? esc(job.items[0].file.name) : 'Đẩy file bản mới (bản cuối)') : n ? 'Đã chọn ' + n + ' file · bấm để thêm' : 'Đẩy một hoặc nhiều file hồ sơ (bản cuối)') + '</span>' +
        '<span class="d-block small mt-2">PDF, JPG, PNG · tối đa 10 MB mỗi file' + (old ? '' : ' · tối đa ' + MAX_FILES + ' file mỗi lượt') + '</span></label>' + (old ? '' : list) +
        '<p class="small mt-2 mb-0">Chưa có file? <a href="du-lieu-mau/" target="_blank" rel="noopener">Tải file mẫu để thử</a> (dữ liệu giả).</p></div>' +
      '<div class="col-lg-7"><div class="form-row">' +
        (old ? '<div class="form-group col-md-6"><label for="cType">Loại hồ sơ</label><select class="custom-select" id="cType" disabled>' + typeOptions(old.fields.type) + '</select></div>' : '') +
        '<div class="form-group col-md-6"><label for="cDept">Phòng ban *</label><select class="custom-select" id="cDept">' +
          options([['', 'Chọn phòng ban…']].concat(Store.DEPTS.map(function (d) { return [d, d]; })), old ? old.fields.dept : job.dept) + '</select></div>' +
        (old ? '' : '<div class="form-group col-md-6"><label for="cCode">Mã nhân viên</label><input class="form-control" id="cCode" placeholder="Để trống: lấy từ file" value="' + esc(job.code) + '"></div>') +
      '</div><p class="small">' + (old ? '' : 'Chọn cả bộ hồ sơ của <b>một nhân viên</b> (hợp đồng, CV, bằng cấp, CCCD, phiếu thông tin…). App tự nhận loại từ tiêu đề file, bạn sửa được trước khi tải lên. ') +
        'Chữ được đọc ngay trên máy của bạn, file không gửi tới dịch vụ AI bên ngoài. Sau khi đọc, bạn xem lại rồi mới tải lên.</p>' +
      '<div class="text-right">' + (old ? '<a class="btn btn-sm btn-light border mr-1" href="chi-tiet-hop-dong.html?id=' + old.id + '">Hủy</a>' : '') +
        UI.button('read', n > 1 ? 'Đọc ' + n + ' file' : 'Đọc file', 'primary', 'search') + '</div></div></div>';
  }

  /* ---------- Bước 2: đang đọc ---------- */

  function readingStep() {
    return '<p class="mb-2" id="ocrText">' + esc(job.text || 'Đang chuẩn bị…') + '</p>' +
      '<div class="progress mb-2"><div class="progress-bar" id="ocrBar" role="progressbar" style="width:' + (job.pct || 0) + '%" aria-valuenow="' + (job.pct || 0) + '" aria-valuemin="0" aria-valuemax="100"></div></div>' +
      '<p class="small mb-0">' + job.items.length + ' file · phòng ' + esc(job.dept) + '</p>';
  }

  /* ---------- Bước 3: xem lại hàng chờ ---------- */

  function usable(it) { return !it.error && !it.dup && !it.sent && !!it.type; }

  function rowNote(it) {
    if (it.error) return '<span class="text-danger">' + UI.icon('times-circle', 'mr-1') + esc(it.error) + '</span>';
    if (it.dup) return '<span class="text-danger">' + UI.icon('times-circle', 'mr-1') + esc(it.dup) + '</span>';
    if (!it.type) return '<span class="text-warning">Chưa nhận ra loại, hãy chọn loại.</span>';
    var x = it.extracted, flagged = Object.keys(x.flags).length;
    return (flagged ? '<span class="badge badge-warning mr-1">' + flagged + ' ô cần kiểm tra</span>' : '<span class="badge badge-success mr-1">Đọc rõ</span>') +
      x.notes.map(function (n) { return '<div>' + UI.icon('exclamation-triangle', 'mr-1 text-warning') + esc(n) + '</div>'; }).join('');
  }

  function checkStep() {
    var old = target(), items = job.items, cur = items[job.sel];
    var ready = items.filter(usable).length, bad = items.filter(function (it) { return it.error || it.dup; }).length;
    var rows = items.map(function (it, i) {
      var f = it.extracted ? it.extracted.fields : {};
      // 162C: bảng gọn 4 cột để đặt cạnh khung xem trước.
      return [
        '<span class="small">' + esc(it.file.name) + '</span>' + (it.result ? '<div class="small text-gray-500 mb-1">' + it.result.pages.length + ' trang · tin cậy ' + it.extracted.confidence + '%</div>' : '') +
          (it.error ? '' : '<select class="custom-select custom-select-sm" data-ftype="' + i + '" aria-label="Loại hồ sơ của ' + esc(it.file.name) + '"' + (old ? ' disabled' : '') + '>' + typeOptions(it.type) + '</select>'),
        esc(f.name || '') + '<div class="small">' + (f.code ? esc(f.code) : job.who === 'new' && !it.error ? '<i>Mã mới</i>' : '') + '</div>',
        '<div class="small">' + rowNote(it) + '</div>',
        (it.view ? '<button type="button" class="btn btn-sm ' + (i === job.sel ? 'btn-primary' : 'btn-outline-primary') + ' mr-1 my-1" data-view="' + i + '">Xem</button>' : '') +
          (old ? '' : '<button type="button" class="btn btn-sm btn-outline-danger my-1" data-drop="' + i + '">Bỏ</button>')
      ];
    });
    var preview = cur && cur.view ? (function () {
      var restricted = cur.type && C.copyOf(cur.type).restricted;
      // 162C: khung xem trước bên phải bảng, vừa khít chiều cao màn hình; bấm ảnh để phóng to theo chiều rộng.
      return '<div class="preview-side"><h3 class="h6 font-weight-bold mb-1" id="copyTitle">' + esc(cur.file.name) + ' · ' +
          (restricted ? esc(C.TYPES[cur.type]) + ' · chỉ HR và Giám đốc xem' : 'Bản lưu · HR, Trưởng phòng, Giám đốc xem') + '</h3><p class="small mb-2">' +
          (restricted ? 'Trưởng phòng không thấy ảnh, chỉ thấy các ô không mật trên form.' + (C.direct(cur.type) ? ' HR xác nhận form là lưu kho, không qua duyệt.' : '') : 'Không che nội dung. File gốc vào kho khóa.') +
          (cur.result.skipped ? ' File dài hơn 4 trang, chỉ đọc 4 trang đầu.' : '') + ' Bấm ảnh để phóng to hoặc thu lại.</p>' +
        '<div class="doc-fit" id="previewBox" role="button" tabindex="0" aria-label="Phóng to hoặc thu nhỏ ảnh xem trước"><div class="ocr-stage"><img src="' + cur.view.url + '" alt="Xem trước ' + esc(cur.file.name) + '"></div></div></div>';
    })() : '';
    return '<div class="alert alert-' + (bad ? 'warning' : 'info') + ' small" id="batchInfo"><b>Đã đọc ' + items.length + ' file</b>' +
        (job.batchCode ? ' · mã nhân viên chung <b>' + esc(job.batchCode) + '</b>' : job.who === 'new' ? ' · nhân viên mới, máy chủ cấp mã khi tải lên' : '') +
        (job.batchName ? ' · ' + esc(job.batchName) : '') +
        ' · phòng ' + esc(job.dept) + '. ' + ready + ' file sẵn sàng tải lên' + (bad ? ', ' + bad + ' file lỗi sẽ bị bỏ qua' : '') + '.' +
        ' Mỗi file thành một hồ sơ "Chờ rà soát"; bạn rà soát form từng hồ sơ sau khi tải lên.</div>' +
      '<div class="row"><div class="col-lg-7 mb-3 mb-lg-0">' + whoBox() +
      UI.table(['File, loại hồ sơ', 'Nhân viên', 'Ghi chú', ''], rows, '') +
      '<div class="text-right mt-2">' + UI.button('again', 'Chọn lại', 'secondary', 'redo') +
        UI.button('send', job.sending === 'mã' ? 'Đang xin mã nhân viên…' : job.sending ? 'Đang tải lên ' + job.sending + '…' : ready > 1 ? 'Tải lên ' + ready + ' hồ sơ' : 'Tải lên', 'success', 'upload', job.sending || !ready ? 'disabled' : '') + '</div>' +
      '</div><div class="col-lg-5">' + preview + '</div></div>';
  }

  // File không ghi mã và HR để trống: chọn nhân viên đã có cùng họ tên, hoặc nhân viên mới (156A, 157A).
  function whoBox() {
    if (job.codeFrom !== 'pick' || job.newCode) return '';
    var n = job.people.length;
    var hint = n === 1 ? 'Họ tên trùng một nhân viên đã có. Kiểm tra đúng người, nếu không thì chọn nhân viên mới.'
      : n > 1 ? 'Có ' + n + ' nhân viên trùng họ tên, hãy chọn đúng người.'
      : 'File không ghi mã nhân viên và không trùng ai: máy chủ cấp mã mới khi tải lên.';
    return '<div class="form-group" id="whoBox"><label for="batchWho" class="small font-weight-bold mb-1">Nhân viên của lượt tải</label>' +
      '<select class="custom-select custom-select-sm mw-100 w-auto d-block" id="batchWho">' +
        (n > 1 && !job.who ? '<option value="">Chọn nhân viên…</option>' : '') +
        job.people.map(function (p) {
          return '<option value="' + esc(p.code) + '"' + (job.who === p.code ? ' selected' : '') + '>' + esc(p.code + ' · ' + p.name + ' · ' + p.dept) + '</option>';
        }).join('') +
        '<option value="new"' + (job.who === 'new' ? ' selected' : '') + '>Nhân viên mới (máy chủ cấp mã khi tải lên)</option></select>' +
      '<small class="form-text">' + hint + '</small></div>';
  }

  /* ---------- Bước 4: kết quả lượt tải nhiều file ---------- */

  function doneStep() {
    var sent = job.items.filter(function (it) { return it.sent; }), failed = job.items.filter(function (it) { return !it.sent; });
    return '<div class="alert alert-' + (failed.length ? 'warning' : 'success') + ' small" id="batchDone"><b>Đã tải lên ' + sent.length + ' hồ sơ</b>' +
        (failed.length ? ', ' + failed.length + ' file không tải lên' : '') + '. Mời rà soát form từng hồ sơ.</div>' +
      UI.table(['File', 'Hồ sơ', 'Kết quả', ''], job.items.map(function (it) {
        return [esc(it.file.name), it.sent ? '<b>' + it.id + '</b> · ' + esc(C.TYPES[it.type]) : '',
          it.sent ? '<span class="badge badge-warning">Chờ rà soát</span>' : '<span class="small text-danger">' + esc(it.error || it.dup || 'Chưa chọn loại') + '</span>',
          it.sent ? '<a class="btn btn-sm btn-outline-primary" data-review href="chi-tiet-hop-dong.html?id=' + it.id + '">Rà soát</a>' : ''];
      }), '') +
      '<div class="text-right mt-2">' + UI.button('again', 'Tải lượt mới', 'primary', 'plus') + '</div>';
  }

  function uploadCard() {
    var old = target();
    var title = old ? 'Tải bản mới cho ' + old.id + ' · ' + C.TYPES[old.fields.type] : 'Tải hồ sơ nhân viên';
    var body = job.step === 'reading' ? readingStep() : job.step === 'check' ? checkStep() : job.step === 'done' ? doneStep() : pickStep();
    return '<div id="uploadCard">' + UI.card(title, body) + '</div>';
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ nhân viên.', 'tai-khoan.html'));
      return;
    }
    var old = target();
    if (replaceId && (!old || s.role !== 'hr' || ['review', 'returned'].indexOf(old.status) < 0) && !job.sending) {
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
        tracking(shown))) +
      (s.role === 'hr' && !replaceId ? sentByEmployees() : ''));
  }

  function redrawUpload() { $('#uploadCard').replaceWith(uploadCard()); }

  /* ---------- Theo dõi hồ sơ theo từng nhân viên (203A, 204A, 205A) ---------- */

  // Gom hồ sơ theo mã NV; hồ sơ chưa có mã vào một nhóm riêng. Nhóm có hồ sơ mới nhất đứng đầu.
  function tracking(list) {
    if (!list.length) return '<p class="mb-0">Không có hồ sơ phù hợp.</p>';
    var map = {};
    list.forEach(function (k) {
      var key = /^NV-\d{4,}$/.test(k.fields.code || '') ? k.fields.code : '';
      (map[key] = map[key] || []).push(k);
    });
    var latest = function (g) { return g.reduce(function (m, k) { var v = (k.at || '') + k.id; return v > m ? v : m; }, ''); };
    var keys = Object.keys(map).sort(function (a, b) { return latest(map[b]).localeCompare(latest(map[a])); });
    return '<div id="tracking">' + keys.map(function (key) {
      var g = map[key].slice().sort(function (a, b) { return b.id.localeCompare(a.id); }), first = g[0], open = !!openGroups[key];
      var counts = {};
      g.forEach(function (k) { counts[k.status] = (counts[k.status] || 0) + 1; });
      var badges = Object.keys(C.STATUS).filter(function (st) { return counts[st]; }).map(function (st) {
        return '<span class="badge badge-' + C.STATUS[st][1] + ' mr-1 mb-1">' + counts[st] + ' ' + esc(C.STATUS[st][0]) + '</span>';
      }).join('');
      var head = '<button type="button" class="btn btn-link text-left p-0 w-100 text-decoration-none" data-tgroup="' + esc(key) + '" aria-expanded="' + open + '">' +
        '<div class="d-flex flex-wrap justify-content-between align-items-center"><div class="mr-2">' + UI.icon(open ? 'chevron-down' : 'chevron-right', 'mr-2 text-gray-500') +
          (key ? '<b class="text-gray-800">' + esc(first.fields.name) + '</b> <span class="small text-gray-600">' + esc(key) + ' · ' + esc(first.fields.dept) + '</span>'
            : '<b class="text-gray-800">Chưa có mã nhân viên</b>') +
          ' <span class="small text-gray-600">· ' + g.length + ' hồ sơ</span></div><div>' + badges + '</div></div></button>';
      var body = open ? '<div class="mt-2">' + UI.table(['Hồ sơ', key ? 'Ngày' : 'Nhân viên', 'Phòng ban', 'Trạng thái', ''], g.map(function (k) {
        return [
          '<b class="text-gray-800">' + esc(C.TYPES[k.fields.type]) + '</b><div class="small">' + k.id + ' · v' + k.version + '</div>',
          key ? C.date(k.fields.start) : esc(k.fields.name),
          esc(k.fields.dept), UI.contractBadge(k.status),
          '<a class="btn btn-sm btn-outline-primary" href="chi-tiet-hop-dong.html?id=' + k.id + '">Mở</a>'];
      }), '') + '</div>' : '';
      return '<div class="border rounded p-2 mb-2" data-tperson="' + esc(key) + '">' + head + body + '</div>';
    }).join('') + '</div>';
  }

  /* ---------- Giấy tờ nhân viên gửi cập nhật (190A, 192A, 187A) ---------- */

  function sentByEmployees() {
    var subs = (s.submissions || []).filter(function (x) { return x.status === 'submitted'; });
    if (!subs.length) return '';
    var groups = {};
    subs.forEach(function (x) { var g = x.code + '|' + x.batch; (groups[g] = groups[g] || []).push(x); });
    var body = Object.keys(groups).map(function (g) {
      var list = groups[g], code = list[0].code, p = C.person(s, code);
      return '<div class="border rounded p-2 mb-2" data-subgroup="' + esc(g) + '"><div class="d-flex flex-wrap justify-content-between align-items-center">' +
        '<div><b class="text-gray-800">' + esc(p ? p.name : code) + '</b> <span class="small">' + esc(code) + (p ? ' · ' + esc(p.dept) : '') + '</span>' +
          '<div class="small text-gray-600">' + list.length + ' file · gửi ' + esc(UI.dateTime(list[0].created_at)) + '</div></div>' +
        '<button type="button" class="btn btn-sm btn-primary my-1" data-subbatch="' + esc(g) + '">' + UI.icon('search', 'mr-1') + 'Nạp vào lượt đọc</button></div>' +
        list.map(function (x) {
          return '<div class="d-flex justify-content-between align-items-center small border-top pt-1 mt-1"><span class="text-break">' + esc(C.TYPES[x.type]) + ' · ' + esc(x.file_name) + '</span>' +
            '<button type="button" class="btn btn-link btn-sm text-danger p-0 ml-2" data-subret="' + x.id + '">Trả lại</button></div>';
        }).join('') + '</div>';
    }).join('');
    return UI.card('Nhân viên gửi cập nhật · ' + subs.length + ' file',
      '<p class="small">Nạp cả lượt vào ô tải hồ sơ ở trên để đọc chữ và rà soát như file HR tải. "Trả lại" gửi lý do cho nhân viên để họ nộp lại.</p><div id="subInbox">' + body + '</div>') +
      UI.modal('subReturn', 'Trả lại cho nhân viên',
        '<div class="form-group mb-0"><label for="subNote">Lý do, nhân viên sẽ thấy *</label><textarea class="form-control" id="subNote" rows="2" placeholder="Ví dụ: Ảnh mờ, chụp lại rõ cả bốn góc"></textarea></div>',
        '<button type="button" class="btn btn-sm btn-danger" id="subReturnOk">Trả lại</button>');
  }

  var subTarget = 0;
  function loadBatch(key) {
    var list = (s.submissions || []).filter(function (x) { return x.status === 'submitted' && x.code + '|' + x.batch === key; });
    if (!list.length) return;
    if (job.step !== 'pick' || job.items.length) {
      job.items.forEach(function (it) { if (it.view) URL.revokeObjectURL(it.view.url); });
    }
    var p = C.person(s, list[0].code);
    job = fresh();
    job.code = list[0].code;
    job.dept = p ? p.dept : '';
    job.step = 'reading'; job.text = 'Đang tải file nhân viên gửi…'; job.pct = 0;
    redrawUpload();
    list.reduce(function (chain, x) {
      return chain.then(function () { return Backend.submissionFile(x); }).then(function (f) {
        job.items.push({ file: f, type: '', preType: x.type, submissionId: x.id });
      });
    }, Promise.resolve()).then(function () {
      job.step = 'pick';
      redrawUpload();
      document.getElementById('uploadCard').scrollIntoView({ behavior: 'smooth' });
      UI.toast('Đã nạp ' + list.length + ' file của ' + (p ? p.name : list[0].code) + '. Kiểm tra phòng ban rồi bấm Đọc.');
    }).catch(function (e) {
      job = fresh();
      redrawUpload();
      UI.toast('Không tải được file nhân viên gửi: ' + Backend.message(e), 'danger');
    });
  }

  /* ---------- Chọn file ---------- */

  function choose(list) {
    var files = Array.prototype.slice.call(list || []), old = target(), skipped = [];
    if (old) job.items = [];
    files.forEach(function (f) {
      if (!UI.validFile(f)) { skipped.push(f.name + ' (chỉ nhận PDF, JPG, PNG, tối đa 10 MB)'); return; }
      if (job.items.some(function (it) { return it.file.name === f.name && it.file.size === f.size; })) return;
      if (job.items.length >= (old ? 1 : MAX_FILES)) { skipped.push(f.name + ' (quá ' + (old ? 1 : MAX_FILES) + ' file)'); return; }
      job.items.push({ file: f, type: '' });
    });
    if (skipped.length) UI.toast('Bỏ qua: ' + skipped.join('; '), 'warning');
    redrawUpload();
  }

  /* ---------- Đọc lần lượt từng file ---------- */

  function makeView(it) {
    return OCR.render(it.result).then(function (r) {
      if (it.view) URL.revokeObjectURL(it.view.url);
      r.url = URL.createObjectURL(r.blob);
      it.view = r;
    });
  }

  function progress(text, pct) {
    job.text = text; job.pct = pct;
    $('#ocrText').text(text);
    $('#ocrBar').css('width', pct + '%').attr('aria-valuenow', pct);
  }

  function startRead() {
    var old = target();
    job.dept = $('#cDept').val();
    job.code = old ? '' : ($('#cCode').val() || '').trim().toUpperCase();
    if (!job.items.length) return UI.toast('Cần chọn file hồ sơ.', 'danger');
    if (!job.dept) return UI.toast('Cần chọn phòng ban.', 'danger');
    if (job.code && !/^NV-\d{4,}$/.test(job.code)) return UI.toast('Mã nhân viên có dạng NV-0001, hoặc để trống.', 'danger');
    job.step = 'reading';
    job.pct = 0;
    redrawUpload();
    var n = job.items.length;
    job.items.reduce(function (chain, it, i) {
      return chain.then(function () {
        var label = n > 1 ? 'File ' + (i + 1) + '/' + n + ' · ' + it.file.name + ': ' : '';
        return OCR.read(it.file, function (text, pct) { progress(label + text, Math.round((i * 100 + pct) / n)); })
          .then(function (result) {
            it.result = result;
            it.type = old ? old.fields.type : it.preType || OCR.detect(result);
            return makeView(it);
          })
          .catch(function (e) { it.error = 'Không đọc được file: ' + Backend.message(e); });
      });
    }, Promise.resolve()).then(function () {
      fill();
      job.sel = Math.max(0, job.items.findIndex(function (it) { return !!it.view; }));
      job.step = 'check';
      redrawUpload();
    }).catch(function (e) {
      job.step = 'pick';
      redrawUpload();
      UI.toast('Không đọc được file: ' + Backend.message(e), 'danger');
    });
  }

  // Những nhân viên đã có (trong tài khoản hoặc hồ sơ chưa hủy) trùng họ tên, mỗi mã một người.
  function namesakes(name) {
    // So không dấu, bỏ dấu câu: chữ đọc được hay dính dấu chấm, phẩy ("Nguyễn Văn A.").
    function bare(v) { return C.plain(v).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
    var key = bare(name), found = {};
    if (!key) return [];
    s.contracts.forEach(function (k) {
      var f = k.fields;
      if (k.status !== 'cancelled' && /^NV-\d{4,}$/.test(f.code || '') && bare(f.name) === key) found[f.code] = { code: f.code, name: f.name, dept: f.dept };
    });
    s.accounts.forEach(function (u) {
      if (u.code && !found[u.code] && bare(u.name) === key) found[u.code] = { code: u.code, name: u.name, dept: u.dept };
    });
    return Object.keys(found).sort().map(function (c) { return found[c]; });
  }

  // Điền form từng file bằng quy tắc, rồi dùng chung mã nhân viên, họ tên cho cả lượt (149A).
  // Họ tên, mã ưu tiên lấy từ sơ yếu lý lịch, phiếu thông tin (nhân viên tự khai), sau đó tới các file còn lại.
  function fill() {
    var ok = job.items.filter(function (it) { return !it.error; });
    ok.forEach(function (it) {
      it.dup = '';
      it.extracted = it.type ? OCR.extract(it.result, it.type, job.dept, s) : { fields: {}, flags: {}, notes: [], skills: [], confidence: 0 };
    });
    function pick(key, valid) {
      var count = {};
      [true, false].some(function (self) {
        ok.forEach(function (it) {
          var v = it.type && (SELF.indexOf(it.type) >= 0) === self ? it.extracted.fields[key] : '';
          if (v && (!valid || valid(v))) count[v] = (count[v] || 0) + 1;
        });
        return Object.keys(count).length > 0;
      });
      return Object.keys(count).sort(function (a, b) { return count[b] - count[a]; })[0] || '';
    }
    var old = target(), fileCode = old ? '' : pick('code', function (v) { return /^NV-\d{4,}$/.test(v); });
    job.batchName = old ? '' : pick('name');
    job.people = [];
    if (old) { job.codeFrom = ''; job.batchCode = ''; }
    else if (job.code) { job.codeFrom = 'typed'; job.batchCode = job.code; }
    else if (fileCode) { job.codeFrom = 'file'; job.batchCode = fileCode; }
    else {
      // 156A, 157A: file không ghi mã, HR để trống. Trùng họ tên đúng một người thì gợi ý mã người đó;
      // trùng nhiều người thì HR chọn; không trùng ai thì là nhân viên mới, máy chủ cấp mã khi tải lên.
      job.codeFrom = 'pick';
      job.people = namesakes(job.batchName);
      var codes = job.people.map(function (p) { return p.code; });
      if (job.who !== 'new' && codes.indexOf(job.who) < 0) job.who = codes.length === 1 ? codes[0] : codes.length ? '' : 'new';
      job.batchCode = job.who === 'new' ? job.newCode : job.who;
    }
    // Nhân viên đã có hồ sơ lưu kho với mã của lượt này.
    var known = !old && job.batchCode ? C.person(s, job.batchCode) : null;
    if (known) job.batchName = known.name;
    ok.forEach(function (it) {
      if (!it.type || old) return;
      var x = it.extracted, f = x.fields;
      if (job.codeFrom === 'pick') {
        f.code = job.batchCode || '';
        if (job.who === 'new') x.flags.code = 'Mã tự cấp, cần kiểm tra';
        else if (job.who) x.flags.code = 'Theo nhân viên đã có cùng họ tên, cần kiểm tra';
      } else if (job.batchCode && f.code !== job.batchCode) {
        if (f.code && job.code) x.notes.push('File ghi mã ' + f.code + ', đã đổi theo mã bạn nhập ' + job.code + '.');
        else if (f.code) x.notes.push('File ghi mã ' + f.code + ', khác mã chung của lượt ' + job.batchCode + '.');
        if (job.code || !f.code) {
          f.code = job.batchCode;
          if (job.code) delete x.flags.code; else x.flags.code = 'Lấy theo file khác cùng lượt';
        }
      }
      // Mã của nhân viên đã có hồ sơ (cập nhật, không phải người mới): họ tên lấy theo hồ sơ, không theo chữ đọc được,
      // để không bị báo "mã đang thuộc về người khác" khi OCR đọc sai tên (ảnh viết tay, ảnh mờ).
      if (known) {
        if (!f.name || C.plain(f.name) !== C.plain(known.name)) {
          if (f.name) x.notes.push('Họ tên đọc được (' + f.name + ') khác hồ sơ của ' + job.batchCode + ', đã dùng tên trong hồ sơ: ' + known.name + '.');
          f.name = known.name;
          x.flags.name = 'Theo hồ sơ của nhân viên, cần kiểm tra';
        }
      } else if (job.batchName && !f.name) { f.name = job.batchName; x.flags.name = 'Lấy theo file khác cùng lượt'; }
      else if (job.batchName && C.plain(f.name) !== C.plain(job.batchName)) x.notes.push('Họ tên đọc được khác các file khác (' + job.batchName + ').');
      // 153A: số văn bản đã có thì bỏ qua file này (file đã tải lên trong lượt này thì không xét).
      if (it.sent) return;
      var same = f.no && s.contracts.filter(function (k) { return k.status !== 'cancelled' && C.plain(k.fields.no) === C.plain(f.no); })[0];
      if (same) it.dup = 'Số văn bản ' + f.no + ' đã có ở ' + same.id + '.';
    });
  }

  /* ---------- Tải lên ---------- */

  // Tải một file: xin mã hồ sơ từ server, tải file gốc & bản xem, rồi ghi hồ sơ. Nếu ghi DB lỗi thì dọn file mồ côi.
  function sendOne(it) {
    var old = target(), x = it.extracted;
    var version = old ? old.version + 1 : 1;
    var ext = (it.file.name.match(/\.(pdf|jpe?g|png)$/i) || ['', 'pdf'])[1].toLowerCase();
    var cp = C.copyOf(it.type), copy = cp.key, bucket = cp.bucket;
    var uploaded = [];
    var idPromise = old ? Promise.resolve(old.id) : Backend.nextRecordId();

    return idPromise.then(function (id) {
      var dir = id + '/' + (version > 1 ? 'v' + version + '/' : '');
      var files = { goc: dir + 'goc.' + ext };
      files[copy] = dir + copy + '.jpg';

      function cleanup() {
        return Promise.all(uploaded.map(function (u) {
          return Backend.removeFile(u.bucket, u.path).catch(function () {});
        }));
      }

      return Backend.upload('ban-goc', files.goc, it.file, it.file.type || 'application/octet-stream')
        .then(function () { uploaded.push({ bucket: 'ban-goc', path: files.goc }); return Backend.upload(bucket, files[copy], it.view.blob, 'image/jpeg'); })
        .then(function () {
          uploaded.push({ bucket: bucket, path: files[copy] });
          var now = new Date().toISOString(), fields = $.extend({}, x.fields, { dept: x.fields.dept || job.dept });
          var text = (C.direct(it.type) ? 'Tải ' + C.TYPES[it.type].toLowerCase() + ' v' : 'Tải hồ sơ v') + version + ': đọc chữ trên máy HR' +
            (job.items.length > 1 ? ' (lượt ' + job.items.length + ' file)' : '');
          var ocr = { confidence: x.confidence, pages: it.result.pages.length };
          var done = app.commit(old ? 'Đã tải bản mới v' + version + ', hồ sơ quay lại bước rà soát' : 'Đã tải ' + id + ', mời rà soát form', function (st) {
            if (st.role !== 'hr') return false;
            if (old) {
              var k = C.find(st, id);
              if (!k || k.version !== old.version) return false;
              $.extend(k, { status: 'review', version: version, file: it.file.name, fields: fields, doc: $.extend({}, fields), flags: x.flags, checked: {}, masks: [],
                files: files, skills: x.skills, ocr: ocr, self: false, at: now });
              delete k.tpOk; delete k.gdOk;
              k.log.push({ at: now, who: 'Hành chính-HR', text: text });
            } else {
              if (C.find(st, id)) return false;
              st.contracts.push({
                id: id, candidate: '', status: 'review', at: now, file: it.file.name, version: 1,
                fields: fields, doc: $.extend({}, fields), flags: x.flags, checked: {}, masks: [], comments: [],
                files: files, skills: x.skills, ocr: ocr,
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
          if (!k || k.version !== version) throw new Error('Máy chủ chưa ghi nhận hồ sơ.');
          return id;
        })
        .catch(function (err) {
          return cleanup().then(function () { throw err; });
        });
    });
  }

  function send() {
    var todo = job.items.filter(usable);
    var untyped = job.items.filter(function (it) { return !it.error && !it.dup && !it.type; });
    if (untyped.length) return UI.toast('Chọn loại hồ sơ cho ' + untyped.map(function (it) { return it.file.name; }).join(', ') + ', hoặc bỏ file đó.', 'danger');
    if (!todo.length) return;
    if (job.codeFrom === 'pick' && !job.who) return UI.toast('Chọn nhân viên của lượt tải: một người đã có hoặc nhân viên mới.', 'danger');
    var i = 0;
    job.sending = 'mã';
    redrawUpload();
    // 159B: nhân viên mới thì xin máy chủ cấp mã một lần cho cả lượt, rồi điền lại form các file.
    var code = job.codeFrom === 'pick' && job.who === 'new' && !job.newCode
      ? Backend.nextCode().then(function (c) { job.newCode = c; fill(); })
      : Promise.resolve();
    code.catch(function (e) {
      job.sending = false;
      redrawUpload();
      UI.toast('Máy chủ chưa cấp được mã nhân viên: ' + Backend.message(e), 'danger');
      throw e;
    }).then(function () { return todo.reduce(function (chain, it) {
      return chain.then(function () {
        job.sending = ++i + '/' + todo.length;
        redrawUpload();
        // 153A: file lỗi thì ghi lại lý do, vẫn tải tiếp các file còn lại.
        return sendOne(it).then(function (id) {
          it.sent = true; it.id = id;
          if (it.submissionId) {
            return Backend.updateSubmission(it.submissionId, { status: 'processing', record_id: id }).catch(function (e) {
              UI.toast('Đã tạo ' + id + ' nhưng chưa cập nhật được mục nhân viên gửi: ' + Backend.message(e), 'warning');
            });
          }
        }, function (e) { it.error = 'Tải lên chưa xong: ' + Backend.message(e); });
      });
    }, Promise.resolve()).then(function () {
      job.sending = false;
      var sent = job.items.filter(function (it) { return it.sent; });
      // Một file tải lên xong thì sang thẳng màn rà soát như trước.
      if (job.items.length === 1 && sent.length === 1) { location.href = 'chi-tiet-hop-dong.html?id=' + sent[0].id; return; }
      if (!sent.length) { job.step = 'check'; redrawUpload(); UI.toast('Chưa tải lên được file nào.', 'danger'); return; }
      job.step = 'done';
      app.refresh();
    }); }).catch(function () { /* đã báo lỗi cấp mã ở trên */ });
  }

  app = UI.mount('contract', render);
  app.refresh();

  $('#main')
    .on('change', '#contractFilter', function () { filter = this.value; app.refresh(); })
    .on('click', '[data-tgroup]', function () { var key = String($(this).data('tgroup')); openGroups[key] = !openGroups[key]; app.refresh(); })
    .on('change', '#contractFile', function () { choose(this.files); this.value = ''; })
    .on('change', '#cDept', function () { job.dept = this.value; })
    .on('change', '#cCode', function () { job.code = this.value.trim().toUpperCase(); })
    .on('click', '[data-rm]', function (e) { e.preventDefault(); job.items.splice(+$(this).data('rm'), 1); redrawUpload(); })
    .on('change', '[data-ftype]', function () {
      var it = job.items[+$(this).data('ftype')];
      it.type = this.value;
      fill();
      redrawUpload();
    })
    .on('change', '#batchWho', function () { job.who = this.value; fill(); redrawUpload(); })
    .on('click keydown', '#previewBox', function (e) {
      if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      $(this).toggleClass('zoom');
    })
    .on('click', '[data-view]', function () { job.sel = +$(this).data('view'); redrawUpload(); })
    .on('click', '[data-drop]', function () {
      var i = +$(this).data('drop'), it = job.items[i];
      if (it.view) URL.revokeObjectURL(it.view.url);
      job.items.splice(i, 1);
      if (!job.items.length) { job = fresh(job); redrawUpload(); return; }
      job.sel = Math.min(job.sel, job.items.length - 1);
      fill();
      redrawUpload();
    })
    .on('dragover', '#drop', function (e) { e.preventDefault(); $(this).addClass('over'); })
    .on('dragleave', '#drop', function () { $(this).removeClass('over'); })
    .on('drop', '#drop', function (e) { e.preventDefault(); $(this).removeClass('over'); choose(e.originalEvent.dataTransfer.files); })
    .on('click', '[data-subbatch]', function () { loadBatch(String($(this).data('subbatch'))); })
    .on('click', '[data-subret]', function () { subTarget = +$(this).data('subret'); $('#subNote').val(''); $('#subReturn').modal('show'); })
    .on('click', '#subReturnOk', function () {
      var note = ($('#subNote').val() || '').trim();
      if (!note) return UI.toast('Cần ghi lý do cho nhân viên.', 'danger');
      UI.closeModal();
      Backend.updateSubmission(subTarget, { status: 'returned', note: note }).then(function () {
        app.refresh();
        UI.toast('Đã trả lại cho nhân viên kèm lý do.');
      }).catch(function (e) { UI.toast(Backend.message(e), 'danger'); });
    })
    .on('click', '[data-act]', function () {
      var act = $(this).data('act');
      if (act === 'read') startRead();
      if (act === 'again') {
        job.items.forEach(function (it) { if (it.view) URL.revokeObjectURL(it.view.url); });
        job = fresh(job);
        redrawUpload();
      }
      if (act === 'send' && !job.sending) send();
    });
})(jQuery);
