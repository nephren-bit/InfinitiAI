/* Kết nối Supabase: đăng nhập, nạp dữ liệu theo quyền, ghi thay đổi, cấp link xem file.
   Các màn vẫn làm việc với một object trạng thái như prototype; lớp này thay localStorage bằng máy chủ.
   Quyền thật do RLS trên Supabase quyết định: màn nào cũng chỉ nhận được dữ liệu người dùng được xem.
   Ô mật (lương, tài khoản, bảo hiểm) nằm ở bảng records_secret chỉ HR, Giám đốc đọc được; lớp này ghép vào khi nạp
   và tách ra khi ghi, để các màn vẫn thấy một hồ sơ đầy đủ (108B, 109A). */
(function (window) {
  'use strict';

  var cfg = window.HSNV_CONFIG || {};
  var db = window.supabase.createClient(cfg.url, cfg.anonKey);
  var cache = null, me = null, queue = Promise.resolve(), pending = 0, onFail = null;
  var LINK_SECONDS = 300;

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function check(r) { if (r.error) throw r.error; return r.data; }

  // Tách hồ sơ thành phần chung (bảng records) và phần mật (bảng records_secret).
  function split(k) {
    var pub = clone(k), sec = { fields: {}, doc: {} }, any = false;
    ['fields', 'doc'].forEach(function (part) {
      if (!pub[part]) return;
      Contracts.SECRET.forEach(function (key) {
        if (key in pub[part]) {
          if (pub[part][key]) { sec[part][key] = pub[part][key]; any = true; }
          delete pub[part][key];
        }
      });
    });
    return { pub: pub, sec: any ? sec : null };
  }

  function message(e) {
    var m = (e && (e.message || e.error_description)) || String(e);
    if (/xung đột phiên bản/i.test(m)) return m;
    if (/records_unique_no|duplicate key/i.test(m)) return 'Số văn bản đã tồn tại trên hệ thống.';
    if (/row-level security|violates|permission|Bước duyệt|Không có quyền|JWT/i.test(m)) return 'Máy chủ từ chối thao tác: ' + m;
    if (/Failed to fetch|NetworkError/i.test(m)) return 'Mất kết nối tới máy chủ. Thao tác chưa được lưu.';
    return m;
  }

  // Tải theo lô 1.000 dòng để không bị cắt khi dữ liệu vượt giới hạn mặc định của PostgREST.
  function fetchAll(table, cols, orderCol) {
    var page = 1000, out = [];
    function next(from) {
      var q = db.from(table).select(cols);
      if (orderCol) q = q.order(orderCol);
      return q.range(from, from + page - 1).then(check).then(function (rows) {
        out = out.concat(rows || []);
        return rows && rows.length === page ? next(from + page) : out;
      });
    }
    return next(0);
  }

  // Đọc toàn bộ dữ liệu người dùng được xem.
  function load() {
    // Nhân viên (nv) không đọc bảng hồ sơ; trang cá nhân lấy dữ liệu qua myProfile().
    var admin = me.role === 'admin', nv = me.role === 'nv', secret = me.role === 'hr' || me.role === 'gd';
    return Promise.all([
      admin || nv ? Promise.resolve([]) : fetchAll('records_v', 'id, data', 'id'),
      db.from('accounts').select('*').order('id').then(check),
      admin ? db.from('audit').select('at, who, email, text').order('id', { ascending: false }).limit(300).then(check) : Promise.resolve([]),
      admin ? Promise.resolve([]) : db.from('skills').select('*').order('name').then(check),
      secret ? fetchAll('records_secret', 'id, data', 'id') : Promise.resolve([]),
      admin || nv ? Promise.resolve([]) : db.from('settings').select('key, value').then(check),
      // 190A: HR thấy giấy tờ nhân viên gửi cập nhật.
      me.role === 'hr' ? db.from('submissions').select('*').order('id', { ascending: false }).limit(500).then(check) : Promise.resolve([]),
      // 207A–210A: thông tin nhân viên tự sửa; máy chủ chỉ trả dòng người này được xem.
      admin || nv ? Promise.resolve([]) : db.from('contact_edits').select('id, code, data, old, created_at').order('id').then(check)
    ]).then(function (r) {
      var settings = {};
      r[5].forEach(function (x) { settings[x.key] = x.value; });
      var sec = {};
      r[4].forEach(function (x) { sec[x.id] = x.data || {}; });
      var contracts = r[0].map(function (x) {
        var k = x.data, m = sec[x.id];
        if (m) { $.extend(k.fields, m.fields || {}); if (k.doc) $.extend(k.doc, m.doc || {}); }
        return k;
      });
      var max = contracts.reduce(function (n, k) { return Math.max(n, Number(k.id.replace(/\D/g, '')) || 0); }, 0);
      cache = {
        role: me.role, dept: me.role === 'tp' ? me.dept : '', me: me,
        contracts: contracts, nextContract: max + 1,
        accounts: r[1].map(function (u) { return { id: u.id, code: u.code || '', name: u.name, email: u.email, role: u.role || '', dept: u.dept || '', active: u.active, pending: u.pending || undefined }; }),
        audit: r[2].reverse().map(function (l) { return { at: l.at, who: l.who + (l.email ? ' (' + l.email + ')' : ''), text: l.text }; }),
        skills: r[3],
        settings: settings,
        submissions: r[6],
        selfEdits: r[7], seenEdits: seenEdits(),
        list: [], jobs: [], next: 1, nextJob: 1
      };
      cache.accounts.forEach(function (u) { if (!u.pending) delete u.pending; });
    });
  }

  function accountRow(u) {
    return { id: u.id, code: u.code || null, name: u.name, email: u.email, role: u.role || null, dept: u.dept || '', active: !!u.active, pending: u.pending || null };
  }

  function syncRev(id, row) {
    if (!row || !row.data || !cache) return;
    var rev = row.data._rev;
    if (typeof rev !== 'number') return;
    cache.contracts.forEach(function (item) {
      if (item.id === id) item._rev = rev;
    });
  }

  // So trạng thái mới với bản đã nạp, chỉ ghi phần thay đổi. Ghi tuần tự để giữ thứ tự thao tác.
  function changes(old, now) {
    var jobs = [];
    var oldK = {}; old.contracts.forEach(function (k) { oldK[k.id] = k; });
    now.contracts.forEach(function (k) {
      var o = oldK[k.id], a = split(k), b = o ? split(o) : { pub: null, sec: null };
      // Phần mật chỉ HR ghi, và phải ghi trước khi hồ sơ chuyển sang lưu kho (máy chủ khóa hồ sơ đã lưu kho).
      var secJob = me.role === 'hr' && !same(a.sec, b.sec) ? function () {
        return db.from('records_secret').upsert({ id: k.id, data: a.sec || { fields: {}, doc: {} } }).then(check);
      } : null;
      if (!o) {
        jobs.push(function () {
          return db.from('records').insert({ id: k.id, data: a.pub }).select('id, data').then(check).then(function (d) {
            if (d && d[0]) syncRev(k.id, d[0]);
          });
        });
        if (secJob) jobs.push(secJob);
      } else {
        if (secJob) jobs.push(secJob);
        if (!same(a.pub, b.pub)) jobs.push(function () {
          var payload = clone(a.pub);
          payload._expectedRev = typeof o._rev === 'number' ? o._rev : 0;
          return db.from('records').update({ data: payload }).eq('id', k.id).select('id, data').then(check).then(function (d) {
            if (!d.length) throw new Error('Không có quyền sửa hồ sơ ' + k.id);
            syncRev(k.id, d[0]);
          });
        });
      }
    });
    var oldU = {}; old.accounts.forEach(function (u) { oldU[u.id] = u; });
    now.accounts.forEach(function (u) {
      var o = oldU[u.id];
      if (!o) jobs.push(function () { return db.from('accounts').insert(accountRow(u)).then(check); });
      else if (!same(accountRow(o), accountRow(u))) {
        jobs.push(function () { return db.from('accounts').update(accountRow(u)).eq('id', u.id).select('id').then(check).then(function (d) { if (!d.length) throw new Error('Không có quyền sửa tài khoản ' + u.email); }); });
      }
    });
    var known = {}; (old.skills || []).forEach(function (x) { known[x.name] = true; });
    (now.skills || []).forEach(function (x) {
      if (!known[x.name]) jobs.push(function () { return db.from('skills').insert({ name: x.name, grp: x.grp || 'Khác', synonyms: x.synonyms || [], is_new: true }).then(check); });
    });
    // Cài đặt (thời hạn lưu trữ, 119A): chỉ HR ghi.
    Object.keys(now.settings || {}).forEach(function (key) {
      if (me.role === 'hr' && !same((old.settings || {})[key], now.settings[key])) {
        jobs.push(function () { return db.from('settings').upsert({ key: key, value: now.settings[key] }).then(check); });
      }
    });
    now.audit.slice(old.audit.length).forEach(function (l) {
      jobs.push(function () { return db.from('audit').insert({ who: l.who, text: l.text }).then(check); });
    });
    return jobs;
  }

  function save(s) {
    var jobs = changes(cache, s);
    cache = clone(s);
    jobs.forEach(function (job) {
      pending++;
      queue = queue.then(job).catch(function (e) {
        // Máy chủ từ chối: nạp lại dữ liệu thật rồi báo cho người dùng.
        return load().then(function () { if (onFail) onFail(message(e)); }, function () { if (onFail) onFail(message(e)); });
      }).then(function () { pending--; });
    });
    return true;
  }

  function flush() { return queue.then(function () { return pending === 0; }); }

  function audit(text) {
    return db.from('audit').insert({ who: me ? Store.roleText(me.role, me.dept) + ' · ' + me.name : '', text: text }).then(function () {});
  }

  // Link xem file có hạn 5 phút; mỗi lần cấp link được ghi nhật ký (88A). Bản gốc không bao giờ cấp link.
  // Bản sao CCCD (kho ban-cccd) và phiếu thông tin (kho ban-phieu): máy chủ chỉ cấp link cho HR và Giám đốc (101B, 109A).
  var links = {};
  function fileUrl(k, copy) {
    var c = Contracts.copyOf(k.fields.type), bucket = c.bucket;
    var p = k.files && k.files[copy];
    if (!p) return Promise.reject(new Error('Hồ sơ chưa có file.'));
    var key = bucket + '/' + p, hit = links[key];
    if (hit && hit.until > Date.now()) return Promise.resolve(hit.url);
    return db.storage.from(bucket).createSignedUrl(p, LINK_SECONDS).then(function (r) {
      if (r.error) throw r.error;
      links[key] = { url: r.data.signedUrl, until: Date.now() + (LINK_SECONDS - 30) * 1000 };
      audit('Xem ' + c.name + ' ' + k.id);
      return r.data.signedUrl;
    });
  }

  // Tải ảnh từ link xem rồi đóng chữ chìm tên người tải (89B). Trả về Blob JPEG.
  function stamp(url) {
    return new Promise(function (res, rej) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () { res(img); };
      img.onerror = function () { rej(new Error('Không tải được ảnh.')); };
      img.src = url;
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
      return new Promise(function (res) { c.toBlob(res, 'image/jpeg', 0.9); });
    });
  }

  // Tải một Blob về máy với tên file cho trước.
  function saveBlob(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  // Nạp thư viện ngoài khi cần (xuất Excel, nén zip), hỗ trợ SRI integrity.
  var libs = {};
  function lib(src, integrity) {
    if (!libs[src]) {
      libs[src] = new Promise(function (res, rej) {
        var el = document.createElement('script');
        el.src = src;
        if (integrity) { el.integrity = integrity; el.crossOrigin = 'anonymous'; }
        el.onload = res;
        el.onerror = function () { delete libs[src]; rej(new Error('Không tải được thư viện. Kiểm tra kết nối mạng.')); };
        document.head.appendChild(el);
      });
    }
    return libs[src];
  }

  function upload(bucket, path, blob, type) {
    return db.storage.from(bucket).upload(path, blob, { contentType: type, upsert: false }).then(function (r) { if (r.error) throw r.error; return path; });
  }

  function removeFile(bucket, path) {
    return db.storage.from(bucket).remove([path]).then(function (r) { if (r.error) throw r.error; });
  }

  // 159B: máy chủ cấp mã nhân viên, mã hồ sơ và mã tài khoản mới.
  function nextCode() { return db.rpc('next_employee_code').then(check); }
  function nextRecordId() { return db.rpc('next_record_id').then(check); }
  function nextAccountId() { return db.rpc('next_account_id').then(check); }

  function fetchRecordsPage(opts) {
    var o = opts || {};
    return db.rpc('records_page', {
      p_status: o.status || null,
      p_dept: o.dept || null,
      p_type: o.type || null,
      p_search: o.search || null,
      p_limit: o.limit || 50,
      p_offset: o.offset || 0
    }).then(check);
  }

  function dashboardSummary() { return db.rpc('dashboard_summary').then(check); }
  function mergeSkills(source, target) {
    return db.rpc('merge_skills', { p_source: source, p_target: target }).then(check).then(function (cnt) {
      return load().then(function () { return cnt; });
    });
  }
  function requestDisposal(id, reason) {
    return db.rpc('request_disposal', { p_id: id, p_reason: reason }).then(check).then(load);
  }
  function decideDisposal(id, approve, note) {
    return db.rpc('decide_disposal', { p_id: id, p_approve: !!approve, p_note: note || '' }).then(check).then(load);
  }
  // 168B: xóa file vật lý của hồ sơ đã duyệt tiêu hủy qua Edge Function dispose-record (chỉ HR, Giám đốc).
  function purgeRecord(id) {
    return db.functions.invoke('dispose-record', { body: { recordId: id } }).then(function (r) {
      if (!r.error) return r.data;
      // Lấy lý do máy chủ trả về thay cho câu báo lỗi chung của thư viện.
      var res = r.error.context;
      return (res && res.json ? res.json().catch(function () { return {}; }) : Promise.resolve({})).then(function (b) {
        throw new Error(b.error || r.error.message);
      });
    }).then(function (data) { return load().then(function () { return data; }); });
  }
  /* ---------- Trang nhân viên (179A–195A) ---------- */

  // HR mời nhân viên đã có hồ sơ lưu kho; máy chủ tạo tài khoản vai trò nv.
  function inviteEmployee(code, email) {
    return db.rpc('invite_employee', { p_code: code, p_email: email }).then(check).then(function (id) { return load().then(function () { return id; }); });
  }
  // Hồ sơ của chính nhân viên (đã lọc ở máy chủ: không có góp ý nội bộ, nhật ký, đường dẫn file).
  function myProfile() {
    return Promise.all([
      db.rpc('my_profile').then(check),
      db.from('contact_edits').select('id, code, data, old, created_at').order('id').then(check)
    ]).then(function (r) { r[0].selfEdits = r[1]; return r[0]; });
  }

  // 207A: nhân viên tự sửa thông tin liên hệ. old: giá trị đang thấy, để máy chủ ghi nhật ký ô nào đổi.
  function saveSelfEdit(code, data, old) {
    return db.from('contact_edits').insert({ code: code, data: data, old: old }).then(check);
  }

  // 208A: HR đã mở hồ sơ cá nhân thì thôi báo các lần tự sửa của người đó. Chỉ lưu trong trình duyệt.
  var SEEN_EDITS = 'hsnv-hr-seen-edits';
  function seenEdits() { try { return JSON.parse(localStorage.getItem(SEEN_EDITS)) || []; } catch (_e) { return []; } }
  function markEditsSeen(ids) {
    var all = seenEdits();
    ids.forEach(function (id) { if (all.indexOf(id) < 0) all.push(id); });
    try { localStorage.setItem(SEEN_EDITS, JSON.stringify(all.slice(-500))); } catch (_e) { /* bộ nhớ bị chặn */ }
    if (cache) cache.seenEdits = all;
  }
  // Nhân viên gửi giấy tờ cập nhật: file vào kho chờ xử lý, mỗi file một dòng chờ HR rà soát.
  function submitFiles(code, type, files) {
    var batch = new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 8);
    return files.reduce(function (chain, f, i) {
      return chain.then(function () {
        var ext = (f.name.match(/\.(pdf|jpe?g|png)$/i) || ['', 'pdf'])[1].toLowerCase();
        var path = code + '/' + batch + '/' + (i + 1) + '.' + ext;
        return upload('ban-cho', path, f, f.type || 'application/octet-stream').then(function () {
          return db.from('submissions').insert({ code: code, type: type, file_name: f.name, path: path, size: f.size, batch: batch }).then(check);
        });
      });
    }, Promise.resolve()).then(function () { return audit('Nhân viên gửi ' + files.length + ' file cập nhật'); });
  }
  // HR mở file nhân viên gửi (link 5 phút, ghi nhật ký) và cập nhật trạng thái.
  function submissionFile(sub) {
    return db.storage.from('ban-cho').createSignedUrl(sub.path, LINK_SECONDS).then(function (r) {
      if (r.error) throw r.error;
      audit('Mở file nhân viên gửi #' + sub.id);
      return window.fetch(r.data.signedUrl);
    }).then(function (res) {
      if (!res.ok) throw new Error('Không tải được file ' + sub.file_name);
      return res.blob();
    }).then(function (blob) { return new window.File([blob], sub.file_name, { type: blob.type || 'application/octet-stream' }); });
  }
  function updateSubmission(id, patch) {
    return db.from('submissions').update(patch).eq('id', id).select('id').then(check).then(function (d) {
      if (!d.length) throw new Error('Không cập nhật được giấy tờ nhân viên gửi #' + id);
      return load();
    });
  }

  function resetPassword(email) {
    return db.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/app/dang-nhap.html' }).then(function (r) {
      if (r.error) throw r.error;
      return audit('Gửi email đặt lại mật khẩu tới ' + email);
    });
  }

  function account(email) {
    return db.from('accounts').select('*').ilike('email', email).maybeSingle().then(check);
  }

  function login(email, password) {
    return db.auth.signInWithPassword({ email: email, password: password }).then(function (r) {
      if (r.error) throw new Error(/Invalid login/i.test(r.error.message) ? 'Sai email hoặc mật khẩu.' : r.error.message);
      return account(email);
    }).then(function (u) {
      if (!u || !u.active || !u.role) {
        return db.auth.signOut().then(function () { throw new Error('Tài khoản chưa được Giám đốc kích hoạt hoặc đã bị khóa.'); });
      }
      me = u;
      return audit('Đăng nhập').then(function () { return u; });
    });
  }

  // Tạo mật khẩu lần đầu cho email Admin đã đề nghị và Giám đốc đã duyệt.
  function activate(email, password) {
    return db.auth.signUp({ email: email, password: password }).then(function (r) {
      if (r.error) throw new Error(/registered|exists/i.test(r.error.message) ? 'Email này đã có mật khẩu. Hãy đăng nhập.' : r.error.message);
      if (!r.data.session) return null;
      return login(email, password);
    });
  }

  function logout() {
    return (me ? audit('Đăng xuất') : Promise.resolve()).then(function () { return db.auth.signOut(); })
      .then(function () { location.href = 'dang-nhap.html'; });
  }

  function loadScripts(list) {
    return list.reduce(function (p, src) {
      return p.then(function () {
        return new Promise(function (res, rej) {
          var el = document.createElement('script');
          el.src = src; el.onload = res; el.onerror = function () { rej(new Error('Không tải được ' + src)); };
          document.body.appendChild(el);
        });
      });
    }, Promise.resolve());
  }

  function fatal(text) {
    document.body.innerHTML = '<main class="container py-5"><div class="card shadow border-left-danger"><div class="card-body">' +
      '<h1 class="h5 text-gray-800">Không mở được trang</h1><p>' + String(text).replace(/</g, '&lt;') + '</p>' +
      '<a class="btn btn-primary btn-sm" href="dang-nhap.html">Về trang đăng nhập</a></div></div></main>';
  }

  // Mỗi trang nghiệp vụ gọi boot với danh sách script của trang, chạy sau khi đã đăng nhập và nạp dữ liệu.
  function boot(scripts) {
    document.body.innerHTML = '<div class="text-center py-5 text-gray-600">Đang tải dữ liệu…</div>';
    return db.auth.getSession().then(function (r) {
      var session = r.data.session;
      if (!session) { location.replace('dang-nhap.html'); return null; }
      return account(session.user.email).then(function (u) {
        if (!u || !u.active || !u.role) return db.auth.signOut().then(function () { location.replace('dang-nhap.html?locked=1'); return null; });
        me = u;
        return load().then(function () { return loadScripts(scripts); });
      });
    }).catch(function (e) { fatal(message(e)); });
  }

  // Thay phần lưu trữ của prototype.
  Store.load = function () { return clone(cache); };
  Store.save = save;
  Store.seed = function () { return clone(cache); };

  window.Backend = {
    db: db, boot: boot, login: login, activate: activate, logout: logout, flush: flush, reload: load,
    fileUrl: fileUrl, upload: upload, removeFile: removeFile, nextCode: nextCode, nextRecordId: nextRecordId, nextAccountId: nextAccountId,
    fetchRecordsPage: fetchRecordsPage, dashboardSummary: dashboardSummary, mergeSkills: mergeSkills,
    requestDisposal: requestDisposal, decideDisposal: decideDisposal, purgeRecord: purgeRecord, resetPassword: resetPassword,
    inviteEmployee: inviteEmployee, myProfile: myProfile, saveSelfEdit: saveSelfEdit, markEditsSeen: markEditsSeen, submitFiles: submitFiles, submissionFile: submissionFile, updateSubmission: updateSubmission,
    audit: audit, message: message, stamp: stamp, saveFile: saveBlob, lib: lib,
    me: function () { return me; },
    onFail: function (fn) { onFail = fn; }
  };
})(window);
