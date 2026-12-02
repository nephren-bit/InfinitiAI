/* Đọc chữ (OCR) ngay trên trình duyệt của HR bằng Tesseract.js, rồi dùng quy tắc theo từng loại hồ sơ để điền form.
   File không gửi tới dịch vụ AI nào; chỉ tải về bộ dữ liệu tiếng Việt của Tesseract. Không che nội dung nào (103B):
   ảnh CCCD là loại hồ sơ riêng "Bản sao CCCD", chỉ HR và Giám đốc xem (101B).
   Quy tắc viết cho mẫu giấy tờ của bộ dữ liệu giả (nhãn "Họ và tên:", "Mức lương:"...), chưa đọc được chữ viết tay. */
(function (window) {
  'use strict';

  var PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  var PDFJS_SRI = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';
  var TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  var TESS_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
  var SCALE = 2, MAX_PAGES = 4, LOW = 80;
  var C = window.Contracts, plain = C.plain;

  var TITLES = {
    trial: 'hop dong thu viec', labor: 'hop dong lao dong', annex: 'phu luc hop dong', nda: 'thoa thuan bao mat',
    decision: 'quyet dinh nhan su', health: 'giay kham suc khoe', cv: 'so yeu ly lich', degree: 'bang tot nghiep',
    idcard: 'ban sao can cuoc', info: 'phieu thong tin nhan vien', termination: 'quyet dinh cham dut'
  };
  var SUFFIX = { hdtv: 'HĐTV', hdld: 'HĐLĐ', plhd: 'PLHĐ', bmtt: 'BMTT', qd: 'QĐ', gksk: 'GKSK', syll: 'SYLL', bc: 'BC', cccd: 'CCCD', qdcd: 'QĐCD' };

  var loaded = {};
  function script(src, integrity) {
    if (!loaded[src]) {
      loaded[src] = new Promise(function (res, rej) {
        var el = document.createElement('script');
        el.src = src;
        if (integrity) { el.integrity = integrity; el.crossOrigin = 'anonymous'; }
        el.onload = res;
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
    return script(PDFJS + 'pdf.min.js', PDFJS_SRI).then(function () {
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
      worker = script(TESS, TESS_SRI).then(function () {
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
    // "Phụ lục hợp đồng lao động", "Quyết định chấm dứt hợp đồng lao động" cũng chứa "hợp đồng lao động":
    // lấy tiêu đề khớp sớm nhất trên dòng, bằng nhau thì lấy tiêu đề dài hơn.
    for (var i = 0; i < head.length; i++) {
      var best = '', at = Infinity;
      for (var t in TITLES) {
        var k = head[i].p.indexOf(TITLES[t]);
        if (k >= 0 && (k < at || (k === at && TITLES[t].length > TITLES[best].length))) { best = t; at = k; }
      }
      if (best) return best;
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

    if (type === 'idcard') {
      // Bản sao CCCD: ngày cấp và ngày hết giá trị in trên thẻ.
      var issued = after(lines, ['ngay cap']), until = after(lines, ['co gia tri den']);
      if (issued && dates(issued.value)[0]) { f.start = dates(issued.value)[0]; conf.start = issued.conf; }
      if (until && dates(until.value)[0]) { f.end = dates(until.value)[0]; conf.end = until.conf; }
    }
    if (type === 'info') {
      // Phiếu thông tin nhân viên (106ABCD, 107A).
      var filed = after(lines, ['ngay khai']);
      if (filed && dates(filed.value)[0]) { f.start = dates(filed.value)[0]; conf.start = filed.conf; }
      put('bank', after(lines, ['ngan hang']));
      put('account', after(lines, ['so tai khoan']), function (v) { return v.replace(/[oO]/g, '0').replace(/\D/g, ''); });
      put('holder', after(lines, ['chu tai khoan']), function (v) { return tidy(v).toUpperCase(); });
      put('taxid', after(lines, ['da dung cccd', 'dung cccd']), function (v) { var x = plain(v); return /khong/.test(x) ? 'Không' : /co/.test(x) ? 'Có' : ''; });
      put('clinic', after(lines, ['noi kham chua benh', 'noi dang ky kham']));
      put('deps', after(lines, ['so nguoi phu thuoc']), function (v) { return (v.replace(/[oO]/g, '0').match(/\d+/) || [''])[0]; });
      put('sos_name', after(lines, ['nguoi lien he khan cap', 'nguoi lien he']));
      put('sos_rel', after(lines, ['quan he']));
      put('sos_phone', after(lines, ['sdt khan cap', 'so dien thoai khan cap', 'dien thoai khan cap']), function (v) { return v.replace(/[oO]/g, '0').replace(/[^\d +.]/g, '').replace(/\s+/g, ' ').trim(); });
      put('home', after(lines, ['dia chi thuong tru', 'thuong tru']));
      put('addr', after(lines, ['cho o hien tai', 'dia chi hien tai']));
    }
    if (C.PAID.indexOf(type) >= 0) {
      // 108B: mức lương, ví dụ "Mức lương: 15.000.000 đồng/tháng".
      put('salary', after(lines, ['muc luong']), function (v) {
        var n = v.replace(/[oO]/g, '0').replace(/[^\d]/g, '').replace(/^0+/, '');
        return n ? n.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '';
      });
    }
    if (type === 'termination') {
      var leave = after(lines, ['ngay nghi viec']);
      if (leave && dates(leave.value)[0]) { f.start = dates(leave.value)[0]; conf.start = leave.conf; }
    }
    var term = C.direct(type) || type === 'termination' ? null : after(lines, type === 'cv' ? ['ngay lap'] : type === 'degree' ? ['ngay cap'] : ['thoi han']);
    if (term) {
      var ds = dates(term.value);
      if (ds[0]) { f.start = ds[0]; conf.start = term.conf; }
      if (ds[1] && !C.undated(type)) { f.end = ds[1]; conf.end = term.conf; }
    }
    if (type === 'health') {
      // 214A: chỉ lấy kết luận đủ / không đủ sức khỏe. Giấy không ghi ngày hết hạn thì tính 12 tháng từ ngày khám (215A).
      put('fit', after(lines, ['ket luan']), function (v) { var x = plain(v); return /khong du/.test(x) ? 'Không đủ sức khỏe' : /du suc khoe/.test(x) ? 'Đủ sức khỏe' : ''; });
      if (f.start && !f.end) {
        var y = new Date(f.start + 'T00:00:00'); y.setFullYear(y.getFullYear() + 1);
        f.end = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0'); conf.end = 0;
        notes.push('Giấy khám không ghi ngày hết hạn, đã tính 12 tháng từ ngày khám.');
      }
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

    var blank = {};
    C.FIELDS.forEach(function (d) { blank[d[0]] = ''; });
    var fields = C.clean($.extend(blank, { type: type }, f));
    var flags = {};
    C.FIELDS.forEach(function (d) {
      var key = d[0];
      if (key === 'type' || !C.uses(type, key)) return;
      if (!fields[key]) { if (C.need(type, key)) flags[key] = 'Không tìm thấy'; }
      else if ((conf[key] || 0) < LOW) flags[key] = 'AI đọc chưa chắc';
    });
    if (fields.code && !/^NV-\d{4,}$/.test(fields.code)) flags.code = 'AI đọc chưa chắc';

    var skills = [];
    if (type === 'cv' || type === 'degree') {
      var text = lines.filter(function (l) { return /^(ky nang|chung chi|ngoai ngu|chuyen mon)/.test(l.p); }).map(function (l) { return l.text; }).join(' ');
      skills = findSkills(text, s.skills || []);
    }
    var avg = lines.length ? Math.round(lines.reduce(function (n, l) { return n + l.conf; }, 0) / lines.length) : 0;
    if (avg < 70) notes.push('Độ tin cậy OCR thấp (' + avg + '%). Vui lòng kiểm tra kỹ các trường trước khi gửi duyệt.');
    return { fields: fields, flags: flags, skills: skills, notes: notes, confidence: avg, detected: detected };
  }

  /* ---------- Bản lưu ---------- */

  // Ghép các trang thành một ảnh JPEG để xem trong app (không che, 103B).
  function render(res) {
    var W = Math.max.apply(null, res.pages.map(function (p) { return p.canvas.width; }));
    var gap = 16, H = res.pages.reduce(function (n, p) { return n + p.canvas.height; }, 0) + gap * (res.pages.length - 1);
    var out = blank(W, H), g = out.getContext('2d'), y = 0, offsets = [];
    g.fillStyle = '#858796'; g.fillRect(0, 0, W, H);
    res.pages.forEach(function (p) { offsets.push(y); g.drawImage(p.canvas, 0, y); y += p.canvas.height + gap; });
    return new Promise(function (res2) {
      out.toBlob(function (blob) { res2({ blob: blob, width: W, height: H, offsets: offsets }); }, 'image/jpeg', 0.85);
    });
  }

  // Đoán loại hồ sơ từ tiêu đề trang đầu (tải nhiều file một lúc, 150A). Trả về '' nếu không nhận ra.
  function detect(res) { return detectType(allLines(res)); }

  window.OCR = { read: read, extract: extract, detect: detect, render: render, findSkills: findSkills };
})(window);
