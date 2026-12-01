-- Hồ sơ nhân viên: bảng, phân quyền theo dòng (RLS), kho file.
-- Quyền xác định theo email đăng nhập khớp với bảng accounts.

-- ---------- Bảng ----------

create table public.accounts (
  id text primary key,
  code text,
  name text not null,
  email text not null unique,
  role text check (role in ('hr', 'tp', 'gd', 'admin')),
  dept text not null default '',
  active boolean not null default false,
  pending jsonb
);

create table public.records (
  id text primary key,
  data jsonb not null,
  status text generated always as (data->>'status') stored,
  dept text generated always as (data->'fields'->>'dept') stored,
  code text generated always as (data->'fields'->>'code') stored,
  updated_at timestamptz not null default now()
);
create index records_code on public.records (code);

-- Ô mật của hồ sơ (lương, tài khoản, bảo hiểm): chỉ HR và Giám đốc đọc (108B, 109A).
create table public.records_secret (
  id text primary key references public.records (id),
  data jsonb not null default '{}'
);

-- Cài đặt chung, ví dụ số năm lưu hồ sơ sau khi nghỉ việc theo từng loại (119A).
create table public.settings (
  key text primary key,
  value jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  who text not null default '',
  email text,
  text text not null
);

create table public.skills (
  name text primary key,
  grp text not null default 'Khác',
  synonyms text[] not null default '{}',
  is_new boolean not null default false,
  added_by text,
  added_at timestamptz not null default now()
);

-- ---------- Hàm tra quyền (bỏ qua RLS để tránh đệ quy) ----------

create function public.my_account() returns public.accounts
language sql stable security definer set search_path = public as $$
  select * from public.accounts
  where lower(email) = lower(auth.jwt()->>'email') and active and role is not null
  limit 1
$$;

create function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select (public.my_account()).role
$$;

create function public.my_dept() returns text
language sql stable security definer set search_path = public as $$
  select (public.my_account()).dept
$$;

-- 90A: phòng hiện tại của nhân viên = phòng ở hồ sơ đã lưu kho có ngày hiệu lực gần nhất (không tính bản sao CCCD).
create function public.current_dept(p_code text) returns text
language sql stable security definer set search_path = public as $$
  select data->'fields'->>'dept' from public.records
  where code = p_code and status = 'stored' and data->'fields'->>'type' not in ('idcard', 'info')
    and data->'fields'->>'start' <= to_char(now(), 'YYYY-MM-DD')
  order by data->'fields'->>'start' desc limit 1
$$;

-- ---------- RLS: accounts ----------

alter table public.accounts enable row level security;

create policy accounts_read on public.accounts for select to authenticated
  using (public.my_role() is not null);
create policy accounts_add on public.accounts for insert to authenticated
  with check (public.my_role() = 'admin' and role is null and not active and pending is not null);
create policy accounts_edit on public.accounts for update to authenticated
  using (public.my_role() in ('admin', 'gd'));

create function public.accounts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  new.id := old.id; new.code := old.code; new.name := old.name; new.email := old.email;
  if r = 'admin' then
    -- Admin chỉ đề nghị quyền và khóa/mở khóa, không tự cấp quyền.
    new.role := old.role; new.dept := old.dept;
    if old.role in ('admin', 'gd') or old.role is null then new.active := old.active; end if;
  elsif r = 'gd' then
    -- Giám đốc chỉ duyệt đề nghị đang chờ.
    if old.pending is null then
      raise exception 'Không có đề nghị cấp quyền đang chờ';
    end if;
    if new.pending is null and new.role is not null and new.role is distinct from old.role
       and new.role <> old.pending->>'role' then
      raise exception 'Quyền duyệt khác với quyền được đề nghị';
    end if;
  else
    raise exception 'Không có quyền sửa tài khoản';
  end if;
  return new;
end $$;
create trigger accounts_guard before update on public.accounts
  for each row execute function public.accounts_guard();

-- ---------- RLS: records ----------

alter table public.records enable row level security;

create policy records_read on public.records for select to authenticated using (
  public.my_role() = 'hr'
  or (public.my_role() = 'gd' and status not in ('mask', 'review', 'cancelled'))
  or (public.my_role() = 'tp' and status not in ('mask', 'review', 'cancelled')
      and (dept = public.my_dept() or (status = 'stored' and public.current_dept(code) = public.my_dept())))
);
create policy records_add on public.records for insert to authenticated
  with check (public.my_role() = 'hr' and status in ('mask', 'review'));
-- 102B, 110A: HR được tự lưu kho bản sao CCCD và phiếu thông tin (trigger records_guard kiểm tra thêm).
create policy records_hr on public.records for update to authenticated
  using (public.my_role() = 'hr' and status not in ('stored', 'cancelled'))
  with check (public.my_role() = 'hr' and (status in ('mask', 'review', 'returned', 'tp', 'gd', 'cancelled')
    or (status = 'stored' and data->'fields'->>'type' in ('idcard', 'info'))));
create policy records_tp on public.records for update to authenticated
  using (public.my_role() = 'tp' and status = 'tp' and dept = public.my_dept())
  with check (public.my_role() = 'tp' and status in ('tp', 'gd', 'returned') and dept = public.my_dept());
create policy records_gd on public.records for update to authenticated
  using (public.my_role() = 'gd' and status in ('tp', 'gd'))
  with check (public.my_role() = 'gd' and status in ('gd', 'stored', 'returned'));

create function public.records_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if new.id <> old.id then raise exception 'Không đổi mã hồ sơ'; end if;
  if r in ('tp', 'gd') then
    -- Người duyệt không sửa form, file hay kỹ năng; chỉ comment và chuyển bước.
    new.data := jsonb_set(new.data, '{fields}', old.data->'fields');
    new.data := jsonb_set(new.data, '{doc}', coalesce(old.data->'doc', 'null'::jsonb));
    new.data := jsonb_set(new.data, '{files}', coalesce(old.data->'files', 'null'::jsonb));
    new.data := jsonb_set(new.data, '{skills}', coalesce(old.data->'skills', '[]'::jsonb));
    if old.data->>'status' is distinct from new.data->>'status' and not (
      (r = 'tp' and old.data->>'status' = 'tp' and new.data->>'status' in ('gd', 'returned')) or
      (r = 'gd' and old.data->>'status' = 'gd' and new.data->>'status' in ('stored', 'returned')) or
      (r = 'gd' and old.data->>'status' = 'tp' and new.data->>'status' = 'gd')
    ) then
      raise exception 'Bước duyệt không hợp lệ';
    end if;
  end if;
  if r = 'hr' and new.data->>'status' = 'stored' and old.data->>'status' is distinct from 'stored' then
    -- Chỉ bản sao CCCD, phiếu thông tin đang chờ rà soát, có ảnh thật trong kho riêng, mới được HR lưu kho thẳng.
    if not (old.data->>'status' = 'review' and (
              (new.data->'fields'->>'type' = 'idcard' and exists (select 1 from storage.objects o
                 where o.bucket_id = 'ban-cccd' and o.name = new.data->'files'->>'cccd'))
           or (new.data->'fields'->>'type' = 'info' and exists (select 1 from storage.objects o
                 where o.bucket_id = 'ban-phieu' and o.name = new.data->'files'->>'phieu')))) then
      raise exception 'Bước duyệt không hợp lệ';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger records_guard before update on public.records
  for each row execute function public.records_guard();

-- App đọc hồ sơ qua view này. 100B: mọi vai trò nhận đủ trường, kể cả ngày sinh.
create view public.records_v with (security_invoker = true) as
  select id, data from public.records;

-- ---------- RLS: ô mật ----------
-- HR, Giám đốc đọc ô mật của hồ sơ mình được xem; chỉ HR ghi, và chỉ khi hồ sơ chưa lưu kho.

alter table public.records_secret enable row level security;
create policy secret_read on public.records_secret for select to authenticated using (
  public.my_role() in ('hr', 'gd') and exists (select 1 from public.records r where r.id = records_secret.id)
);
create policy secret_add on public.records_secret for insert to authenticated with check (
  public.my_role() = 'hr' and exists (select 1 from public.records r where r.id = records_secret.id and r.status in ('mask', 'review', 'returned'))
);
create policy secret_edit on public.records_secret for update to authenticated
  using (public.my_role() = 'hr' and exists (select 1 from public.records r where r.id = records_secret.id and r.status in ('mask', 'review', 'returned')))
  with check (public.my_role() = 'hr');

-- ---------- RLS: cài đặt ----------
-- Mọi vai trò nghiệp vụ đọc; chỉ HR ghi (119A).

alter table public.settings enable row level security;
create policy settings_read on public.settings for select to authenticated using (public.my_role() in ('hr', 'gd', 'tp'));
create policy settings_add on public.settings for insert to authenticated with check (public.my_role() = 'hr');
create policy settings_edit on public.settings for update to authenticated using (public.my_role() = 'hr') with check (public.my_role() = 'hr');

-- ---------- RLS: audit ----------

alter table public.audit enable row level security;
create policy audit_add on public.audit for insert to authenticated with check (public.my_role() is not null);
create policy audit_read on public.audit for select to authenticated using (public.my_role() = 'admin');

create function public.audit_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.at := now();
  new.email := auth.jwt()->>'email';
  return new;
end $$;
create trigger audit_stamp before insert on public.audit
  for each row execute function public.audit_stamp();

-- ---------- RLS: skills ----------

alter table public.skills enable row level security;
create policy skills_read on public.skills for select to authenticated using (public.my_role() is not null);
create policy skills_add on public.skills for insert to authenticated with check (public.my_role() = 'hr' and is_new);

create function public.skills_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.added_by := auth.jwt()->>'email';
  new.added_at := now();
  return new;
end $$;
create trigger skills_stamp before insert on public.skills
  for each row execute function public.skills_stamp();

-- ---------- Kho file ----------
-- ban-luu: bản lưu để xem trong app, không che nội dung (103B). HR, Trưởng phòng, Giám đốc xem.
-- ban-cccd: ảnh bản sao CCCD. Chỉ HR và Giám đốc xem (101B).
-- ban-phieu: ảnh phiếu thông tin nhân viên. Chỉ HR và Giám đốc xem (109A).
-- ban-goc: file gốc. App chỉ được ghi, không ai đọc được qua app (78B, 99A).

insert into storage.buckets (id, name, public, file_size_limit) values
  ('ban-luu', 'ban-luu', false, 15728640),
  ('ban-cccd', 'ban-cccd', false, 15728640),
  ('ban-phieu', 'ban-phieu', false, 15728640),
  ('ban-goc', 'ban-goc', false, 15728640);

create policy luu_read on storage.objects for select to authenticated using (
  bucket_id = 'ban-luu' and public.my_role() in ('hr', 'gd', 'tp')
  and exists (select 1 from public.records r where r.id = split_part(name, '/', 1))
);
create policy han_che_read on storage.objects for select to authenticated using (
  bucket_id in ('ban-cccd', 'ban-phieu') and public.my_role() in ('hr', 'gd')
  and exists (select 1 from public.records r where r.id = split_part(name, '/', 1))
);
create policy files_add on storage.objects for insert to authenticated with check (
  bucket_id in ('ban-luu', 'ban-cccd', 'ban-phieu', 'ban-goc') and public.my_role() = 'hr'
);

grant select on public.records_v to authenticated;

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

-- Sinh tự động bởi tools/build-seed.mjs. Dữ liệu giả cho demo.
-- Mật khẩu mọi tài khoản demo: Demo@2026
begin;
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK1', 'NV-0001', 'Nguyễn Thanh Hà', 'hr@example.com', 'hr', '', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK2', 'NV-0002', 'Lê Quang Minh', 'tp.kinhdoanh@example.com', 'tp', 'Kinh doanh', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK3', 'NV-0003', 'Trịnh Ngọc Mai', 'tp.ketoan@example.com', 'tp', 'Kế toán', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK4', 'NV-0004', 'Võ Hoàng Long', 'giamdoc@example.com', 'gd', '', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK5', null, 'Admin hệ thống', 'admin@example.com', 'admin', '', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK6', 'NV-0006', 'Lê Thị Cúc', 'cuc.hr@example.com', null, '', false, '{"role":"hr","dept":"","at":"2026-11-30T16:19:26.440Z"}'::jsonb);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK7', 'NV-0007', 'Đoàn Minh Khang', 'tp.cntt@example.com', 'tp', 'CNTT', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK8', 'NV-0008', 'Mai Phương Thảo', 'tp.hanhchinh@example.com', 'tp', 'Hành chính-HR', true, null);
do $$
declare e text; uid uuid;
begin
  foreach e in array array['hr@example.com', 'tp.kinhdoanh@example.com', 'tp.ketoan@example.com', 'giamdoc@example.com', 'admin@example.com', 'cuc.hr@example.com', 'tp.cntt@example.com', 'tp.hanhchinh@example.com'] loop
    if not exists (select 1 from auth.users where email = e) then
      uid := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
      values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e,
        extensions.crypt('Demo@2026', extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true), 'email', now(), now(), now());
    end if;
  end loop;
end $$;
insert into public.records (id, data) values ('HS-0001', '{"id":"HS-0001","candidate":"","status":"review","at":"2026-11-30T14:19:26.441Z","file":"ho-so-1.pdf","version":1,"fields":{"type":"nda","no":"001/2026/BMTT","code":"NV-0021","name":"Tạ Quốc Việt","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"001/2026/BMTT","code":"NV-0021","name":"Tạ Quốc Việt","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0001/luu.jpg","goc":"HS-0001/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0002', '{"id":"HS-0002","candidate":"","status":"review","at":"2026-11-30T14:19:26.441Z","file":"ho-so-2.pdf","version":1,"fields":{"type":"labor","no":"002/2026/HĐLĐ","code":"NV-0022","name":"Phùng Gia Hưng","dept":"CNTT","title":"Lập trình vien","start":"2026-12-06","end":"2027-12-06","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"002/2026/HĐLĐ","code":"NV-0022","name":"Phùng Gia Hưng","dept":"CNTT","title":"Lập trình viên","start":"2026-12-06","end":"2027-12-06","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{"title":"AI đọc chưa chắc"},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0002/luu.jpg","goc":"HS-0002/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0002', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0003', '{"id":"HS-0003","candidate":"","status":"tp","at":"2026-11-30T14:19:26.441Z","file":"ho-so-3.pdf","version":1,"fields":{"type":"labor","no":"003/2026/HĐLĐ","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-12-11","end":"2027-12-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"003/2026/HĐLĐ","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-12-11","end":"2027-12-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0003/luu.jpg","goc":"HS-0003/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0003', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0004', '{"id":"HS-0004","candidate":"","status":"gd","at":"2026-11-30T14:19:26.441Z","file":"ho-so-4.pdf","version":1,"fields":{"type":"trial","no":"004/2026/HĐTV","code":"NV-0024","name":"Lý Anh Tuấn","dept":"CNTT","title":"Kỹ sư kiểm thử","start":"2026-12-09","end":"2027-02-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"004/2026/HĐTV","code":"NV-0024","name":"Lý Anh Tuấn","dept":"CNTT","title":"Kỹ sư kiểm thử","start":"2026-12-09","end":"2027-02-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-11-30T15:19:26.441Z","files":{"luu":"HS-0004/luu.jpg","goc":"HS-0004/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0004', '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0005', '{"id":"HS-0005","candidate":"","status":"returned","at":"2026-11-30T14:19:26.441Z","file":"ho-so-5.pdf","version":1,"fields":{"type":"labor","no":"005/2026/HĐLĐ","code":"NV-0025","name":"Đinh Bảo Ngọc","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-07","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"005/2026/HĐLĐ","code":"NV-0025","name":"Đinh Bảo Ngọc","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-07","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[{"id":1,"field":"title","who":"Trưởng phòng","at":"2026-11-30T16:19:26.441Z","version":1,"text":"Phải là Chuyên viên kinh doanh.","replies":[]},{"id":2,"field":"","who":"Trưởng phòng","at":"2026-11-30T16:19:26.441Z","version":1,"text":"Sai chức danh, cần tải lại bản đúng.","replies":[]}],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0005/luu.jpg","goc":"HS-0005/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0005', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0006', '{"id":"HS-0006","candidate":"","status":"gd","at":"2026-11-30T14:19:26.441Z","file":"ho-so-6.pdf","version":1,"fields":{"type":"nda","no":"006/2026/BMTT","code":"NV-0026","name":"Hồ Minh Nhật","dept":"Hành chính-HR","title":"Chuyên viên nhân sự","start":"2026-12-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"006/2026/BMTT","code":"NV-0026","name":"Hồ Minh Nhật","dept":"Hành chính-HR","title":"Chuyên viên nhân sự","start":"2026-12-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-11-30T11:19:26.441Z","files":{"luu":"HS-0006/luu.jpg","goc":"HS-0006/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0007', '{"id":"HS-0007","candidate":"","status":"tp","at":"2026-11-30T14:19:26.441Z","file":"ho-so-7.pdf","version":1,"fields":{"type":"health","no":"007/2026/GKSK","code":"NV-0027","name":"Chu Khánh Vy","dept":"Kế toán","title":"Kế toán viên","start":"2026-11-28","end":"2027-11-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"007/2026/GKSK","code":"NV-0027","name":"Chu Khánh Vy","dept":"Kế toán","title":"Kế toán viên","start":"2026-11-28","end":"2027-11-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0007/luu.jpg","goc":"HS-0007/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0008', '{"id":"HS-0008","candidate":"","status":"gd","at":"2026-11-30T14:19:26.441Z","file":"ho-so-8.pdf","version":1,"fields":{"type":"labor","no":"008/2026/HĐLĐ","code":"NV-0003","name":"Trịnh Ngọc Mai","dept":"Kế toán","title":"Trưởng phòng Kế toán","start":"2026-12-16","end":"2028-12-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"008/2026/HĐLĐ","code":"NV-0003","name":"Trịnh Ngọc Mai","dept":"Kế toán","title":"Trưởng phòng Kế toán","start":"2026-12-16","end":"2028-12-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"self":true,"files":{"luu":"HS-0008/luu.jpg","goc":"HS-0008/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0008', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0009', '{"id":"HS-0009","candidate":"","status":"review","at":"2026-11-30T14:19:26.441Z","file":"ho-so-9.pdf","version":1,"fields":{"type":"cv","no":"009/2026/SYLL","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-11-29","end":"","parent":"","dob":"1997-09-02","phone":"0912 45 67 8","email":"hanh.cao@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"009/2026/SYLL","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-11-29","end":"","parent":"","dob":"1997-09-02","phone":"0912 456 789","email":"hanh.cao@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{"phone":"AI đọc chưa chắc"},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0009/luu.jpg","goc":"HS-0009/goc.pdf"},"skills":["CRM","Thuyết trình","Bán hàng B2B","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0010', '{"id":"HS-0010","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-10.pdf","version":1,"fields":{"type":"cv","no":"010/2024/SYLL","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2024-12-31","end":"","parent":"","dob":"1994-03-21","phone":"0903 112 233","email":"nguyenvana@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"010/2024/SYLL","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2024-12-31","end":"","parent":"","dob":"1994-03-21","phone":"0903 112 233","email":"nguyenvana@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2024-12-31T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0010/luu.jpg","goc":"HS-0010/goc.pdf"},"skills":["JavaScript","SQL","Git","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0011', '{"id":"HS-0011","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-11.pdf","version":1,"fields":{"type":"degree","no":"011/2024/BC","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Kỹ sư Công nghệ thông tin","start":"2024-12-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"011/2024/BC","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Kỹ sư Công nghệ thông tin","start":"2024-12-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2024-12-31T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0011/luu.jpg","goc":"HS-0011/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0012', '{"id":"HS-0012","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-12.pdf","version":1,"fields":{"type":"health","no":"012/2025/GKSK","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-12-21","end":"2026-12-21","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"012/2025/GKSK","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-12-21","end":"2026-12-21","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-12-21T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0012/luu.jpg","goc":"HS-0012/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0013', '{"id":"HS-0013","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-13.pdf","version":1,"fields":{"type":"trial","no":"013/2025/HĐTV","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-01-10","end":"2025-03-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"013/2025/HĐTV","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-01-10","end":"2025-03-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-01-10T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0013/luu.jpg","goc":"HS-0013/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0013', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0014', '{"id":"HS-0014","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-14.pdf","version":1,"fields":{"type":"labor","no":"014/2025/HĐLĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-12","end":"2028-03-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"014/2025/HĐLĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-12","end":"2028-03-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-03-12T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0014/luu.jpg","goc":"HS-0014/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0014', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0015', '{"id":"HS-0015","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-15.pdf","version":1,"fields":{"type":"nda","no":"015/2025/BMTT","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-12","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"015/2025/BMTT","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-12","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-03-12T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0015/luu.jpg","goc":"HS-0015/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0016', '{"id":"HS-0016","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-16.pdf","version":1,"fields":{"type":"annex","no":"016/2025/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-10-07","end":"2028-03-11","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"016/2025/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-10-07","end":"2028-03-11","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-07T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0016/luu.jpg","goc":"HS-0016/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0016', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0017', '{"id":"HS-0017","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-17.pdf","version":1,"fields":{"type":"annex","no":"017/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2026-04-05","end":"2028-03-11","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"017/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2026-04-05","end":"2028-03-11","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-04-05T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0017/luu.jpg","goc":"HS-0017/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0017', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0018', '{"id":"HS-0018","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-18.pdf","version":1,"fields":{"type":"decision","no":"018/2026/QĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-02","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"decision","no":"018/2026/QĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-02","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-02T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0018/luu.jpg","goc":"HS-0018/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0018', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0019', '{"id":"HS-0019","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-19.pdf","version":1,"fields":{"type":"annex","no":"019/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-02","end":"2028-03-11","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"019/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-02","end":"2028-03-11","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-02T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0019/luu.jpg","goc":"HS-0019/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0019', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0020', '{"id":"HS-0020","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-20.pdf","version":1,"fields":{"type":"labor","no":"020/2026/HĐLĐ","code":"NV-0013","name":"Nguyễn Văn A","dept":"Kế toán","title":"Kế toán viên","start":"2026-05-15","end":"2027-05-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"020/2026/HĐLĐ","code":"NV-0013","name":"Nguyễn Văn A","dept":"Kế toán","title":"Kế toán viên","start":"2026-05-15","end":"2027-05-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-05-15T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0020/luu.jpg","goc":"HS-0020/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0020', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0021', '{"id":"HS-0021","candidate":"UV-0039","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-21.pdf","version":1,"fields":{"type":"trial","no":"021/2026/HĐTV","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-27","end":"2026-12-26","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"021/2026/HĐTV","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-27","end":"2026-12-26","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T21:19:26.441Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0021/luu.jpg","goc":"HS-0021/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0021', '{"fields":{"salary":"21.500.000"},"doc":{"salary":"21.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0022', '{"id":"HS-0022","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-22.pdf","version":1,"fields":{"type":"cv","no":"022/2026/SYLL","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-27","end":"","parent":"","dob":"1999-11-30","phone":"0987 654 321","email":"nam.ngo@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"022/2026/SYLL","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-27","end":"","parent":"","dob":"1999-11-30","phone":"0987 654 321","email":"nam.ngo@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T21:19:26.441Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0022/luu.jpg","goc":"HS-0022/goc.pdf"},"skills":["Thuyết trình","Bán hàng B2B","Đàm phán","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0023', '{"id":"HS-0023","candidate":"","status":"stored","at":"2026-11-30T14:19:26.441Z","file":"ho-so-23.pdf","version":1,"fields":{"type":"health","no":"023/2026/GKSK","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-22","end":"2027-10-22","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"023/2026/GKSK","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-22","end":"2027-10-22","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T21:19:26.441Z","log":[{"at":"2026-11-29T13:19:26.441Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0023/luu.jpg","goc":"HS-0023/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0024', '{"id":"HS-0024","candidate":"UV-0041","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-24.pdf","version":1,"fields":{"type":"trial","no":"024/2026/HĐTV","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-21","end":"2027-01-20","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"024/2026/HĐTV","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-21","end":"2027-01-20","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-29T13:19:26.441Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0024/luu.jpg","goc":"HS-0024/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0024', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0025', '{"id":"HS-0025","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-25.pdf","version":1,"fields":{"type":"labor","no":"025/2026/HĐLĐ","code":"NV-0002","name":"Lê Quang Minh","dept":"Kinh doanh","title":"Trưởng phòng Kinh doanh","start":"2026-02-04","end":"2028-02-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"025/2026/HĐLĐ","code":"NV-0002","name":"Lê Quang Minh","dept":"Kinh doanh","title":"Trưởng phòng Kinh doanh","start":"2026-02-04","end":"2028-02-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-02-04T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"self":true,"files":{"luu":"HS-0025/luu.jpg","goc":"HS-0025/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0025', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0026', '{"id":"HS-0026","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-26.pdf","version":1,"fields":{"type":"nda","no":"026/2026/BMTT","code":"NV-0008","name":"Mai Phương Thảo","dept":"Hành chính-HR","title":"Trưởng phòng Hành chính-HR","start":"2026-08-23","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"026/2026/BMTT","code":"NV-0008","name":"Mai Phương Thảo","dept":"Hành chính-HR","title":"Trưởng phòng Hành chính-HR","start":"2026-08-23","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-23T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"self":true,"files":{"luu":"HS-0026/luu.jpg","goc":"HS-0026/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0027', '{"id":"HS-0027","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-27.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2021-09-18","end":"2041-09-13","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2021-09-18","end":"2041-09-13","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2024-12-31T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0027/cccd.jpg","goc":"HS-0027/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0028', '{"id":"HS-0028","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-28.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2024-09-22","end":"2043-08-14","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2024-09-22","end":"2043-08-14","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T21:19:26.442Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0028/cccd.jpg","goc":"HS-0028/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0029', '{"id":"HS-0029","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-29.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2024-12-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0932 592 808","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 37 đường Láng Hạ, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2024-12-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0932 592 808","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 37 đường Láng Hạ, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2024-12-31T02:00:00.000Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0029/phieu.jpg","goc":"HS-0029/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0029', '{"fields":{"bank":"Techcombank","account":"102125674812","holder":"NGUYEN VAN A","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"},"doc":{"bank":"Techcombank","account":"102125674812","holder":"NGUYEN VAN A","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0030', '{"id":"HS-0030","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-30.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2026-10-26","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0959 799 601","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 118 đường Cầu Giấy, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2026-10-26","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0959 799 601","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 118 đường Cầu Giấy, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T21:19:26.442Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0030/phieu.jpg","goc":"HS-0030/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0030', '{"fields":{"bank":"MB Bank","account":"102408443139","holder":"NGO HAI NAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"},"doc":{"bank":"MB Bank","account":"102408443139","holder":"NGO HAI NAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0031', '{"id":"HS-0031","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-31.pdf","version":1,"fields":{"type":"termination","no":"031/2026/QĐCD","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-29","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"termination","no":"031/2026/QĐCD","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-29","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-30T09:19:26.442Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0031/luu.jpg","goc":"HS-0031/goc.pdf"},"skills":[]}'::jsonb);
insert into public.skills (name, grp, synonyms) values ('Excel', 'Tin học văn phòng', '{"MS Excel","Microsoft Excel"}');
insert into public.skills (name, grp, synonyms) values ('Word', 'Tin học văn phòng', '{"MS Word","Microsoft Word"}');
insert into public.skills (name, grp, synonyms) values ('PowerPoint', 'Tin học văn phòng', '{"MS PowerPoint"}');
insert into public.skills (name, grp, synonyms) values ('Google Sheets', 'Tin học văn phòng', '{"Google Trang tính"}');
insert into public.skills (name, grp, synonyms) values ('Tin học văn phòng', 'Tin học văn phòng', '{"MOS","IC3"}');
insert into public.skills (name, grp, synonyms) values ('JavaScript', 'Công nghệ thông tin', '{"JS"}');
insert into public.skills (name, grp, synonyms) values ('TypeScript', 'Công nghệ thông tin', '{"TS"}');
insert into public.skills (name, grp, synonyms) values ('Python', 'Công nghệ thông tin', '{}');
insert into public.skills (name, grp, synonyms) values ('Java', 'Công nghệ thông tin', '{}');
insert into public.skills (name, grp, synonyms) values ('C#', 'Công nghệ thông tin', '{"C Sharp",".NET"}');
insert into public.skills (name, grp, synonyms) values ('PHP', 'Công nghệ thông tin', '{"Laravel"}');
insert into public.skills (name, grp, synonyms) values ('SQL', 'Công nghệ thông tin', '{"MySQL","SQL Server"}');
insert into public.skills (name, grp, synonyms) values ('PostgreSQL', 'Công nghệ thông tin', '{"Postgres"}');
insert into public.skills (name, grp, synonyms) values ('React', 'Công nghệ thông tin', '{"ReactJS","React.js"}');
insert into public.skills (name, grp, synonyms) values ('Node.js', 'Công nghệ thông tin', '{"NodeJS","Node"}');
insert into public.skills (name, grp, synonyms) values ('HTML/CSS', 'Công nghệ thông tin', '{"HTML","CSS"}');
insert into public.skills (name, grp, synonyms) values ('Git', 'Công nghệ thông tin', '{"GitHub","GitLab"}');
insert into public.skills (name, grp, synonyms) values ('Docker', 'Công nghệ thông tin', '{}');
insert into public.skills (name, grp, synonyms) values ('Linux', 'Công nghệ thông tin', '{"Ubuntu"}');
insert into public.skills (name, grp, synonyms) values ('AWS', 'Công nghệ thông tin', '{"Amazon Web Services"}');
insert into public.skills (name, grp, synonyms) values ('Kiểm thử phần mềm', 'Công nghệ thông tin', '{"Tester","QA","Testing"}');
insert into public.skills (name, grp, synonyms) values ('Selenium', 'Công nghệ thông tin', '{}');
insert into public.skills (name, grp, synonyms) values ('Phân tích dữ liệu', 'Công nghệ thông tin', '{"Data analysis"}');
insert into public.skills (name, grp, synonyms) values ('Power BI', 'Công nghệ thông tin', '{"PowerBI"}');
insert into public.skills (name, grp, synonyms) values ('An toàn thông tin', 'Công nghệ thông tin', '{"Bảo mật thông tin"}');
insert into public.skills (name, grp, synonyms) values ('Quản trị mạng', 'Công nghệ thông tin', '{"CCNA"}');
insert into public.skills (name, grp, synonyms) values ('Bán hàng B2B', 'Kinh doanh', '{"Bán hàng doanh nghiệp","B2B"}');
insert into public.skills (name, grp, synonyms) values ('Bán hàng', 'Kinh doanh', '{"Sales"}');
insert into public.skills (name, grp, synonyms) values ('Đàm phán', 'Kinh doanh', '{"Thương lượng"}');
insert into public.skills (name, grp, synonyms) values ('Chăm sóc khách hàng', 'Kinh doanh', '{"CSKH"}');
insert into public.skills (name, grp, synonyms) values ('CRM', 'Kinh doanh', '{"Salesforce","HubSpot"}');
insert into public.skills (name, grp, synonyms) values ('Marketing số', 'Kinh doanh', '{"Digital marketing"}');
insert into public.skills (name, grp, synonyms) values ('SEO', 'Kinh doanh', '{}');
insert into public.skills (name, grp, synonyms) values ('Quảng cáo Facebook', 'Kinh doanh', '{"Facebook Ads"}');
insert into public.skills (name, grp, synonyms) values ('Nghiên cứu thị trường', 'Kinh doanh', '{}');
insert into public.skills (name, grp, synonyms) values ('Xuất nhập khẩu', 'Kinh doanh', '{"Logistics"}');
insert into public.skills (name, grp, synonyms) values ('Kế toán tổng hợp', 'Kế toán', '{"Kế toán"}');
insert into public.skills (name, grp, synonyms) values ('MISA', 'Kế toán', '{"Phần mềm MISA"}');
insert into public.skills (name, grp, synonyms) values ('Báo cáo tài chính', 'Kế toán', '{"BCTC"}');
insert into public.skills (name, grp, synonyms) values ('Thuế', 'Kế toán', '{"Kê khai thuế"}');
insert into public.skills (name, grp, synonyms) values ('Kiểm toán nội bộ', 'Kế toán', '{"Kiểm toán"}');
insert into public.skills (name, grp, synonyms) values ('Kế toán trưởng', 'Kế toán', '{"Chứng chỉ kế toán trưởng"}');
insert into public.skills (name, grp, synonyms) values ('CPA', 'Kế toán', '{}');
insert into public.skills (name, grp, synonyms) values ('ACCA', 'Kế toán', '{}');
insert into public.skills (name, grp, synonyms) values ('Phân tích tài chính', 'Kế toán', '{}');
insert into public.skills (name, grp, synonyms) values ('Tuyển dụng', 'Nhân sự', '{"Recruitment"}');
insert into public.skills (name, grp, synonyms) values ('Tính lương', 'Nhân sự', '{"C&B","Payroll"}');
insert into public.skills (name, grp, synonyms) values ('Bảo hiểm xã hội', 'Nhân sự', '{"BHXH"}');
insert into public.skills (name, grp, synonyms) values ('Luật lao động', 'Nhân sự', '{"Bộ luật Lao động"}');
insert into public.skills (name, grp, synonyms) values ('Đào tạo nội bộ', 'Nhân sự', '{"Đào tạo"}');
insert into public.skills (name, grp, synonyms) values ('Hành chính văn phòng', 'Nhân sự', '{"Văn thư"}');
insert into public.skills (name, grp, synonyms) values ('Tiếng Anh', 'Ngoại ngữ', '{"English","IELTS","TOEIC","TOEFL"}');
insert into public.skills (name, grp, synonyms) values ('Tiếng Nhật', 'Ngoại ngữ', '{"JLPT","Japanese"}');
insert into public.skills (name, grp, synonyms) values ('Tiếng Trung', 'Ngoại ngữ', '{"HSK","Chinese"}');
insert into public.skills (name, grp, synonyms) values ('Tiếng Hàn', 'Ngoại ngữ', '{"TOPIK","Korean"}');
insert into public.skills (name, grp, synonyms) values ('Tiếng Pháp', 'Ngoại ngữ', '{"DELF","French"}');
insert into public.skills (name, grp, synonyms) values ('Giao tiếp', 'Kỹ năng mềm', '{}');
insert into public.skills (name, grp, synonyms) values ('Thuyết trình', 'Kỹ năng mềm', '{}');
insert into public.skills (name, grp, synonyms) values ('Làm việc nhóm', 'Kỹ năng mềm', '{"Teamwork"}');
insert into public.skills (name, grp, synonyms) values ('Quản lý thời gian', 'Kỹ năng mềm', '{}');
insert into public.skills (name, grp, synonyms) values ('Giải quyết vấn đề', 'Kỹ năng mềm', '{}');
insert into public.skills (name, grp, synonyms) values ('Tư duy phản biện', 'Kỹ năng mềm', '{}');
insert into public.skills (name, grp, synonyms) values ('Viết báo cáo', 'Kỹ năng mềm', '{}');
insert into public.skills (name, grp, synonyms) values ('Lãnh đạo nhóm', 'Quản lý', '{"Trưởng nhóm","Leadership"}');
insert into public.skills (name, grp, synonyms) values ('Quản lý dự án', 'Quản lý', '{"Project management"}');
insert into public.skills (name, grp, synonyms) values ('Scrum', 'Quản lý', '{"Agile"}');
insert into public.skills (name, grp, synonyms) values ('PMP', 'Quản lý', '{}');
insert into public.skills (name, grp, synonyms) values ('Quản lý rủi ro', 'Quản lý', '{}');
insert into public.skills (name, grp, synonyms) values ('Lập kế hoạch', 'Quản lý', '{}');
insert into public.skills (name, grp, synonyms) values ('AutoCAD', 'Kỹ thuật', '{"CAD"}');
insert into public.skills (name, grp, synonyms) values ('Photoshop', 'Thiết kế', '{"Adobe Photoshop"}');
insert into public.skills (name, grp, synonyms) values ('Figma', 'Thiết kế', '{}');
insert into public.skills (name, grp, synonyms) values ('Thiết kế đồ họa', 'Thiết kế', '{"Graphic design"}');
insert into public.skills (name, grp, synonyms) values ('Lái xe hạng B2', 'Khác', '{"Bằng lái B2"}');
insert into public.skills (name, grp, synonyms) values ('An toàn lao động', 'Khác', '{"ATLĐ"}');
insert into public.skills (name, grp, synonyms) values ('Sơ cấp cứu', 'Khác', '{}');
insert into public.skills (name, grp, synonyms) values ('ISO 9001', 'Khác', '{"ISO"}');
insert into public.audit (who, text) values ('Hệ thống', 'Khởi tạo dữ liệu demo');
commit;
