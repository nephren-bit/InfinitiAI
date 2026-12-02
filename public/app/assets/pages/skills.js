/* Màn Kỹ năng: tra cứu ai có kỹ năng gì (82A). Kỹ năng chỉ lấy từ hồ sơ CV, bằng cấp đã lưu kho (83A).
   Trưởng phòng chỉ thấy nhân viên phòng mình (85A) vì máy chủ chỉ trả về hồ sơ được xem.
   Tìm theo bộ kỹ năng (196B–198B): chọn nhiều kỹ năng, ra người có ít nhất một, sắp theo số kỹ năng khớp. */
(function ($) {
  'use strict';

  var esc = UI.esc, C = Contracts, q = new URLSearchParams(location.search);
  // chosen: các kỹ năng đã chọn; text: chữ đang gõ trong ô chọn. ?q=... trên đường dẫn thêm sẵn một kỹ năng.
  var chosen = [], text = '', fromUrl = q.get('q') || '', group = '', s, app;

  function catalogByName() { var m = {}; (s.skills || []).forEach(function (x) { m[x.name] = x; }); return m; }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ nhân viên.', 'tai-khoan.html'));
      return;
    }
    if (fromUrl) { var n0 = SkillSearch.resolve(s, fromUrl); if (n0 && chosen.indexOf(n0) < 0) chosen.push(n0); fromUrl = ''; }
    var cat = catalogByName(), all = SkillSearch.people(s);
    var groups = Object.keys((s.skills || []).reduce(function (m, x) { m[x.grp] = 1; return m; }, {})).sort();

    // Có kỹ năng đã chọn: người có ít nhất một, sắp theo số khớp (196B, 198B). Chưa chọn: mọi người, lọc theo nhóm nếu có.
    var rows = chosen.length ? SkillSearch.match(s, chosen).map(function (m) { return { r: m, have: m.have, total: m.total }; })
      : all.map(function (r) {
        var have = Object.keys(r.skills).filter(function (n) { return !group || (cat[n] || { grp: 'Khác' }).grp === group; });
        return have.length ? { r: r, have: have } : null;
      }).filter(Boolean);
    var full = chosen.length ? rows.filter(function (x) { return x.have.length === x.total; }).length : 0;

    var heads = ['Nhân viên', 'Phòng ban'].concat(chosen.length ? ['Khớp'] : []).concat(['Kỹ năng', 'Nguồn']);
    var table = UI.table(heads, rows.map(function (x) {
      var p = x.r.p;
      return [
        '<a href="' + C.profileUrl(p.code) + '">' + esc(p.name) + '</a><div class="small">' + esc(p.code) + '</div>',
        esc(p.dept)
      ].concat(chosen.length ? ['<b data-match="' + x.have.length + '">' + x.have.length + '/' + x.total + '</b>'] : []).concat([
        x.have.map(function (n) { return '<span class="skill-chip">' + esc(n) + (cat[n] && cat[n].is_new ? ' <span class="badge badge-warning ml-1">Mới</span>' : '') + '</span>'; }).join(''),
        x.have.map(function (n) { return x.r.skills[n]; }).reduce(function (a, b) { return a.concat(b); }, [])
          .filter(function (v, i, a) { return a.indexOf(v) === i; })
          .map(function (id) { return '<a class="small d-inline-block mr-2" href="chi-tiet-hop-dong.html?id=' + id + '&amp;from=kho">' + id + '</a>'; }).join('')
      ]);
    }), chosen.length || group ? 'Không có nhân viên nào có kỹ năng phù hợp.' : 'Chưa có kỹ năng nào trong hồ sơ đã lưu kho.');

    var counts = {};
    all.forEach(function (r) { Object.keys(r.skills).forEach(function (n) { counts[n] = (counts[n] || 0) + 1; }); });

    // Ma trận kỹ năng theo phòng ban (nhóm kỹ năng × phòng ban).
    var depts = s.role === 'tp' ? [Store.dept(s)] : Store.DEPTS;
    var deptCounts = {};
    depts.forEach(function (d) { deptCounts[d] = {}; });
    all.forEach(function (r) {
      var d = r.p.dept;
      if (!deptCounts[d]) return;
      Object.keys(r.skills).forEach(function (n) {
        var g = (cat[n] || { grp: 'Khác' }).grp;
        deptCounts[d][g] = (deptCounts[d][g] || 0) + 1;
      });
    });
    var matrix = UI.card('Ma trận kỹ năng theo phòng ban',
      UI.table(['Nhóm kỹ năng'].concat(depts), groups.map(function (g) {
        return [esc(g)].concat(depts.map(function (d) { return String(deptCounts[d][g] || 0); }));
      }), 'Chưa có dữ liệu kỹ năng.'));

    var mergeBox = s.role === 'hr' && (s.skills || []).length > 1 ? (function () {
      var opts = (s.skills || []).map(function (x) {
        return '<option value="' + esc(x.name) + '">' + esc(x.name) + (x.is_new ? ' (Mới)' : '') + '</option>';
      }).join('');
      return UI.card('Gộp kỹ năng trùng',
        '<p class="small">Chuyển toàn bộ hồ sơ và từ đồng nghĩa từ kỹ năng nguồn sang kỹ năng chuẩn.</p>' +
        '<div class="form-row align-items-end"><div class="form-group col-md-5"><label for="mergeSrc">Kỹ năng nguồn (sẽ xóa)</label><select class="custom-select" id="mergeSrc">' + opts + '</select></div>' +
        '<div class="form-group col-md-5"><label for="mergeTgt">Kỹ năng đích (giữ lại)</label><select class="custom-select" id="mergeTgt">' + opts + '</select></div>' +
        '<div class="form-group col-md-2"><button type="button" class="btn btn-primary btn-block" id="mergeBtn">' + UI.icon('compress-alt', 'mr-1') + 'Gộp</button></div></div>');
    })() : '';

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
        '<div class="form-row"><div class="form-group col-md-7"><label for="skillQ">Bộ kỹ năng cần tìm</label>' +
          SkillSearch.picker(s, 'skillQ', chosen, text) + '</div>' +
        '<div class="form-group col-md-5"><label for="skillGrp">Nhóm (khi chưa chọn kỹ năng)</label><select class="custom-select" id="skillGrp"' + (chosen.length ? ' disabled' : '') + '><option value="">Tất cả nhóm</option>' +
          groups.map(function (g) { return '<option' + (g === group ? ' selected' : '') + '>' + esc(g) + '</option>'; }).join('') + '</select></div></div>' +
        '<p class="small" id="skillCount">' + rows.length + ' nhân viên' +
          (chosen.length ? ' có ít nhất một kỹ năng đã chọn, ' + full + ' người có đủ ' + chosen.length + '/' + chosen.length : '') +
          '. Kỹ năng lấy từ CV, bằng cấp, chứng chỉ đã lưu kho; tìm cả theo tên gọi khác (ví dụ "TOEIC" ra Tiếng Anh).</p>' +
        '<div id="skillResult">' + table + '</div>') + matrix + mergeBox + catalog);
  }

  app = UI.mount('skills', render);
  app.refresh();

  var timer;
  function focusInput() { var el = document.getElementById('skillQ'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
  function add(name) { if (name && chosen.indexOf(name) < 0) chosen.push(name); text = ''; app.refresh(); focusInput(); }
  $('#main')
    .on('input', '#skillQ', function () {
      var v = this.value;
      clearTimeout(timer);
      timer = setTimeout(function () { text = v; app.refresh(); focusInput(); }, 250);
    })
    .on('keydown', '#skillQ', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(timer);
      var name = SkillSearch.resolve(s, this.value);
      if (!name) return UI.toast('Không có kỹ năng "' + this.value + '" trong danh mục.', 'warning');
      add(name);
    })
    .on('click', '[data-skill-add]', function () { add(String($(this).data('skillAdd'))); })
    .on('click', '[data-skill-rm]', function () {
      var n = String($(this).data('skillRm'));
      chosen = chosen.filter(function (x) { return x !== n; });
      app.refresh();
    })
    .on('change', '#skillGrp', function () { group = this.value; app.refresh(); })
    .on('click', '#mergeBtn', function () {
      var src = $('#mergeSrc').val(), tgt = $('#mergeTgt').val();
      if (!src || !tgt || src === tgt) return UI.toast('Chọn hai kỹ năng khác nhau để gộp.', 'danger');
      var btn = $(this).prop('disabled', true);
      Backend.mergeSkills(src, tgt).then(function (cnt) {
        app.refresh();
        UI.toast('Đã gộp "' + src + '" vào "' + tgt + '" (' + cnt + ' hồ sơ cập nhật).');
      }).catch(function (e) {
        UI.toast(Backend.message(e), 'danger');
      }).then(function () { btn.prop('disabled', false); });
    });
})(jQuery);
