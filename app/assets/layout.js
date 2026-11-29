/* Khung SB Admin 2 dùng chung: sidebar, topbar, tài khoản đăng nhập, tiện ích hiển thị. */
(function (window, $) {
  'use strict';

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function icon(name, cls) { return '<i class="fas fa-' + name + ' ' + (cls || '') + '" aria-hidden="true"></i>'; }

  function button(act, text, color, ic, extra) {
    return '<button type="button" class="btn btn-' + color + ' btn-icon-split btn-sm ml-2 my-1" data-act="' + act + '" ' + (extra || '') + '>' +
      '<span class="icon text-white-50">' + icon(ic) + '</span><span class="text">' + text + '</span></button>';
  }

  function badge(status) {
    var st = Store.STATUS[status];
    return '<span class="badge badge-' + st[1] + ' px-2 py-1">' + st[0] + '</span>';
  }

  function card(title, body, cls) {
    return '<div class="card shadow mb-4 ' + (cls || '') + '"><div class="card-header py-3">' +
      '<h6 class="m-0 font-weight-bold text-primary">' + title + '</h6></div><div class="card-body">' + body + '</div></div>';
  }

  function denied(text, link) {
    return '<div class="card shadow border-left-warning mb-4"><div class="card-body text-center py-5">' +
      icon('lock', 'fa-3x text-gray-300 mb-3') + '<h2 class="h5 text-gray-800">Không có quyền xem</h2>' +
      '<p class="mb-0">' + text + '</p>' + (link ? '<a class="btn btn-sm btn-primary mt-3" href="' + link + '">Về trang của bạn</a>' : '') + '</div></div>';
  }

  function head(title, right) {
    return '<div class="d-sm-flex align-items-center justify-content-between mb-4"><h1 class="h3 mb-2 mb-sm-0 text-gray-800 text-break">' + title + '</h1>' + (right || '') + '</div>';
  }

  function tile(label, value, link, color, ic) {
    return '<div class="col-xl-3 col-md-6 mb-4"><a class="card border-left-' + color + ' shadow h-100 py-2 text-decoration-none" href="' + link + '" data-tile>' +
      '<div class="card-body"><div class="row no-gutters align-items-center"><div class="col mr-2">' +
      '<div class="text-xs font-weight-bold text-' + color + ' text-uppercase mb-1">' + label + '</div>' +
      '<div class="h5 mb-0 font-weight-bold text-gray-800">' + value + '</div></div>' +
      '<div class="col-auto">' + icon(ic, 'fa-2x text-gray-300') + '</div></div></div></a></div>';
  }

  // Trên điện thoại mỗi dòng thành một khối, không phải vuốt ngang. Nội dung ô là HTML đã escape.
  function table(heads, rows, empty) {
    return '<div class="table-responsive"><table class="table table-bordered table-stack mb-0"><thead><tr>' +
      heads.map(function (h) { return '<th>' + (h || '<span class="sr-only">Thao tác</span>') + '</th>'; }).join('') + '</tr></thead><tbody>' +
      (rows.map(function (r) {
        return '<tr>' + r.map(function (v, i) { return '<td data-label="' + heads[i] + '"><div>' + v + '</div></td>'; }).join('') + '</tr>';
      }).join('') || '<tr><td colspan="' + heads.length + '" class="text-center py-4"><div>' + empty + '</div></td></tr>') + '</tbody></table></div>';
  }

  function modal(id, title, body, footer) {
    return '<div class="modal fade" id="' + id + '" tabindex="-1" role="dialog" aria-labelledby="' + id + 'Title" aria-hidden="true">' +
      '<div class="modal-dialog modal-dialog-centered" role="document"><div class="modal-content">' +
      '<div class="modal-header"><h5 class="modal-title" id="' + id + 'Title">' + title + '</h5><button type="button" class="close" data-dismiss="modal" aria-label="Đóng">&times;</button></div>' +
      '<div class="modal-body">' + body + '</div><div class="modal-footer"><button type="button" class="btn btn-secondary btn-sm" data-dismiss="modal">Hủy</button>' + footer + '</div></div></div></div>';
  }

  // render() thay toàn bộ #main nên phải tự gỡ lớp nền của modal.
  function closeModal() {
    $('.modal.show').modal('hide');
    $('.modal-backdrop').remove();
    $('body').removeClass('modal-open').css('padding-right', '');
  }

  function contractBadge(status) {
    var st = Contracts.STATUS[status];
    return '<span class="badge badge-' + st[1] + ' px-2 py-1">' + st[0] + '</span>';
  }

  function validFile(f) { return !!f && f.size > 0 && f.size <= 10485760 && /\.(pdf|jpe?g|png)$/i.test(f.name); }

  function jobBadge(s, j) {
    var st = Store.JOB_STATUS[j.status];
    return '<span class="badge badge-' + st[1] + ' px-2 py-1">' + st[0] + '</span>' +
      (j.status === 'open' && !Store.accepting(s, j) ? ' <span class="badge badge-light border">Ngừng nhận CV</span>' : '') +
      (j.proposed ? ' <span class="badge badge-warning">Chờ duyệt tiêu chí</span>' : '');
  }

  function jobInfo(s, j) {
    return '<dl class="row">' + [
      ['Vị trí', j.title], ['Phòng', j.dept], ['Số lượng', j.need], ['Đã tuyển', Store.hired(s, j)],
      ['Hạn nộp CV', j.deadline && date(j.deadline)], ['Cần người trước', j.needBy && date(j.needBy)],
      ['Lý do tuyển', j.reason], ['Mô tả', j.desc]
    ].map(function (r) {
      return '<dt class="col-sm-5 small font-weight-bold">' + r[0] + '</dt><dd class="col-sm-7 text-break">' + (esc(r[1]) || '—') + '</dd>';
    }).join('') + '</dl>';
  }

  function criteria(list) {
    return '<div class="table-responsive mb-3"><table class="table table-sm table-bordered mb-0"><thead><tr><th>Tiêu chí</th><th>Trọng số</th></tr></thead><tbody>' +
      list.map(function (k) {
        return '<tr><td class="text-break">' + esc(k.name) + (k.must ? ' <span class="badge badge-light border">Bắt buộc</span>' : '') + '</td><td>' + (Number(k.weight) || 0) + '%</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function inputDate(v) {
    if (!v) return '';
    var d = new Date(v);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function isToday(v) { return !!v && new Date(v).toDateString() === new Date().toDateString(); }

  function date(v) { return new Date(v).toLocaleDateString('vi-VN'); }
  function dateTime(v) { return new Date(v).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }

  function toast(text, color) {
    $('#notice').remove();
    var el = $('<div id="notice" class="app-notice alert shadow" role="status"></div>')
      .addClass('alert-' + (color || 'success')).text(text).appendTo('body');
    setTimeout(function () { el.remove(); }, 4000);
  }

  // Bản xem CV giả lập. Không hiển thị nội dung file thật người dùng chọn.
  function paper(c, doc) {
    var f = c.original;
    function mark(key) { return '<span data-src="' + key + '">' + (esc(f[key]) || '—') + '</span>'; }
    if (doc === 'degree') {
      return '<div class="paper text-center"><p class="small">BẢN SCAN MINH HỌA</p><h3 class="h4 my-5">BẰNG TỐT NGHIỆP</h3><p>' +
        esc(f.name) + '</p><p>' + esc(f.edu) + '</p></div>';
    }
    if (doc === 'cccd') {
      return '<div class="paper text-center">' + icon('id-card', 'fa-4x text-gray-300 my-4') +
        '<p>' + (esc(c.cccd) || 'Chưa thu CCCD') + '</p><p class="small">Chỉ lưu ảnh, không gửi qua AI.</p></div>';
    }
    if (c.unreadable) {
      return '<div class="paper"><div class="paper-blur" aria-hidden="true"><h3>Hồ sơ ứng viên</h3>' +
        new Array(9).join('<p>Nội dung bản chụp bị mờ không đọc được</p>') + '</div>' +
        '<p class="text-danger font-weight-bold">Ảnh quá mờ, AI không đọc được.</p></div>';
    }
    return '<div class="paper">' +
      (c.simulated ? '<p class="small text-danger">Nội dung mô phỏng, không đọc từ file đã tải.</p>' : '') +
      '<h3 class="h4 font-weight-bold">' + mark('name') + '</h3><p>' + mark('phone') + ' · ' + mark('email') + '<br>' + mark('dob') + '</p>' +
      '<h4>Học vấn</h4><p>' + mark('edu') + '</p><h4>Kinh nghiệm</h4><p>' + mark('exp') + '</p>' +
      '<h4>Kỹ năng</h4><p>' + mark('skills') + '</p></div>';
  }

  function mount(active, render) {
    var s = Store.load();
    // Phần tuyển dụng đang ẩn (56B, 59A): vẫn giữ code, bật lại bằng Store.RECRUIT.
    var RECRUIT = ['request', 'digitize', 'detail', 'calendar'];
    if (RECRUIT.indexOf(active) >= 0 && !Store.RECRUIT) {
      location.replace('tong-quan.html');
      return { refresh: function () {}, update: function () { return false; }, commit: function () { return false; } };
    }
    var menu = [
      ['overview', 'Tổng quan', 'tachometer-alt', ['hr', 'tp', 'gd'], 'tong-quan.html'],
      ['request', 'Yêu cầu tuyển', 'bullhorn', ['hr', 'tp', 'gd'], 'yeu-cau-tuyen.html'],
      ['digitize', 'Số hóa hồ sơ', 'file-import', ['hr'], 'so-hoa.html'],
      ['detail', 'Hồ sơ ứng viên', 'address-card', ['hr', 'tp', 'gd'], 'danh-sach.html'],
      ['calendar', 'Lịch phỏng vấn', 'calendar-alt', ['hr', 'tp', 'gd'], 'lich-phong-van.html'],
      ['contract', 'Hồ sơ nhân viên', 'file-alt', ['hr', 'tp', 'gd'], 'hop-dong.html'],
      ['archive', 'Kho hồ sơ', 'folder-open', ['hr', 'tp', 'gd'], 'kho-hop-dong.html'],
      ['skills', 'Kỹ năng', 'lightbulb', ['hr', 'tp', 'gd'], 'ky-nang.html'],
      ['approve', 'Chờ duyệt', 'check-double', ['gd'], 'cho-duyet.html'],
      ['account', 'Tài khoản và nhật ký', 'users-cog', ['admin'], 'tai-khoan.html']
    ];

    function sidebar() {
      $('#sideItems').html(menu.filter(function (m) { return m[3].indexOf(s.role) >= 0 && (Store.RECRUIT || RECRUIT.indexOf(m[0]) < 0); }).map(function (m) {
        return '<li class="nav-item' + (m[0] === active ? ' active' : '') + '"><a class="nav-link" href="' + m[4] + '">' + icon(m[2], 'fa-fw') + ' <span>' + m[1] + '</span></a></li>';
      }).join(''));
      $('.sidebar-brand').attr('href', Store.home(s.role));
      $('.sidebar-heading').text(s.role === 'admin' ? 'Hệ thống' : 'Nghiệp vụ');
    }

    function topbar() {
      var tasks = Store.tasks(s);
      $('#taskCount').text(tasks.length || '');
      $('#taskList').html('<h6 class="dropdown-header">Việc cần làm</h6>' + (tasks.slice(0, 6).map(function (t) {
        return '<a class="dropdown-item py-2" href="' + t.url + '"><div class="small text-gray-500">' + esc(t.kind) + '</div>' + esc(t.text) + '</a>';
      }).join('') || '<span class="dropdown-item small">Không có việc chờ xử lý</span>') +
        (tasks.length > 6 ? '<a class="dropdown-item text-center small text-gray-500" href="tong-quan.html">Xem cả ' + tasks.length + ' việc</a>' : ''));
      var me = s.me || {};
      $('#roleName').text((me.name ? me.name + ' · ' : '') + Store.roleText(s.role, s.dept));
      $('#meEmail').text(me.email || '');
      $('#roleImg').attr('src', '../img/' + Store.ROLES[s.role].img);
    }

    $('body').attr('id', 'page-top').html(
      '<div id="wrapper"><ul class="navbar-nav bg-gradient-primary sidebar sidebar-dark accordion" id="accordionSidebar">' +
        '<li><a class="sidebar-brand d-flex align-items-center justify-content-center" href="ho-so-chi-tiet.html">' +
          '<div class="sidebar-brand-icon rotate-n-15">' + icon('id-badge') + '</div><div class="sidebar-brand-text mx-3">Hồ sơ nhân viên</div></a>' +
          '<hr class="sidebar-divider"><div class="sidebar-heading">Lưu trữ</div></li>' +
        '<li><ul id="sideItems" class="navbar-nav"></ul><hr class="sidebar-divider d-none d-md-block">' +
          '<div class="text-center d-none d-md-inline-block w-100"><button class="rounded-circle border-0" id="sidebarToggle" aria-label="Thu gọn menu"></button></div></li>' +
      '</ul><div id="content-wrapper" class="d-flex flex-column"><div id="content">' +
        '<nav class="navbar navbar-expand navbar-light bg-white topbar mb-4 static-top shadow">' +
          '<button id="sidebarToggleTop" class="btn btn-link d-md-none rounded-circle mr-2" aria-label="Mở menu">' + icon('bars') + '</button>' +
          '<span class="badge badge-light border text-gray-600 d-none d-sm-inline">Bản thử nghiệm · dữ liệu giả</span>' +
          '<ul class="navbar-nav ml-auto"><li class="nav-item dropdown no-arrow mx-1">' +
            '<a class="nav-link dropdown-toggle" href="#" id="alertsDropdown" data-toggle="dropdown" aria-label="Việc cần làm">' + icon('bell', 'fa-fw') +
            '<span class="badge badge-danger badge-counter" id="taskCount"></span></a>' +
            '<div class="dropdown-list dropdown-menu dropdown-menu-right shadow animated--grow-in" id="taskList"></div></li>' +
            '<li class="topbar-divider d-none d-sm-block"></li><li class="nav-item dropdown no-arrow">' +
            '<a class="nav-link dropdown-toggle" href="#" id="userDropdown" data-toggle="dropdown">' +
              '<span class="mr-2 text-gray-600 small" id="roleName"></span><img id="roleImg" class="img-profile rounded-circle" alt=""></a>' +
            '<div class="dropdown-menu dropdown-menu-right shadow animated--grow-in"><h6 class="dropdown-header">Đang đăng nhập</h6>' +
              '<span class="dropdown-item-text small text-break" id="meEmail"></span><div class="dropdown-divider"></div>' +
              '<button class="dropdown-item" id="logout">' + icon('sign-out-alt', 'fa-sm fa-fw mr-2 text-gray-400') + 'Đăng xuất</button></div></li></ul></nav>' +
        '<main class="container-fluid" id="main"></main></div>' +
        '<footer class="sticky-footer bg-white"><div class="container my-auto"><div class="copyright text-center my-auto">' +
          '<span>Hệ Thống Quản Lý &amp; Số Hóa Hồ Sơ Nhân Viên</span></div></div></footer></div></div>' +
      '<a class="scroll-to-top rounded" href="#page-top" aria-label="Lên đầu trang">' + icon('angle-up') + '</a>');

    if (window.innerWidth < 768) { $('body').addClass('sidebar-toggled'); $('.sidebar').addClass('toggled'); }

    function who(now) { return Store.roleText(now.role, now.dept) + (now.me ? ' · ' + now.me.name : ''); }

    function refresh() {
      s = Store.load();
      sidebar();
      topbar();
      render(s);
    }

    $('#logout').on('click', function () { Backend.logout(); });
    // Máy chủ từ chối một thao tác: dữ liệu đã được nạp lại, vẽ lại màn và báo lý do.
    Backend.onFail(function (text) { refresh(); toast(text, 'danger'); });

    // Luôn đọc dữ liệu mới nhất trước khi ghi, vì có thể đang mở nhiều tab.
    function update(id, expected, text, change) {
      var now = Store.load();
      var c = Store.find(now, id);
      if (!c || c.del || now.role !== s.role || Store.dept(now) !== Store.dept(s) || c.status !== expected) {
        refresh();
        toast('Hồ sơ hoặc vai trò đã thay đổi ở tab khác. Vui lòng thử lại.', 'warning');
        return false;
      }
      change(c, now);
      // Nhật ký cho Admin chỉ ghi mã hồ sơ, không ghi nội dung.
      if (text) Store.audit(now, who(now), 'Thao tác trên hồ sơ ' + id);
      if (text) c.log.push({ at: new Date().toISOString(), who: Store.ROLES[now.role].label, text: text });
      if (!Store.save(now)) { toast('Trình duyệt không cho lưu dữ liệu.', 'danger'); return false; }
      refresh();
      if (text) toast(text);
      return true;
    }

    // Ghi dữ liệu không thuộc riêng một hồ sơ. change trả về false nghĩa là dữ liệu đã cũ.
    function commit(text, change, auditText) {
      var now = Store.load();
      if (now.role !== s.role || Store.dept(now) !== Store.dept(s) || change(now) === false) {
        refresh();
        toast('Dữ liệu hoặc vai trò đã thay đổi. Vui lòng thử lại.', 'warning');
        return false;
      }
      Store.audit(now, who(now), auditText || text);
      if (!Store.save(now)) { toast('Trình duyệt không cho lưu dữ liệu.', 'danger'); return false; }
      refresh();
      toast(text);
      return true;
    }

    return { refresh: refresh, update: update, commit: commit };
  }

  window.UI = {
    esc: esc, icon: icon, button: button, badge: badge, card: card, denied: denied, head: head, tile: tile, table: table, modal: modal, closeModal: closeModal,
    contractBadge: contractBadge, validFile: validFile, jobBadge: jobBadge, jobInfo: jobInfo, criteria: criteria, inputDate: inputDate, isToday: isToday,
    date: date, dateTime: dateTime, toast: toast, paper: paper, mount: mount
  };
})(window, jQuery);
