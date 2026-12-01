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
