-- Cập nhật project Supabase ĐÃ cài trước ngày 02/12/2026. Chạy sau cap-nhat-kho-nghi-viec.sql.
-- Cấp mã nhân viên mới ở máy chủ (156A–160A): khi tải bộ hồ sơ của nhân viên mới mà file không ghi mã,
-- app gọi hàm next_employee_code() để nhận mã NV-xxxx kế tiếp. Chỉ HR gọi được.
-- Dán toàn bộ vào SQL Editor rồi bấm Run. Chạy lại nhiều lần không sao.

begin;

-- ---------- Cấp mã nhân viên mới (156A–159B) ----------
-- Máy chủ cấp mã NV-xxxx nối tiếp mã lớn nhất trong tài khoản và hồ sơ. Khóa theo giao dịch để hai HR tải lên
-- cùng lúc không nhận trùng mã. Mã đã cấp mà không dùng thì bỏ trống, không cấp lại.
create sequence if not exists public.employee_code_seq;

create or replace function public.next_employee_code() returns text
language plpgsql volatile security definer set search_path = public as $$
declare m bigint; n bigint;
begin
  if public.my_role() is distinct from 'hr' then raise exception 'Chỉ HR được cấp mã nhân viên'; end if;
  perform pg_advisory_xact_lock(hashtext('next_employee_code'));
  select coalesce(max((substring(c from '^NV-(\d+)$'))::bigint), 0) into m
    from (select code as c from public.accounts union all select code from public.records) x;
  n := nextval('public.employee_code_seq');
  if n <= m then n := m + 1; perform setval('public.employee_code_seq', n); end if;
  return 'NV-' || lpad(n::text, 4, '0');
end $$;
revoke all on function public.next_employee_code() from public, anon;
grant execute on function public.next_employee_code() to authenticated;

commit;
