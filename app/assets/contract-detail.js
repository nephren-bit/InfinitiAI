/* Màn Chi tiết hồ sơ nhân viên: xem file, form, comment, duyệt, lưu kho.
   Không che nội dung (103B). Ảnh bản sao CCCD chỉ HR và Giám đốc xem (101B). */
(function ($) {
  'use strict';

  var esc = UI.esc, icon = UI.icon, button = UI.button, C = Contracts;
  var q = new URLSearchParams(location.search), id = q.get('id'), fromStore = q.get('from') === 'kho';
  var view = '', s, k, app, draft = null, draftOf = '', guess = null;
  var SKILL_TYPES = ['cv', 'degree'];

  function editable() { return s.role === 'hr' && (k.status === 'review' || k.status === 'returned'); }
  function approving() { return (s.role === 'tp' && k.status === 'tp') || (s.role === 'gd' && k.status === 'gd'); }
  function checkingMask() { return s.role === 'hr' && k.status === 'mask'; }
  function canOriginal() { return s.role === 'hr' || s.role === 'gd'; }
  function copy() { return C.copyOf(k.fields.type); }

  /* ---------- Tài liệu ---------- */

  var BODY = {
    trial: 'Người lao động làm thử việc theo vị trí trên và tuân thủ nội quy công ty.',
    labor: 'Hai bên cam kết thực hiện đúng các điều khoản của hợp đồng lao động.',
    annex: 'Phụ lục điều chỉnh chức danh và mức lương, các điều khoản khác giữ nguyên.',
    nda: 'Nhân viên cam kết không tiết lộ thông tin nội bộ trong và sau thời gian làm việc.',
    decision: 'Quyết định có hiệu lực từ ngày ký. Các phòng ban liên quan thi hành.',
    health: 'Kết luận: Đủ sức khỏe làm việc.',
    cv: 'Quá trình học tập và công tác: theo bản khai kèm theo.',
    degree: 'Xếp loại tốt nghiệp: Khá. Hình thức đào tạo: Chính quy.',
    idcard: 'Bản sao căn cước công dân kèm hồ sơ nhân viên.',
    info: 'Thông tin do nhân viên tự khai.'
  };

  // Bản mô phỏng khi hồ sơ chưa có file thật; các dòng HR chọn che thêm thì vẽ vệt đen.
  function paper(original) {
    var d = k.doc, type = d.type;
    function span(key) { return '<span data-src="' + key + '">' + (esc(C.text({ role: 'hr', contracts: s.contracts }, key, d[key])) || '—') + '</span>'; }

    var rows = [
      ['no', 'Số: ' + span('no')],
      ['name', 'Nhân viên: ' + span('name') + ' · ' + span('code')],
      ['dept', 'Phòng ban: ' + span('dept')],
      ['title', 'Chức danh: ' + span('title')]];
    if (type === 'cv') {
      rows.push(['dob', 'Ngày sinh: ' + span('dob')]);
      rows.push(['phone', 'Điện thoại: ' + span('phone')]);
      rows.push(['email', 'Email: ' + span('email')]);
    }
    rows.push(['term', C.undated(type) ? (type === 'cv' ? 'Ngày lập: ' : 'Ngày cấp: ') + span('start')
      : 'Hiệu lực: từ ' + span('start') + (d.end ? ' đến ' + span('end') : ', không xác định thời hạn')]);
    if (type === 'annex') rows.push(['parent', 'Kèm theo hợp đồng: ' + span('parent')]);
    if (C.PAID.indexOf(type) >= 0) rows.push(['pay', 'Mức lương: 15.000.000 đồng/tháng (số giả)']);
    rows.push(['terms', BODY[type]]);

    var canMask = checkingMask() && !original;
    return '<div class="paper">' +
      (k.simulated ? '<p class="small text-danger">Nội dung mô phỏng, không đọc từ file đã tải.</p>' : '') +
      '<p class="text-center small mb-1">CÔNG TY MINH HỌA</p>' +
      '<h3 class="h5 text-center font-weight-bold text-uppercase mb-4"><span data-src="type">' + esc(C.TYPES[type]) + '</span></h3>' +
      rows.map(function (r) {
        var hidden = !original && !r[2] && k.masks.indexOf(r[0]) >= 0;
        var body = hidden ? '<span class="redacted wide" aria-label="Đã che thêm"></span>' : r[1];
        return canMask && !r[2]
          ? '<button type="button" class="doc-line maskable" data-line="' + r[0] + '" title="Bấm để che hoặc bỏ che">' + body + '</button>'
          : '<p class="doc-line">' + body + '</p>';
      }).join('') +
      '<p class="text-center mt-4 mb-0 small">BẢN LƯU TRỮ v' + k.version + '</p></div>';
  }

  // Bản xem trong app: bản sao CCCD, phiếu thông tin chỉ HR, Giám đốc; loại khác là bản lưu cho cả ba vai trò.
  function copies() {
    var c = copy();
    if (c.restricted && !canOriginal()) return [];
    return [[c.key, c.restricted ? C.TYPES[k.fields.type] : 'Bản lưu']];
  }
  function copyName() { return copy().name; }
  function shownCopy() { return copies().some(function (c) { return c[0] === view; }) ? view : copies()[0][0]; }

  function mark() {
    var me = s.me || {}, text = (me.name || '') + ' · ' + (me.email || '') + ' · ' + UI.dateTime(new Date());
    return '<div class="doc-mark" aria-hidden="true">' + new Array(13).join('<span>' + esc(text) + '</span>') + '</div>';
  }

  function loadDoc() {
    var copy = shownCopy(), box = $('#docImg');
    box.html('<p class="text-center small py-5 mb-0">Đang lấy link xem…</p>');
    Backend.fileUrl(k, copy).then(function (url) {
      if (shownCopy() !== copy) return;
      box.html('<img src="' + esc(url) + '" alt="' + esc(C.TYPES[k.fields.type]) + ' ' + k.id + '">' + mark());
    }).catch(function (e) {
      box.html('<p class="text-center text-danger small py-5 mb-0">Không lấy được file: ' + esc(Backend.message(e)) + '</p>');
    });
  }

  // 89B: HR, Giám đốc tải về kèm chữ chìm tên người tải; có ghi nhật ký.
  function download() {
    var copy = shownCopy(), me = s.me || {};
    Backend.fileUrl(k, copy).then(function (url) {
      return new Promise(function (res, rej) {
        var img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = function () { res(img); };
        img.onerror = function () { rej(new Error('Không tải được ảnh.')); };
        img.src = url;
      });
    }).then(function (img) {
      var c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      g.drawImage(img, 0, 0);
      var text = 'Tải bởi ' + (me.name || '') + ' · ' + (me.email || '') + ' · ' + UI.dateTime(new Date());
      g.save();
      g.fillStyle = 'rgba(231, 74, 59, .28)';
      g.font = 'bold ' + Math.round(c.width / 40) + 'px Arial';
      g.rotate(-0.45);
      for (var y = 0; y < c.height * 1.6; y += c.width / 5) {
        for (var x = -c.width; x < c.width * 1.5; x += g.measureText(text).width + 120) g.fillText(text, x, y);
      }
      g.restore();
      c.toBlob(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = k.id + '-' + C.plain(copy().name).replace(/ /g, '-') + '.jpg';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      }, 'image/jpeg', 0.9);
      Backend.audit('Tải về ' + copyName() + ' ' + k.id + ' (có chữ chìm)');
      UI.toast('Đã tải về, file có chữ chìm tên bạn.');
    }).catch(function (e) { UI.toast(Backend.message(e), 'danger'); });
  }

  function documentCard() {
    if (k.files && !copies().length) {
      return UI.card('Tài liệu · v' + k.version, '<div class="alert alert-secondary small mb-0" id="fileLocked">' + icon('lock', 'mr-1') +
        'Ảnh ' + esc(copy().name) + ' chỉ HR và Giám đốc được xem. Bạn xem được các ô không mật trên form.</div>');
    }
    if (k.files) {
      var cur = shownCopy();
      return UI.card('Tài liệu · v' + k.version,
        '<div class="d-flex flex-wrap justify-content-between align-items-center mb-3"><ul class="nav nav-pills">' + copies().map(function (t) {
          return '<li class="nav-item"><a href="#" class="nav-link py-1' + (t[0] === cur ? ' active' : '') + '" data-doc="' + t[0] + '">' + t[1] + '</a></li>';
        }).join('') + '</ul>' + (canOriginal() ? '<button type="button" class="btn btn-sm btn-outline-primary" id="downloadDoc">' + icon('download', 'mr-1') + 'Tải về</button>' : '') + '</div>' +
        '<div class="doc-view p-2"><div class="doc-img" id="docImg"></div></div>' +
        '<div class="small mt-2 text-break">' + (copy().restricted ? 'Ảnh ' + esc(copy().name) + ' chỉ HR và Giám đốc xem. ' : '') +
          'Link xem do máy chủ cấp, hết hạn sau 5 phút, mỗi lần mở đều ghi nhật ký. File gốc nằm trong kho khóa, không mở trong app.</div>');
    }
    var shown = !canOriginal() ? 'masked' : view || (checkingMask() ? 'masked' : 'original');
    return UI.card('Tài liệu · v' + k.version,
      '<ul class="nav nav-pills mb-3">' + (canOriginal() ? [['original', 'File gốc'], ['masked', 'Bản che']] : [['masked', 'Bản che']]).map(function (t) {
        return '<li class="nav-item"><a href="#" class="nav-link py-1' + (t[0] === shown ? ' active' : '') + '" data-doc="' + t[0] + '">' + t[1] + '</a></li>';
      }).join('') + '</ul><div class="doc-view" id="docView">' + paper(shown === 'original') + '</div>' +
      '<div class="small mt-2 text-break">' + (canOriginal() ? esc(k.file) : 'Bản che của ' + k.id + '.') + '</div>');
  }

  /* ---------- Form và comment ---------- */

  function threads(key) {
    return k.comments.filter(function (m) { return m.field === key; }).map(function (m) {
      var open = !m.resolved;
      return '<div class="comment' + (open ? '' : ' resolved') + '" data-comment="' + m.id + '">' +
        '<div class="d-flex justify-content-between"><b>' + esc(m.who) + '</b><span>v' + m.version + (open ? '' : ' · ' + icon('check') + ' Đã xử lý') + '</span></div>' +
        '<div class="text-break">' + esc(m.text) + '</div>' +
        m.replies.map(function (r) { return '<div class="reply text-break"><b>HR:</b> ' + esc(r.text) + '</div>'; }).join('') +
        (open && editable()
          ? '<input class="form-control form-control-sm mt-2" data-reply="' + m.id + '" aria-label="Trả lời comment" placeholder="Trả lời…">' +
            '<button class="btn btn-link btn-sm p-0 mr-3" data-send="' + m.id + '">Trả lời</button>' +
            '<button class="btn btn-link btn-sm p-0 text-success" data-resolve="' + m.id + '">' + icon('check', 'mr-1') + 'Đã xử lý</button>'
          : '') + '</div>';
    }).join('');
  }

  function input(key, f) {
    var value = f[key] || '', attr = ' class="' + (key === 'type' || key === 'dept' || key === 'parent' ? 'custom-select custom-select-sm' : 'form-control form-control-sm') +
      (k.flags[key] ? ' border-left-warning' : '') + '" id="cf-' + key + '" data-field="' + key + '"';
    if (key === 'taxid') attr = attr.replace('form-control form-control-sm', 'custom-select custom-select-sm');
    function select(list) {
      return '<select' + attr + '>' + list.map(function (o) {
        return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
      }).join('') + '</select>';
    }
    if (key === 'type') return select(Object.keys(C.TYPES).map(function (t) { return [t, C.TYPES[t]]; }));
    if (key === 'dept') return select(Store.DEPTS.map(function (d) { return [d, d]; }));
    if (key === 'taxid') return select([['', 'Chưa rõ'], ['Có', 'Có'], ['Không', 'Không']]);
    if (key === 'parent') return select([['', 'Chọn hợp đồng gốc…']].concat(C.parents(s, f.code, k.id).map(function (p) { return [p.id, p.fields.no + ' · ' + C.TYPES[p.fields.type]]; })));
    var kind = key === 'start' || key === 'end' || key === 'dob' ? 'date' : key === 'email' ? 'email' : key === 'phone' || key === 'sos_phone' ? 'tel' : 'text';
    return '<input' + attr + ' type="' + kind + '" value="' + esc(value) + '" maxlength="120"' + (key === 'code' ? ' placeholder="NV-0001"' : '') + '>';
  }

  function required(key, type) { return C.need(type, key); }

  function infoCard() {
    var edit = editable(), approve = approving(), f = k.fields;
    if (k.status === 'mask') return UI.card('Thông tin hồ sơ', '<p class="mb-0">AI chỉ trích xuất sau khi HR kiểm tra xong vùng che.</p>');

    var rows = C.FIELDS.map(function (def) {
      var key = def[0], why = k.flags[key], hide = C.hidden(s, key);
      var star = edit && required(key, f.type) ? ' *' : '';
      var lock = C.secret(key) && !hide ? ' <span class="badge badge-light border font-weight-normal" title="Chỉ HR và Giám đốc thấy">' + icon('lock') + ' mật</span>' : '';
      var value = edit ? input(key, f) : '<div class="font-weight-bold text-gray-800 text-break pt-1" data-value="' + key + '">' +
        (hide ? '<span class="text-gray-500 font-weight-normal">Ẩn với Trưởng phòng</span>' : esc(C.text(s, key, f[key])) || '—') + '</div>';
      return '<div class="contract-field row" data-row="' + key + '"' + (C.uses(f.type, key) ? '' : ' hidden') + '>' +
        '<div class="col-md-7"><label class="small mb-1"' + (edit ? ' for="cf-' + key + '"' : '') + '><span data-label>' + C.label(f.type, key) + '</span><span data-star>' + star + '</span>' + lock + '</label>' + value +
          (edit && why ? '<div class="custom-control custom-checkbox small mt-1"><input class="custom-control-input" type="checkbox" id="chk-' + key + '" data-check="' + key + '"' + (k.checked[key] ? ' checked' : '') + '>' +
            '<label class="custom-control-label" for="chk-' + key + '">' + esc(why) + ' · đã kiểm tra</label></div>' : '') +
        '</div><div class="col-md-5">' + threads(key) +
          (approve && !hide ? '<button class="btn btn-link btn-sm p-0" data-note="' + key + '">' + icon('comment-medical', 'mr-1') + 'Comment</button>' +
            '<textarea class="form-control form-control-sm" rows="2" data-new-comment="' + key + '" aria-label="Comment cho ' + C.label(f.type, key) + '" hidden></textarea>' : '') +
        '</div></div>';
    }).join('');

    var general = threads('');
    return UI.card('Thông tin hồ sơ' + (edit ? ' · sửa trực tiếp' : ' · chỉ xem'), rows +
      (edit ? '<div id="routeInfo" class="small mt-3"></div><p class="small mb-0">Sửa form chỉ để sửa chỗ AI đọc sai. Hồ sơ sai nội dung thì phải tải file mới.</p>' : '') +
      (general ? '<h6 class="small font-weight-bold mt-3">Lý do chung</h6>' + general : '') +
      (approve ? '<div class="form-group mt-3 mb-0"><label for="returnReason">Lý do chung (bắt buộc khi trả lại)</label><textarea class="form-control" id="returnReason"></textarea></div>' : ''));
  }

  function lev(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) d[i] = [i];
    for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return d[a.length][b.length];
  }

  // Tên khớp đúng trong danh mục (kể cả từ đồng nghĩa), hoặc các tên gần giống để hỏi lại HR (86A).
  function lookup(name) {
    var p = C.plain(name), exact = null, near = [];
    (s.skills || []).forEach(function (x) {
      var terms = [x.name].concat(x.synonyms || []).map(C.plain);
      if (terms.indexOf(p) >= 0) exact = x.name;
      else if (terms.some(function (t) { return lev(t, p) <= Math.max(1, Math.floor(p.length / 4)); })) near.push(x.name);
    });
    return { exact: exact, near: near.slice(0, 3) };
  }

  function skillsCard() {
    if (SKILL_TYPES.indexOf(k.fields.type) < 0) return '';
    var edit = editable(), list = edit ? draft : (k.skills || []);
    var isNew = {}; (s.skills || []).forEach(function (x) { if (x.is_new) isNew[x.name] = true; });
    var tag = function (n) { return isNew[n] ? ' <span class="badge badge-warning ml-1">Mới</span>' : ''; };
    var chips = list.map(function (n) {
      return edit
        ? '<label class="skill-chip"><input type="checkbox" checked data-skill="' + esc(n) + '">' + esc(n) + tag(n) + '</label>'
        : '<span class="skill-chip">' + esc(n) + tag(n) + '</span>';
    }).join('') || '<p class="small mb-2">Chưa có kỹ năng.</p>';
    var add = edit ? '<div class="input-group input-group-sm mt-2"><input class="form-control" id="skillInput" list="skillList" placeholder="Thêm kỹ năng…" aria-label="Thêm kỹ năng" maxlength="60">' +
        '<div class="input-group-append"><button class="btn btn-outline-primary" type="button" id="skillAdd">Thêm</button></div></div>' +
        '<datalist id="skillList">' + (s.skills || []).map(function (x) { return '<option value="' + esc(x.name) + '">'; }).join('') + '</datalist>' +
        (guess ? '<div class="alert alert-warning small mt-2 mb-0" id="skillGuess">"' + esc(guess.name) + '" chưa có trong danh mục. ' +
          (guess.near.length ? 'Có phải: ' + guess.near.map(function (n) { return '<button type="button" class="btn btn-link btn-sm p-0 mx-1" data-use="' + esc(n) + '">' + esc(n) + '</button>'; }).join(' ') + '? ' : '') +
          '<button type="button" class="btn btn-sm btn-warning ml-1" id="skillNew">Thêm "' + esc(guess.name) + '" là kỹ năng mới</button></div>' : '')
      : '';
    return '<div id="skillCard">' + UI.card('Kỹ năng từ hồ sơ này' + (edit ? ' · tick để duyệt cùng hồ sơ' : ''),
      '<div id="skillBox">' + chips + '</div>' + add +
      (edit ? '<p class="small mt-2 mb-0">Hệ thống gợi ý từ nội dung file theo danh mục kỹ năng. Bỏ tick kỹ năng không đúng; kỹ năng được duyệt cùng hồ sơ.</p>' : '')) + '</div>';
  }

  function taskCard() {
    if (!checkingMask()) return '';
    return UI.card('Kiểm tra vùng che trước khi gửi AI',
      '<p class="small">So với file gốc; nếu có thông tin nhạy cảm, bấm vào dòng đó ở bản che để che.</p>' +
      '<div class="custom-control custom-checkbox"><input class="custom-control-input" type="checkbox" id="maskOk">' +
      '<label class="custom-control-label" for="maskOk">Đã kiểm tra vùng che</label></div>');
  }

  /* ---------- Khung trang ---------- */

  function steps() {
    var at = C.STATUS[k.status][2], failed = k.status === 'returned' || k.status === 'cancelled';
    return '<ol class="steps">' + C.STEPS.map(function (name, i) {
      // Hồ sơ của Trưởng phòng bỏ bước Trưởng phòng; bản sao CCCD bỏ cả hai bước duyệt (102B).
      var skip = (k.self && i === 1 && at > 1) || (C.direct(k.fields.type) && (i === 1 || i === 2) && at > 2);
      var cls = i < at ? 'ok' : i === at ? (failed ? 'fail' : 'now') : '';
      var mark = skip ? icon('forward') : i < at ? icon('check') : i === at && failed ? icon('times') : i + 1;
      return '<li class="' + cls + '"><b>' + mark + '</b>' + name + (skip ? '<br>(bỏ qua)' : '') + '</li>';
    }).join('') + '</ol>';
  }

  function notices() {
    var html = '';
    if (k.self && (k.status === 'gd' || k.status === 'stored')) {
      html += '<div class="alert alert-info small" id="selfAlert">Hồ sơ của chính Trưởng phòng nên chuyển thẳng Giám đốc, tránh tự duyệt.</div>';
    }
    if (k.status === 'tp' && !C.hasHead(s, k.fields.dept)) {
      html += '<div class="alert alert-danger small">Phòng này hiện không có Trưởng phòng hoạt động. Cần Admin mở hoặc cấp tài khoản.</div>';
    }
    if (C.direct(k.fields.type) && k.status !== 'stored') {
      html += '<div class="alert alert-info small" id="directAlert">' + esc(C.TYPES[k.fields.type]) + ' không qua Trưởng phòng, Giám đốc: HR xác nhận form là lưu kho.</div>';
    }
    if (k.status === 'stored') {
      html += '<div class="alert alert-success small" id="storedAlert">Đã lưu kho, chỉ xem, không sửa được. Có giấy tờ mới thì tải lên thành hồ sơ mới.</div>';
    }
    return html;
  }

  function actions() {
    var st = k.status;
    if (s.role === 'hr') {
      var cancel = button('askCancel', 'Hủy lượt tải', 'secondary', 'times');
      if (st === 'mask') return cancel + button('maskDone', 'Vùng che đúng, gửi AI', 'primary', 'user-shield');
      if (editable()) return cancel + button('saveDraft', 'Lưu nháp', 'secondary', 'save') + button('askReplace', 'Tải file mới', 'info', 'file-upload') + button('submit', 'Xác nhận', 'success', 'check');
    }
    if (approving()) {
      return button('returnBack', 'Trả lại', 'danger', 'undo') + button('approve', s.role === 'tp' ? 'Xác nhận' : 'Đồng ý, lưu kho', 'success', 'check');
    }
    return '';
  }

  function personLink() {
    var p = C.person(s, k.fields.code);
    return C.canViewPerson(s, p) ? '<a class="small ml-2" id="personLink" href="' + C.profileUrl(k.fields.code) + '">' + icon('user', 'mr-1') + 'Hồ sơ cá nhân</a>' : '';
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ nhân viên.', 'tai-khoan.html'));
      return;
    }
    k = C.find(s, id);
    if (!k || !C.canView(s, k)) {
      $('#main').html(UI.denied('Hồ sơ không tồn tại, chưa được gửi hoặc ngoài phạm vi của bạn.', 'hop-dong.html'));
      return;
    }
    if (draftOf !== k.id + ':' + k.version + ':' + k.status) { draft = (k.skills || []).slice(); draftOf = k.id + ':' + k.version + ':' + k.status; guess = null; }
    var act = actions(), back = fromStore ? 'kho-hop-dong.html?by=person&amp;a=' + encodeURIComponent(k.fields.code) : 'hop-dong.html';

    $('#main').html(
      UI.head('Chi tiết hồ sơ nhân viên', '<a class="btn btn-sm btn-light border" href="' + back + '">' + icon('arrow-left', 'mr-1') + (fromStore ? 'Về kho' : 'Về Hồ sơ nhân viên') + '</a>') +
      '<div class="card shadow mb-4"><div class="card-body"><div class="row align-items-center"><div class="col-xl-5 mb-3 mb-xl-0">' +
        '<div class="text-xs font-weight-bold text-primary text-uppercase mb-1">' + k.id + ' · v' + k.version + '</div>' +
        '<h2 class="h4 font-weight-bold text-gray-800 text-break">' + esc(C.TYPES[k.fields.type]) + '</h2>' +
        '<div class="mb-2 text-break">' + esc(k.fields.name) + ' · Phòng ' + esc(k.fields.dept) + '</div><span id="contractStatus">' + UI.contractBadge(k.status) + '</span>' +
        personLink() +
      '</div><div class="col-xl-7">' + steps() + '</div></div></div></div>' + notices() +
      '<div class="row"><div class="col-xl-5 order-2 order-xl-1">' + documentCard() + '</div>' +
      '<div class="col-xl-7 order-1 order-xl-2">' + taskCard() + infoCard() + skillsCard() +
        (act ? '<div class="card shadow mb-4 action-bar"><div class="card-body py-2 text-right" id="actions">' + act + '</div></div>' : '') +
        UI.card('Lịch sử', '<ul class="list-group list-group-flush" id="contractLog">' + k.log.slice().reverse().map(function (l) {
          return '<li class="list-group-item px-0 py-2"><div class="small text-gray-500">' + UI.dateTime(l.at) + ' · ' + esc(l.who) + '</div>' + esc(l.text) + '</li>';
        }).join('') + '</ul>') +
      '</div></div>' +
      (s.role === 'hr' ? UI.modal('cancelModal', 'Hủy lượt tải này?', '<p class="mb-0">Hồ sơ dừng quy trình và không khôi phục được.</p>', button('cancel', 'Hủy lượt tải', 'danger', 'times')) : '') +
      '');
    if (editable()) routeInfo();
    if (k.files && copies().length) loadDoc();
  }

  function values() {
    var v = $.extend({}, k.fields);
    $('[data-field]').each(function () {
      var key = $(this).data('field'), value = this.value.trim();
      v[key] = key === 'code' ? value.toUpperCase() : value;
    });
    return C.clean(v);
  }

  function checks() {
    var v = {};
    $('[data-check]').each(function () { v[$(this).data('check')] = this.checked; });
    return v;
  }

  function routeInfo() {
    var r = C.route(s, values());
    $('#routeInfo').attr('class', 'small mt-3 text-' + (r.error ? 'danger' : 'primary'))
      .text(r.error || (r.to === 'stored' ? 'Xác nhận xong lưu kho luôn (' + C.TYPES[values().type] + ' không qua duyệt).'
        : r.self ? 'Xác nhận xong chuyển thẳng Giám đốc (hồ sơ của Trưởng phòng).' : 'Xác nhận xong chuyển Trưởng phòng ' + values().dept + '.'));
  }

  function change(text, fn) {
    var status = k.status, version = k.version;
    return app.commit(text, function (now) {
      var x = C.find(now, id);
      if (!x || x.status !== status || x.version !== version || !C.canView(now, x)) return false;
      if (fn(x, now) === false) return false;
      x.at = new Date().toISOString();
      x.log.push({ at: x.at, who: Store.ROLES[now.role].label, text: text });
    }, 'Thao tác trên hồ sơ nhân viên ' + id);
  }

  function addComment(x, field, text, who) {
    x.comments.push({ id: x.comments.length + 1, field: field, text: text, who: who, at: new Date().toISOString(), version: x.version, replies: [] });
  }

  // Giữ phần HR đang gõ khi xử lý từng comment.
  function keepForm(x, fields, checked) {
    x.fields = fields;
    x.checked = checked;
    x.skills = SKILL_TYPES.indexOf(fields.type) >= 0 ? draft.slice() : [];
  }

  app = UI.mount(fromStore ? 'archive' : 'contract', render);
  app.refresh();

  $('body').on('click', '[data-role]', function () { view = ''; app.refresh(); });

  $('#main')
    .on('click', '[data-doc]', function (e) {
      e.preventDefault();
      view = $(this).data('doc');
      $('[data-doc]').removeClass('active');
      $(this).addClass('active');
      if (k.files) loadDoc(); else $('#docView').html(paper(view === 'original'));
    })
    .on('click', '#downloadDoc', download)
    .on('change', '[data-skill]', function () {
      var n = $(this).attr('data-skill');
      if (!this.checked) draft = draft.filter(function (x) { return x !== n; });
      else if (draft.indexOf(n) < 0) draft.push(n);
    })
    .on('keydown', '#skillInput', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('#skillAdd').trigger('click'); } })
    .on('click', '#skillAdd, [data-use]', function () {
      var picked = this.hasAttribute('data-use');
      var name = picked ? $(this).attr('data-use') : $('#skillInput').val().trim().replace(/\s+/g, ' ');
      if (!name) return;
      var found = lookup(name);
      if (found.exact || picked) {
        var n = found.exact || name;
        if (draft.indexOf(n) < 0) draft.push(n);
        guess = null;
      } else {
        guess = { name: name, near: found.near };
      }
      $('#skillCard').replaceWith(skillsCard());
    })
    .on('click', '#skillNew', function () {
      var name = guess.name, fields = values(), checked = checks();
      if (draft.indexOf(name) < 0) draft.push(name);
      guess = null;
      change('Đã thêm kỹ năng mới "' + name + '" vào danh mục', function (x, now) {
        keepForm(x, fields, checked);
        if (!now.skills.some(function (z) { return C.plain(z.name) === C.plain(name); })) now.skills.push({ name: name, grp: 'Khác', synonyms: [], is_new: true });
      });
    })
    .on('click', '[data-line]', function () {
      var line = $(this).data('line'), checked = $('#maskOk').prop('checked');
      view = 'masked';
      change('Đã chỉnh vùng che', function (x) {
        var i = x.masks.indexOf(line);
        if (i < 0) x.masks.push(line); else x.masks.splice(i, 1);
      });
      // Vùng che vừa đổi thì phải kiểm tra lại.
      if (checked) $('#maskOk').prop('checked', false);
    })
    .on('focus', '[data-field]', function () {
      $('[data-src]').removeClass('hit');
      $('[data-src="' + $(this).data('field') + '"]').addClass('hit');
    })
    .on('input change', '[data-field]', function () {
      var key = $(this).data('field'), v = values();
      if (key === 'type') {
        C.FIELDS.forEach(function (d) {
          var row = $('[data-row="' + d[0] + '"]').prop('hidden', !C.uses(v.type, d[0]));
          row.find('[data-star]').text(required(d[0], v.type) ? ' *' : '');
          row.find('[data-label]').text(C.label(v.type, d[0]));
        });
      }
      if (key === 'code' || key === 'type') $('#cf-parent').replaceWith(input('parent', v));
      routeInfo();
    })
    .on('click', '[data-note]', function () {
      var box = $('[data-new-comment="' + $(this).data('note') + '"]');
      box.prop('hidden', false).trigger('focus');
    })
    .on('click', '[data-send], [data-resolve]', function () {
      var resolving = this.hasAttribute('data-resolve');
      var cid = Number($(this).attr(resolving ? 'data-resolve' : 'data-send'));
      var text = $('[data-reply="' + cid + '"]').val().trim();
      if (!resolving && !text) return UI.toast('Cần nhập nội dung trả lời.', 'danger');
      var fields = values(), checked = checks();
      change(resolving ? 'Đã xử lý một comment' : 'Đã trả lời một comment', function (x) {
        var m = x.comments.filter(function (o) { return o.id === cid; })[0];
        if (!m || m.resolved) return false;
        keepForm(x, fields, checked);
        if (text) m.replies.push({ text: text, at: new Date().toISOString() });
        if (resolving) m.resolved = true;
      });
    })
    .on('click', '[data-act]', function () {
      var act = $(this).data('act');
      function fail(message) { UI.toast(message, 'danger'); }

      switch (act) {
        case 'askCancel': $('#cancelModal').modal('show'); break;
        case 'askReplace': location.href = 'hop-dong.html?replace=' + encodeURIComponent(id); break;

        case 'cancel':
          UI.closeModal();
          change('Đã hủy lượt tải', function (x) { x.status = 'cancelled'; });
          break;

        case 'maskDone':
          if (!$('#maskOk').prop('checked')) return fail('Cần xác nhận đã kiểm tra vùng che.');
          view = '';
          change('Đã gửi cho AI trích xuất', function (x) { x.status = 'review'; });
          break;

        case 'saveDraft':
          var draft = values(), draftChecks = checks();
          change('Đã lưu nháp hồ sơ', function (x) { keepForm(x, draft, draftChecks); });
          break;

        case 'replace':
          var fresh = $('#newFile')[0].files[0];
          if (!UI.validFile(fresh)) return fail('Cần file PDF, JPG hoặc PNG, tối đa 10 MB.');
          var carried = values();
          UI.closeModal();
          view = '';
          change('Đã tải bản mới v' + (k.version + 1) + ', hủy các lượt duyệt cũ', function (x) {
            $.extend(x, { status: 'mask', version: x.version + 1, file: fresh.name, simulated: true, fields: carried, doc: $.extend({}, carried), flags: {}, checked: {}, masks: [], self: false });
            delete x.tpOk;
            delete x.gdOk;
          });
          break;

        case 'submit':
          var v = values(), ticked = checks(), error = C.validate(s, k, v);
          if (error) return fail(error);
          if ($('[data-row]:not([hidden]) [data-check]:not(:checked)').length) return fail('Còn ô AI đánh dấu chưa được kiểm tra.');
          if (k.comments.some(function (m) { return !m.resolved; })) return fail('Cần xử lý hết comment trước khi gửi lại.');
          var route = C.route(s, v);
          change(route.to === 'stored' ? 'HR xác nhận, đã lưu kho' : route.to === 'tp' ? 'Đã xác nhận, chuyển Trưởng phòng' : 'Đã xác nhận, chuyển thẳng Giám đốc', function (x, now) {
            if (C.validate(now, x, v) || C.route(now, v).to !== route.to) return false;
            keepForm(x, v, ticked);
            x.status = route.to;
            x.self = !!route.self;
            if (route.to === 'stored') x.storedAt = new Date().toISOString();
            delete x.tpOk;
            delete x.gdOk;
          });
          break;

        case 'approve':
          var typed = $('[data-new-comment], #returnReason').filter(function () { return this.value.trim(); }).length;
          if (typed) return fail('Bạn đang ghi ý kiến. Hãy xóa ý kiến hoặc bấm Trả lại.');
          var isLast = k.status === 'gd';
          change(isLast ? 'Giám đốc đồng ý, đã lưu kho' : 'Trưởng phòng xác nhận, chuyển Giám đốc', function (x, now) {
            if (!isLast) { x.status = 'gd'; x.tpOk = new Date().toISOString(); return; }
            x.status = 'stored';
            x.gdOk = x.storedAt = new Date().toISOString();
            // 57A: hợp đồng thử việc hoặc lao động đầu tiên vào kho thì ứng viên thành Đã nhận việc.
            var person = x.candidate && Store.find(now, x.candidate);
            if (person && person.status === 'hired' && (x.fields.type === 'trial' || x.fields.type === 'labor')) {
              person.status = 'done';
              person.log.push({ at: new Date().toISOString(), who: 'Hệ thống', text: 'Đã nhận việc: ' + x.id + ' đã lưu kho' });
            }
          });
          break;

        case 'returnBack':
          var reason = $('#returnReason').val().trim();
          if (!reason) { $('#returnReason').trigger('focus'); return fail('Cần ghi lý do chung.'); }
          var notes = $('[data-new-comment]').map(function () { return { field: $(this).data('new-comment'), text: this.value.trim() }; }).get()
            .filter(function (n) { return n.text; });
          var who = Store.ROLES[s.role].label;
          change('Đã trả lại HR', function (x) {
            notes.forEach(function (n) { addComment(x, n.field, n.text, who); });
            addComment(x, '', reason, who);
            x.status = 'returned';
            delete x.tpOk;
            delete x.gdOk;
          });
          break;
      }
    });
})(jQuery);
