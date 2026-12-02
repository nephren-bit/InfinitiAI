/* Trang cá nhân của nhân viên (179A–195A). Đơn giản, ưu tiên điện thoại.
   - Xem: giấy tờ, trạng thái rút gọn, giấy tờ còn thiếu, thông tin (gồm ô mật của chính mình), kỹ năng. Không xem ảnh, không thấy góp ý nội bộ.
   - Gửi cập nhật: phiếu thông tin, bằng cấp, bản sao CCCD, CV; tối đa 10 file mỗi lần, mỗi file thành một mục chờ HR rà soát.
   - Thông báo chỉ trong trang (chuông): mục đã đổi trạng thái từ lần xem trước, và mục cần bổ sung. */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, me = Backend.me();
  var CAN_SEND = [['info', C.TYPES.info], ['degree', C.TYPES.degree], ['idcard', C.TYPES.idcard], ['cv', C.TYPES.cv]];
  var MAX_FILES = 10;
  var data = null, picked = [], sending = false, showBell = false, sendType = 'info';
  var editing = false, saving = false, draft = null, editError = '';

  if (me.role !== 'nv') { location.replace(Store.home(me.role)); return; }

  // 186A: trạng thái rút gọn cho nhân viên.
  function recShort(st) {
    return st === 'stored' ? ['Đã lưu', 'success'] : st === 'tp' || st === 'gd' ? ['Đang duyệt', 'primary'] : ['HR đang xem', 'warning'];
  }
  // Đã gửi bản mới cùng loại sau khi bị trả lại: tạm tắt cảnh báo cho mục cũ.
  function resent(x) {
    return data.submissions.some(function (y) { return y.type === x.type && y.id > x.id && y.created_at > x.updated_at; });
  }
  function subShort(x) {
    if (x.status === 'submitted') return ['Đã nộp', 'info'];
    if (x.status === 'cancelled') return ['Đã hủy', 'secondary'];
    var redo = x.status === 'returned' || !x.record_status || x.record_status === 'cancelled';
    if (redo) return resent(x) ? ['Đã nộp lại', 'secondary'] : ['Cần bổ sung', 'danger'];
    return recShort(x.record_status);
  }
  function badge(v) { return '<span class="badge badge-' + v[1] + ' px-2 py-1">' + esc(v[0]) + '</span>'; }

  // 194A: chuông trong trang. "Đã xem" lưu trong trình duyệt, chỉ để tiện cho người xem.
  var SEEN = 'hsnv-nv-seen-' + me.code;
  function seen() { try { return localStorage.getItem(SEEN) || ''; } catch (_e) { return ''; } }
  function markSeen() { try { localStorage.setItem(SEEN, new Date().toISOString()); } catch (_e) { /* bộ nhớ bị chặn */ } }
  function news() {
    var at = seen();
    return data.submissions.filter(function (x) {
      return subShort(x)[0] === 'Cần bổ sung' || (x.status !== 'submitted' && (!at || x.updated_at > at));
    });
  }

  function state() { return { role: 'nv', accounts: [], contracts: data.records, selfEdits: data.selfEdits || [] }; }

  // 207A: giá trị nhân viên đang thấy ở các ô được tự sửa.
  function current(p) {
    var c = (p && p.contact) || {}, i = (p && p.info) || {};
    return { phone: c.phone || '', email: c.email || '', addr: i.addr || '', sos_name: i.sos_name || '', sos_rel: i.sos_rel || '', sos_phone: i.sos_phone || '' };
  }

  function editForm() {
    var input = function (key, label, type) {
      return '<div class="form-group mb-2"><label class="small mb-1" for="se-' + key + '">' + esc(label) + '</label>' +
        '<input class="form-control form-control-sm" id="se-' + key + '" data-se="' + key + '" type="' + (type || 'text') + '" maxlength="200" value="' + esc(draft[key]) + '"></div>';
    };
    return '<form id="nvEditForm" novalidate>' +
      input('phone', 'Số điện thoại *', 'tel') + input('email', 'Email', 'email') + input('addr', 'Chỗ ở hiện tại') +
      input('sos_name', 'Người liên hệ khẩn cấp') + input('sos_rel', 'Quan hệ') + input('sos_phone', 'SĐT khẩn cấp', 'tel') +
      (editError ? '<div class="alert alert-danger small py-2" id="nvEditError">' + esc(editError) + '</div>' : '') +
      '<p class="small text-gray-600 mb-2">Có hiệu lực ngay, HR được báo. Họ tên, ngày sinh, địa chỉ thường trú, tài khoản ngân hàng… vẫn cần gửi giấy tờ.</p>' +
      '<div class="d-flex"><button type="submit" class="btn btn-primary btn-sm mr-2" id="nvEditSave"' + (saving ? ' disabled' : '') + '>' + (saving ? 'Đang lưu…' : 'Lưu') + '</button>' +
      '<button type="button" class="btn btn-light btn-sm border" id="nvEditCancel">Hủy</button></div></form>';
  }

  function row(label, value) {
    return '<div class="d-flex border-bottom py-2"><div class="text-gray-600 small" style="flex:0 0 42%">' + esc(label) + '</div><div class="text-gray-800 text-break">' + (value ? esc(value) : '—') + '</div></div>';
  }

  function render() {
    var s = state(), p = C.person(s, data.code), bell = news();
    var name = p ? p.name : me.name;
    var info = p && p.info, contact = p && p.contact, skills = {};
    data.records.forEach(function (k) { (k.skills || []).forEach(function (n) { skills[n] = 1; }); });

    var head = '<nav class="navbar navbar-light bg-white shadow-sm mb-3"><div class="container px-3" style="max-width:1140px">' +
      '<span class="navbar-brand mb-0 h6 text-primary font-weight-bold">Hồ sơ của tôi</span>' +
      '<div class="d-flex align-items-center"><button type="button" class="btn btn-link text-gray-600 position-relative mr-2" id="bell" aria-label="Thông báo">' + UI.icon('bell') +
        (bell.length ? '<span class="badge badge-danger badge-counter" id="bellCount">' + bell.length + '</span>' : '') + '</button>' +
      '<button type="button" class="btn btn-sm btn-light border" id="logout">Đăng xuất</button></div></div></nav>';

    var bellBox = showBell ? '<div class="card shadow-sm mb-3" id="bellBox"><div class="card-body py-2">' + (bell.length ? bell.map(function (x) {
      var v = subShort(x);
      return '<div class="py-2 border-bottom small">' + badge(v) + ' ' + esc(C.TYPES[x.type]) + ' · ' + esc(x.file_name) + (x.note ? '<div class="text-danger mt-1">' + esc(x.note) + '</div>' : '') + '</div>';
    }).join('') : '<div class="small text-gray-600">Không có thông báo mới.</div>') + '</div></div>' : '';

    // Giấy tờ còn thiếu: trên điện thoại nằm ngay dưới tên, trên máy tính nằm đầu cột phải.
    var missingBody = !p ? '<div class="small">Chưa có giấy tờ nào được lưu kho.</div>'
      : p.missing.length ? '<div class="font-weight-bold text-danger mb-1">' + UI.icon('exclamation-triangle', 'mr-1') + 'Còn thiếu</div>' + p.missing.map(function (m) { return '<div class="small">• ' + esc(m) + '</div>'; }).join('')
      : '<div class="text-success font-weight-bold">' + UI.icon('check-circle', 'mr-1') + 'Đủ giấy tờ bắt buộc</div>';
    var redo = data.submissions.filter(function (x) { return subShort(x)[0] === 'Cần bổ sung'; }).length;

    var top = '<div class="card shadow-sm mb-3"><div class="card-body"><div class="d-flex flex-wrap justify-content-between align-items-start">' +
      '<div class="mr-3"><div class="h5 text-gray-800 mb-1" id="nvName">' + esc(name) + '</div>' +
      '<div class="small text-gray-600">' + esc(data.code) + (p ? ' · ' + esc(p.dept) + (p.title ? ' · ' + esc(p.title) : '') : '') + '</div></div>' +
      (p ? '<div class="mt-1">' + badge(p.state) + '</div>' : '') + '</div>' +
      '<div class="d-lg-none border-top mt-3 pt-2" id="nvMissing">' + missingBody + '</div>' +
      (redo ? '<a class="d-block alert alert-danger small mt-3 mb-0 py-2" href="#nvSent" id="nvRedo">' + UI.icon('exclamation-circle', 'mr-1') + redo + ' giấy tờ cần bổ sung, xem lý do ở mục Giấy tờ đã gửi</a>' : '') +
      '</div></div>';

    var missing = '<div class="card shadow-sm mb-3 d-none d-lg-block"><div class="card-body" id="nvMissingWide">' + missingBody + '</div></div>';

    var recs = data.records.slice().sort(function (a, b) { return (b.fields.start || '').localeCompare(a.fields.start || ''); });
    var docs = UI.card('Giấy tờ của tôi', recs.length ? '<div id="nvRecords">' + recs.map(function (k) {
      var f = k.fields;
      return '<div class="d-flex justify-content-between align-items-start py-2 border-bottom"><div><div class="text-gray-800">' + esc(C.TYPES[f.type] || f.type) + '</div>' +
        '<div class="small text-gray-600">' + esc([f.no, C.date(f.start)].filter(Boolean).join(' · ')) + '</div></div>' + badge(recShort(k.status)) + '</div>';
    }).join('') + '</div>' : '<p class="mb-0 small">Chưa có giấy tờ.</p>');

    var selfAt = (contact && contact.selfAt) || (info && info.selfAt);
    var me2 = UI.card('Thông tin của tôi', (editing ? '' : '<div class="text-right mb-2"><button type="button" class="btn btn-sm btn-outline-primary" id="nvEdit">' + UI.icon('pen', 'mr-1') + 'Sửa thông tin liên hệ</button></div>') +
      (editing ? editForm() + '<hr>' : '') + '<div id="nvInfo">' +
      row('Sức khỏe', p && p.health ? (p.health.fit || 'Chưa ghi kết luận') + (p.health.end ? ' · hạn đến ' + C.date(p.health.end) : '') : 'Chưa có giấy khám') +
      row('Ngày sinh', contact && C.date(contact.dob)) + row('Số điện thoại', contact && contact.phone) + row('Email', contact && contact.email) +
      row('Mức lương', p && p.salary ? p.salary.value + ' đồng/tháng' : '') +
      row('Ngân hàng', info && info.bank) + row('Số tài khoản', info && info.account) + row('Chủ tài khoản', info && info.holder) +
      row('Đã dùng CCCD làm mã số thuế, BHXH', info && info.taxid) + row('Nơi khám chữa bệnh ban đầu', info && info.clinic) + row('Số người phụ thuộc', info && info.deps) +
      row('Người liên hệ khẩn cấp', info && [info.sos_name, info.sos_rel, info.sos_phone].filter(Boolean).join(' · ')) +
      row('Địa chỉ thường trú', info && info.home) + row('Chỗ ở hiện tại', info && info.addr) +
      (selfAt ? '<p class="small text-info mt-2 mb-1" id="nvSelfAt">' + UI.icon('user-edit', 'mr-1') + 'Bạn tự cập nhật thông tin liên hệ lúc ' + esc(UI.dateTime(selfAt)) + '.</p>' : '') +
      '<p class="small text-gray-600 mt-2 mb-0">SĐT, email, chỗ ở hiện tại, người liên hệ khẩn cấp: bấm "Sửa thông tin liên hệ". Các thông tin khác sai thì gửi giấy tờ mới ở mục bên dưới để HR cập nhật.</p></div>');

    var sk = Object.keys(skills).sort();
    var skillCard = UI.card('Kỹ năng', sk.length ? '<div id="nvSkills">' + sk.map(function (n) { return '<span class="skill-chip">' + esc(n) + '</span>'; }).join('') + '</div>'
      : '<p class="small mb-0">Chưa có kỹ năng nào từ CV, bằng cấp đã lưu kho.</p>');

    var send = UI.card('Gửi giấy tờ cập nhật',
      '<div class="form-group"><label for="nvType">Loại giấy tờ</label><select class="custom-select" id="nvType">' +
        CAN_SEND.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === sendType ? ' selected' : '') + '>' + esc(t[1]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="form-group"><label class="drop-zone mb-0" id="nvDrop"><input type="file" id="nvFiles" accept=".pdf,.jpg,.jpeg,.png" multiple>' +
        UI.icon('file-upload', 'fa-2x text-gray-300 mb-2') + '<span class="d-block font-weight-bold text-primary" id="nvPicked">' +
        (picked.length ? 'Đã chọn ' + picked.length + ' file' : 'Chọn hoặc kéo thả file') + '</span>' +
        '<span class="d-block small mt-1">PDF, JPG, PNG · tối đa 10 MB mỗi file · tối đa ' + MAX_FILES + ' file mỗi lần</span></label>' +
        (picked.length ? '<div class="small mt-2">' + picked.map(function (f, i) { return '<div>' + esc(f.name) + ' <button type="button" class="btn btn-link btn-sm text-danger p-0" data-unpick="' + i + '">Bỏ</button></div>'; }).join('') + '</div>' : '') + '</div>' +
      '<p class="small text-gray-600">HR sẽ rà soát. Giấy tờ cũ vẫn giữ nguyên trong hồ sơ.</p>' +
      '<button type="button" class="btn btn-primary btn-block" id="nvSend"' + (sending || !picked.length ? ' disabled' : '') + '>' + (sending ? 'Đang gửi…' : 'Gửi cho HR') + '</button>');

    var sent = UI.card('Giấy tờ đã gửi', data.submissions.length ? '<div id="nvSent">' + data.submissions.map(function (x) {
      return '<div class="py-2 border-bottom"><div class="d-flex justify-content-between align-items-start"><div><div class="text-gray-800">' + esc(C.TYPES[x.type]) + '</div>' +
        '<div class="small text-gray-600 text-break">' + esc(x.file_name) + ' · ' + esc(UI.dateTime ? UI.dateTime(x.created_at) : x.created_at) + '</div></div>' + badge(subShort(x)) + '</div>' +
        (x.note ? '<div class="small mt-1 ' + (subShort(x)[0] === 'Cần bổ sung' ? 'text-danger' : 'text-gray-500') + '">' + UI.icon('exclamation-circle', 'mr-1') + esc(x.note) + '</div>' : '') + '</div>';
    }).join('') + '</div>' : '<p class="small mb-0">Bạn chưa gửi giấy tờ nào.</p>');

    // Máy tính: cột trái giấy tờ, thông tin, kỹ năng; cột phải còn thiếu, gửi cập nhật, đã gửi. Điện thoại: một cột theo thứ tự đó.
    document.body.innerHTML = head + '<main class="container px-3 pb-4" style="max-width:1140px" id="main">' + bellBox + top +
      '<div class="row"><div class="col-lg-7">' + docs + me2 + skillCard + '</div>' +
      '<div class="col-lg-5">' + missing + send + sent + '</div></div></main>' +
      // Footer giống các trang nội bộ (layout.js).
      '<footer class="sticky-footer bg-white" id="nvFooter"><div class="container my-auto"><div class="copyright text-center my-auto">' +
        '<span>Hệ Thống Quản Lý &amp; Số Hóa Hồ Sơ Nhân Viên</span></div></div></footer>';
  }

  function load() {
    return Backend.myProfile().then(function (d) { data = d; render(); }).catch(function (e) {
      document.body.innerHTML = '<main class="container py-5"><div class="alert alert-danger">' + esc(Backend.message(e)) + '</div><a class="btn btn-primary btn-sm" href="dang-nhap.html">Về trang đăng nhập</a></main>';
    });
  }

  function pick(list) {
    var skipped = [];
    Array.prototype.slice.call(list || []).forEach(function (f) {
      if (!UI.validFile(f)) { skipped.push(f.name + ' (chỉ PDF, JPG, PNG, tối đa 10 MB)'); return; }
      if (picked.some(function (x) { return x.name === f.name && x.size === f.size; })) return;
      if (picked.length >= MAX_FILES) { skipped.push(f.name + ' (quá ' + MAX_FILES + ' file)'); return; }
      picked.push(f);
    });
    if (skipped.length) UI.toast('Bỏ qua: ' + skipped.join('; '), 'warning');
    render();
  }

  $(document)
    .on('click', '#logout', function () { Backend.logout(); })
    .on('click', '#nvEdit', function () { draft = current(C.person(state(), data.code)); editing = true; editError = ''; render(); })
    .on('click', '#nvEditCancel', function () { editing = false; editError = ''; render(); })
    .on('input', '[data-se]', function () { draft[$(this).data('se')] = this.value; })
    .on('submit', '#nvEditForm', function (e) {
      e.preventDefault();
      if (saving) return;
      var d = {}, old = current(C.person(state(), data.code));
      Object.keys(draft).forEach(function (k) { d[k] = String(draft[k] || '').trim(); });
      editError = C.checkSelfEdit(d) || (Object.keys(d).every(function (k) { return d[k] === old[k]; }) ? 'Không có thay đổi nào' : '');
      if (editError) { render(); return; }
      saving = true; render();
      Backend.saveSelfEdit(data.code, d, old).then(function () {
        saving = false; editing = false;
        UI.toast('Đã cập nhật thông tin liên hệ.');
        return load();
      }).catch(function (err) { saving = false; editError = Backend.message(err); render(); });
    })
    .on('click', '#bell', function () { showBell = !showBell; if (!showBell) markSeen(); render(); })
    .on('change', '#nvType', function () { sendType = this.value; })
    .on('change', '#nvFiles', function () { pick(this.files); })
    .on('dragover', '#nvDrop', function (e) { e.preventDefault(); })
    .on('drop', '#nvDrop', function (e) { e.preventDefault(); pick(e.originalEvent.dataTransfer.files); })
    .on('click', '[data-unpick]', function () { picked.splice(+$(this).data('unpick'), 1); render(); })
    .on('click', '#nvSend', function () {
      if (sending || !picked.length) return;
      var n = picked.length;
      sending = true;
      render();
      Backend.submitFiles(data.code, sendType, picked).then(function () {
        picked = []; sending = false;
        UI.toast('Đã gửi ' + n + ' file cho HR.');
        return load();
      }).catch(function (e) {
        sending = false;
        render();
        UI.toast('Chưa gửi được: ' + Backend.message(e), 'danger');
      });
    });

  load();
})(jQuery);
