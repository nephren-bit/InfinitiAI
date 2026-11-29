/* Màn Kỹ năng: tra cứu ai có kỹ năng gì (82A). Kỹ năng chỉ lấy từ hồ sơ CV, bằng cấp đã lưu kho (83A).
   Trưởng phòng chỉ thấy nhân viên phòng mình (85A) vì máy chủ chỉ trả về hồ sơ được xem. */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, q = new URLSearchParams(location.search);
  var query = q.get('q') || '', group = '', s, app;

  // Gom kỹ năng theo người: mã NV → { person, skills: { tên: [mã hồ sơ] } }
  function people() {
    var map = {};
    s.contracts.forEach(function (k) {
      if (k.status !== 'stored' || !(k.skills || []).length) return;
      var code = k.fields.code;
      if (!map[code]) {
        var p = C.person(s, code);
        if (!C.canViewPerson(s, p)) return;
        map[code] = { p: p, skills: {} };
      }
      k.skills.forEach(function (n) { (map[code].skills[n] = map[code].skills[n] || []).push(k.id); });
    });
    return Object.keys(map).sort().map(function (c) { return map[c]; });
  }

  function catalogByName() { var m = {}; (s.skills || []).forEach(function (x) { m[x.name] = x; }); return m; }

  // Tên kỹ năng khớp từ khóa: theo tên, từ đồng nghĩa, không dấu.
  function matching(text) {
    var p = C.plain(text);
    if (!p) return null;
    var names = (s.skills || []).filter(function (x) {
      return [x.name].concat(x.synonyms || []).some(function (t) { return C.plain(t).indexOf(p) >= 0; });
    }).map(function (x) { return x.name; });
    return names;
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ nhân viên.', 'tai-khoan.html'));
      return;
    }
    var cat = catalogByName(), all = people(), names = matching(query);
    var groups = Object.keys((s.skills || []).reduce(function (m, x) { m[x.grp] = 1; return m; }, {})).sort();

    var rows = all.map(function (r) {
      var have = Object.keys(r.skills).filter(function (n) {
        return (!names || names.indexOf(n) >= 0) && (!group || (cat[n] || { grp: 'Khác' }).grp === group);
      });
      return have.length ? { r: r, have: have } : null;
    }).filter(Boolean);

    var table = UI.table(['Nhân viên', 'Phòng ban', 'Kỹ năng', 'Nguồn'], rows.map(function (x) {
      var p = x.r.p;
      return [
        '<a href="' + C.profileUrl(p.code) + '">' + esc(p.name) + '</a><div class="small">' + esc(p.code) + '</div>',
        esc(p.dept),
        x.have.map(function (n) { return '<span class="skill-chip">' + esc(n) + (cat[n] && cat[n].is_new ? ' <span class="badge badge-warning ml-1">Mới</span>' : '') + '</span>'; }).join(''),
        x.have.map(function (n) { return x.r.skills[n]; }).reduce(function (a, b) { return a.concat(b); }, [])
          .filter(function (v, i, a) { return a.indexOf(v) === i; })
          .map(function (id) { return '<a class="small d-inline-block mr-2" href="chi-tiet-hop-dong.html?id=' + id + '&amp;from=kho">' + id + '</a>'; }).join('')
      ];
    }), query || group ? 'Không có nhân viên nào có kỹ năng phù hợp.' : 'Chưa có kỹ năng nào trong hồ sơ đã lưu kho.');

    var counts = {};
    all.forEach(function (r) { Object.keys(r.skills).forEach(function (n) { counts[n] = (counts[n] || 0) + 1; }); });
    var catalog = s.role === 'hr' ? UI.card('Danh mục kỹ năng · ' + (s.skills || []).length,
      '<p class="small">HR thêm kỹ năng mới ngay khi rà soát hồ sơ; kỹ năng mới có nhãn "Mới" và được ghi nhật ký.</p>' +
      groups.map(function (g) {
        return '<h3 class="h6 font-weight-bold mt-3">' + esc(g) + '</h3><div>' + (s.skills || []).filter(function (x) { return x.grp === g; }).map(function (x) {
          return '<span class="skill-chip" title="' + esc((x.synonyms || []).join(', ')) + '">' + esc(x.name) + (counts[x.name] ? ' · ' + counts[x.name] : '') +
            (x.is_new ? ' <span class="badge badge-warning ml-1">Mới</span>' : '') + '</span>';
        }).join('') + '</div>';
      }).join('')) : '';

    $('#main').html(UI.head('Kỹ năng', '<span class="small">' + esc(s.role === 'tp' ? 'Phòng ' + Store.dept(s) : 'Toàn công ty') + '</span>') +
      UI.card('Tra cứu ai có kỹ năng gì',
        '<div class="form-row"><div class="form-group col-md-7"><label for="skillQ">Kỹ năng</label>' +
          '<input class="form-control" id="skillQ" list="skillNames" value="' + esc(query) + '" placeholder="Ví dụ: excel, tieng anh, SQL" autocomplete="off">' +
          '<datalist id="skillNames">' + (s.skills || []).map(function (x) { return '<option value="' + esc(x.name) + '">'; }).join('') + '</datalist></div>' +
        '<div class="form-group col-md-5"><label for="skillGrp">Nhóm</label><select class="custom-select" id="skillGrp"><option value="">Tất cả nhóm</option>' +
          groups.map(function (g) { return '<option' + (g === group ? ' selected' : '') + '>' + esc(g) + '</option>'; }).join('') + '</select></div></div>' +
        '<p class="small" id="skillCount">' + rows.length + ' nhân viên. Kỹ năng lấy từ CV, bằng cấp, chứng chỉ đã lưu kho; tìm cả theo tên gọi khác (ví dụ "TOEIC" ra Tiếng Anh).</p>' +
        '<div id="skillResult">' + table + '</div>') + catalog);
  }

  app = UI.mount('skills', render);
  app.refresh();

  var timer;
  $('#main')
    .on('input', '#skillQ', function () {
      var v = this.value;
      clearTimeout(timer);
      timer = setTimeout(function () {
        query = v;
        app.refresh();
        var el = document.getElementById('skillQ');
        el.focus(); el.setSelectionRange(v.length, v.length);
      }, 250);
    })
    .on('change', '#skillGrp', function () { group = this.value; app.refresh(); });
})(jQuery);
