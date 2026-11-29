/* Màn Kho hồ sơ: một file hiện ở cả ba kiểu thư mục, không nhân bản. Chỉ xem (58A). */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, q = new URLSearchParams(location.search);
  var by = /^(dept|type|person)$/.test(q.get('by')) ? q.get('by') : 'dept';
  var a = q.get('a') || '', b = q.get('b') || '', soonOnly = q.get('soon') === '1', monthOnly = q.get('month') === '1', term = '', s, files;

  var VIEWS = { dept: ['Theo phòng ban', 'building'], type: ['Theo loại hồ sơ', 'file-alt'], person: ['Theo người', 'user'] };

  function url(view, first, second) {
    var p = new URLSearchParams({ by: view });
    if (first) p.set('a', first);
    if (second) p.set('b', second);
    return 'kho-hop-dong.html?' + p.toString();
  }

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

  // Nút mở trang hồ sơ cá nhân khi đang xem thư mục của một người.
  function profile(code) {
    var p = C.person(s, code);
    return C.canViewPerson(s, p) ? '<a class="btn btn-sm btn-primary mb-3" id="openProfile" href="' + C.profileUrl(code) + '">' +
      UI.icon('user', 'mr-1') + 'Mở hồ sơ cá nhân ' + esc(p.name) + '</a>' : '';
  }

  function table(list) {
    var sorted = list.slice().sort(function (x, y) { return x.fields.start.localeCompare(y.fields.start); });
    return UI.table(['Hồ sơ', 'Nhân viên', 'Phòng ban', 'Thời hạn', 'Tình trạng', ''], sorted.map(function (k) {
      var f = k.fields, v = C.validity(k);
      return [
        '<b class="text-gray-800">' + esc(C.TYPES[f.type]) + '</b><div class="small">' + esc(f.no) + (f.parent ? ' · gốc ' + esc(C.text(s, 'parent', f.parent)) : '') + '</div>',
        esc(f.name) + '<div class="small">' + esc(f.code) + '</div>',
        esc(f.dept), period(f),
        '<span class="badge badge-' + v[1] + '">' + v[0] + '</span>',
        '<a class="btn btn-sm btn-outline-primary" href="chi-tiet-hop-dong.html?id=' + k.id + '&amp;from=kho">Xem</a>'];
    }), 'Chưa có hồ sơ.');
  }

  function browse() {
    var first = by === 'person' ? 'code' : by;
    if (!a) {
      if (!files.length) return '<p class="mb-0">Kho chưa có hồ sơ.</p>';
      if (by === 'person') return people(files, function (code) { return url(by, code); });
      return '<div class="row">' + groupBy(files, first).map(function (g) {
        return folder(url(by, g.key), by === 'type' ? C.TYPES[g.key] : g.key, '', g.items.length);
      }).join('') + '</div>';
    }
    var inside = files.filter(function (k) { return k.fields[first] === a; });
    if (!inside.length) return '<p class="mb-0">Thư mục trống hoặc ngoài phạm vi của bạn.</p>';
    if (by === 'person') return profile(a) + table(inside);
    if (!b) {
      // Phòng ban → Người; Loại → Phòng ban.
      if (by === 'dept') return people(inside, function (code) { return url(by, a, code); });
      return '<div class="row">' + groupBy(inside, 'dept').map(function (g) { return folder(url(by, a, g.key), g.key, '', g.items.length); }).join('') + '</div>';
    }
    return (by === 'dept' ? profile(b) : '') + table(inside.filter(function (k) { return k.fields[by === 'dept' ? 'code' : 'dept'] === b; }));
  }

  function search() {
    var words = C.plain(term).split(' ');
    function matches(values) {
      var hay = C.plain(values.join(' '));
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    }
    // Tìm ra người thì kèm toàn bộ hồ sơ của người đó để truy vết.
    var codes = files.filter(function (k) { return matches([k.fields.name, k.fields.code]); }).map(function (k) { return k.fields.code; });
    var found = files.filter(function (k) {
      var f = k.fields;
      return codes.indexOf(f.code) >= 0 || matches([f.name, f.code, f.no, f.dept, C.TYPES[f.type]]);
    });
    if (!found.length) return '<p class="mb-0">Không tìm thấy hồ sơ phù hợp.</p>';

    var persons = files.filter(function (k) { return codes.indexOf(k.fields.code) >= 0; });
    return (persons.length ? '<h6 class="font-weight-bold text-gray-800">Người</h6>' + people(persons, function (code) { return url('person', code); }) : '') +
      '<h6 class="font-weight-bold text-gray-800 mt-2">' + found.length + ' hồ sơ</h6>' + table(found);
  }

  function crumbs() {
    if (term) return 'Kết quả tìm kiếm';
    if (soonOnly) return '<a href="' + esc(url(by)) + '">Kho hồ sơ</a> / Sắp hết hạn trong 30 ngày';
    if (monthOnly) return '<a href="' + esc(url(by)) + '">Kho hồ sơ</a> / Lưu kho trong tháng này';
    function personName(code) {
      var k = files.filter(function (x) { return x.fields.code === code; })[0];
      return k ? k.fields.name + ' (' + code + ')' : code;
    }
    var html = '<a href="' + esc(url(by)) + '">Kho hồ sơ</a>';
    if (a) {
      var label = esc(by === 'type' ? C.TYPES[a] || a : by === 'person' ? personName(a) : a);
      html += ' / ' + (b ? '<a href="' + esc(url(by, a)) + '">' + label + '</a> / ' + esc(by === 'dept' ? personName(b) : b) : label);
    }
    var count = files.filter(function (k) {
      var f = k.fields;
      if (!a) return true;
      if (f[by === 'person' ? 'code' : by] !== a) return false;
      return !b || f[by === 'dept' ? 'code' : 'dept'] === b;
    }).length;
    return html + ' <span class="text-gray-600 font-weight-normal">· ' + count + ' hồ sơ</span>';
  }

  function draw() {
    $('#crumbs').html(crumbs());
    $('#store').html(term ? search() : soonOnly ? table(files.filter(C.soon))
      : monthOnly ? table(files.filter(function (k) { return C.thisMonth(k.storedAt); })) : browse());
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được vào Kho hồ sơ.', 'tai-khoan.html'));
      return;
    }
    files = s.contracts.filter(function (k) { return k.status === 'stored' && C.canView(s, k); });
    $('#main').html(
      UI.head('Kho hồ sơ', '<span class="small">' + (s.role === 'tp' ? 'Phòng ' + esc(Store.dept(s)) : 'Toàn công ty') + ' · chỉ xem</span>') +
      '<div class="input-group mb-3"><div class="input-group-prepend"><span class="input-group-text bg-white">' + UI.icon('search') + '</span></div>' +
        '<input class="form-control" id="storeSearch" type="search" aria-label="Tìm trong kho" placeholder="Tìm tên, mã NV, số văn bản hoặc loại hồ sơ (không cần dấu)" value="' + esc(term) + '"></div>' +
      '<ul class="nav nav-pills mb-3" id="storeViews">' + Object.keys(VIEWS).map(function (v) {
        return '<li class="nav-item"><a class="nav-link py-1 mb-1' + (v === by && !soonOnly && !monthOnly ? ' active' : '') + '" href="' + url(v) + '">' + UI.icon(VIEWS[v][1], 'mr-1') + VIEWS[v][0] + '</a></li>';
      }).join('') + '<li class="nav-item"><a class="nav-link py-1 mb-1' + (soonOnly ? ' active' : '') + '" href="kho-hop-dong.html?soon=1">' + UI.icon('hourglass-half', 'mr-1') + 'Sắp hết hạn (' + files.filter(C.soon).length + ')</a></li></ul>' +
      '<div class="card shadow mb-4"><div class="card-header py-3"><h6 class="m-0 font-weight-bold text-primary text-break" id="crumbs"></h6></div>' +
        '<div class="card-body" id="store"></div></div>');
    draw();
  }

  UI.mount('archive', render).refresh();
  $('#main').on('input', '#storeSearch', function () { term = this.value.trim(); draw(); });
})(jQuery);
