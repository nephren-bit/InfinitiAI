/* Tìm theo bộ kỹ năng (196B, 197A, 198B, 201A, 202A): dùng chung cho màn Kỹ năng và bộ lọc kỹ năng trong Kho.
   - Kỹ năng chỉ lấy từ hồ sơ đã lưu kho mà người dùng được xem (Trưởng phòng: phòng mình, do máy chủ lọc).
   - Chọn nhiều kỹ năng: lấy người có ít nhất một kỹ năng, sắp theo số kỹ năng khớp ("khớp 3/4"). */
(function (window) {
  'use strict';

  var C = window.Contracts;

  // So không dấu, bỏ dấu câu.
  function bare(v) { return C.plain(v).replace(/[^a-z0-9#+./ ]/g, ' ').replace(/\s+/g, ' ').trim(); }

  function terms(x) { return [x.name].concat(x.synonyms || []); }

  // Gợi ý kỹ năng trong danh mục theo chữ đang gõ (gồm tên gọi khác), bỏ các kỹ năng đã chọn.
  function suggest(s, text, chosen) {
    var p = bare(text);
    if (!p) return [];
    return (s.skills || []).filter(function (x) {
      return (chosen || []).indexOf(x.name) < 0 && terms(x).some(function (t) { return bare(t).indexOf(p) >= 0; });
    }).map(function (x) { return x.name; }).slice(0, 8);
  }

  // Chữ gõ → tên kỹ năng chuẩn: khớp đúng tên hoặc tên gọi khác trước, sau đó lấy gợi ý đầu tiên.
  function resolve(s, text) {
    var p = bare(text);
    if (!p) return '';
    var exact = (s.skills || []).filter(function (x) { return terms(x).some(function (t) { return bare(t) === p; }); })[0];
    return exact ? exact.name : (suggest(s, text, [])[0] || '');
  }

  // Gom kỹ năng theo người: [{ p: hồ sơ cá nhân, skills: { tên: [mã hồ sơ nguồn] } }].
  function people(s) {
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

  // 196B, 198B: người có ít nhất một kỹ năng đã chọn, nhiều kỹ năng khớp đứng trước.
  function match(s, chosen) {
    return people(s).map(function (r) {
      var have = chosen.filter(function (n) { return r.skills[n]; });
      return have.length ? { p: r.p, skills: r.skills, have: have, total: chosen.length } : null;
    }).filter(Boolean).sort(function (a, b) {
      return b.have.length - a.have.length || a.p.name.localeCompare(b.p.name, 'vi');
    });
  }

  // Ô chọn nhiều kỹ năng: các kỹ năng đã chọn (bấm × để bỏ), ô gõ, các gợi ý.
  function picker(s, id, chosen, text) {
    var esc = window.UI.esc;
    var chips = chosen.map(function (n) {
      return '<span class="skill-chip">' + esc(n) + ' <button type="button" class="btn btn-link btn-sm p-0 ml-1 text-danger" data-skill-rm="' + esc(n) + '" aria-label="Bỏ ' + esc(n) + '">×</button></span>';
    }).join('');
    var hints = suggest(s, text, chosen).map(function (n) {
      return '<button type="button" class="btn btn-sm btn-outline-primary mr-1 mb-1" data-skill-add="' + esc(n) + '">+ ' + esc(n) + '</button>';
    }).join('');
    return '<div class="skill-picker" data-picker="' + id + '">' + (chips ? '<div class="mb-1">' + chips + '</div>' : '') +
      '<input class="form-control form-control-sm" id="' + id + '" value="' + esc(text) + '" autocomplete="off" ' +
        'placeholder="Gõ kỹ năng (không cần dấu), Enter để thêm. Ví dụ: excel, tieng anh, TOEIC" aria-label="Thêm kỹ năng để tìm">' +
      (hints ? '<div class="mt-1" id="' + id + 'Hints">' + hints + '</div>' : '') + '</div>';
  }

  window.SkillSearch = { bare: bare, suggest: suggest, resolve: resolve, people: people, match: match, picker: picker };
})(window);
