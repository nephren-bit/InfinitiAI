/* Luật nghiệp vụ và dữ liệu giả của phần Hồ sơ nhân viên (lưu trữ, không có bước ký).
   Không lưu số CCCD. Không che nội dung nào trên file (103B).
   Ảnh CCCD là loại hồ sơ riêng "Bản sao CCCD": chỉ HR và Giám đốc xem ảnh (101B), HR xác nhận là lưu kho luôn (102B).
   "Phiếu thông tin nhân viên" cũng vậy (105A–113A). Lương, tài khoản, bảo hiểm là ô mật (SECRET): máy chủ để ở bảng
   records_secret, Trưởng phòng không nhận được (108B, 109A). */
(function (window) {
  'use strict';

  var TYPES = {
    trial: 'Hợp đồng thử việc',
    labor: 'Hợp đồng lao động',
    annex: 'Phụ lục hợp đồng',
    nda: 'Thỏa thuận bảo mật thông tin',
    decision: 'Quyết định nhân sự',
    health: 'Giấy khám sức khỏe',
    cv: 'Sơ yếu lý lịch, CV',
    degree: 'Bằng cấp, chứng chỉ',
    idcard: 'Bản sao CCCD',
    info: 'Phiếu thông tin nhân viên',
    termination: 'Quyết định chấm dứt hợp đồng'
  };

  // Ký hiệu cuối số văn bản mẫu.
  var SUFFIX = { trial: 'HĐTV', labor: 'HĐLĐ', annex: 'PLHĐ', nda: 'BMTT', decision: 'QĐ', health: 'GKSK', cv: 'SYLL', degree: 'BC', idcard: 'CCCD', termination: 'QĐCD' };

  // Loại không có thời hạn: trong kho hiện "Lưu trữ" (54A).
  var UNDATED = ['cv', 'degree', 'info', 'termination'];
  // Loại có dòng lương trên file gốc.
  var PAID = ['trial', 'labor', 'annex', 'decision'];
  // Loại không qua Trưởng phòng, Giám đốc: HR xác nhận là lưu kho (102B).
  var DIRECT = ['idcard', 'info'];
  // Mỗi nhân viên cần đủ các nhóm này (66A, 104A, 111A). Tạm bỏ giấy khám sức khỏe, thêm bằng cấp (01/12/2026).
  var REQUIRED = [['contract', 'Hợp đồng thử việc hoặc lao động'], ['cv', 'Sơ yếu lý lịch, CV'], ['degree', 'Bằng cấp, chứng chỉ'],
    ['idcard', 'Bản sao CCCD'], ['info', 'Phiếu thông tin nhân viên']];
  // Bản xem trong app theo loại: [khóa trong files, kho file, tên bản, chỉ HR và Giám đốc xem].
  var COPY = {
    idcard: ['cccd', 'ban-cccd', 'bản sao CCCD', true],
    info: ['phieu', 'ban-phieu', 'phiếu thông tin', true],
    // 212A: ảnh giấy khám sức khỏe chỉ HR và Giám đốc; vẫn ở kho bản lưu, máy chủ chặn Trưởng phòng theo loại hồ sơ.
    health: ['luu', 'ban-luu', 'giấy khám sức khỏe', true]
  };
  var COPY_DEFAULT = ['luu', 'ban-luu', 'bản lưu', false];

  // [nhãn, màu, bước trên thanh tiến độ]
  var STATUS = {
    mask: ['Chờ kiểm tra vùng che', 'info', 0],
    review: ['Chờ rà soát', 'warning', 0],
    returned: ['Bị trả lại', 'danger', 0],
    tp: ['Chờ Trưởng phòng', 'primary', 1],
    gd: ['Chờ Giám đốc', 'warning', 2],
    stored: ['Đã lưu kho', 'success', 4],
    cancelled: ['Đã hủy', 'secondary', 0]
  };

  var STEPS = ['Rà soát', 'Trưởng phòng', 'Giám đốc', 'Lưu kho'];

  // 9 trường chung (54A, 61A), 3 trường riêng của sơ yếu lý lịch (65), mức lương (108B), các trường của phiếu thông tin (106ABCD, 107A).
  var FIELDS = [
    ['type', 'Loại hồ sơ'], ['no', 'Số văn bản'], ['code', 'Mã nhân viên'], ['name', 'Họ tên'],
    ['dept', 'Phòng ban'], ['title', 'Chức danh'], ['start', 'Ngày hiệu lực'], ['end', 'Ngày hết hạn'],
    ['parent', 'Hồ sơ gốc'], ['dob', 'Ngày sinh'], ['phone', 'Số điện thoại'], ['email', 'Email'],
    ['salary', 'Mức lương (đồng/tháng)'],
    ['bank', 'Ngân hàng'], ['account', 'Số tài khoản'], ['holder', 'Chủ tài khoản'],
    ['taxid', 'Đã dùng CCCD làm mã số thuế, mã BHXH'], ['clinic', 'Nơi khám chữa bệnh ban đầu'], ['deps', 'Số người phụ thuộc'],
    ['sos_name', 'Người liên hệ khẩn cấp'], ['sos_rel', 'Quan hệ'], ['sos_phone', 'SĐT người liên hệ khẩn cấp'],
    ['home', 'Địa chỉ thường trú'], ['addr', 'Chỗ ở hiện tại'],
    ['fit', 'Kết luận sức khỏe']
  ];
  // 214A: chỉ lưu kết luận đủ / không đủ sức khỏe, không lưu bệnh lý.
  var FIT = ['Đủ sức khỏe', 'Không đủ sức khỏe'];
  var CV_ONLY = ['dob', 'phone', 'email'];
  var INFO_ONLY = ['bank', 'account', 'holder', 'taxid', 'clinic', 'deps', 'sos_name', 'sos_rel', 'sos_phone', 'home', 'addr'];
  // Ô mật: chỉ HR và Giám đốc (108B, 109A). Máy chủ cất ở bảng records_secret.
  var SECRET = ['salary', 'bank', 'account', 'holder', 'taxid', 'clinic', 'deps'];

  var HR_TASKS = { mask: 'Kiểm tra vùng che', review: 'Rà soát hồ sơ', returned: 'Sửa hồ sơ bị trả lại' };

  // 218A-221A: lý do trả lại chọn sẵn; "Lý do khác…" mới phải gõ chữ.
  var RETURN_REASONS = {
    nv: ['Ảnh mờ, không đọc được', 'Chụp thiếu góc hoặc bị cắt mất phần giấy', 'Sai loại giấy tờ', 'Giấy tờ đã hết hạn',
      'Thiếu trang hoặc thiếu mặt sau', 'Thông tin không khớp với hồ sơ'],
    hr: ['Thông tin AI đọc sai, chưa sửa', 'Thiếu giấy tờ kèm theo', 'Sai loại hồ sơ', 'Ngày hiệu lực hoặc ngày hết hạn không đúng',
      'Sai phòng ban hoặc sai nhân viên', 'Bản scan không rõ']
  };

  function day(offset) {
    var d = new Date();
    d.setDate(d.getDate() + (offset || 0));
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function date(v) { return /^\d{4}-\d\d-\d\d$/.test(v || '') ? v.split('-').reverse().join('/') : ''; }

  // So khớp không phân biệt hoa thường và dấu tiếng Việt.
  function plain(v) {
    return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function find(s, id) { return s.contracts.filter(function (k) { return k.id === id; })[0]; }

  function undated(type) { return UNDATED.indexOf(type) >= 0; }

  // Trường nào có trên form của loại này.
  function uses(type, key) {
    if (CV_ONLY.indexOf(key) >= 0) return type === 'cv';
    if (INFO_ONLY.indexOf(key) >= 0) return type === 'info';
    if (key === 'salary') return PAID.indexOf(type) >= 0;
    if (key === 'fit') return type === 'health';
    // Bản sao CCCD và phiếu thông tin không có số văn bản và chức danh.
    if (direct(type) && (key === 'no' || key === 'title')) return false;
    if (key === 'parent') return type === 'annex';
    if (key === 'end') return !undated(type);
    return true;
  }

  // Ô bắt buộc của loại này.
  function need(type, key) {
    if (!uses(type, key)) return false;
    if (['no', 'code', 'name', 'dept', 'title', 'start'].indexOf(key) >= 0) return true;
    return (key === 'end' && (type === 'trial' || type === 'health')) || (key === 'parent' && type === 'annex') || (key === 'fit' && type === 'health');
  }

  function direct(type) { return DIRECT.indexOf(type) >= 0; }

  function copyOf(type) {
    var c = COPY[type] || COPY_DEFAULT;
    return { key: c[0], bucket: c[1], name: c[2], restricted: c[3] };
  }

  // Tên ô theo loại: bản sao CCCD ghi ngày cấp và ngày hết giá trị của thẻ; phiếu ghi ngày khai.
  function label(type, key) {
    if (type === 'idcard' && key === 'start') return 'Ngày cấp';
    if (type === 'idcard' && key === 'end') return 'Có giá trị đến';
    if (type === 'info' && key === 'start') return 'Ngày khai';
    if (type === 'termination' && key === 'start') return 'Ngày nghỉ việc';
    return FIELDS.filter(function (d) { return d[0] === key; })[0][1];
  }

  function secret(key) { return SECRET.indexOf(key) >= 0; }

  // Ô mật ẩn với Trưởng phòng (108B, 109A). Máy chủ cũng không gửi các ô này cho Trưởng phòng.
  function hidden(s, key) { return !!s && s.role === 'tp' && secret(key); }

  function text(s, key, value) {
    if (hidden(s, key)) return '';
    if (key === 'type') return TYPES[value] || '';
    if (key === 'start' || key === 'end' || key === 'dob') return date(value);
    if (key === 'parent') { var p = value && find(s, value); return p ? p.fields.no : ''; }
    return value || '';
  }

  function ofCandidate(s, id) {
    return s.contracts.filter(function (k) { return k.candidate === id && k.status !== 'cancelled'; });
  }

  function canView(s, k) {
    if (s.role === 'hr') return true;
    // Bản HR chưa gửi và bản đã hủy thì người duyệt không thấy.
    if (['mask', 'review', 'cancelled'].indexOf(k.status) >= 0) return false;
    return s.role === 'gd' || (s.role === 'tp' && k.fields.dept === (s.dept || 'Kinh doanh'));
  }

  function owner(s, code) {
    return s.accounts.filter(function (u) { return u.code && u.code === code && u.role; })[0];
  }

  function hasHead(s, dept) {
    return s.accounts.some(function (u) { return u.active && u.role === 'tp' && u.dept === dept; });
  }

  // Bước kế tiếp khi HR gửi duyệt, hoặc lý do không gửi được (47A).
  function route(s, f) {
    if (direct(f.type)) return { to: 'stored' };
    var u = owner(s, f.code);
    if (u && u.role === 'gd') return { error: 'Hồ sơ của Giám đốc chưa được hỗ trợ ở bản demo, để tránh tự duyệt.' };
    if (u && u.role === 'tp') return { to: 'gd', self: true };
    if (!hasHead(s, f.dept)) return { error: 'Phòng ' + f.dept + ' chưa có Trưởng phòng nên chưa gửi duyệt được.' };
    return { to: 'tp' };
  }

  function parents(s, code, exceptId) {
    return s.contracts.filter(function (k) {
      return k.id !== exceptId && k.status === 'stored' && k.fields.code === code && (k.fields.type === 'trial' || k.fields.type === 'labor');
    });
  }

  // Bỏ giá trị của các trường loại này không dùng.
  function clean(f) {
    FIELDS.forEach(function (d) { if (!uses(f.type, d[0])) f[d[0]] = ''; });
    return f;
  }

  function validate(s, k, f) {
    if (!TYPES[f.type] || FIELDS.some(function (d) { return need(f.type, d[0]) && !f[d[0]]; })) return 'Cần nhập đủ các ô bắt buộc.';
    if (!/^NV-\d{4,}$/.test(f.code)) return 'Mã nhân viên có dạng NV-0001.';
    if (f.type === 'trial' && !f.end) return 'Hợp đồng thử việc cần ngày hết hạn.';
    if (f.end && f.end <= f.start) return 'Ngày hết hạn phải sau ngày hiệu lực.';
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return 'Email không đúng dạng.';
    if (f.phone && !/^[0-9 +.]{8,15}$/.test(f.phone)) return 'Số điện thoại không đúng dạng.';
    if (f.dob && f.dob >= day()) return 'Ngày sinh phải trước hôm nay.';
    if (f.salary && !/^\d{1,3}(\.\d{3})+$/.test(f.salary)) return 'Mức lương ghi dạng 15.000.000.';
    if (f.account && !/^\d{6,20}$/.test(f.account)) return 'Số tài khoản chỉ gồm 6 đến 20 chữ số.';
    if (f.sos_phone && !/^[0-9 +.]{8,15}$/.test(f.sos_phone)) return 'Số điện thoại người liên hệ không đúng dạng.';
    if (f.deps && !/^\d{1,2}$/.test(f.deps)) return 'Số người phụ thuộc là số từ 0 đến 99.';
    if (f.type === 'health' && FIT.indexOf(f.fit) < 0) return 'Chọn kết luận sức khỏe: đủ hoặc không đủ sức khỏe.';

    var others = s.contracts.filter(function (o) { return o.id !== k.id && o.status !== 'cancelled'; });
    if (f.no && others.some(function (o) { return plain(o.fields.no) === plain(f.no); })) return 'Số văn bản đã tồn tại.';

    // Mã nhân viên phân biệt những người trùng tên, nên một mã chỉ được gắn với một người.
    var u = owner(s, f.code);
    if ((u && plain(u.name) !== plain(f.name)) ||
        others.some(function (o) { return o.fields.code === f.code && plain(o.fields.name) !== plain(f.name); })) {
      return 'Mã nhân viên ' + f.code + ' đang thuộc về người khác.';
    }
    if (k.candidate && others.some(function (o) { return o.fields.code === f.code && o.candidate && o.candidate !== k.candidate; })) {
      return 'Mã nhân viên ' + f.code + ' đã cấp cho ứng viên khác.';
    }
    if (f.type === 'annex' && !parents(s, f.code, k.id).some(function (p) { return p.id === f.parent; })) {
      return 'Phụ lục cần một hợp đồng gốc đã lưu kho của đúng nhân viên.';
    }
    return route(s, f).error || '';
  }

  function validity(k) {
    var today = day();
    if (undated(k.fields.type)) return ['Lưu trữ', 'light border'];
    if (k.fields.start > today) return ['Chưa hiệu lực', 'info'];
    if (k.fields.end && k.fields.end < today) return ['Hết hạn', 'secondary'];
    if (soon(k)) return ['Sắp hết hạn', 'warning'];
    return ['Hiệu lực', 'success'];
  }

  // Còn hiệu lực và hết hạn trong 30 ngày tới.
  function soon(k) {
    var f = k.fields;
    return k.status === 'stored' && !!f.end && f.start <= day() && f.end >= day() && f.end <= day(30);
  }

  /* ---------- Nghỉ việc (118A) và thời hạn lưu trữ (119A) ---------- */

  // Ngày nghỉ việc theo quyết định chấm dứt hợp đồng mới nhất đã lưu kho, hoặc ''.
  function leftAt(s, code) {
    var t = s.contracts.filter(function (k) { return k.status === 'stored' && k.fields.type === 'termination' && k.fields.code === code; })
      .sort(byStart).pop();
    return t ? t.fields.start : '';
  }

  // Mã nhân viên đã nghỉ việc (ngày nghỉ đã tới).
  function leftCodes(s) {
    var out = {};
    s.contracts.forEach(function (k) {
      var f = k.fields;
      if (k.status === 'stored' && f.type === 'termination' && f.start <= day()) out[f.code] = true;
    });
    return out;
  }

  // Tình trạng hiệu lực có tính nghỉ việc: hồ sơ còn hạn của người đã nghỉ thì là "Đã chấm dứt".
  function status(s, k, gone) {
    var v = validity(k);
    gone = gone || leftCodes(s);
    if (gone[k.fields.code] && k.fields.type !== 'termination' && ['Hiệu lực', 'Sắp hết hạn', 'Chưa hiệu lực'].indexOf(v[0]) >= 0) return ['Đã chấm dứt', 'dark'];
    return v;
  }

  function addYears(iso, n) {
    var d = new Date(iso + 'T00:00:00');
    d.setFullYear(d.getFullYear() + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // Hồ sơ của người đã nghỉ việc, đã quá số năm lưu HR đặt cho loại đó. Chỉ cảnh báo, không xóa (119A).
  function dueForDisposal(s, list) {
    var years = (s.settings && s.settings.retention) || {}, gone = leftCodes(s), cache = {};
    return list.filter(function (k) { return gone[k.fields.code] && years[k.fields.type] !== undefined && years[k.fields.type] !== ''; })
      .map(function (k) {
        var at = cache[k.fields.code] || (cache[k.fields.code] = leftAt(s, k.fields.code));
        return { record: k, due: addYears(at, Number(years[k.fields.type])) };
      })
      .filter(function (x) { return x.due <= day(); });
  }

  function thisMonth(v) { return !!v && v.slice(0, 7) === day().slice(0, 7); }

  function number(n, type, year) { return String(n).padStart(3, '0') + '/' + year + '/' + SUFFIX[type]; }

  // AI mô phỏng: không đọc file thật, chỉ sinh dữ liệu mẫu từ lựa chọn của HR.
  function create(s, o) {
    var n = s.nextContract++, id = 'HS-' + String(n).padStart(4, '0');
    var dated = !undated(o.type);
    var fields = clean({
      type: o.type, no: number(n, o.type, new Date().getFullYear()), code: '',
      name: 'Nhân viên mẫu ' + n, dept: o.dept, title: 'Chuyên viên',
      start: dated ? day(7) : day(), end: o.type === 'trial' ? day(67) : o.type === 'labor' || o.type === 'health' ? day(372) : '',
      parent: '', dob: '1996-05-14', phone: '0901 234 ' + String(500 + n), email: 'nhanvien' + n + '@example.com'
    });
    s.contracts.push({
      id: id, candidate: '', status: 'mask', at: new Date().toISOString(), file: o.file, version: 1, simulated: true,
      fields: fields, doc: Object.assign({}, fields), flags: {}, checked: {}, masks: [], comments: [],
      log: [{ at: new Date().toISOString(), who: 'Hành chính-HR', text: 'Tải hồ sơ v1' }]
    });
    return id;
  }

  function seed() {
    var list = [];
    function ago(hours) { return new Date(new Date().getTime() - hours * 3600000).toISOString(); }

    function add(status, type, code, name, dept, title, start, end, extra) {
      var n = list.length + 1;
      var fields = clean({
        type: type, no: number(n, type, day(start).slice(0, 4)), code: code, name: name, dept: dept,
        title: title, start: day(start), end: end === null ? '' : day(end), parent: '', dob: '', phone: '', email: ''
      });
      list.push(Object.assign({
        id: 'HS-' + String(n).padStart(4, '0'), candidate: '', status: status, at: ago(5), file: 'ho-so-' + n + '.pdf', version: 1,
        fields: fields, doc: Object.assign({}, fields), flags: {}, checked: {}, masks: [], comments: [],
        storedAt: status === 'stored' ? new Date(day(start) + 'T09:00:00').toISOString() : '',
        log: [{ at: ago(30), who: 'Hành chính-HR', text: direct(type) ? 'Tải ' + TYPES[type].toLowerCase() + ' v1, HR xác nhận và lưu kho' : 'Tải hồ sơ v1' }]
      }, extra || {}));
      return list[list.length - 1];
    }
    function contact(k, dob, phone, email) {
      $extend(k.fields, { dob: dob, phone: phone, email: email });
      $extend(k.doc, { dob: dob, phone: phone, email: email });
      return k;
    }

    // Đang xử lý (không còn bước ký, các hồ sơ cũ chuyển sang chờ duyệt).
    add('mask', 'nda', 'NV-0021', 'Tạ Quốc Việt', 'Kinh doanh', 'Nhân viên kinh doanh', 3, null);
    var misread = add('review', 'labor', 'NV-0022', 'Phùng Gia Hưng', 'CNTT', 'Lập trình vien', 5, 370, { flags: { title: 'AI đọc chưa chắc' } });
    misread.doc.title = 'Lập trình viên';
    add('tp', 'labor', 'NV-0023', 'Cao Thị Hạnh', 'Kinh doanh', 'Chuyên viên kinh doanh', 10, 375);
    add('gd', 'trial', 'NV-0024', 'Lý Anh Tuấn', 'CNTT', 'Kỹ sư kiểm thử', 8, 68, { tpOk: ago(4) });
    add('returned', 'labor', 'NV-0025', 'Đinh Bảo Ngọc', 'Kinh doanh', 'Nhân viên kinh doanh', 6, 371, {
      comments: [
        { id: 1, field: 'title', who: 'Trưởng phòng', at: ago(3), version: 1, text: 'Phải là Chuyên viên kinh doanh.', replies: [] },
        { id: 2, field: '', who: 'Trưởng phòng', at: ago(3), version: 1, text: 'Sai chức danh, cần tải lại bản đúng.', replies: [] }
      ]
    });
    add('gd', 'nda', 'NV-0026', 'Hồ Minh Nhật', 'Hành chính-HR', 'Chuyên viên nhân sự', 2, null, { tpOk: ago(8) });
    add('tp', 'health', 'NV-0027', 'Chu Khánh Vy', 'Kế toán', 'Kế toán viên', -3, 362);
    add('gd', 'labor', 'NV-0003', 'Trịnh Ngọc Mai', 'Kế toán', 'Trưởng phòng Kế toán', 15, 745, { self: true });
    contact(add('review', 'cv', 'NV-0023', 'Cao Thị Hạnh', 'Kinh doanh', 'Chuyên viên kinh doanh', -2, null, { flags: { phone: 'AI đọc chưa chắc' } }),
      '1997-09-02', '0912 45 67 8', 'hanh.cao@example.com').doc.phone = '0912 456 789';

    // Kho: một người đủ bộ hồ sơ, một người khác trùng tên nhưng còn thiếu giấy tờ.
    var A = ['NV-0012', 'Nguyễn Văn A', 'CNTT'];
    contact(add('stored', 'cv', A[0], A[1], A[2], 'Lập trình viên', -700, null), '1994-03-21', '0903 112 233', 'nguyenvana@example.com');
    add('stored', 'degree', A[0], A[1], A[2], 'Kỹ sư Công nghệ thông tin', -700, null);
    add('stored', 'health', A[0], A[1], A[2], 'Lập trình viên', -345, 20);
    add('stored', 'trial', A[0], A[1], A[2], 'Lập trình viên', -690, -630);
    var main = add('stored', 'labor', A[0], A[1], A[2], 'Lập trình viên', -629, 466);
    add('stored', 'nda', A[0], A[1], A[2], 'Lập trình viên', -629, null);
    [-420, -240].forEach(function (from) {
      var x = add('stored', 'annex', A[0], A[1], A[2], 'Lập trình viên', from, 466);
      x.fields.parent = x.doc.parent = main.id;
    });
    add('stored', 'decision', A[0], A[1], A[2], 'Trưởng nhóm phát triển', -60, null);
    var last = add('stored', 'annex', A[0], A[1], A[2], 'Trưởng nhóm phát triển', -60, 466);
    last.fields.parent = last.doc.parent = main.id;

    add('stored', 'labor', 'NV-0013', 'Nguyễn Văn A', 'Kế toán', 'Kế toán viên', -200, 165);
    add('stored', 'trial', 'NV-0039', 'Ngô Hải Nam', 'Kinh doanh', 'Nhân viên kinh doanh', -35, 25, { candidate: 'UV-0039', storedAt: ago(70) });
    contact(add('stored', 'cv', 'NV-0039', 'Ngô Hải Nam', 'Kinh doanh', 'Nhân viên kinh doanh', -35, null, { storedAt: ago(70) }), '1999-11-30', '0987 654 321', 'nam.ngo@example.com');
    add('stored', 'health', 'NV-0039', 'Ngô Hải Nam', 'Kinh doanh', 'Nhân viên kinh doanh', -40, 325, { storedAt: ago(70) });
    add('stored', 'trial', 'NV-0041', 'Phan Gia Bảo', 'Kinh doanh', 'Nhân viên kinh doanh', -10, 50, { candidate: 'UV-0041', storedAt: ago(30) });
    add('stored', 'labor', 'NV-0002', 'Lê Quang Minh', 'Kinh doanh', 'Trưởng phòng Kinh doanh', -300, 430, { self: true });
    add('stored', 'nda', 'NV-0008', 'Mai Phương Thảo', 'Hành chính-HR', 'Trưởng phòng Hành chính-HR', -100, null, { self: true });
    // Bản sao CCCD (101B, 102B): ngày cấp và ngày hết giá trị của thẻ.
    add('stored', 'idcard', A[0], A[1], A[2], '', -1900, 5400, { storedAt: new Date(day(-700) + 'T09:00:00').toISOString() });
    add('stored', 'idcard', 'NV-0039', 'Ngô Hải Nam', 'Kinh doanh', '', -800, 6100, { storedAt: ago(70) });
    // Phiếu thông tin nhân viên (105A–113A): các ô do tools/build-seed.mjs điền.
    add('stored', 'info', A[0], A[1], A[2], '', -700, null);
    add('stored', 'info', 'NV-0039', 'Ngô Hải Nam', 'Kinh doanh', '', -36, null, { storedAt: ago(70) });
    // Nhân viên đã nghỉ việc (118A).
    add('stored', 'termination', 'NV-0041', 'Phan Gia Bảo', 'Kinh doanh', 'Nhân viên kinh doanh', -2, null, { storedAt: ago(10) });

    // Mở rộng dữ liệu phong phú cho mọi phòng ban & mọi giai đoạn (duyệt, trả lại, lưu kho, sắp hết hạn, đã nghỉ).
    var EXTRA_PEOPLE = [
      ['NV-0051', 'Phạm Minh Quân', 'CNTT', 'Kỹ sư Backend', '1995-04-12', '0904 510 051', 'quan.pham@example.com', 'complete'],
      ['NV-0052', 'Nguyễn Ngọc Linh', 'CNTT', 'Kỹ sư Frontend', '1997-08-22', '0904 510 052', 'linh.nguyen@example.com', 'complete'],
      ['NV-0053', 'Trần Hoàng Phúc', 'CNTT', 'Chuyên viên DevOps', '1993-11-05', '0904 510 053', 'phuc.tran@example.com', 'soon'],
      ['NV-0054', 'Vũ Thảo Nhi', 'Kinh doanh', 'Trưởng nhóm Kinh doanh', '1992-06-18', '0904 510 054', 'nhi.vu@example.com', 'complete'],
      ['NV-0055', 'Lê Thành Đạt', 'Kinh doanh', 'Chuyên viên B2B', '1996-01-29', '0904 510 055', 'dat.le@example.com', 'complete'],
      ['NV-0056', 'Bùi Thu Hương', 'Kinh doanh', 'Nhân viên CSKH', '1998-09-14', '0904 510 056', 'huong.bui@example.com', 'soon'],
      ['NV-0057', 'Đặng Quang Huy', 'Kế toán', 'Kế toán tổng hợp', '1991-03-07', '0904 510 057', 'huy.dang@example.com', 'complete'],
      ['NV-0058', 'Hoàng Thị Thanh Tâm', 'Kế toán', 'Kế toán thuế', '1994-12-25', '0904 510 058', 'tam.hoang@example.com', 'complete'],
      ['NV-0059', 'Ngô Bảo Trâm', 'Kế toán', 'Chuyên viên kiểm soát', '1996-07-03', '0904 510 059', 'tram.ngo@example.com', 'partial'],
      ['NV-0060', 'Phan Anh Khoa', 'Hành chính-HR', 'Chuyên viên C&B', '1994-02-19', '0904 510 060', 'khoa.phan@example.com', 'complete'],
      ['NV-0061', 'Đỗ Khánh Huyền', 'Hành chính-HR', 'Chuyên viên Tuyển dụng', '1997-05-30', '0904 510 061', 'huyen.do@example.com', 'complete'],
      ['NV-0062', 'Lý Gia Kiệt', 'CNTT', 'Chuyên viên QA', '1995-10-11', '0904 510 062', 'kiet.ly@example.com', 'left'],
      ['NV-0063', 'Tô Hải Yến', 'Kinh doanh', 'Nhân viên Kinh doanh', '1998-03-17', '0904 510 063', 'yen.to@example.com', 'left'],
      ['NV-0064', 'Trương Đức Mạnh', 'Kế toán', 'Kế toán công nợ', '1995-08-09', '0904 510 064', 'manh.truong@example.com', 'expired']
    ];

    EXTRA_PEOPLE.forEach(function (ep, idx) {
      var code = ep[0], name = ep[1], dept = ep[2], title = ep[3], dob = ep[4], phone = ep[5], email = ep[6], mode = ep[7];
      var baseStart = -400 - idx * 15;
      var laborEnd = mode === 'soon' ? 14 : mode === 'expired' ? -20 : 330 + idx * 10;
      contact(add('stored', 'cv', code, name, dept, title, baseStart, null), dob, phone, email);
      add('stored', 'degree', code, name, dept, title, baseStart, null);
      add('stored', 'trial', code, name, dept, title, baseStart + 5, baseStart + 65);
      var lab = add('stored', 'labor', code, name, dept, title, mode === 'soon' ? -350 : baseStart + 66, laborEnd);
      if (mode === 'complete' || mode === 'soon') {
        add('stored', 'health', code, name, dept, title, -120, mode === 'expired' ? -10 : 245);
        add('stored', 'idcard', code, name, dept, '', -1400, 4800, { storedAt: ago(120 + idx) });
        add('stored', 'info', code, name, dept, '', baseStart + 70, null, { storedAt: ago(100 + idx) });
        add('stored', 'nda', code, name, dept, title, baseStart + 66, null);
        if (idx % 2 === 0) {
          var anx = add('stored', 'annex', code, name, dept, title, -45, laborEnd);
          anx.fields.parent = anx.doc.parent = lab.id;
        }
      } else if (mode === 'left') {
        add('stored', 'idcard', code, name, dept, '', -1200, 4600, { storedAt: ago(90) });
        add('stored', 'termination', code, name, dept, title, -15 - idx, null, { storedAt: ago(20) });
      }
    });

    // Hồ sơ đang nằm ở các bước xử lý: review, returned, tp, gd, cancelled ở đủ 4 phòng ban.
    var PIPELINE = [
      ['review', 'labor', 'NV-0065', 'Nguyễn Tuấn Kiệt', 'CNTT', 'Kỹ sư dữ liệu', 5, 370, { flags: { salary: 'AI đọc chưa chắc' } }],
      ['review', 'trial', 'NV-0066', 'Lê Phương Anh', 'Kinh doanh', 'Chuyên viên đối tác', 3, 63, { flags: { title: 'AI đọc chưa chắc' } }],
      ['review', 'cv', 'NV-0067', 'Phạm Gia Linh', 'Kế toán', 'Kế toán viên', -2, null, { flags: { phone: 'AI đọc chưa chắc' } }],
      ['review', 'degree', 'NV-0068', 'Võ Minh Trí', 'Hành chính-HR', 'Chuyên viên đào tạo', -30, null, {}],
      ['review', 'idcard', 'NV-0059', 'Ngô Bảo Trâm', 'Kế toán', '', -900, 5000, {}],
      ['review', 'info', 'NV-0059', 'Ngô Bảo Trâm', 'Kế toán', '', -1, null, {}],
      ['returned', 'labor', 'NV-0069', 'Đoàn Thị Mỹ Duyên', 'CNTT', 'Lập trình viên', 7, 372, {
        comments: [{ id: 1, field: 'title', who: 'Trưởng phòng', at: ago(5), version: 1, text: 'Cần ghi rõ cấp bậc Middle Developer.', replies: [] }]
      }],
      ['returned', 'trial', 'NV-0070', 'Huỳnh Tấn Phát', 'Kinh doanh', 'Nhân viên kinh doanh', 4, 64, {
        comments: [{ id: 1, field: 'end', who: 'Giám đốc', at: ago(2), version: 1, text: 'Ngày kết thúc thử việc vượt quá 60 ngày.', replies: [] }]
      }],
      ['returned', 'decision', 'NV-0057', 'Đặng Quang Huy', 'Kế toán', 'Kế toán trưởng', 10, null, {
        comments: [{ id: 1, field: 'no', who: 'Trưởng phòng', at: ago(6), version: 1, text: 'Kiểm tra lại số quyết định.', replies: [] }]
      }],
      ['tp', 'labor', 'NV-0065', 'Nguyễn Tuấn Kiệt', 'CNTT', 'Kỹ sư dữ liệu', 6, 371, {}],
      ['tp', 'nda', 'NV-0052', 'Nguyễn Ngọc Linh', 'CNTT', 'Kỹ sư Frontend', 2, null, {}],
      ['tp', 'trial', 'NV-0066', 'Lê Phương Anh', 'Kinh doanh', 'Chuyên viên đối tác', 5, 65, {}],
      ['tp', 'decision', 'NV-0054', 'Vũ Thảo Nhi', 'Kinh doanh', 'Phó phòng Kinh doanh', 12, null, {}],
      ['tp', 'labor', 'NV-0067', 'Phạm Gia Linh', 'Kế toán', 'Kế toán viên', 8, 373, {}],
      ['tp', 'health', 'NV-0058', 'Hoàng Thị Thanh Tâm', 'Kế toán', 'Kế toán thuế', -4, 361, {}],
      ['tp', 'labor', 'NV-0068', 'Võ Minh Trí', 'Hành chính-HR', 'Chuyên viên đào tạo', 9, 374, {}],
      ['gd', 'labor', 'NV-0051', 'Phạm Minh Quân', 'CNTT', 'Trưởng nhóm Backend', 15, 745, { tpOk: ago(10) }],
      ['gd', 'decision', 'NV-0055', 'Lê Thành Đạt', 'Kinh doanh', 'Trưởng nhóm B2B', 20, null, { tpOk: ago(7) }],
      ['gd', 'nda', 'NV-0057', 'Đặng Quang Huy', 'Kế toán', 'Kế toán tổng hợp', 1, null, { tpOk: ago(5) }],
      ['gd', 'labor', 'NV-0060', 'Phan Anh Khoa', 'Hành chính-HR', 'Chuyên viên C&B', 14, 744, { tpOk: ago(4) }],
      ['gd', 'trial', 'NV-0007', 'Đoàn Minh Khang', 'CNTT', 'Trưởng phòng CNTT', 18, 78, { self: true }],
      ['gd', 'termination', 'NV-0064', 'Trương Đức Mạnh', 'Kế toán', 'Kế toán công nợ', 12, null, { tpOk: ago(3) }],
      ['cancelled', 'trial', 'NV-0069', 'Đoàn Thị Mỹ Duyên', 'CNTT', 'Lập trình viên', -40, 20, {}],
      ['cancelled', 'labor', 'NV-0070', 'Huỳnh Tấn Phát', 'Kinh doanh', 'Nhân viên kinh doanh', -35, 330, {}]
    ];

    PIPELINE.forEach(function (row) {
      var rec = add(row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[8]);
      if (row[1] === 'cv') {
        contact(rec, '1997-04-15', '0918 222 333', row[2].toLowerCase() + '@example.com');
      }
    });

    return list;
  }

  function $extend(a, b) { Object.keys(b).forEach(function (key) { a[key] = b[key]; }); return a; }

  /* ---------- Hồ sơ cá nhân: ghép từ các hồ sơ đã lưu kho (64A) ---------- */

  function byStart(a, b) { return a.fields.start.localeCompare(b.fields.start) || a.id.localeCompare(b.id); }

  function person(s, code) {
    var all = s.contracts.filter(function (k) { return k.status === 'stored' && k.fields.code === code; }).sort(byStart);
    if (!all.length) return null;
    // Phòng ban, chức danh lấy từ hồ sơ công việc mới nhất; bản sao CCCD không có chức danh.
    var work = all.filter(function (k) { return !direct(k.fields.type); });
    if (!work.length) work = all;
    var today = day(), latest = work.filter(function (k) { return k.fields.start <= today; }).pop() || work[work.length - 1];
    var contracts = all.filter(function (k) { return k.fields.type === 'trial' || k.fields.type === 'labor'; });
    var cv = all.filter(function (k) { return k.fields.type === 'cv'; }).pop();
    // 112A: lấy theo phiếu thông tin mới nhất; lương theo hồ sơ có lương mới nhất đã hiệu lực.
    var info = all.filter(function (k) { return k.fields.type === 'info'; }).pop();
    var paid = all.filter(function (k) { return k.fields.salary && k.fields.start <= day(); }).pop();
    var health = all.filter(function (k) { return k.fields.type === 'health'; }).pop();
    var working = contracts.some(function (k) { return k.fields.start <= today && (!k.fields.end || k.fields.end >= today); });
    var future = contracts.some(function (k) { return k.fields.start > today; });

    var missing = REQUIRED.filter(function (r) {
      return r[0] === 'contract' ? !contracts.length : !all.some(function (k) { return k.fields.type === r[0]; });
    }).map(function (r) { return r[1]; });
    // 118A: đã nghỉ việc thì không còn báo thiếu giấy tờ, hết hạn, sắp hết hạn.
    var left = leftAt(s, code), gone = !!left && left <= today;
    // 213A: giấy khám sức khỏe không bắt buộc khi nhận hồ sơ, nhưng quá 30 ngày từ ngày vào làm mà chưa có thì báo cần bổ sung.
    var joined = contracts.length ? contracts[0].fields.start : '';
    if (!health && joined && addDays(joined, HEALTH_GRACE) < today) missing.push('Giấy khám sức khỏe (quá ' + HEALTH_GRACE + ' ngày từ ngày vào làm)');

    // 207A–209A: lần nhân viên tự sửa mới nhất đè lên CV / phiếu thông tin nếu mới hơn ngày lưu kho của chúng.
    var self = selfEdit(s, code), stamp = function (k) { return k ? k.storedAt || k.at || '' : ''; };
    var contact = cv ? { dob: cv.fields.dob, phone: cv.fields.phone, email: cv.fields.email, from: cv.id } : null;
    var infoOut = info ? $extend({ from: info.id }, info.fields) : null;
    if (self && self.created_at > stamp(cv)) {
      contact = $extend(contact || { dob: '', from: '' }, { phone: self.data.phone, email: self.data.email, selfAt: self.created_at });
    }
    if (self && self.created_at > stamp(info)) {
      infoOut = $extend(infoOut || { from: '' }, { addr: self.data.addr, sos_name: self.data.sos_name, sos_rel: self.data.sos_rel, sos_phone: self.data.sos_phone, selfAt: self.created_at });
    }

    return {
      code: code, name: latest.fields.name, dept: latest.fields.dept, title: latest.fields.title,
      joined: contracts.length ? contracts[0].fields.start : '',
      state: gone ? ['Đã nghỉ việc từ ' + date(left), 'dark'] : left ? ['Sắp nghỉ việc ngày ' + date(left), 'warning']
        : working ? ['Đang làm việc', 'success'] : future ? ['Chưa vào làm', 'info'] : ['Không còn hợp đồng hiệu lực', 'secondary'],
      left: left, gone: gone,
      contact: contact, info: infoOut, selfEdit: self,
      salary: paid ? { value: paid.fields.salary, from: paid.id } : null,
      records: all, missing: gone ? [] : missing,
      expired: !gone && health && health.fields.end && health.fields.end < today ? health : null,
      // 214A: Trưởng phòng chỉ thấy kết luận và thời hạn, không thấy ảnh giấy khám.
      health: health ? { id: health.id, fit: health.fields.fit || '', start: health.fields.start, end: health.fields.end } : null,
      soon: gone ? [] : all.filter(soon)
    };
  }

  var HEALTH_GRACE = 30;
  function addDays(iso, n) { var d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  // 215A: giấy khám sức khỏe mới nhất của người đang làm đã hết hạn hoặc hết hạn trong 30 ngày tới.
  function healthDue(s) {
    var latest = {};
    s.contracts.forEach(function (k) {
      if (k.status !== 'stored' || k.fields.type !== 'health') return;
      var o = latest[k.fields.code];
      if (!o || (k.fields.start || '') > (o.fields.start || '')) latest[k.fields.code] = k;
    });
    var today = day(), gone = leftCodes(s);
    return Object.keys(latest).map(function (c) { return latest[c]; }).filter(function (k) {
      return k.fields.end && k.fields.end <= day(30) && !gone[k.fields.code];
    }).map(function (k) { return { k: k, expired: k.fields.end < today }; })
      .sort(function (a, b) { return a.k.fields.end.localeCompare(b.k.fields.end); });
  }

  // Ô nhân viên được tự sửa (207A) và lần tự sửa mới nhất của một người.
  var SELF_EDIT = [['phone', 'Số điện thoại'], ['email', 'Email'], ['addr', 'Chỗ ở hiện tại'],
    ['sos_name', 'Người liên hệ khẩn cấp'], ['sos_rel', 'Quan hệ'], ['sos_phone', 'SĐT khẩn cấp']];
  function selfEdit(s, code) {
    return (s.selfEdits || []).filter(function (e) { return e.code === code; })
      .sort(function (a, b) { return a.id - b.id; }).pop() || null;
  }
  // Các ô đã đổi trong một lần tự sửa (so với giá trị nhân viên thấy lúc sửa).
  function selfChanged(e) {
    return SELF_EDIT.filter(function (f) { return (e.data[f[0]] || '') !== ((e.old || {})[f[0]] || ''); }).map(function (f) { return f[1]; });
  }
  // 211A: kiểm tra trước khi gửi; máy chủ kiểm tra lại đúng các quy tắc này.
  function phoneOk(v) { return /^(0|\+84)\d{9,10}$/.test(String(v || '').replace(/[ .]/g, '')); }
  function checkSelfEdit(d) {
    if (!d.phone) return 'Cần nhập số điện thoại';
    if (!phoneOk(d.phone)) return 'Số điện thoại không đúng dạng';
    if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return 'Email không đúng dạng';
    if (d.sos_name && !d.sos_phone) return 'Có người liên hệ khẩn cấp thì cần SĐT khẩn cấp';
    if (d.sos_phone && !phoneOk(d.sos_phone)) return 'SĐT khẩn cấp không đúng dạng';
    return '';
  }

  // Trưởng phòng chỉ xem nhân viên đang thuộc phòng mình.
  function canViewPerson(s, p) {
    if (!p || s.role === 'admin') return false;
    return s.role !== 'tp' || p.dept === (s.dept || 'Kinh doanh');
  }

  function profileUrl(code) { return 'ho-so-nhan-vien.html?code=' + encodeURIComponent(code); }

  function tasks(s) {
    var out = s.contracts.map(function (k) {
      if (!canView(s, k)) return null;
      var kind = s.role === 'hr' ? HR_TASKS[k.status] : s.role === 'tp' && k.status === 'tp' ? 'Xác nhận hồ sơ' : '';
      return kind ? { kind: kind, text: k.id + ' · ' + k.fields.name, url: 'chi-tiet-hop-dong.html?id=' + k.id } : null;
    }).filter(Boolean);
    if (s.role !== 'hr') return out;
    out = out.concat(healthDue(s).map(function (h) {
      return { kind: h.expired ? 'Giấy khám sức khỏe đã hết hạn' : 'Giấy khám sức khỏe sắp hết hạn',
        text: h.k.fields.code + ' · ' + h.k.fields.name + ' · hạn ' + date(h.k.fields.end), url: profileUrl(h.k.fields.code) };
    }));
    // 208A: HR được báo khi nhân viên tự sửa thông tin (7 ngày gần nhất, chưa mở hồ sơ cá nhân người đó), xếp đầu danh sách.
    var since = new Date(Date.now() - 7 * 864e5).toISOString(), seen = s.seenEdits || [];
    return (s.selfEdits || []).filter(function (e) { return e.created_at >= since && seen.indexOf(e.id) < 0; })
      .sort(function (a, b) { return b.id - a.id; }).map(function (e) {
        var k = s.contracts.filter(function (x) { return x.fields.code === e.code; })[0];
        return { kind: 'Nhân viên tự cập nhật thông tin', text: e.code + (k ? ' · ' + k.fields.name : '') + ' · ' + selfChanged(e).join(', '), url: profileUrl(e.code) };
      }).concat(out);
  }

  window.Contracts = {
    TYPES: TYPES, STATUS: STATUS, STEPS: STEPS, RETURN_REASONS: RETURN_REASONS, FIELDS: FIELDS, PAID: PAID, REQUIRED: REQUIRED, FIT: FIT, HEALTH_GRACE: HEALTH_GRACE, healthDue: healthDue, SECRET: SECRET,
    need: need, direct: direct, label: label, copyOf: copyOf, secret: secret,
    day: day, date: date, plain: plain, text: text, find: find, ofCandidate: ofCandidate, canView: canView, uses: uses, hidden: hidden,
    undated: undated, clean: clean, owner: owner, hasHead: hasHead, route: route, parents: parents, validate: validate, validity: validity,
    soon: soon, thisMonth: thisMonth, leftAt: leftAt, leftCodes: leftCodes, dueForDisposal: dueForDisposal, status: status, create: create, seed: seed, tasks: tasks, person: person, SELF_EDIT: SELF_EDIT, selfEdit: selfEdit, selfChanged: selfChanged, checkSelfEdit: checkSelfEdit, canViewPerson: canViewPerson, profileUrl: profileUrl
  };
})(window);
