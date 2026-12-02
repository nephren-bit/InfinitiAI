/* Đăng nhập bằng Supabase Auth. Quyền lấy từ bảng tài khoản, do Admin đề nghị và Giám đốc duyệt. */
(function ($) {
  'use strict';

  var cfg = window.HSNV_CONFIG || {}, firstTime = false;
  var DEMO = [
    ['hr@example.com', 'Hành chính-HR'], ['tp.kinhdoanh@example.com', 'Trưởng phòng Kinh doanh'],
    ['tp.ketoan@example.com', 'Trưởng phòng Kế toán'], ['tp.cntt@example.com', 'Trưởng phòng CNTT'],
    ['giamdoc@example.com', 'Giám đốc'], ['admin@example.com', 'Admin kỹ thuật']
  ];

  function error(text) { $('#error').text(text).prop('hidden', !text); }
  function busy(on) { $('#submitBtn').prop('disabled', on).text(on ? 'Đang xử lý…' : firstTime ? 'Tạo mật khẩu và đăng nhập' : 'Đăng nhập'); }

  if (new URLSearchParams(location.search).get('locked')) error('Tài khoản chưa được kích hoạt hoặc đã bị khóa.');

  // Đã đăng nhập thì vào thẳng trang của mình.
  Backend.db.auth.getSession().then(function (r) {
    if (!r.data.session) return;
    Backend.db.from('accounts').select('role, active').ilike('email', r.data.session.user.email).maybeSingle().then(function (x) {
      if (x.data && x.data.active && x.data.role) location.replace(Store.home(x.data.role));
    });
  });

  if (cfg.enableDemoLogin !== false && cfg.demoPassword) {
    DEMO.forEach(function (d) {
      $('<button type="button" class="btn btn-sm btn-light border m-1"></button>').text(d[1]).attr('data-email', d[0]).appendTo('#demoAccounts');
    });

    $('#demoAccounts').on('click', '[data-email]', function () {
      $('#email').val($(this).attr('data-email'));
      $('#password').val(cfg.demoPassword || '');
      error('');
    });
  } else {
    $('#demoSection').prop('hidden', true);
  }

  $('#forgot').on('click', function (e) { e.preventDefault(); $('#forgotHelp').prop('hidden', false); });
  $('#activate').on('click', function (e) {
    e.preventDefault();
    firstTime = !firstTime;
    $('#activateHelp').prop('hidden', !firstTime);
    $(this).text(firstTime ? 'Đã có mật khẩu? Đăng nhập' : 'Lần đầu đăng nhập? Tạo mật khẩu');
    $('#password').attr('placeholder', firstTime ? 'Mật khẩu mới (ít nhất 8 ký tự)' : 'Mật khẩu');
    busy(false);
  });

  $('#loginForm').on('submit', function (e) {
    e.preventDefault();
    var email = $('#email').val().trim().toLowerCase(), password = $('#password').val();
    if (!email || !password) return error('Cần nhập email và mật khẩu.');
    if (firstTime && password.length < 8) return error('Mật khẩu cần ít nhất 8 ký tự.');
    error('');
    busy(true);
    (firstTime ? Backend.activate(email, password) : Backend.login(email, password)).then(function (u) {
      if (!u) { busy(false); return error('Đã tạo mật khẩu. Hãy xác nhận qua email rồi đăng nhập.'); }
      location.href = Store.home(u.role);
    }).catch(function (err) { busy(false); error(Backend.message(err)); });
  });
})(jQuery);
