/* Màn Kho hồ sơ: một file hiện ở cả ba kiểu thư mục, không nhân bản. Chỉ xem (58A).
   Lọc kết hợp (117A), xuất Excel danh sách đang xem, không có cột mật (115A), tải zip toàn bộ hồ sơ một người cho HR, Giám đốc (116B).
   Người đã nghỉ việc chuyển sang mục riêng (118A); hồ sơ quá thời hạn lưu HR đặt thì chỉ cảnh báo, không xóa (119A).
   Lọc theo kỹ năng (199A, 206A, 216A, 217A): chọn nhiều kỹ năng, hiện người có ít nhất một kỹ năng, bấm tên mới hiện hồ sơ;
   lọc thêm được theo phòng ban và tình trạng làm việc; xuất Excel danh sách người. Ô tìm, các bộ lọc hồ sơ và các tab tạm ẩn. */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, q = new URLSearchParams(location.search);
  var by = /^(dept|type|person)$/.test(q.get('by')) ? q.get('by') : 'dept';
  var a = q.get('a') || '', b = q.get('b') || '';
  var soonOnly = q.get('soon') === '1', monthOnly = q.get('month') === '1', leftOnly = q.get('left') === '1', dueOnly = q.get('due') === '1';
  var term = '', s, files, app;
  var XLSX_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  var XLSX_SRI = 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw';
  var ZIP_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  var ZIP_SRI = 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG';
  // Bộ lọc kết hợp (117A).
  var flt = { dept: '', type: '', status: '', from: '', to: '' };
  // Lọc theo kỹ năng: các kỹ năng đã chọn và chữ đang gõ.
  // Bộ lọc kỹ năng nằm trên đường dẫn (?skills=Excel|SQL&open=NV-0012) để từ hồ sơ quay lại đúng kết quả.
  var skillPick = (q.get('skills') || '').split('|').filter(Boolean), skillText = '', skillOpen = {};
  // 216A: lọc thêm kết quả kỹ năng theo phòng ban hiện tại và tình trạng làm việc (active: đang làm, left: đã nghỉ việc).
  var skf = { dept: q.get('skdept') || '', work: /^(active|left)$/.test(q.get('skwork')) ? q.get('skwork') : '' };
  (q.get('open') || '').split('|').filter(Boolean).forEach(function (c) { skillOpen[c] = true; });

  function skillUrl() {
    var open = Object.keys(skillOpen).filter(function (c) { return skillOpen[c]; });
    return 'kho-hop-dong.html?skills=' + encodeURIComponent(skillPick.join('|')) + (open.length ? '&open=' + encodeURIComponent(open.join('|')) : '') +
      (skf.dept ? '&skdept=' + encodeURIComponent(skf.dept) : '') + (skf.work ? '&skwork=' + skf.work : '');
  }
  function syncUrl() {
    try { window.history.replaceState(null, '', skillPick.length ? skillUrl() : url(by, a, b)); } catch (_e) { /* trình duyệt chặn */ }
  }
  // Liên kết từ kết quả lọc kỹ năng mang theo đường quay lại.
  function backParam() { return skillPick.length ? '&amp;back=' + encodeURIComponent(skillUrl()) : ''; }
  var STATUS = ['Hiệu lực', 'Sắp hết hạn', 'Hết hạn', 'Chưa hiệu lực', 'Lưu trữ', 'Đã chấm dứt'];

  var VIEWS = { dept: ['Theo phòng ban', 'building'], type: ['Theo loại hồ sơ', 'file-alt'], person: ['Theo người', 'user'] };

  function url(view, first, second) {
    var p = new URLSearchParams({ by: view });
    if (first) p.set('a', first);
    if (second) p.set('b', second);
    return 'kho-hop-dong.html?' + p.toString();
  }

  function canBulk() { return s.role === 'hr' || s.role === 'gd'; }

  function groupBy(list, key) {
    var out = [];
    list.forEach(function (k) {
      var g = out.filter(function (x) { return x.key === k.fields[key]; })[0];
      if (!g) out.push(g = { key: k.fields[key], items: [] });
      g.items.push(k);
    });
    return out;
  }

  function folder(link, name, meta, count, icon) {
    return '<div class="col-md-6 col-xl-4 mb-3"><a class="card folder h-100 text-decoration-none" href="' + esc(link) + '" data-folder>' +
      '<div class="card-body py-3 d-flex align-items-center">' + UI.icon(icon || 'folder', 'fa-2x text-warning mr-3') +
      '<div class="text-break"><div class="font-weight-bold text-gray-800">' + esc(name) + '</div>' +
      '<div class="small text-gray-600">' + (meta ? esc(meta) + ' · ' : '') + '<span data-count>' + count + '</span> hồ sơ</div></div></div></a></div>';
  }

  function people(list, link) {
    return '<div class="row">' + groupBy(list, 'code').map(function (g) {
      var f = g.items[g.items.length - 1].fields;
      return folder(link(g.key), f.name + ' (' + g.key + ')', 'Phòng ' + f.dept, g.items.length, 'user-circle');
    }).join('') + '</div>';
  }

  function period(f) {
    if (C.undated(f.type)) return 'Ngày ' + C.date(f.start);
    return C.date(f.start) + (f.end ? ' đến ' + C.date(f.end) : ', không thời hạn');
  }

  // Nút mở hồ sơ cá nhân và tải zip khi đang xem thư mục của một người.
  function profile(code) {
    var p = C.person(s, code);
    if (!C.canViewPerson(s, p)) return '';
    return '<div class="mb-3"><a class="btn btn-sm btn-primary mr-1 mb-1" id="openProfile" href="' + C.profileUrl(code) + '">' +
      UI.icon('user', 'mr-1') + 'Mở hồ sơ cá nhân ' + esc(p.name) + '</a>' +
      (p.gone ? '<span class="badge badge-dark mr-1">' + esc(p.state[0]) + '</span>' : '') +
      (canBulk() ? '<button type="button" class="btn btn-sm btn-outline-primary mb-1" id="zipPerson" data-code="' + esc(code) + '">' +
        UI.icon('file-archive', 'mr-1') + 'Tải toàn bộ hồ sơ (.zip)</button>' : '') + '</div>';
  }

  function table(list, due) {
    var sorted = list.slice().sort(function (x, y) { return x.fields.start.localeCompare(y.fields.start); });
    return UI.table(['Hồ sơ', 'Nhân viên', 'Phòng ban', 'Thời hạn', 'Tình trạng', ''], sorted.map(function (k) {
      var f = k.fields, v = C.status(s, k), disp = k.disposal;
      var dispNote = disp ? (disp.status === 'pending' ? '<div class="small text-warning mt-1">Chờ GĐ duyệt tiêu hủy</div>'
        : disp.status === 'approved' ? '<div class="small text-danger mt-1">Đã duyệt tiêu hủy</div>'
        : disp.status === 'rejected' ? '<div class="small text-secondary mt-1">Từ chối tiêu hủy</div>' : '') : '';
      var dispBtn = due && due[k.id] && s.role === 'hr' && (!disp || disp.status === 'rejected')
        ? ' <button type="button" class="btn btn-sm btn-outline-danger mt-1" data-dispose="' + k.id + '">Đề xuất tiêu hủy</button>' : '';
      // 168B: đã duyệt mà lần xóa file trước bị lỗi thì HR, Giám đốc bấm làm lại.
      if (disp && disp.status === 'approved' && (s.role === 'hr' || s.role === 'gd')) {
        dispBtn += ' <button type="button" class="btn btn-sm btn-danger mt-1" data-purge="' + k.id + '">Xóa file</button>';
      }
      return [
        '<b class="text-gray-800">' + esc(C.TYPES[f.type]) + '</b><div class="small">' + esc(f.no) + (f.parent ? ' · gốc ' + esc(C.text(s, 'parent', f.parent)) : '') + '</div>',
        esc(f.name) + '<div class="small">' + esc(f.code) + '</div>',
        esc(f.dept), period(f),
        '<span class="badge badge-' + v[1] + '">' + v[0] + '</span>' + (due && due[k.id] ? '<div class="small text-danger mt-1">Đến hạn tiêu hủy ' + C.date(due[k.id]) + '</div>' : '') + dispNote,
        '<a class="btn btn-sm btn-outline-primary" href="chi-tiet-hop-dong.html?id=' + k.id + '&amp;from=kho' + backParam() + '">Xem</a>' + dispBtn];
    }), 'Chưa có hồ sơ.');
  }

  /* ---------- Danh sách theo từng kiểu xem ---------- */

  function filtered(list) {
    return list.filter(function (k) {
      var f = k.fields;
      if (flt.dept && f.dept !== flt.dept) return false;
      if (flt.type && f.type !== flt.type) return false;
      if (flt.status && C.status(s, k)[0] !== flt.status) return false;
      var at = (k.storedAt || '').slice(0, 10);
      if (flt.from && at < flt.from) return false;
      if (flt.to && at > flt.to) return false;
      return true;
    });
  }

  function pools() {
    var all = filtered(files), gone = C.leftCodes(s);
    return { all: all, active: all.filter(function (k) { return !gone[k.fields.code]; }), left: all.filter(function (k) { return gone[k.fields.code]; }) };
  }

  function dueList() {
    var out = {};
    C.dueForDisposal(s, pools().all).forEach(function (x) { out[x.record.id] = x.due; });
    return out;
  }

  function searchHits(list) {
    var words = C.plain(term).split(' ');
    function matches(values) {
      var hay = C.plain(values.join(' '));
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    }
    // Tìm ra người thì kèm toàn bộ hồ sơ của người đó để truy vết.
    var codes = list.filter(function (k) { return matches([k.fields.name, k.fields.code]); }).map(function (k) { return k.fields.code; });
    return {
      codes: codes,
      found: list.filter(function (k) {
        var f = k.fields;
        return codes.indexOf(f.code) >= 0 || matches([f.name, f.code, f.no, f.dept, C.TYPES[f.type]]);
      })
    };
  }

  // Các hồ sơ đang hiện trên màn: dùng cho xuất Excel và đếm số hồ sơ.
  // Người khớp bộ kỹ năng (ít nhất một kỹ năng, nhiều khớp trước) và mọi hồ sơ đã lưu kho của họ.
  // Các bộ lọc hồ sơ (phòng ban, loại, tình trạng, ngày) không áp vào kết quả kỹ năng; chỉ lọc theo skf (216A).
  function skillHits() {
    var matches = SkillSearch.match(s, skillPick).filter(function (m) {
      if (skf.dept && m.p.dept !== skf.dept) return false;
      if (skf.work === 'active' && m.p.gone) return false;
      if (skf.work === 'left' && !m.p.gone) return false;
      return true;
    }), codes = matches.map(function (m) { return m.p.code; });
    return { matches: matches, found: files.filter(function (k) { return codes.indexOf(k.fields.code) >= 0; }) };
  }

  function skillView() {
    var hit = skillHits();
    if (!hit.matches.length) return '<p class="mb-0" id="skillNone">Không có nhân viên nào có kỹ năng đã chọn' + (skf.dept || skf.work ? ' trong phạm vi lọc' : '') + '.</p>';
    // 206A: danh sách người trước; bấm tên thì mở hồ sơ của người đó ngay bên dưới, mở được nhiều người.
    return '<h6 class="font-weight-bold text-gray-800">' + hit.matches.length + ' người · bấm tên để xem hồ sơ</h6><div id="skillPeople">' +
      hit.matches.map(function (m) {
        var code = m.p.code, open = !!skillOpen[code];
        var own = open ? hit.found.filter(function (k) { return k.fields.code === code; }) : [];
        return '<div class="border rounded p-2 mb-2" data-skperson="' + esc(code) + '">' +
          '<button type="button" class="btn btn-link text-left p-0 w-100 text-decoration-none" data-skopen="' + esc(code) + '" aria-expanded="' + open + '">' +
            '<div class="d-flex flex-wrap justify-content-between align-items-center"><div class="mr-2">' + UI.icon(open ? 'chevron-down' : 'chevron-right', 'mr-2 text-gray-500') +
              '<b class="text-gray-800">' + esc(m.p.name) + '</b> <span class="small text-gray-600">' + esc(code) + ' · ' + esc(m.p.dept) + '</span>' +
              (m.p.gone ? ' <span class="badge badge-dark">Đã nghỉ việc</span>' : '') + '</div>' +
            '<div><b class="mr-2" data-match="' + m.have.length + '">Khớp ' + m.have.length + '/' + m.total + '</b>' +
              m.have.map(function (n) { return '<span class="skill-chip">' + esc(n) + '</span>'; }).join('') + '</div></div></button>' +
          (open ? '<div class="mt-2" data-skrecords="' + esc(code) + '">' + table(own) +
            '<a class="btn btn-sm btn-outline-primary mt-2" href="' + esc(C.profileUrl(code)) + backParam() + '">' + UI.icon('user', 'mr-1') + 'Xem trang cá nhân</a></div>' : '') +
          '</div>';
      }).join('') + '</div>';
  }

  function current() {
    var p = pools();
    if (skillPick.length) return skillHits().found;
    if (term) return searchHits(p.all).found;
    if (soonOnly) return p.active.filter(C.soon);
    if (monthOnly) return p.all.filter(function (k) { return C.thisMonth(k.storedAt); });
    if (leftOnly) return p.left;
    if (dueOnly) { var due = dueList(); return p.all.filter(function (k) { return due[k.id]; }); }
    var list = by === 'person' && a ? p.all : p.active;
    return list.filter(function (k) {
      var f = k.fields;
      if (!a) return true;
      if (f[by === 'person' ? 'code' : by] !== a) return false;
      return !b || f[by === 'dept' ? 'code' : 'dept'] === b;
    });
  }

  function browse() {
    var p = pools(), first = by === 'person' ? 'code' : by;
    if (!a) {
      if (!p.active.length) return '<p class="mb-0">Kho chưa có hồ sơ phù hợp.</p>';
      if (by === 'person') return people(p.active, function (code) { return url(by, code); });
      return '<div class="row">' + groupBy(p.active, first).map(function (g) {
        return folder(url(by, g.key), by === 'type' ? C.TYPES[g.key] : g.key, '', g.items.length);
      }).join('') + '</div>';
    }
    var inside = current();
    if (!inside.length) return '<p class="mb-0">Thư mục trống hoặc ngoài phạm vi của bạn.</p>';
    if (by === 'person') return profile(a) + table(inside);
    if (!b) {
      // Phòng ban → Người; Loại → Phòng ban.
      if (by === 'dept') return people(inside, function (code) { return url(by, a, code); });
      return '<div class="row">' + groupBy(inside, 'dept').map(function (g) { return folder(url(by, a, g.key), g.key, '', g.items.length); }).join('') + '</div>';
    }
    return (by === 'dept' ? profile(b) : '') + table(inside);
  }

  function search() {
    var hit = searchHits(pools().all);
    if (!hit.found.length) return '<p class="mb-0">Không tìm thấy hồ sơ phù hợp.</p>';
    var persons = hit.found.filter(function (k) { return hit.codes.indexOf(k.fields.code) >= 0; });
    return (persons.length ? '<h6 class="font-weight-bold text-gray-800">Người</h6>' + people(persons, function (code) { return url('person', code); }) : '') +
      '<h6 class="font-weight-bold text-gray-800 mt-2">' + hit.found.length + ' hồ sơ</h6>' + table(hit.found);
  }

  // 119A: HR đặt số năm lưu cho từng loại, tính từ ngày nghỉ việc. Giám đốc chỉ xem.
  function retention() {
    var years = (s.settings && s.settings.retention) || {}, edit = s.role === 'hr';
    var rows = Object.keys(C.TYPES).map(function (t) {
      var v = years[t] === undefined ? '' : years[t];
      return '<div class="col-sm-6 col-lg-4 mb-2"><label class="small mb-1" for="ret-' + t + '">' + esc(C.TYPES[t]) + '</label>' +
        (edit ? '<input class="form-control form-control-sm" type="number" min="0" max="100" step="1" id="ret-' + t + '" data-ret="' + t + '" value="' + esc(v) + '" placeholder="Chưa đặt">'
          : '<div class="font-weight-bold text-gray-800">' + (v === '' ? 'Chưa đặt' : esc(v) + ' năm') + '</div>') + '</div>';
    }).join('');
    return '<div class="border rounded p-3 mb-3" id="retention"><h6 class="font-weight-bold text-gray-800">Số năm lưu sau khi nghỉ việc</h6>' +
      '<p class="small">Hồ sơ của người đã nghỉ việc, quá số năm này thì hiện trong mục này. App chỉ cảnh báo, không tự xóa. ' +
      'Số năm do HR đối chiếu quy định để đặt; để trống là chưa đặt, không tính.</p><div class="row">' + rows + '</div>' +
      (edit ? '<button type="button" class="btn btn-sm btn-primary" id="saveRetention">' + UI.icon('save', 'mr-1') + 'Lưu thời hạn</button>' : '') + '</div>';
  }

  function crumbs() {
    if (skillPick.length) return 'Lọc theo kỹ năng: ' + skillPick.map(esc).join(', ') + (skf.dept ? ' · phòng ' + esc(skf.dept) : '') +
      (skf.work ? ' · ' + (skf.work === 'left' ? 'đã nghỉ việc' : 'đang làm') : '');
    if (term) return 'Kết quả tìm kiếm';
    var home = '<a href="' + esc(url(by)) + '">Kho hồ sơ</a> / ';
    if (soonOnly) return home + 'Sắp hết hạn trong 30 ngày';
    if (monthOnly) return home + 'Lưu kho trong tháng này';
    if (leftOnly) return home + 'Đã nghỉ việc';
    if (dueOnly) return home + 'Đến hạn tiêu hủy';
    function personName(code) {
      var k = files.filter(function (x) { return x.fields.code === code; })[0];
      return k ? k.fields.name + ' (' + code + ')' : code;
    }
    var html = '<a href="' + esc(url(by)) + '">Kho hồ sơ</a>';
    if (a) {
      var label = esc(by === 'type' ? C.TYPES[a] || a : by === 'person' ? personName(a) : a);
      html += ' / ' + (b ? '<a href="' + esc(url(by, a)) + '">' + label + '</a> / ' + esc(by === 'dept' ? personName(b) : b) : label);
    }
    return html;
  }

  function draw() {
    syncUrl();
    var list = current();
    $('#crumbs').html(crumbs() + ' <span class="text-gray-600 font-weight-normal">· ' + (skillPick.length ? '<span id="skillPeopleCount">' + skillHits().matches.length + '</span> người, ' : '') +
      '<span id="storeCount">' + list.length + '</span> hồ sơ</span>');
    var p = pools();
    $('#store').html(skillPick.length ? skillView() : term ? search() : soonOnly ? table(p.active.filter(C.soon))
      : monthOnly ? table(list)
      : leftOnly ? (list.length ? people(list, function (code) { return url('person', code); }) : '<p class="mb-0">Chưa có nhân viên nghỉ việc.</p>')
      : dueOnly ? retention() + (list.length ? table(list, dueList()) : '<p class="mb-0" id="noDue">Chưa có hồ sơ đến hạn tiêu hủy.</p>')
      : browse());
  }

  function options(list, value, empty) {
    return '<option value="">' + empty + '</option>' + list.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('');
  }

  function filterBar() {
    var depts = s.role === 'tp' ? [Store.dept(s)] : Store.DEPTS;
    var sel = function (key, list, empty, label) {
      return '<div class="col-sm-6 col-lg mb-2"><select class="custom-select custom-select-sm" data-flt="' + key + '" aria-label="' + label + '">' + options(list, flt[key], empty) + '</select></div>';
    };
    var skill = '<div class="mb-2" id="skillFilter"><label class="small font-weight-bold mb-1" for="storeSkill">Lọc theo kỹ năng</label>' +
      SkillSearch.picker(s, 'storeSkill', skillPick, skillText) +
      (skillPick.length ? '<div class="small text-gray-600 mt-1">Hiện người có ít nhất một kỹ năng đã chọn, bấm tên để xem hồ sơ của người đó. Khi đang lọc kỹ năng, chỉ lọc thêm được theo phòng ban và tình trạng làm việc.</div>' : '') + '</div>';
    if (skillPick.length) {
      var skSel = function (key, list, empty, label) {
        return '<div class="col-sm-6 col-lg-3 mb-2"><select class="custom-select custom-select-sm" data-skf="' + key + '" aria-label="' + label + '">' + options(list, skf[key], empty) + '</select></div>';
      };
      return skill + '<div class="form-row align-items-center" id="skillFilters">' +
        (s.role === 'tp' ? '' : skSel('dept', depts.map(function (d) { return [d, d]; }), 'Mọi phòng ban', 'Lọc phòng ban của người')) +
        skSel('work', [['active', 'Đang làm'], ['left', 'Đã nghỉ việc']], 'Đang làm và đã nghỉ', 'Lọc tình trạng làm việc') +
        '<div class="col-auto mb-2"><button type="button" class="btn btn-sm btn-light border" id="skillClear">' + UI.icon('times', 'mr-1') + 'Bỏ lọc kỹ năng</button></div></div>';
    }
    return skill + '<div class="form-row align-items-center" id="filters">' +
      sel('dept', depts.map(function (d) { return [d, d]; }), 'Mọi phòng ban', 'Lọc phòng ban') +
      sel('type', Object.keys(C.TYPES).map(function (t) { return [t, C.TYPES[t]]; }), 'Mọi loại hồ sơ', 'Lọc loại hồ sơ') +
      sel('status', STATUS.map(function (x) { return [x, x]; }), 'Mọi tình trạng', 'Lọc tình trạng') +
      '<div class="col-sm-6 col-lg mb-2"><div class="input-group input-group-sm"><div class="input-group-prepend"><span class="input-group-text">Lưu kho từ</span></div>' +
        '<input class="form-control" type="date" data-flt="from" value="' + esc(flt.from) + '" aria-label="Lưu kho từ ngày"></div></div>' +
      '<div class="col-sm-6 col-lg mb-2"><div class="input-group input-group-sm"><div class="input-group-prepend"><span class="input-group-text">đến</span></div>' +
        '<input class="form-control" type="date" data-flt="to" value="' + esc(flt.to) + '" aria-label="Lưu kho đến ngày"></div></div>' +
      '<div class="col-auto mb-2"><button type="button" class="btn btn-sm btn-light border" id="clearFilters">Xóa lọc</button></div></div>';
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được vào Kho hồ sơ.', 'tai-khoan.html'));
      return;
    }
    files = s.contracts.filter(function (k) { return k.status === 'stored' && C.canView(s, k); });
    var p = pools(), plain = !soonOnly && !monthOnly && !leftOnly && !dueOnly;
    var pill = function (href, on, icon, text, id) {
      return '<li class="nav-item"><a class="nav-link py-1 mb-1' + (on ? ' active' : '') + '" href="' + href + '"' + (id ? ' id="' + id + '"' : '') + '>' + UI.icon(icon, 'mr-1') + text + '</a></li>';
    };
    $('#main').html(
      UI.head('Kho hồ sơ', '<span class="small">' + (s.role === 'tp' ? 'Phòng ' + esc(Store.dept(s)) : 'Toàn công ty') + ' · chỉ xem</span>') +
      (skillPick.length ? '' : '<div class="input-group mb-2"><div class="input-group-prepend"><span class="input-group-text bg-white">' + UI.icon('search') + '</span></div>' +
        '<input class="form-control" id="storeSearch" type="search" aria-label="Tìm trong kho" placeholder="Tìm tên, mã NV, số văn bản hoặc loại hồ sơ (không cần dấu)" value="' + esc(term) + '"></div>') +
      filterBar() +
      // 216A: đang lọc kỹ năng thì ẩn các tab (mỗi tab là một kiểu xem hồ sơ khác, bấm vào sẽ mất bộ lọc kỹ năng).
      (skillPick.length ? '<div class="mb-3"></div>' : '<ul class="nav nav-pills mb-3" id="storeViews">' + Object.keys(VIEWS).map(function (v) {
        return pill(url(v), v === by && plain, VIEWS[v][1], VIEWS[v][0]);
      }).join('') +
        pill('kho-hop-dong.html?soon=1', soonOnly, 'hourglass-half', 'Sắp hết hạn (' + p.active.filter(C.soon).length + ')') +
        pill('kho-hop-dong.html?left=1', leftOnly, 'user-slash', 'Đã nghỉ việc (' + groupBy(p.left, 'code').length + ')', 'leftTab') +
        (canBulk() ? pill('kho-hop-dong.html?due=1', dueOnly, 'calendar-times', 'Đến hạn tiêu hủy (' + Object.keys(dueList()).length + ')', 'dueTab') : '') + '</ul>') +
      '<div class="card shadow mb-4"><div class="card-header py-3 d-flex flex-wrap justify-content-between align-items-center">' +
        '<h6 class="m-0 font-weight-bold text-primary text-break" id="crumbs"></h6>' +
        '<button type="button" class="btn btn-sm btn-outline-success" id="exportXlsx">' + UI.icon('file-excel', 'mr-1') + (skillPick.length ? 'Xuất Excel danh sách người' : 'Xuất Excel') + '</button></div>' +
        '<div class="card-body" id="store"></div></div>' +
      UI.modal('disposeModal', 'Đề xuất tiêu hủy hồ sơ quá hạn',
        '<p class="small mb-2" id="disposeWho"></p>' +
        '<div class="form-group mb-0"><label for="disposeReason">Lý do đề xuất tiêu hủy *</label><textarea class="form-control" id="disposeReason" rows="2" placeholder="Ví dụ: Quá thời hạn lưu trữ theo quy định"></textarea></div>',
        '<button type="button" class="btn btn-sm btn-danger" id="confirmDispose">Gửi Giám đốc duyệt</button>'));
    draw();
  }

  /* ---------- Xuất Excel (115A) ---------- */

  // 217A: đang lọc kỹ năng thì xuất danh sách người, mỗi người một dòng, không có cột mật.
  function skillRows() {
    return skillHits().matches.map(function (m) {
      return {
        'Mã nhân viên': m.p.code, 'Họ tên': m.p.name, 'Phòng ban': m.p.dept, 'Chức danh': m.p.title || '', 'Tình trạng': m.p.state[0],
        'Kỹ năng khớp': m.have.join(', '), 'Số khớp': m.have.length + '/' + m.total, 'Mọi kỹ năng': Object.keys(m.skills).sort().join(', ')
      };
    });
  }

  function exportXlsx() {
    if (skillPick.length) return writeXlsx(skillRows(), 'Kỹ năng', 'kho-ky-nang-', ' người theo kỹ năng', 'người');
    var list = current().slice().sort(function (x, y) { return x.fields.code.localeCompare(y.fields.code) || x.fields.start.localeCompare(y.fields.start); });
    if (!list.length) return UI.toast('Không có hồ sơ nào để xuất.', 'danger');
    var due = dueOnly ? dueList() : {};
    // Chỉ cột không mật: không có lương, tài khoản, bảo hiểm (115A).
    var rows = list.map(function (k) {
      var f = k.fields, r = {
        'Mã hồ sơ': k.id, 'Loại hồ sơ': C.TYPES[f.type], 'Số văn bản': f.no || '', 'Mã nhân viên': f.code, 'Họ tên': f.name,
        'Phòng ban': f.dept, 'Chức danh': f.title || '', 'Ngày hiệu lực': C.date(f.start), 'Ngày hết hạn': C.date(f.end),
        'Tình trạng': C.status(s, k)[0], 'Ngày lưu kho': C.date((k.storedAt || '').slice(0, 10))
      };
      if (dueOnly) r['Đến hạn tiêu hủy'] = C.date(due[k.id]);
      return r;
    });
    writeXlsx(rows, 'Kho hồ sơ', 'kho-ho-so-', ' hồ sơ', 'hồ sơ');
  }

  function writeXlsx(rows, sheet, prefix, what, unit) {
    if (!rows.length) return UI.toast('Không có ' + unit + ' nào để xuất.', 'danger');
    var btn = $('#exportXlsx').prop('disabled', true);
    Backend.lib(XLSX_SRC, XLSX_SRI).then(function () {
      var ws = window.XLSX.utils.json_to_sheet(rows), wb = window.XLSX.utils.book_new();
      ws['!cols'] = Object.keys(rows[0]).map(function (h) { return { wch: Math.max(12, h.length + 2) }; });
      window.XLSX.utils.book_append_sheet(wb, ws, sheet);
      var out = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      Backend.saveFile(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), prefix + C.day() + '.xlsx');
      Backend.audit('Xuất Excel ' + rows.length + what + ' từ Kho (' + $('<div>').html(crumbs()).text() + ')');
      btn.attr('data-exported', rows.length);
      UI.toast('Đã xuất ' + rows.length + ' ' + unit + '.');
    }).catch(function (e) { UI.toast(Backend.message(e), 'danger'); })
      .then(function () { btn.prop('disabled', false); });
  }

  /* ---------- Tải zip toàn bộ hồ sơ một người (116B) ---------- */

  function zipPerson(btn) {
    var code = btn.data('code'), list = files.filter(function (k) { return k.fields.code === code && k.files; });
    if (!list.length) return UI.toast('Người này chưa có file trong kho.', 'danger');
    btn.prop('disabled', true).text('Đang nén ' + list.length + ' file…');
    Backend.lib(ZIP_SRC, ZIP_SRI).then(function () {
      var zip = new window.JSZip(), done = 0;
      // Lần lượt từng file để không mở quá nhiều link cùng lúc.
      return list.reduce(function (p, k) {
        return p.then(function () {
          return Backend.fileUrl(k, C.copyOf(k.fields.type).key).then(Backend.stamp).then(function (blob) {
            zip.file(k.id + '-' + C.plain(C.TYPES[k.fields.type]).replace(/[^a-z0-9]+/g, '-') + '.jpg', blob);
            done++;
          });
        });
      }, Promise.resolve()).then(function () { return zip.generateAsync({ type: 'blob' }); }).then(function (blob) {
        Backend.saveFile(blob, code + '-ho-so.zip');
        Backend.audit('Tải về toàn bộ hồ sơ ' + code + ' (' + done + ' file, có chữ chìm)');
        btn.attr('data-zipped', done);
        UI.toast('Đã tải ' + done + ' file, mỗi file có chữ chìm tên bạn.');
      });
    }).catch(function (e) { UI.toast(Backend.message(e), 'danger'); })
      .then(function () { btn.prop('disabled', false).html(UI.icon('file-archive', 'mr-1') + 'Tải toàn bộ hồ sơ (.zip)'); });
  }

  app = UI.mount('archive', render);
  app.refresh();
  var disposeTarget = '', skillTimer;
  function focusSkill() { var el = document.getElementById('storeSkill'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
  function addSkill(name) { if (name && skillPick.indexOf(name) < 0) skillPick.push(name); skillText = ''; app.refresh(); focusSkill(); }
  $('#main')
    .on('input', '#storeSkill', function () {
      var v = this.value;
      clearTimeout(skillTimer);
      skillTimer = setTimeout(function () { skillText = v; app.refresh(); focusSkill(); }, 250);
    })
    .on('keydown', '#storeSkill', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(skillTimer);
      var name = SkillSearch.resolve(s, this.value);
      if (!name) return UI.toast('Không có kỹ năng "' + this.value + '" trong danh mục.', 'warning');
      addSkill(name);
    })
    .on('click', '[data-skill-add]', function () { addSkill(String($(this).data('skillAdd'))); })
    .on('click', '[data-skopen]', function () { var code = String($(this).data('skopen')); skillOpen[code] = !skillOpen[code]; draw(); })
    .on('click', '[data-skill-rm]', function () {
      var n = String($(this).data('skillRm'));
      skillPick = skillPick.filter(function (x) { return x !== n; });
      app.refresh();
    })
    .on('input', '#storeSearch', function () { term = this.value.trim(); draw(); })
    .on('change', '[data-flt]', function () { flt[$(this).data('flt')] = this.value; app.refresh(); })
    .on('change', '[data-skf]', function () { skf[$(this).data('skf')] = this.value; skillOpen = {}; app.refresh(); })
    .on('click', '#skillClear', function () { skillPick = []; skillText = ''; skillOpen = {}; skf = { dept: '', work: '' }; app.refresh(); })
    .on('click', '#clearFilters', function () { flt = { dept: '', type: '', status: '', from: '', to: '' }; app.refresh(); })
    .on('click', '#exportXlsx', exportXlsx)
    .on('click', '#zipPerson', function () { zipPerson($(this)); })
    .on('click', '[data-dispose]', function () {
      disposeTarget = $(this).data('dispose');
      var rec = C.find(s, disposeTarget);
      $('#disposeWho').text(rec ? rec.id + ' · ' + C.TYPES[rec.fields.type] + ' · ' + rec.fields.name : disposeTarget);
      $('#disposeReason').val('');
      $('#disposeModal').modal('show');
    })
    .on('click', '#confirmDispose', function () {
      var reason = $('#disposeReason').val().trim();
      if (!reason) return UI.toast('Cần nhập lý do đề xuất tiêu hủy.', 'danger');
      UI.closeModal();
      Backend.requestDisposal(disposeTarget, reason).then(function () {
        app.refresh();
        UI.toast('Đã gửi đề xuất tiêu hủy hồ sơ ' + disposeTarget + ' tới Giám đốc.');
      }).catch(function (e) { UI.toast(Backend.message(e), 'danger'); });
    })
    .on('click', '[data-purge]', function () {
      var id = $(this).data('purge');
      $(this).prop('disabled', true).text('Đang xóa…');
      Backend.purgeRecord(id).then(function (r) {
        app.refresh();
        UI.toast('Đã tiêu hủy hồ sơ ' + id + ': xóa ' + ((r && r.removed) || 0) + ' file.');
      }).catch(function (e) { app.refresh(); UI.toast('Chưa xóa được file ' + id + ': ' + Backend.message(e), 'danger'); });
    })
    .on('click', '#saveRetention', function () {
      var years = {}, bad = false;
      $('[data-ret]').each(function () {
        var v = this.value.trim();
        if (v === '') return;
        if (!/^\d{1,3}$/.test(v)) bad = true;
        years[$(this).data('ret')] = Number(v);
      });
      if (bad) return UI.toast('Số năm là số nguyên từ 0 đến 100.', 'danger');
      app.commit('Đã lưu thời hạn lưu trữ', function (now) {
        if (now.role !== 'hr') return false;
        now.settings = $.extend({}, now.settings, { retention: years });
      }, 'Đặt thời hạn lưu trữ: ' + Object.keys(years).map(function (t) { return C.TYPES[t] + ' ' + years[t] + ' năm'; }).join(', '));
    });
})(jQuery);
