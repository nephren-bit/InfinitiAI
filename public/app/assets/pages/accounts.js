/* Màn Tài khoản và nhật ký của Admin */
(function ($) {
  'use strict';

  var esc = UI.esc, button = UI.button, tab = 'users', target = null, s, app;

  function roleFields(prefix) {
    return '<div class="form-group"><label for="' + prefix + 'Role">Quyền *</label><select class="custom-select" id="' + prefix + 'Role">' +
        Object.keys(Store.ROLES).map(function (r) { return '<option value="' + r + '">' + Store.ROLES[r].label + '</option>'; }).join('') + '</select></div>' +
      '<div class="form-group"><label for="' + prefix + 'Dept">Phòng ban (chỉ dùng cho Trưởng phòng)</label><select class="custom-select" id="' + prefix + 'Dept">' +
        Store.DEPTS.map(function (d) { return '<option>' + esc(d) + '</option>'; }).join('') + '</select></div>';
  }

  function users() {
    return UI.table(['Người dùng', 'Quyền', 'Trạng thái', ''], s.accounts.map(function (u) {
      var acts = [];
      if (u.role) {
        acts.push(['reset', 'Gửi link đặt lại mật khẩu']);
        if (!u.pending) acts.push(['role', 'Đổi quyền']);
        // Không cho tự khóa Admin hoặc khóa người duyệt duy nhất.
        if (u.role !== 'admin' && u.role !== 'gd') acts.push(['lock', u.active ? 'Khóa' : 'Mở khóa']);
      }
      var state = u.active ? '<span class="badge badge-success">Hoạt động</span>'
        : u.role ? '<span class="badge badge-danger">Đã khóa</span>'
        : u.pending ? '<span class="badge badge-secondary">Chưa kích hoạt</span>'
        : '<span class="badge badge-danger">Bị từ chối</span>';
      return [
        '<b class="text-gray-800">' + esc(u.name) + '</b><div class="small text-break">' + esc(u.email) + '</div>' + (u.code ? '<div class="small">' + esc(u.code) + '</div>' : ''),
        (u.role ? esc(Store.roleText(u.role, u.dept)) : '—') +
          (u.pending ? '<div class="small text-warning">Chờ Giám đốc duyệt: ' + esc(Store.roleText(u.pending.role, u.pending.dept)) + '</div>' : ''),
        state,
        acts.map(function (a) {
          return '<button class="btn btn-sm btn-outline-primary m-1" data-user="' + u.id + '" data-do="' + a[0] + '">' + a[1] + '</button>';
        }).join('')];
    }), 'Chưa có tài khoản.');
  }

  function audit() {
    return '<p class="small">Nhật ký không hiển thị tên ứng viên, nội dung hồ sơ hay kết quả duyệt ứng viên.</p>' +
      UI.table(['Thời gian', 'Người thực hiện', 'Thao tác'], s.audit.slice().reverse().map(function (l) {
        return [UI.dateTime(l.at), esc(l.who), esc(l.text)];
      }), 'Chưa có nhật ký.');
  }

  function render(state) {
    s = state;
    if (s.role !== 'admin') {
      $('#main').html(UI.denied('Chỉ Admin kỹ thuật được quản lý tài khoản.', Store.home(s.role)));
      return;
    }
    $('#main').html(UI.head('Tài khoản và nhật ký', button('new', 'Thêm tài khoản', 'primary', 'user-plus')) +
      '<ul class="nav nav-pills mb-3">' + [['users', 'Tài khoản'], ['audit', 'Nhật ký']].map(function (t) {
        return '<li class="nav-item"><a href="#" class="nav-link py-1' + (t[0] === tab ? ' active' : '') + '" data-view="' + t[0] + '">' + t[1] + '</a></li>';
      }).join('') + '</ul>' +
      UI.card(tab === 'users' ? 'Tài khoản' : 'Nhật ký hệ thống', tab === 'users' ? users() : audit()) +
      UI.modal('newModal', 'Thêm tài khoản',
        '<div class="form-group"><label for="newName">Họ tên *</label><input class="form-control" id="newName" maxlength="80"></div>' +
        '<div class="form-group"><label for="newEmail">Email *</label><input class="form-control" id="newEmail" type="email"></div>' +
        '<div class="form-group"><label for="newCode">Mã nhân viên (bắt buộc, trừ Admin)</label><input class="form-control" id="newCode" placeholder="NV-0001"></div>' + roleFields('new') +
        '<div class="alert alert-info small mb-0">Tài khoản chỉ hoạt động sau khi Giám đốc xác nhận quyền.</div>',
        button('create', 'Gửi duyệt', 'primary', 'paper-plane')) +
      UI.modal('roleModal', 'Đổi quyền',
        '<p id="roleWho" class="font-weight-bold"></p>' + roleFields('edit') +
        '<div class="alert alert-info small mb-0">Quyền cũ giữ nguyên đến khi Giám đốc duyệt.</div>',
        button('saveRole', 'Gửi duyệt', 'primary', 'paper-plane')));
  }

  function grant(role, dept) {
    return { role: role, dept: role === 'tp' ? dept : '', at: new Date().toISOString() };
  }

  app = UI.mount('account', render);
  app.refresh();

  $('#main')
    .on('click', '[data-view]', function (e) { e.preventDefault(); tab = $(this).data('view'); app.refresh(); })
    .on('click', '[data-do]', function () {
      var uid = $(this).data('user'), u = Store.account(s, uid);
      switch ($(this).data('do')) {
        case 'reset':
          Backend.resetPassword(u.email).then(function () {
            UI.toast('Đã gửi email đặt lại mật khẩu tới ' + u.email);
          }).catch(function (e) {
            UI.toast('Chưa gửi được email đặt lại mật khẩu: ' + Backend.message(e), 'danger');
          });
          break;
        case 'lock':
          var was = u.active;
          app.commit((was ? 'Đã khóa ' : 'Đã mở khóa ') + u.email, function (now) {
            var x = Store.account(now, uid);
            if (x.active !== was || !x.role || x.role === 'admin' || x.role === 'gd') return false;
            x.active = !was;
          });
          break;
        case 'role':
          target = uid;
          $('#roleWho').text(u.name + ' · ' + u.email);
          $('#editRole').val(u.role);
          if (u.dept) $('#editDept').val(u.dept);
          $('#roleModal').modal('show');
      }
    })
    .on('click', '[data-act]', function () {
      var act = $(this).data('act');
      if (act === 'new') $('#newModal').modal('show');

      if (act === 'create') {
        var name = $('#newName').val().trim(), email = $('#newEmail').val().trim().toLowerCase();
        var wanted = grant($('#newRole').val(), $('#newDept').val());
        var code = $('#newCode').val().trim().toUpperCase();
        if ((code || wanted.role !== 'admin') && !/^NV-\d{4,}$/.test(code)) return UI.toast('Cần mã nhân viên dạng NV-0001.', 'danger');
        if (code && s.accounts.some(function (u) { return u.code === code; })) return UI.toast('Mã nhân viên đã có tài khoản.', 'danger');
        if (code && s.contracts.some(function (k) { return k.fields.code === code && Contracts.plain(k.fields.name) !== Contracts.plain(name); })) return UI.toast('Mã nhân viên đang thuộc về người khác.', 'danger');
        if (!name || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email)) return UI.toast('Cần họ tên và email hợp lệ.', 'danger');
        if (s.accounts.some(function (u) { return u.email === email; })) return UI.toast('Email đã tồn tại.', 'danger');
        UI.closeModal();
        Backend.nextAccountId().then(function (aid) {
          app.commit('Đã đề nghị cấp tài khoản ' + email, function (now) {
            if (now.accounts.some(function (u) { return u.email === email; })) return false;
            now.accounts.push({ id: aid, name: name, email: email, code: code, role: '', dept: '', active: false, pending: wanted });
          });
        }).catch(function (e) { UI.toast(Backend.message(e), 'danger'); });
      }

      if (act === 'saveRole') {
        var change = grant($('#editRole').val(), $('#editDept').val()), old = Store.account(s, target);
        if (change.role !== 'admin' && !old.code) return UI.toast('Tài khoản này chưa có mã nhân viên. Hãy tạo tài khoản mới kèm mã.', 'danger');
        if (change.role === old.role && change.dept === (old.dept || '')) return UI.toast('Quyền chưa thay đổi.', 'danger');
        // Luôn phải còn một Admin và một Giám đốc.
        if ((old.role === 'gd' || old.role === 'admin') && change.role !== old.role &&
            s.accounts.filter(function (u) { return u.role === old.role && u.active && !u.pending; }).length < 2) {
          return UI.toast('Không thể đổi quyền của ' + Store.ROLES[old.role].label + ' duy nhất.', 'danger');
        }
        UI.closeModal();
        app.commit('Đã đề nghị đổi quyền ' + old.email, function (now) {
          var x = Store.account(now, target);
          if (x.pending) return false;
          x.pending = change;
        });
      }
    });
})(jQuery);
