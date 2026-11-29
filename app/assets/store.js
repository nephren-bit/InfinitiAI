/* Dữ liệu giả và luật nghiệp vụ của prototype.
   Phân quyền ở đây chỉ để mô phỏng giao diện, không thay được backend. */
(function (window) {
  'use strict';

  var KEY = 'hsuv-prototype-v7';
  // 56B: phần tuyển dụng đang ẩn nhưng giữ code. Đặt localStorage 'hsuv-recruit-on' = '1' để bật lại.
  var RECRUIT = false;
  try { RECRUIT = localStorage.getItem('hsuv-recruit-on') === '1'; } catch (e) { /* bộ nhớ bị chặn */ }
  // Xóa dữ liệu demo của các cấu trúc cũ còn trong trình duyệt.
  try { ['hsuv-prototype-v1', 'hsuv-prototype-v2', 'hsuv-prototype-v3', 'hsuv-prototype-v4', 'hsuv-prototype-v5', 'hsuv-prototype-v6'].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) { /* bộ nhớ bị chặn */ }

  var ROLES = {
    hr: { label: 'Hành chính-HR', img: 'undraw_profile_1.svg' },
    tp: { label: 'Trưởng phòng', dept: 'Kinh doanh', img: 'undraw_profile_2.svg' },
    gd: { label: 'Giám đốc', img: 'undraw_profile.svg' },
    admin: { label: 'Admin kỹ thuật', img: 'undraw_profile_3.svg' }
  };

  var STATUS = {
    review: ['Chờ rà soát', 'warning', 0],
    cv: ['Chờ duyệt CV', 'info', 1],
    schedule: ['Chờ xếp lịch', 'info', 2],
    interview: ['Chờ duyệt phỏng vấn', 'primary', 2],
    returned: ['Giám đốc trả lại', 'warning', 3],
    director: ['Chờ Giám đốc duyệt', 'warning', 3],
    hired: ['Được tuyển', 'success', 4],
    done: ['Đã nhận việc', 'success', 5],
    declined: ['Ứng viên từ chối', 'secondary', 4],
    cvRejected: ['Loại vòng CV', 'danger', 1],
    ivRejected: ['Loại vòng phỏng vấn', 'danger', 2],
    gdRejected: ['Không được duyệt', 'danger', 3],
    duplicate: ['Đã đóng vì trùng', 'secondary', 0]
  };

  var JOB_STATUS = {
    draft: ['Nháp', 'secondary'], pending: ['Chờ duyệt', 'warning'], open: ['Đang tuyển', 'success'],
    closed: ['Đã đóng', 'secondary'], rejected: ['Từ chối', 'danger']
  };
  var DEPTS = ['Kinh doanh', 'Kế toán', 'CNTT', 'Hành chính-HR'];

  var FIELDS = [
    ['name', 'Họ tên'], ['phone', 'Điện thoại'], ['email', 'Email'], ['dob', 'Ngày sinh'],
    ['edu', 'Học vấn'], ['exp', 'Kinh nghiệm'], ['skills', 'Kỹ năng']
  ];

  function daysFromNow(n, hour) {
    var d = new Date();
    d.setHours(hour || 23, hour ? 0 : 59, 0, 0);
    d.setDate(d.getDate() + n);
    return d.toISOString();
  }

  function ago(hours) { return new Date(new Date().getTime() - hours * 3600000).toISOString(); }

  function seed() {
    var jobs = [
      { id: 'VT01', title: 'Nhân viên kinh doanh', dept: 'Kinh doanh', need: 5, deadline: daysFromNow(23), needBy: daysFromNow(44), status: 'open', reason: 'Mở rộng nhóm bán hàng B2B', desc: 'Tìm kiếm và chăm sóc khách hàng doanh nghiệp.',
        criteria: [
          { name: 'Kinh nghiệm bán hàng', weight: 50, must: true, words: ['bán hàng', 'kinh doanh'] },
          { name: 'Kỹ năng thương lượng', weight: 30, words: ['thương lượng', 'đàm phán'] },
          { name: 'Tiếng Anh giao tiếp', weight: 20, words: ['tiếng anh', 'ielts', 'toeic'] }] },
      { id: 'VT02', title: 'Kế toán tổng hợp', dept: 'Kế toán', need: 1, deadline: daysFromNow(15), needBy: daysFromNow(30), status: 'open', reason: 'Thay nhân sự nghỉ việc', desc: 'Tổng hợp sổ sách, lập báo cáo tài chính.',
        criteria: [
          { name: 'Kinh nghiệm kế toán', weight: 70, must: true, words: ['kế toán'] },
          { name: 'Thành thạo Excel', weight: 30, words: ['excel'] }] },
      { id: 'VT03', title: 'Lập trình viên', dept: 'CNTT', need: 2, deadline: daysFromNow(-3), needBy: daysFromNow(-1), status: 'open', reason: 'Dự án mới', desc: 'Xây dựng hệ thống web nội bộ.',
        criteria: [{ name: 'Lập trình web', weight: 100, must: true, words: ['web'] }] },
      { id: 'VT04', title: 'Trưởng nhóm bán hàng', dept: 'Kinh doanh', need: 1, deadline: daysFromNow(30), needBy: daysFromNow(50), status: 'pending', sentAt: ago(26),
        reason: 'Thành lập nhóm khách hàng lớn', desc: 'Dẫn dắt nhóm 5 nhân viên.',
        criteria: [
          { name: 'Kinh nghiệm bán hàng', weight: 60, must: true, words: ['bán hàng'] },
          { name: 'Quản lý nhóm', weight: 40, words: ['quản lý'] }] },
      { id: 'VT05', title: 'Trợ lý kinh doanh', dept: 'Kinh doanh', need: 1, deadline: daysFromNow(20), needBy: daysFromNow(35), status: 'draft',
        reason: 'Hỗ trợ nhóm bán hàng', desc: '', note: 'Nêu rõ khối lượng công việc.',
        criteria: [{ name: 'Thành thạo Excel', weight: 100, words: ['excel'] }] }
    ];
    var sales = '2 năm bán hàng B2B tại Công ty Minh Họa';
    var rows = [
      ['0042', 'Nguyễn Văn An', 'VT01', 'interview', sales, 'Thương lượng, Excel, Tiếng Anh'],
      ['0043', 'Trần Thị Bình', 'VT01', 'cv', '1 năm kinh doanh bán lẻ', 'Đàm phán, Giao tiếp'],
      ['0044', 'Lê Minh Châu', 'VT01', 'cv', '1 năm chăm sóc khách hàng', 'Tiếng Anh, Excel'],
      ['0045', 'Phạm Quốc Dũng', 'VT01', 'schedule', '3 năm bán hàng thiết bị', 'Thương lượng'],
      ['0046', 'Hoàng Thu Giang', 'VT01', 'returned', sales, 'Đàm phán, TOEIC 750'],
      ['0047', 'Vũ Đức Huy', 'VT01', 'director', '4 năm kinh doanh phần mềm', 'Thương lượng, Tiếng Anh'],
      ['0048', 'Đặng Mai Lan', 'VT02', 'hired', '3 năm kế toán tổng hợp', 'Excel, MISA'],
      ['0049', 'Bùi Anh Khoa', 'VT01', 'review', '2 năm kinh doanh nội thất', 'Thương lượng'],
      ['0050', 'Trần Thị Bình', 'VT01', 'review', '1 năm kinh doanh bán lẻ', 'Đàm phán'],
      ['0051', '', 'VT01', 'review', '', ''],
      ['0039', 'Ngô Hải Nam', 'VT01', 'done', '5 năm bán hàng công nghiệp', 'Thương lượng, IELTS 6.5'],
      ['0040', 'Đỗ Thùy Linh', 'VT01', 'cvRejected', '1 năm lễ tân', 'Giao tiếp'],
      ['0041', 'Phan Gia Bảo', 'VT01', 'done', '2 năm kinh doanh dịch vụ', 'Đàm phán']
    ];

    var list = rows.map(function (r, i) {
      var unreadable = !r[1];
      var f = {
        name: r[1], phone: unreadable ? '' : '09000000' + (i + 10), email: unreadable ? '' : 'ungvien' + r[0] + '@example.com',
        dob: unreadable ? '' : '12/05/1999', edu: unreadable ? '' : 'Đại học, Quản trị kinh doanh',
        exp: r[4], skills: r[5]
      };
      var c = {
        id: 'UV-' + r[0], job: r[2], status: r[3], source: i % 3 === 1 ? 'HR tải' : 'Link ứng tuyển',
        file: 'cv-' + r[0] + '.pdf', diploma: i % 3 === 1, fields: f, flags: {}, unreadable: unreadable,
        verdict: null, log: [{ at: new Date().toISOString(), who: 'Hệ thống', text: 'Tiếp nhận hồ sơ' }]
      };
      if (r[0] === '0049') { c.flags = { phone: 'Chữ bị mờ', dob: 'Không tìm thấy' }; f.dob = ''; }
      if (r[0] === '0050') f.phone = '0900000011'; // cố ý trùng UV-0043
      c.original = Object.assign({}, f);
      if (c.status !== 'review') c.ai = score(f, jobs.filter(function (j) { return j.id === c.job; })[0]);
      if (['returned', 'director', 'hired', 'done'].indexOf(c.status) >= 0) {
        c.interviewAt = daysFromNow(-1, 14);
        c.verdict = true;
      }
      if (c.status === 'interview') c.interviewAt = daysFromNow(0, 9);
      if (c.status === 'returned') c.gdNote = 'Cần làm rõ thời điểm ứng viên có thể nhận việc.';
      if (c.status === 'done') c.cccd = 'cccd-mau.png';
      if (c.status === 'director') c.log.push({ at: ago(49), who: 'Trưởng phòng', text: 'Phỏng vấn Đạt, chuyển Giám đốc duyệt cuối' });
      if (r[0] === '0040') {
        c.cvReason = 'Chưa có kinh nghiệm bán hàng.';
        c.del = { reason: 'Ứng viên yêu cầu xóa dữ liệu cá nhân.', at: ago(1) };
      }
      return c;
    });
    var accounts = [
      ['TK1', 'Nguyễn Thanh Hà', 'hr@example.com', 'hr', ''],
      ['TK2', 'Lê Quang Minh', 'tp.kinhdoanh@example.com', 'tp', 'Kinh doanh'],
      ['TK3', 'Trịnh Ngọc Mai', 'tp.ketoan@example.com', 'tp', 'Kế toán'],
      ['TK4', 'Võ Hoàng Long', 'giamdoc@example.com', 'gd', ''],
      ['TK5', 'Admin hệ thống', 'admin@example.com', 'admin', '']
    ].map(function (u) { return { id: u[0], name: u[1], email: u[2], role: u[3], dept: u[4], active: true }; });
    accounts.forEach(function (u, i) { if (u.role !== 'admin') u.code = 'NV-000' + (i + 1); });
    accounts.push({ id: 'TK6', code: 'NV-0006', name: 'Lê Thị Cúc', email: 'cuc.hr@example.com', role: '', dept: '', active: false, pending: { role: 'hr', dept: '', at: ago(3) } });
    accounts.push(
      { id: 'TK7', code: 'NV-0007', name: 'Đoàn Minh Khang', email: 'tp.cntt@example.com', role: 'tp', dept: 'CNTT', active: true },
      { id: 'TK8', code: 'NV-0008', name: 'Mai Phương Thảo', email: 'tp.hanhchinh@example.com', role: 'tp', dept: 'Hành chính-HR', active: true }
    );
    var audit = [
      { at: ago(3), who: 'Admin kỹ thuật', text: 'Đã đề nghị cấp tài khoản cuc.hr@example.com' },
      { at: ago(1), who: 'Hành chính-HR', text: 'Thao tác trên hồ sơ UV-0040' }
    ];
    var contracts = Contracts.seed();
    return { role: 'hr', dept: '', contracts: contracts, nextContract: contracts.length + 1, next: 52, nextJob: 6, jobs: jobs, list: list, accounts: accounts, audit: audit };
  }

  // AI mô phỏng: CHỈ đọc kinh nghiệm và kỹ năng, không dùng thông tin cá nhân.
  function score(fields, job) {
    var parts = [fields.exp].concat(String(fields.skills || '').split(',')).filter(Boolean);
    var items = job.criteria.map(function (k) {
      var proof = parts.filter(function (p) {
        return k.words.some(function (w) { return p.toLowerCase().indexOf(w) >= 0; });
      })[0];
      return { name: k.name, weight: k.weight, must: !!k.must, proof: proof ? proof.trim() : '' };
    });
    return {
      score: items.reduce(function (sum, x) { return sum + (x.proof ? x.weight : 0); }, 0),
      items: items,
      summary: [fields.exp, fields.skills && 'Kỹ năng: ' + fields.skills].filter(Boolean).join('. ')
    };
  }

  // Từ khóa cho AI mô phỏng khi Trưởng phòng nhập tay một tiêu chí mới.
  function keywords(name) {
    var all = name.toLowerCase();
    var core = all.replace(/kinh nghiệm|kỹ năng|thành thạo|giao tiếp|từ \d+ năm|tối thiểu \d+ năm/g, '').replace(/\s+/g, ' ').trim();
    return [core || all];
  }

  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.list) return s;
    } catch (e) { /* dữ liệu hỏng hoặc bị chặn: dùng lại dữ liệu mẫu */ }
    var fresh = seed();
    save(fresh);
    return fresh;
  }

  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch (e) { return false; }
  }

  function find(s, id) { return s.list.filter(function (c) { return c.id === id; })[0]; }
  function job(s, id) { return s.jobs.filter(function (j) { return j.id === id; })[0]; }

  function account(s, id) { return s.accounts.filter(function (u) { return u.id === id; })[0]; }
  function dept(s) { return s.dept || ROLES.tp.dept; }
  function home(role) { return role === 'admin' ? 'tai-khoan.html' : 'tong-quan.html'; }
  function roleText(role, d) { return ROLES[role].label + (role === 'tp' && d ? ' ' + d : ''); }

  function audit(s, who, text) { s.audit.push({ at: new Date().toISOString(), who: who, text: text }); }

  function hired(s, j) {
    return s.list.filter(function (c) { return c.job === j.id && (c.status === 'hired' || c.status === 'done'); }).length;
  }

  function accepting(s, j) {
    return j.status === 'open' && new Date(j.deadline) >= new Date() && hired(s, j) < j.need;
  }

  // Số ngày trễ so với ngày cần người.
  function late(s, j) {
    if (j.status !== 'open' || !j.needBy || hired(s, j) >= j.need) return 0;
    var diff = new Date() - new Date(j.needBy);
    return diff > 0 ? Math.ceil(diff / 86400000) : 0;
  }

  function canViewJob(s, j) {
    if (s.role === 'tp') return j.dept === dept(s);
    return (s.role === 'hr' || s.role === 'gd') && j.status !== 'draft';
  }

  function canView(s, c) {
    if (s.role === 'hr' || s.role === 'gd') return true;
    // Trưởng phòng chỉ thấy hồ sơ phòng mình, sau khi HR đã rà soát.
    return s.role === 'tp' && job(s, c.job).dept === dept(s) && c.status !== 'review' && c.status !== 'duplicate';
  }

  function duplicate(s, c, values) {
    var f = values || c.fields;
    var digits = function (v) { return String(v || '').replace(/\D/g, ''); };
    var mail = function (v) { return String(v || '').trim().toLowerCase(); };
    return s.list.filter(function (o) {
      if (o.id === c.id || o.status === 'review' || o.status === 'duplicate') return false;
      return (digits(f.phone) && digits(f.phone) === digits(o.fields.phone)) ||
             (mail(f.email) && mail(f.email) === mail(o.fields.email));
    })[0];
  }

  function todo(s, c) {
    if (!canView(s, c)) return '';
    var st = c.status;
    if (s.role === 'hr') {
      return { review: 'Rà soát dữ liệu', schedule: 'Xếp lịch phỏng vấn', returned: 'Phản hồi Giám đốc',
        hired: !c.cccd ? 'Thu CCCD' : Contracts.ofCandidate(s, c.id).some(function (k) { return k.fields.type === 'trial' || k.fields.type === 'labor'; }) ? '' : 'Tạo hợp đồng' }[st] || '';
    }
    if (s.role === 'tp') {
      if (st === 'cv') return 'Duyệt CV';
      return st === 'interview' ? 'Duyệt phỏng vấn' : '';
    }
    return st === 'director' ? 'Duyệt tuyển' : '';
  }

  function approvals(s) {
    var out = [];
    function add(type, id, kind, text, warn, at, url) {
      var key = type + ':' + id;
      out.push({ key: key, type: type, id: id, kind: kind, text: text, warn: warn, at: at, url: url || 'cho-duyet.html?item=' + key });
    }
    if (RECRUIT) s.jobs.forEach(function (j) {
      if (j.status === 'pending') add('job', j.id, 'Yêu cầu tuyển', j.title + ' × ' + j.need + ' · ' + j.dept, '', j.sentAt);
      else if (j.proposed) add('job', j.id, 'Đổi tiêu chí', j.title + ' · ' + j.dept, 'AI sẽ chấm lại hồ sơ chờ duyệt CV', j.proposedAt);
    });
    if (RECRUIT) s.list.forEach(function (c) {
      if (c.del) { add('del', c.id, 'Xóa hồ sơ', c.id + ' · ' + (c.fields.name || 'chưa rõ tên'), 'Không khôi phục được', c.del.at); return; }
      if (c.status !== 'director') return;
      var j = job(s, c.job);
      var warn = hired(s, j) >= j.need ? 'Vị trí đã đủ người' : c.hrNote ? 'HR đã phản hồi' : '';
      add('hire', c.id, 'Tuyển dụng', c.fields.name + ' · ' + j.title, warn, c.log[c.log.length - 1].at, 'ho-so-chi-tiet.html?id=' + c.id);
    });
    s.contracts.forEach(function (k) {
      if (k.status !== 'gd') return;
      var warn = k.self ? 'Trưởng phòng không tự duyệt' : k.comments.length ? 'Từng bị trả lại' : '';
      add('contract', k.id, 'Hồ sơ nhân viên', k.fields.name + ' · ' + Contracts.TYPES[k.fields.type], warn, k.at, 'chi-tiet-hop-dong.html?id=' + k.id);
    });
    s.accounts.forEach(function (u) {
      if (!u.pending) return;
      var warn = { hr: 'Được xem mọi hồ sơ', gd: 'Được xem và duyệt mọi hồ sơ', tp: 'Được xem hồ sơ phòng ' + u.pending.dept, admin: 'Được quản lý mọi tài khoản' }[u.pending.role];
      add('account', u.id, 'Cấp quyền', u.name + ' · ' + roleText(u.pending.role, u.pending.dept), warn, u.pending.at);
    });
    return out;
  }

  function tasks(s) {
    if (s.role === 'admin') return [];
    if (s.role === 'gd') return approvals(s);
    var out = [];
    if (!RECRUIT) return Contracts.tasks(s);
    s.list.forEach(function (c) {
      if (c.del || !canView(s, c)) return;
      var name = c.fields.name || c.id + ' (chưa rõ tên)';
      if (s.role === 'tp' && c.status === 'interview' && !c.confirmed) {
        out.push({ kind: 'Xác nhận lịch', text: name, url: 'lich-phong-van.html' });
      }
      var kind = todo(s, c);
      if (!kind) return;
      var item = { kind: kind, text: name, url: (c.status === 'review' ? 'so-hoa.html' : 'ho-so-chi-tiet.html') + '?id=' + c.id };
      if (s.role === 'tp' && c.status === 'cv' && c.ai) item.score = c.ai.score;
      out.push(item);
    });
    if (s.role === 'tp') {
      s.jobs.forEach(function (j) {
        if (canViewJob(s, j) && j.status === 'draft' && j.note) out.push({ kind: 'Yêu cầu bị trả lại', text: j.title, url: 'yeu-cau-tuyen.html?id=' + j.id });
      });
    }
    return out.concat(Contracts.tasks(s));
  }

  function addCandidate(s, o) {
    var n = s.next++;
    var id = 'UV-' + String(n).padStart(4, '0');
    var exp = { VT01: 'bán hàng', VT02: 'kế toán' }[o.job] || job(s, o.job).title.toLowerCase();
    var f = {
      name: 'Ứng viên mẫu ' + n, phone: '09111' + String(n).padStart(5, '0'), email: 'mau' + n + '@example.com',
      dob: '', edu: 'Cao đẳng, Quản trị kinh doanh',
      exp: '2 năm ' + exp, skills: 'Excel, Giao tiếp'
    };
    audit(s, 'Hệ thống', 'Tiếp nhận hồ sơ ' + id);
    s.list.push({
      id: id, job: o.job, status: 'review', source: o.source, file: o.file, diploma: !!o.diploma, simulated: true,
      fields: f, original: Object.assign({}, f), flags: { dob: 'Không tìm thấy' }, verdict: null,
      log: [{ at: new Date().toISOString(), who: 'Hệ thống', text: 'Nhận CV và ghi nhận đồng ý xử lý dữ liệu (' + o.source + ')' }]
    });
    return id;
  }

  window.Store = {
    KEY: KEY, RECRUIT: RECRUIT, ROLES: ROLES, STATUS: STATUS, JOB_STATUS: JOB_STATUS, DEPTS: DEPTS, FIELDS: FIELDS,
    seed: seed, load: load, save: save, find: find, job: job, account: account, dept: dept, home: home, roleText: roleText, audit: audit,
    score: score, keywords: keywords, hired: hired, accepting: accepting, late: late,
    canView: canView, canViewJob: canViewJob, duplicate: duplicate, todo: todo, tasks: tasks, approvals: approvals, addCandidate: addCandidate
  };
})(window);
