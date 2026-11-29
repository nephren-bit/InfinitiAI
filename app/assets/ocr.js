/* Đọc chữ (OCR) ngay trên trình duyệt của HR bằng Tesseract.js, rồi dùng quy tắc theo từng loại hồ sơ để điền form
   và tìm vùng cần che. File không gửi tới dịch vụ AI nào; chỉ tải về bộ dữ liệu tiếng Việt của Tesseract.
   Quy tắc viết cho mẫu giấy tờ của bộ dữ liệu giả (nhãn "Họ và tên:", "Mức lương:"...), chưa đọc được chữ viết tay. */
(function (window) {
  'use strict';

  var PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  var TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  var SCALE = 2, MAX_PAGES = 4, LOW = 80;
  var C = window.Contracts, plain = C.plain;

  var TITLES = {
    trial: 'hop dong thu viec', labor: 'hop dong lao dong', annex: 'phu luc hop dong', nda: 'thoa thuan bao mat',
    decision: 'quyet dinh nhan su', health: 'giay kham suc khoe', cv: 'so yeu ly lich', degree: 'bang tot nghiep'
  };
  var SUFFIX = { hdtv: 'HĐTV', hdld: 'HĐLĐ', plhd: 'PLHĐ', bmtt: 'BMTT', qd: 'QĐ', gksk: 'GKSK', syll: 'SYLL', bc: 'BC' };

  var loaded = {};
  function script(src) {
    if (!loaded[src]) {
      loaded[src] = new Promise(function (res, rej) {
        var el = document.createElement('script');
        el.src = src; el.onload = res;
        el.onerror = function () { delete loaded[src]; rej(new Error('Không tải được thư viện đọc chữ. Kiểm tra kết nối mạng.')); };
        document.head.appendChild(el);
      });
    }
    return loaded[src];
  }

  /* ---------- Đọc file thành ảnh từng trang ---------- */

  function blank(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.round(w); c.height = Math.round(h);
    var g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  function pdfPages(file) {
    return script(PDFJS + 'pdf.min.js').then(function () {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
      return file.arrayBuffer();
    }).then(function (buf) {
      return window.pdfjsLib.getDocument({ data: buf }).promise;
    }).then(function (pdf) {
      var out = [], n = Math.min(pdf.numPages, MAX_PAGES), chain = Promise.resolve();
      for (var i = 1; i <= n; i++) (function (i) {
        chain = chain.then(function () { return pdf.getPage(i); }).then(function (page) {
          var vp = page.getViewport({ scale: SCALE }), c = blank(vp.width, vp.height);
          return page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.then(function () { out.push(c); });
        });
      })(i);
      return chain.then(function () { return { canvases: out, total: pdf.numPages }; });
    });
  }

  function imagePages(file) {
    return createImageBitmap(file).then(function (img) {
      var k = Math.min(1, 1700 / img.width), c = blank(img.width * k, img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return { canvases: [c], total: 1 };
    });
  }

  /* ---------- OCR ---------- */

  var worker = null, report = null;
  function getWorker() {
    if (!worker) {
      worker = script(TESS).then(function () {
        return window.Tesseract.createWorker('vie', 1, { logger: function (m) { if (report) report(m); } });
      });
      worker.catch(function () { worker = null; });
    }
    return worker;
  }

  // progress(text, percent)
  function read(file, progress) {
    var isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    progress('Đang mở file…', 2);
    return (isPdf ? pdfPages(file) : imagePages(file)).then(function (doc) {
      progress('Đang tải bộ đọc chữ tiếng Việt (lần đầu mất vài giây)…', 8);
      return getWorker().then(function (w) {
        var pages = [], chain = Promise.resolve();
        doc.canvases.forEach(function (canvas, i) {
          chain = chain.then(function () {
            report = function (m) {
              if (m.status === 'recognizing text') {
                progress('Đang đọc trang ' + (i + 1) + '/' + doc.canvases.length + '…', Math.round(10 + 85 * (i + m.progress) / doc.canvases.length));
              }
            };
            return w.recognize(canvas);
          }).then(function (r) {
            pages.push({
              canvas: canvas,
              lines: (r.data.lines || []).map(function (l) {
                return { text: l.text.replace(/\s+/g, ' ').trim(), conf: l.confidence, box: l.bbox };
              }).filter(function (l) { return l.text; })
            });
          });
        });
        return chain.then(function () {
          report = null;
          progress('Đã đọc xong', 100);
          return { pages: pages, skipped: doc.total - doc.canvases.length };
        });
      });
    });
  }

  /* ---------- Quy tắc điền form ---------- */

  function allLines(res) {
    var out = [];
    res.pages.forEach(function (p, pi) { p.lines.forEach(function (l, li) { out.push($.extend({ page: pi, index: li, p: plain(l.text) }, l)); }); });
    return out;
  }

  // Giá trị sau nhãn, ví dụ "Họ và tên: Nguyễn Văn A". Nhãn so khớp không dấu, ở đầu dòng.
  function after(lines, labels) {
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      for (var j = 0; j < labels.length; j++) {
        var at = l.p.indexOf(labels[j]);
        if (at < 0 || at > 4) continue;
        var colon = l.text.indexOf(':'), value;
        if (colon >= 0) value = l.text.slice(colon + 1);
        else value = l.text.split(' ').slice(labels[j].split(' ').length).join(' ');
        return { value: value.replace(/^[\s:;.,|-]+/, '').trim(), conf: l.conf, line: l };
      }
    }
    return null;
  }

  function dates(text) {
    var out = [], re = /(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4})/g, m;
    while ((m = re.exec(text))) {
      var d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y > 1900 && y < 2200) out.push(y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0'));
    }
    return out;
  }

  function number(value) {
    var parts = value.replace(/\s+/g, '').split('/');
    if (parts.length < 3) return value.replace(/\s+/g, '');
    var tail = plain(parts.slice(2).join('')).replace(/[^a-z]/g, '');
    return parts[0].replace(/[oO]/g, '0').replace(/\D/g, '').padStart(3, '0') + '/' + parts[1].replace(/[oO]/g, '0').replace(/\D/g, '') + '/' + (SUFFIX[tail] || parts.slice(2).join('').toUpperCase());
  }

  function dept(value) {
    var v = plain(value).replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    var best = '', score = 0;
    Store.DEPTS.forEach(function (d) {
      var words = plain(d).replace(/[^a-z ]/g, ' ').split(' ').filter(Boolean);
      var hit = words.filter(function (w) { return v.indexOf(w) >= 0; }).length / words.length;
      if (hit > score) { score = hit; best = d; }
    });
    return score >= 0.5 ? best : '';
  }

  function tidy(v) { return String(v || '').replace(/[|_~]+/g, ' ').replace(/\s+/g, ' ').trim(); }

  // Tìm kỹ năng trong danh mục (tên và từ đồng nghĩa), so khớp không dấu theo nguyên từ.
  function findSkills(text, catalog) {
    var t = ' ' + plain(text).replace(/[^a-z0-9#+.\/ ]/g, ' ').replace(/\s+/g, ' ') + ' ';
    return catalog.filter(function (s) {
      return [s.name].concat(s.synonyms || []).some(function (term) {
        var p = plain(term).replace(/[^a-z0-9#+.\/ ]/g, ' ').replace(/\s+/g, ' ').trim();
        return p && t.indexOf(' ' + p + ' ') >= 0;
      });
    }).map(function (s) { return s.name; });
  }

  function detectType(lines) {
    var head = lines.filter(function (l) { return l.page === 0; }).slice(0, 8);
    for (var i = 0; i < head.length; i++) {
      for (var t in TITLES) if (head[i].p.indexOf(TITLES[t]) >= 0) return t;
    }
    return '';
  }

  // s: trạng thái app (để tìm hợp đồng gốc của phụ lục). Trả về fields, flags, skills, ghi chú.
  function extract(res, type, deptChosen, s) {
    var lines = allLines(res), f = { type: type }, conf = {}, notes = [];
    function put(key, found, transform) {
      if (!found || !found.value) return;
      var v = transform ? transform(found.value) : tidy(found.value);
      if (v) { f[key] = v; conf[key] = found.conf; }
    }

    var detected = detectType(lines);
    if (detected && detected !== type) notes.push('Tiêu đề file giống "' + C.TYPES[detected] + '", khác loại HR đã chọn.');

    put('no', after(lines, ['so:', 'so :', 'so;', 'so.']), number);
    put('name', after(lines, ['ho va ten', 'ho ten']));
    var code = lines.map(function (l) { return l.text; }).join(' ').match(/N\s*[VY]\s*[-–—_.]?\s*([0-9OoIl]{4})/);
    if (code) {
      f.code = 'NV-' + code[1].replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
      var codeLine = lines.filter(function (l) { return /N\s*[VY]/.test(l.text); })[0];
      conf.code = codeLine ? codeLine.conf : 0;
    }
    put('dept', after(lines, ['phong ban']), dept);
    if (!f.dept && deptChosen) { f.dept = deptChosen; conf.dept = 0; }
    else if (f.dept && deptChosen && f.dept !== deptChosen) notes.push('File ghi phòng ' + f.dept + ', khác phòng HR đã chọn (' + deptChosen + ').');
    put('title', after(lines, ['chuc danh', 'chuc vu']));

    var term = after(lines, type === 'cv' ? ['ngay lap'] : type === 'degree' ? ['ngay cap'] : ['thoi han']);
    if (term) {
      var ds = dates(term.value);
      if (ds[0]) { f.start = ds[0]; conf.start = term.conf; }
      if (ds[1] && !C.undated(type)) { f.end = ds[1]; conf.end = term.conf; }
    }
    if (type === 'cv') {
      var dob = after(lines, ['ngay sinh']);
      if (dob && dates(dob.value)[0]) { f.dob = dates(dob.value)[0]; conf.dob = dob.conf; }
      put('phone', after(lines, ['dien thoai', 'so dien thoai']), function (v) { return v.replace(/[oO]/g, '0').replace(/[^\d +.]/g, '').replace(/\s+/g, ' ').trim(); });
      put('email', after(lines, ['email', 'e-mail', 'thu dien tu']), function (v) { return v.replace(/\s+/g, '').toLowerCase(); });
    }
    if (type === 'annex') {
      var parent = after(lines, ['kem theo hop dong so', 'kem theo hop dong']);
      if (parent) {
        var no = number(parent.value);
        var match = C.parents(s, f.code || '', '').filter(function (p) { return plain(p.fields.no) === plain(no); })[0];
        if (match) { f.parent = match.id; conf.parent = parent.conf; }
        else notes.push('Không tìm thấy hợp đồng gốc số ' + no + ' trong kho của nhân viên này.');
      }
    }

    var fields = C.clean($.extend({ type: type, no: '', code: '', name: '', dept: '', title: '', start: '', end: '', parent: '', dob: '', phone: '', email: '' }, f));
    var flags = {};
    C.FIELDS.forEach(function (d) {
      var key = d[0];
      if (key === 'type' || !C.uses(type, key)) return;
      var must = ['no', 'code', 'name', 'dept', 'title', 'start'].indexOf(key) >= 0 || (key === 'end' && type === 'trial') || (key === 'parent' && type === 'annex');
      if (!fields[key]) { if (must) flags[key] = 'Không tìm thấy'; }
      else if ((conf[key] || 0) < LOW) flags[key] = 'AI đọc chưa chắc';
    });
    if (fields.code && !/^NV-\d{4,}$/.test(fields.code)) flags.code = 'AI đọc chưa chắc';

    var skills = [];
    if (type === 'cv' || type === 'degree') {
      var text = lines.filter(function (l) { return /^(ky nang|chung chi|ngoai ngu|chuyen mon)/.test(l.p); }).map(function (l) { return l.text; }).join(' ');
      skills = findSkills(text, s.skills || []);
    }
    var avg = lines.length ? Math.round(lines.reduce(function (n, l) { return n + l.conf; }, 0) / lines.length) : 0;
    return { fields: fields, flags: flags, skills: skills, notes: notes, confidence: avg, detected: detected };
  }

  /* ---------- Vùng che ---------- */

  function rect(box, page, pad) {
    pad = pad || 6;
    return { page: page, x: box.x0 - pad, y: box.y0 - pad, w: box.x1 - box.x0 + 2 * pad, h: box.y1 - box.y0 + 2 * pad };
  }

  // Bản lưu: che ảnh CCCD. Bản Trưởng phòng: che thêm dòng lương, ngày sinh và các dòng HR chọn thêm.
  function plan(res, type) {
    var luu = [], warnings = [], salary = [], dob = [], idFound = false;
    res.pages.forEach(function (p, pi) {
      var W = p.canvas.width, H = p.canvas.height;
      var head = -1;
      p.lines.forEach(function (l, li) { if (head < 0 && /can cuoc|cuoc cong dan|cccd|chung minh nhan dan/.test(plain(l.text))) head = li; });
      if (head >= 0) {
        idFound = true;
        var top = p.lines[head].box.y1 + 8;
        var below = p.lines.filter(function (l) { return l.box.y0 > top && l.box.y1 < H * 0.9; });
        var bottom = Math.max(top + H * 0.25, below.length ? Math.max.apply(null, below.map(function (l) { return l.box.y1; })) + H * 0.04 : 0);
        luu.push({ page: pi, x: W * 0.05, y: top, w: W * 0.9, h: Math.min(bottom, H * 0.92) - top, kind: 'id' });
      }
      p.lines.forEach(function (l, li) {
        if (head >= 0 && li > head) return;
        var t = plain(l.text);
        if (/muc luong|tien luong|luong co ban|luong:/.test(t)) salary.push({ page: pi, index: li });
        if (/ngay sinh|sinh ngay/.test(t)) dob.push({ page: pi, index: li });
      });
    });
    if (C.WITH_ID.indexOf(type) >= 0 && !idFound) {
      if (res.pages.length > 1) {
        res.pages.slice(1).forEach(function (p, i) { luu.push({ page: i + 1, x: 0, y: 0, w: p.canvas.width, h: p.canvas.height, kind: 'id' }); });
        warnings.push('Không nhận ra trang CCCD nên đã che toàn bộ từ trang 2. Hãy kiểm tra.');
      } else {
        warnings.push('Loại hồ sơ này thường kèm ảnh CCCD nhưng không thấy trang CCCD trong file.');
      }
    }
    if (C.PAID.indexOf(type) >= 0 && !salary.length) warnings.push('Không tìm thấy dòng lương. Hãy bấm vào dòng chứa lương ở bản Trưởng phòng để che.');
    return { luu: luu, tpLines: salary.concat(dob), warnings: warnings, found: { id: idFound, salary: salary.length, dob: dob.length } };
  }

  function lineRect(res, ref) { var l = res.pages[ref.page].lines[ref.index]; return rect(l.box, ref.page); }

  // Ghép các trang thành một ảnh JPEG, tô đen các vùng che.
  function render(res, rects) {
    var W = Math.max.apply(null, res.pages.map(function (p) { return p.canvas.width; }));
    var gap = 16, H = res.pages.reduce(function (n, p) { return n + p.canvas.height; }, 0) + gap * (res.pages.length - 1);
    var out = blank(W, H), g = out.getContext('2d'), y = 0, offsets = [];
    g.fillStyle = '#858796'; g.fillRect(0, 0, W, H);
    res.pages.forEach(function (p) { offsets.push(y); g.drawImage(p.canvas, 0, y); y += p.canvas.height + gap; });
    g.fillStyle = '#000';
    rects.forEach(function (r) { g.fillRect(r.x, offsets[r.page] + r.y, r.w, r.h); });
    return new Promise(function (res2) {
      out.toBlob(function (blob) { res2({ blob: blob, width: W, height: H, offsets: offsets }); }, 'image/jpeg', 0.85);
    });
  }

  window.OCR = { read: read, extract: extract, plan: plan, render: render, lineRect: lineRect, findSkills: findSkills };
})(window);
