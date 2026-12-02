/* Địa chỉ Supabase và anon key. Anon key là khóa công khai, được phép nằm ở giao diện;
   quyền thật do RLS trên máy chủ quyết định. KHÔNG đặt service_role key vào đây.
   Khi chạy production thật: đặt enableDemoLogin = false và bỏ demoPassword. */
window.HSNV_CONFIG = {
  url: 'https://bgwnihkpnlhuxgkizbet.supabase.co',
  anonKey: 'sb_publishable_M0N6KqPpzp_0HohqxrorVw_JRJ3Hy6Y',
  enableDemoLogin: true,
  // Mật khẩu chung của các tài khoản demo (chỉ dùng cho dữ liệu giả).
  demoPassword: 'Demo@2026'
};
