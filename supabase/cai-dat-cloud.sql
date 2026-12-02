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

-- P0 Hardening: cấp mã hồ sơ/tài khoản trên server, unique số văn bản,
-- optimistic locking (_rev), khóa toàn vẹn nhật ký audit, dọn file mồ côi và index lọc.

-- ---------- Index hiệu năng & chống trùng số văn bản ----------

create unique index if not exists records_unique_no
  on public.records ((lower(trim(data->'fields'->>'no'))))
  where status <> 'cancelled' and coalesce(trim(data->'fields'->>'no'), '') <> '';

create index if not exists records_status_idx on public.records (status);
create index if not exists records_dept_idx on public.records (dept);
create index if not exists records_type_idx on public.records ((data->'fields'->>'type'));
create index if not exists records_stored_at_idx on public.records ((data->>'storedAt')) where status = 'stored';

-- ---------- Cấp mã hồ sơ & mã tài khoản trên máy chủ ----------

create sequence if not exists public.record_id_seq;

create or replace function public.next_record_id() returns text
language plpgsql volatile security definer set search_path = public as $$
declare m bigint; n bigint;
begin
  if public.my_role() is distinct from 'hr' then
    raise exception 'Chỉ HR được cấp mã hồ sơ';
  end if;
  perform pg_advisory_xact_lock(hashtext('next_record_id'));
  select coalesce(max((substring(id from '^HS-(\d+)$'))::bigint), 0) into m from public.records;
  n := nextval('public.record_id_seq');
  if n <= m then n := m + 1; perform setval('public.record_id_seq', n); end if;
  return 'HS-' || lpad(n::text, 4, '0');
end $$;
revoke all on function public.next_record_id() from public, anon;
grant execute on function public.next_record_id() to authenticated;

create sequence if not exists public.account_id_seq;

create or replace function public.next_account_id() returns text
language plpgsql volatile security definer set search_path = public as $$
declare m bigint; n bigint;
begin
  if public.my_role() is distinct from 'admin' then
    raise exception 'Chỉ Admin được cấp mã tài khoản';
  end if;
  perform pg_advisory_xact_lock(hashtext('next_account_id'));
  select coalesce(max((substring(id from '^TK(\d+)$'))::bigint), 0) into m from public.accounts;
  n := nextval('public.account_id_seq');
  if n <= m then n := m + 1; perform setval('public.account_id_seq', n); end if;
  return 'TK' || n::text;
end $$;
revoke all on function public.next_account_id() from public, anon;
grant execute on function public.next_account_id() to authenticated;

-- ---------- Optimistic locking trên records ----------

create or replace function public.records_init_rev() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.data := jsonb_set(coalesce(new.data, '{}'::jsonb) - '_expectedRev', '{_rev}', '1'::jsonb);
  return new;
end $$;

drop trigger if exists records_init_rev on public.records;
create trigger records_init_rev before insert on public.records
  for each row execute function public.records_init_rev();

create or replace function public.records_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r text := public.my_role();
  cur_rev int := coalesce((old.data->>'_rev')::int, 0);
  exp_rev int;
begin
  if new.id <> old.id then raise exception 'Không đổi mã hồ sơ'; end if;

  if new.data ? '_expectedRev' then
    exp_rev := (new.data->>'_expectedRev')::int;
    if exp_rev <> cur_rev then
      raise exception 'Hồ sơ đã được người khác cập nhật trước đó (xung đột phiên bản). Vui lòng tải lại.';
    end if;
    new.data := new.data - '_expectedRev';
  end if;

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
    if not (old.data->>'status' = 'review' and (
              (new.data->'fields'->>'type' = 'idcard' and exists (select 1 from storage.objects o
                 where o.bucket_id = 'ban-cccd' and o.name = new.data->'files'->>'cccd'))
           or (new.data->'fields'->>'type' = 'info' and exists (select 1 from storage.objects o
                 where o.bucket_id = 'ban-phieu' and o.name = new.data->'files'->>'phieu')))) then
      raise exception 'Bước duyệt không hợp lệ';
    end if;
  end if;

  new.data := jsonb_set(new.data, '{_rev}', to_jsonb(cur_rev + 1));
  new.updated_at := now();
  return new;
end $$;

-- ---------- Khóa toàn vẹn nhật ký audit & ghi tự động từ DB ----------

create or replace function public.audit_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  acc public.accounts;
  role_label text;
begin
  new.at := now();
  if auth.jwt() is not null then
    new.email := auth.jwt()->>'email';
    acc := public.my_account();
    if acc.id is not null then
      role_label := case acc.role
        when 'hr' then 'Hành chính-HR'
        when 'tp' then trim('Trưởng phòng ' || coalesce(acc.dept, ''))
        when 'gd' then 'Giám đốc'
        when 'admin' then 'Admin kỹ thuật'
        else acc.role
      end;
      new.who := trim(both ' · ' from concat_ws(' · ', role_label, nullif(acc.name, '')));
    end if;
  end if;
  return new;
end $$;

create or replace function public.records_audit_trail() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.jwt() is null then return new; end if;
  if tg_op = 'INSERT' then
    insert into public.audit (who, text) values ('', '[DB] Tạo hồ sơ ' || new.id || ' (' || coalesce(new.status, '') || ')');
  elsif new.status is distinct from old.status then
    insert into public.audit (who, text) values ('', '[DB] Hồ sơ ' || new.id || ': ' || coalesce(old.status, '') || ' -> ' || coalesce(new.status, ''));
  end if;
  return new;
end $$;

drop trigger if exists records_audit_trail on public.records;
create trigger records_audit_trail after insert or update on public.records
  for each row execute function public.records_audit_trail();

create or replace function public.accounts_audit_trail() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.jwt() is null then return new; end if;
  if tg_op = 'INSERT' then
    insert into public.audit (who, text) values ('', '[DB] Đề nghị tạo tài khoản ' || new.email);
  elsif new.role is distinct from old.role or new.dept is distinct from old.dept or new.active is distinct from old.active or new.pending is distinct from old.pending then
    insert into public.audit (who, text) values ('', '[DB] Cập nhật tài khoản ' || new.email || ' (role=' || coalesce(new.role, 'none') || ', active=' || new.active || ')');
  end if;
  return new;
end $$;

drop trigger if exists accounts_audit_trail on public.accounts;
create trigger accounts_audit_trail after insert or update on public.accounts
  for each row execute function public.accounts_audit_trail();

-- ---------- Dọn file upload mồ côi khi tạo hồ sơ lỗi ----------

drop policy if exists files_cleanup_orphan on storage.objects;
create policy files_cleanup_orphan on storage.objects for delete to authenticated using (
  bucket_id in ('ban-luu', 'ban-cccd', 'ban-phieu', 'ban-goc')
  and public.my_role() = 'hr'
  and not exists (select 1 from public.records r where r.id = split_part(name, '/', 1))
);

-- P1 Scalability & Features: phân trang server-side, RPC tổng hợp dashboard,
-- gộp kỹ năng trùng và quy trình 2 bước đề xuất/duyệt tiêu hủy hồ sơ quá hạn.

-- ---------- RPC phân trang hồ sơ (kế thừa RLS qua security invoker) ----------

create or replace function public.records_page(
  p_status text default null,
  p_dept text default null,
  p_type text default null,
  p_search text default null,
  p_limit int default 50,
  p_offset int default 0
) returns jsonb
language sql stable security invoker set search_path = public as $$
  with filtered as (
    select r.id, r.data
    from public.records r
    where (p_status is null or p_status = '' or r.status = p_status)
      and (p_dept is null or p_dept = '' or r.dept = p_dept)
      and (p_type is null or p_type = '' or r.data->'fields'->>'type' = p_type)
      and (
        p_search is null or trim(p_search) = ''
        or coalesce(r.data->'fields'->>'name', '') ilike '%' || trim(p_search) || '%'
        or coalesce(r.code, '') ilike '%' || trim(p_search) || '%'
        or coalesce(r.data->'fields'->>'no', '') ilike '%' || trim(p_search) || '%'
      )
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'data', f.data) order by f.id desc)
      from (select id, data from filtered order by id desc limit greatest(1, least(p_limit, 200)) offset greatest(0, p_offset)) f
    ), '[]'::jsonb)
  );
$$;
revoke all on function public.records_page(text, text, text, text, int, int) from public, anon;
grant execute on function public.records_page(text, text, text, text, int, int) to authenticated;

-- ---------- RPC thống kê tổng quan (kế thừa RLS qua security invoker) ----------

create or replace function public.dashboard_summary() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'by_status', coalesce((
      select jsonb_object_agg(status, cnt)
      from (select status, count(*) as cnt from public.records group by status) s
    ), '{}'::jsonb),
    'month_stored', (
      select count(*) from public.records
      where status = 'stored' and left(coalesce(data->>'storedAt', ''), 7) = to_char(now(), 'YYYY-MM')
    ),
    'pending_accounts', (
      select count(*) from public.accounts where pending is not null
    )
  );
$$;
revoke all on function public.dashboard_summary() from public, anon;
grant execute on function public.dashboard_summary() to authenticated;

-- ---------- Gộp kỹ năng trùng (chỉ HR) ----------

create or replace function public.merge_skills(p_source text, p_target text) returns int
language plpgsql volatile security definer set search_path = public as $$
declare
  src_row public.skills;
  tgt_row public.skills;
  merged_syn text[];
  updated_count int := 0;
  rec record;
  new_skills jsonb;
begin
  if public.my_role() is distinct from 'hr' then
    raise exception 'Chỉ HR được gộp kỹ năng';
  end if;
  if p_source is null or p_target is null or p_source = p_target then
    raise exception 'Kỹ năng nguồn và đích không hợp lệ';
  end if;

  select * into src_row from public.skills where name = p_source;
  select * into tgt_row from public.skills where name = p_target;
  if src_row.name is null or tgt_row.name is null then
    raise exception 'Không tìm thấy kỹ năng nguồn hoặc đích';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}') into merged_syn
  from unnest(coalesce(tgt_row.synonyms, '{}') || coalesce(src_row.synonyms, '{}') || array[p_source]) as x
  where x <> p_target and trim(x) <> '';

  update public.skills set synonyms = merged_syn where name = p_target;

  for rec in
    select id, data from public.records
    where coalesce(data->'skills', '[]'::jsonb) ? p_source
  loop
    select coalesce(jsonb_agg(distinct v order by v), '[]'::jsonb) into new_skills
    from (
      select case when elem = p_source then p_target else elem end as v
      from jsonb_array_elements_text(rec.data->'skills') as elem
    ) s;

    update public.records
    set data = jsonb_set(
      jsonb_set(rec.data, '{skills}', new_skills),
      '{_rev}',
      to_jsonb(coalesce((rec.data->>'_rev')::int, 0) + 1)
    ),
    updated_at = now()
    where id = rec.id;
    updated_count := updated_count + 1;
  end loop;

  delete from public.skills where name = p_source;
  insert into public.audit (who, text)
    values ('', '[DB] Gộp kỹ năng "' || p_source || '" vào "' || p_target || '" (' || updated_count || ' hồ sơ)');

  return updated_count;
end $$;
revoke all on function public.merge_skills(text, text) from public, anon;
grant execute on function public.merge_skills(text, text) to authenticated;

-- ---------- Quy trình 2 bước đề xuất/duyệt tiêu hủy hồ sơ quá hạn ----------

create or replace function public.request_disposal(p_id text, p_reason text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  rec public.records;
  acc public.accounts := public.my_account();
begin
  if public.my_role() is distinct from 'hr' then
    raise exception 'Chỉ HR được đề xuất tiêu hủy hồ sơ';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Cần ghi lý do đề xuất tiêu hủy';
  end if;
  select * into rec from public.records where id = p_id for update;
  if rec.id is null or rec.status <> 'stored' then
    raise exception 'Chỉ đề xuất tiêu hủy với hồ sơ đã lưu kho';
  end if;

  update public.records
  set data = jsonb_set(
    jsonb_set(
      rec.data,
      '{disposal}',
      jsonb_build_object(
        'status', 'pending',
        'reason', trim(p_reason),
        'by', coalesce(acc.email, ''),
        'at', now()
      )
    ),
    '{_rev}',
    to_jsonb(coalesce((rec.data->>'_rev')::int, 0) + 1)
  ),
  updated_at = now()
  where id = p_id;

  insert into public.audit (who, text) values ('', '[DB] Đề xuất tiêu hủy hồ sơ ' || p_id);
end $$;
revoke all on function public.request_disposal(text, text) from public, anon;
grant execute on function public.request_disposal(text, text) to authenticated;

create or replace function public.decide_disposal(p_id text, p_approve boolean, p_note text default '') returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  rec public.records;
  acc public.accounts := public.my_account();
  disp jsonb;
begin
  if public.my_role() is distinct from 'gd' then
    raise exception 'Chỉ Giám đốc được duyệt tiêu hủy hồ sơ';
  end if;
  select * into rec from public.records where id = p_id for update;
  if rec.id is null or coalesce(rec.data->'disposal'->>'status', '') <> 'pending' then
    raise exception 'Hồ sơ không có đề xuất tiêu hủy đang chờ';
  end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then
    raise exception 'Cần ghi lý do khi từ chối tiêu hủy';
  end if;

  disp := (rec.data->'disposal') || jsonb_build_object(
    'status', case when p_approve then 'approved' else 'rejected' end,
    'decided_by', coalesce(acc.email, ''),
    'decided_at', now(),
    'note', coalesce(trim(p_note), '')
  );

  update public.records
  set data = jsonb_set(
    jsonb_set(rec.data, '{disposal}', disp),
    '{_rev}',
    to_jsonb(coalesce((rec.data->>'_rev')::int, 0) + 1)
  ),
  updated_at = now()
  where id = p_id;

  insert into public.audit (who, text)
    values ('', '[DB] ' || case when p_approve then 'Duyệt' else 'Từ chối' end || ' tiêu hủy hồ sơ ' || p_id);
end $$;
revoke all on function public.decide_disposal(text, boolean, text) from public, anon;
grant execute on function public.decide_disposal(text, boolean, text) to authenticated;

-- Trang cho nhân viên (179A–195A): vai trò 'nv', HR mời từ hồ sơ cá nhân, nhân viên xem hồ sơ của mình
-- và gửi giấy tờ cập nhật vào kho "chờ xử lý" để HR rà soát. Chạy lại nhiều lần không sao.

-- ---------- Vai trò nhân viên ----------

alter table public.accounts drop constraint if exists accounts_role_check;
alter table public.accounts add constraint accounts_role_check check (role in ('hr', 'tp', 'gd', 'admin', 'nv'));

-- 181A: nhân viên đã nghỉ việc = có quyết định chấm dứt đã lưu kho và ngày nghỉ đã tới.
create or replace function public.employee_left(p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.records
    where code = p_code and status = 'stored' and data->'fields'->>'type' = 'termination'
      and data->'fields'->>'start' <= to_char(now(), 'YYYY-MM-DD')
  )
$$;

-- Tài khoản nhân viên tự khóa từ ngày nghỉ việc: my_account() không trả về, nên mọi quyền đều mất.
create or replace function public.my_account() returns public.accounts
language sql stable security definer set search_path = public as $$
  select * from public.accounts
  where lower(email) = lower(auth.jwt()->>'email') and active and role is not null
    and (role <> 'nv' or not public.employee_left(code))
  limit 1
$$;

create or replace function public.my_code() returns text
language sql stable security definer set search_path = public as $$
  select case when (public.my_account()).role = 'nv' then (public.my_account()).code end
$$;

-- Nhân viên chỉ đọc được dòng tài khoản của chính mình (không thấy email, quyền của người khác).
drop policy if exists accounts_read on public.accounts;
create policy accounts_read on public.accounts for select to authenticated using (
  public.my_role() in ('hr', 'tp', 'gd', 'admin')
  or (public.my_role() = 'nv' and lower(email) = lower(auth.jwt()->>'email'))
);

-- ---------- 179A, 180B: HR mời nhân viên đã có hồ sơ lưu kho ----------

create or replace function public.invite_employee(p_code text, p_email text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text;
  v_dept text;
  v_id text;
  m bigint;
  n bigint;
begin
  if public.my_role() is distinct from 'hr' then raise exception 'Chỉ HR được mời nhân viên'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Email không đúng dạng'; end if;
  select data->'fields'->>'name', dept into v_name, v_dept
    from public.records where code = p_code and status = 'stored'
    order by data->'fields'->>'start' desc limit 1;
  if v_name is null then raise exception 'Chỉ mời được nhân viên đã có hồ sơ lưu kho'; end if;
  if public.employee_left(p_code) then raise exception 'Nhân viên này đã nghỉ việc'; end if;
  if exists (select 1 from public.accounts where lower(email) = v_email) then raise exception 'Email này đã có tài khoản'; end if;
  if exists (select 1 from public.accounts where code = p_code and role = 'nv') then raise exception 'Nhân viên này đã được mời'; end if;

  perform pg_advisory_xact_lock(hashtext('next_account_id'));
  select coalesce(max((substring(id from '^TK(\d+)$'))::bigint), 0) into m from public.accounts;
  n := nextval('public.account_id_seq');
  if n <= m then n := m + 1; perform setval('public.account_id_seq', n); end if;
  v_id := 'TK' || n;

  insert into public.accounts (id, code, name, email, role, dept, active)
    values (v_id, p_code, v_name, v_email, 'nv', coalesce(public.current_dept(p_code), v_dept, ''), true);
  insert into public.audit (who, text) values ('', '[DB] Mời nhân viên ' || p_code || ' dùng trang cá nhân');
  return v_id;
end $$;
revoke all on function public.invite_employee(text, text) from public, anon;
grant execute on function public.invite_employee(text, text) to authenticated;

-- ---------- Giấy tờ nhân viên gửi cập nhật (189B, 190A, 192A, 193B) ----------

create table if not exists public.submissions (
  id bigserial primary key,
  code text not null,
  type text not null check (type in ('cv', 'degree', 'idcard', 'info')),
  file_name text not null,
  path text not null,
  size int not null default 0,
  batch text not null default '',
  status text not null default 'submitted' check (status in ('submitted', 'processing', 'returned', 'cancelled')),
  note text not null default '',
  record_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists submissions_code_idx on public.submissions (code);
create index if not exists submissions_status_idx on public.submissions (status);

alter table public.submissions enable row level security;
drop policy if exists submissions_nv_read on public.submissions;
drop policy if exists submissions_hr_read on public.submissions;
drop policy if exists submissions_nv_add on public.submissions;
drop policy if exists submissions_hr_edit on public.submissions;
create policy submissions_nv_read on public.submissions for select to authenticated
  using (public.my_role() = 'nv' and code = public.my_code());
create policy submissions_hr_read on public.submissions for select to authenticated
  using (public.my_role() = 'hr');
create policy submissions_nv_add on public.submissions for insert to authenticated with check (
  public.my_role() = 'nv' and code = public.my_code() and status = 'submitted' and record_id is null and note = ''
  and split_part(path, '/', 1) = public.my_code()
);
create policy submissions_hr_edit on public.submissions for update to authenticated
  using (public.my_role() = 'hr') with check (public.my_role() = 'hr');

create or replace function public.submissions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now(); new.updated_at := now();
    -- 193B: tối đa 10 file mỗi lượt gửi.
    if (select count(*) from public.submissions where code = new.code and batch = new.batch) >= 10 then
      raise exception 'Mỗi lần gửi tối đa 10 file';
    end if;
    return new;
  end if;
  -- HR chỉ đổi trạng thái, ghi chú cho nhân viên và hồ sơ đã tạo; không đổi file, loại, người gửi.
  new.id := old.id; new.code := old.code; new.type := old.type; new.file_name := old.file_name;
  new.path := old.path; new.size := old.size; new.batch := old.batch; new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists submissions_guard on public.submissions;
create trigger submissions_guard before insert or update on public.submissions
  for each row execute function public.submissions_guard();

-- Kho file "chờ xử lý": nhân viên chỉ ghi vào thư mục mã của mình, HR đọc; không ai sửa, xóa qua app.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('ban-cho', 'ban-cho', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
  on conflict (id) do nothing;
drop policy if exists cho_add on storage.objects;
drop policy if exists cho_read on storage.objects;
create policy cho_add on storage.objects for insert to authenticated with check (
  bucket_id = 'ban-cho' and public.my_role() = 'nv' and split_part(name, '/', 1) = public.my_code()
);
create policy cho_read on storage.objects for select to authenticated using (
  bucket_id = 'ban-cho' and public.my_role() = 'hr'
);

-- ---------- 182A–186A: hồ sơ của chính nhân viên ----------
-- Chỉ trả các ô trên form (gồm ô mật của chính mình, 183A), trạng thái, ngày lưu và kỹ năng đã lưu kho.
-- Không trả góp ý, nhật ký, bản đọc chữ, đường dẫn file (184A, 182A).
create or replace function public.my_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c text := public.my_code();
begin
  if public.my_role() is distinct from 'nv' or c is null then raise exception 'Chỉ nhân viên xem được trang này'; end if;
  return jsonb_build_object(
    'code', c,
    'records', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'status', r.status, 'version', r.data->'version', 'at', r.data->'at', 'storedAt', r.data->'storedAt',
        'fields', (r.data->'fields') || coalesce(s.data->'fields', '{}'::jsonb),
        'skills', case when r.status = 'stored' then coalesce(r.data->'skills', '[]'::jsonb) else '[]'::jsonb end
      ) order by r.id)
      from public.records r left join public.records_secret s on s.id = r.id
      where r.code = c and r.status <> 'cancelled'), '[]'::jsonb),
    'submissions', coalesce((
      select jsonb_agg((to_jsonb(x) - 'path') || jsonb_build_object('record_status', r.status) order by x.id desc)
      from public.submissions x left join public.records r on r.id = x.record_id
      where x.code = c), '[]'::jsonb)
  );
end $$;
revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

-- Nhân viên tự cập nhật thông tin liên hệ (207A–211A). Chạy lại nhiều lần không sao.
-- 207A: chỉ SĐT, email, chỗ ở hiện tại, người liên hệ khẩn cấp (tên, quan hệ, SĐT). Các ô khác vẫn phải gửi giấy tờ.
-- 208A: có hiệu lực ngay, không chờ duyệt; HR thấy trong việc cần làm. Hồ sơ đã lưu kho giữ nguyên, mỗi lần sửa là một dòng mới.
-- 209A: app hiện giá trị mới nhất theo thời gian giữa lần tự sửa và CV / phiếu thông tin lưu kho sau đó.
-- 210A: HR, Giám đốc xem mọi người; Trưởng phòng xem người đang thuộc phòng mình, như hồ sơ đã lưu kho.
-- 211A: máy chủ kiểm tra định dạng SĐT, email; có tên người liên hệ khẩn cấp thì phải có SĐT khẩn cấp.

create table if not exists public.contact_edits (
  id bigserial primary key,
  code text not null,
  data jsonb not null,
  old jsonb not null default '{}',
  email text,
  created_at timestamptz not null default now()
);
create index if not exists contact_edits_code_idx on public.contact_edits (code, id);

alter table public.contact_edits enable row level security;
drop policy if exists contact_edits_read on public.contact_edits;
drop policy if exists contact_edits_add on public.contact_edits;
create policy contact_edits_read on public.contact_edits for select to authenticated using (
  public.my_role() in ('hr', 'gd')
  or (public.my_role() = 'nv' and code = public.my_code())
  or (public.my_role() = 'tp' and public.current_dept(code) = public.my_dept())
);
-- Chỉ nhân viên ghi, chỉ cho chính mình. Không ai sửa, xóa dòng đã ghi (không có policy update, delete).
create policy contact_edits_add on public.contact_edits for insert to authenticated
  with check (public.my_role() = 'nv' and code = public.my_code());

create or replace function public.contact_edits_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  keys constant text[] := array['phone', 'email', 'addr', 'sos_name', 'sos_rel', 'sos_phone'];
  labels constant text[] := array['Số điện thoại', 'Email', 'Chỗ ở hiện tại', 'Người liên hệ khẩn cấp', 'Quan hệ', 'SĐT khẩn cấp'];
  k text; v text; clean jsonb := '{}'; changed text[] := '{}'; i int; acc public.accounts;
begin
  if jsonb_typeof(new.data) is distinct from 'object' then raise exception 'Dữ liệu không hợp lệ'; end if;
  for k in select jsonb_object_keys(new.data) loop
    if not k = any(keys) then raise exception 'Không được tự sửa ô %', k; end if;
  end loop;
  for i in 1 .. array_length(keys, 1) loop
    k := keys[i];
    v := btrim(coalesce(new.data->>k, ''));
    if length(v) > 200 then raise exception '% quá dài', labels[i]; end if;
    clean := clean || jsonb_build_object(k, v);
    if v is distinct from btrim(coalesce(new.old->>k, '')) then changed := changed || labels[i]; end if;
  end loop;
  -- Số điện thoại Việt Nam: 0 hoặc +84, sau đó 9–10 chữ số; cho phép dấu cách, dấu chấm.
  if clean->>'phone' = '' then raise exception 'Cần nhập số điện thoại'; end if;
  if regexp_replace(clean->>'phone', '[ .]', '', 'g') !~ '^(0|\+84)[0-9]{9,10}$' then raise exception 'Số điện thoại không đúng dạng'; end if;
  if clean->>'email' <> '' and clean->>'email' !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Email không đúng dạng'; end if;
  if clean->>'sos_name' <> '' and clean->>'sos_phone' = '' then raise exception 'Có người liên hệ khẩn cấp thì cần SĐT khẩn cấp'; end if;
  if clean->>'sos_phone' <> '' and regexp_replace(clean->>'sos_phone', '[ .]', '', 'g') !~ '^(0|\+84)[0-9]{9,10}$' then raise exception 'SĐT khẩn cấp không đúng dạng'; end if;
  if array_length(changed, 1) is null then raise exception 'Không có thay đổi nào'; end if;

  new.data := clean;
  new.email := auth.jwt()->>'email';
  new.created_at := now();
  acc := public.my_account();
  insert into public.audit (who, email, text)
    values ('Nhân viên ' || coalesce(acc.name, ''), new.email, 'Nhân viên ' || new.code || ' tự cập nhật: ' || array_to_string(changed, ', '));
  return new;
end $$;
drop trigger if exists contact_edits_guard on public.contact_edits;
create trigger contact_edits_guard before insert on public.contact_edits
  for each row execute function public.contact_edits_guard();

-- Giấy khám sức khỏe (212A–215A). Chạy lại nhiều lần không sao.
-- 212A: ảnh giấy khám sức khỏe chỉ HR và Giám đốc xem. Ảnh vẫn nằm ở kho ban-luu (giữ nguyên file cũ),
-- Trưởng phòng bị chặn theo loại hồ sơ; Trưởng phòng vẫn thấy các ô trên form (số, ngày, thời hạn, kết luận).
-- 213A–215A (cần bổ sung sau 30 ngày, kết luận, nhắc khám định kỳ) xử lý trong app.

drop policy if exists luu_read on storage.objects;
create policy luu_read on storage.objects for select to authenticated using (
  bucket_id = 'ban-luu' and exists (
    select 1 from public.records r where r.id = split_part(name, '/', 1)
      and (public.my_role() in ('hr', 'gd') or (public.my_role() = 'tp' and r.data->'fields'->>'type' <> 'health'))
  )
);

-- Sinh tự động bởi tools/build-seed.mjs. Dữ liệu giả cho demo.
-- Mật khẩu mọi tài khoản demo: Demo@2026
begin;
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK1', 'NV-0001', 'Nguyễn Thanh Hà', 'hr@example.com', 'hr', '', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK2', 'NV-0002', 'Lê Quang Minh', 'tp.kinhdoanh@example.com', 'tp', 'Kinh doanh', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK3', 'NV-0003', 'Trịnh Ngọc Mai', 'tp.ketoan@example.com', 'tp', 'Kế toán', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK4', 'NV-0004', 'Võ Hoàng Long', 'giamdoc@example.com', 'gd', '', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK5', null, 'Admin hệ thống', 'admin@example.com', 'admin', '', true, null);
insert into public.accounts (id, code, name, email, role, dept, active, pending) values ('TK6', 'NV-0006', 'Lê Thị Cúc', 'cuc.hr@example.com', null, '', false, '{"role":"hr","dept":"","at":"2026-12-02T11:37:02.690Z"}'::jsonb);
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
insert into public.records (id, data) values ('HS-0001', '{"id":"HS-0001","candidate":"","status":"review","at":"2026-12-02T09:37:02.690Z","file":"ho-so-1.pdf","version":1,"fields":{"type":"nda","no":"001/2026/BMTT","code":"NV-0021","name":"Tạ Quốc Việt","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-05","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"001/2026/BMTT","code":"NV-0021","name":"Tạ Quốc Việt","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-05","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0001/luu.jpg","goc":"HS-0001/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0002', '{"id":"HS-0002","candidate":"","status":"review","at":"2026-12-02T09:37:02.691Z","file":"ho-so-2.pdf","version":1,"fields":{"type":"labor","no":"002/2026/HĐLĐ","code":"NV-0022","name":"Phùng Gia Hưng","dept":"CNTT","title":"Lập trình vien","start":"2026-12-07","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"002/2026/HĐLĐ","code":"NV-0022","name":"Phùng Gia Hưng","dept":"CNTT","title":"Lập trình viên","start":"2026-12-07","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{"title":"AI đọc chưa chắc"},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0002/luu.jpg","goc":"HS-0002/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0002', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0003', '{"id":"HS-0003","candidate":"","status":"tp","at":"2026-12-02T09:37:02.691Z","file":"ho-so-3.pdf","version":1,"fields":{"type":"labor","no":"003/2026/HĐLĐ","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-12-12","end":"2027-12-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"003/2026/HĐLĐ","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-12-12","end":"2027-12-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0003/luu.jpg","goc":"HS-0003/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0003', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0004', '{"id":"HS-0004","candidate":"","status":"gd","at":"2026-12-02T09:37:02.691Z","file":"ho-so-4.pdf","version":1,"fields":{"type":"trial","no":"004/2026/HĐTV","code":"NV-0024","name":"Lý Anh Tuấn","dept":"CNTT","title":"Kỹ sư kiểm thử","start":"2026-12-10","end":"2027-02-08","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"004/2026/HĐTV","code":"NV-0024","name":"Lý Anh Tuấn","dept":"CNTT","title":"Kỹ sư kiểm thử","start":"2026-12-10","end":"2027-02-08","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-12-02T10:37:02.691Z","files":{"luu":"HS-0004/luu.jpg","goc":"HS-0004/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0004', '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0005', '{"id":"HS-0005","candidate":"","status":"returned","at":"2026-12-02T09:37:02.691Z","file":"ho-so-5.pdf","version":1,"fields":{"type":"labor","no":"005/2026/HĐLĐ","code":"NV-0025","name":"Đinh Bảo Ngọc","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-08","end":"2027-12-08","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"005/2026/HĐLĐ","code":"NV-0025","name":"Đinh Bảo Ngọc","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-08","end":"2027-12-08","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[{"id":1,"field":"title","who":"Trưởng phòng","at":"2026-12-02T11:37:02.691Z","version":1,"text":"Phải là Chuyên viên kinh doanh.","replies":[]},{"id":2,"field":"","who":"Trưởng phòng","at":"2026-12-02T11:37:02.691Z","version":1,"text":"Sai chức danh, cần tải lại bản đúng.","replies":[]}],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0005/luu.jpg","goc":"HS-0005/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0005', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0006', '{"id":"HS-0006","candidate":"","status":"gd","at":"2026-12-02T09:37:02.691Z","file":"ho-so-6.pdf","version":1,"fields":{"type":"nda","no":"006/2026/BMTT","code":"NV-0026","name":"Hồ Minh Nhật","dept":"Hành chính-HR","title":"Chuyên viên nhân sự","start":"2026-12-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"006/2026/BMTT","code":"NV-0026","name":"Hồ Minh Nhật","dept":"Hành chính-HR","title":"Chuyên viên nhân sự","start":"2026-12-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-12-02T06:37:02.691Z","files":{"luu":"HS-0006/luu.jpg","goc":"HS-0006/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0007', '{"id":"HS-0007","candidate":"","status":"tp","at":"2026-12-02T09:37:02.691Z","file":"ho-so-7.pdf","version":1,"fields":{"type":"health","no":"007/2026/GKSK","code":"NV-0027","name":"Chu Khánh Vy","dept":"Kế toán","title":"Kế toán viên","start":"2026-11-29","end":"2027-11-29","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"007/2026/GKSK","code":"NV-0027","name":"Chu Khánh Vy","dept":"Kế toán","title":"Kế toán viên","start":"2026-11-29","end":"2027-11-29","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0007/luu.jpg","goc":"HS-0007/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0008', '{"id":"HS-0008","candidate":"","status":"gd","at":"2026-12-02T09:37:02.691Z","file":"ho-so-8.pdf","version":1,"fields":{"type":"labor","no":"008/2026/HĐLĐ","code":"NV-0003","name":"Trịnh Ngọc Mai","dept":"Kế toán","title":"Trưởng phòng Kế toán","start":"2026-12-17","end":"2028-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"008/2026/HĐLĐ","code":"NV-0003","name":"Trịnh Ngọc Mai","dept":"Kế toán","title":"Trưởng phòng Kế toán","start":"2026-12-17","end":"2028-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"self":true,"files":{"luu":"HS-0008/luu.jpg","goc":"HS-0008/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0008', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0009', '{"id":"HS-0009","candidate":"","status":"review","at":"2026-12-02T09:37:02.691Z","file":"ho-so-9.pdf","version":1,"fields":{"type":"cv","no":"009/2026/SYLL","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-11-30","end":"","parent":"","dob":"1997-09-02","phone":"0912 45 67 8","email":"hanh.cao@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"009/2026/SYLL","code":"NV-0023","name":"Cao Thị Hạnh","dept":"Kinh doanh","title":"Chuyên viên kinh doanh","start":"2026-11-30","end":"","parent":"","dob":"1997-09-02","phone":"0912 456 789","email":"hanh.cao@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{"phone":"AI đọc chưa chắc"},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0009/luu.jpg","goc":"HS-0009/goc.pdf"},"skills":["CRM","Thuyết trình","Bán hàng B2B","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0010', '{"id":"HS-0010","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-10.pdf","version":1,"fields":{"type":"cv","no":"010/2025/SYLL","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-01-01","end":"","parent":"","dob":"1994-03-21","phone":"0903 112 233","email":"nguyenvana@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"010/2025/SYLL","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-01-01","end":"","parent":"","dob":"1994-03-21","phone":"0903 112 233","email":"nguyenvana@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-01-01T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0010/luu.jpg","goc":"HS-0010/goc.pdf"},"skills":["JavaScript","SQL","Git","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0011', '{"id":"HS-0011","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-11.pdf","version":1,"fields":{"type":"degree","no":"011/2025/BC","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Kỹ sư Công nghệ thông tin","start":"2025-01-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"011/2025/BC","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Kỹ sư Công nghệ thông tin","start":"2025-01-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-01-01T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0011/luu.jpg","goc":"HS-0011/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0012', '{"id":"HS-0012","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-12.pdf","version":1,"fields":{"type":"health","no":"012/2025/GKSK","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-12-22","end":"2026-12-22","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"012/2025/GKSK","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-12-22","end":"2026-12-22","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-12-22T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0012/luu.jpg","goc":"HS-0012/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0013', '{"id":"HS-0013","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-13.pdf","version":1,"fields":{"type":"trial","no":"013/2025/HĐTV","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-01-11","end":"2025-03-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"013/2025/HĐTV","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-01-11","end":"2025-03-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-01-11T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0013/luu.jpg","goc":"HS-0013/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0013', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0014', '{"id":"HS-0014","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-14.pdf","version":1,"fields":{"type":"labor","no":"014/2025/HĐLĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-13","end":"2028-03-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"014/2025/HĐLĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-13","end":"2028-03-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-03-13T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0014/luu.jpg","goc":"HS-0014/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0014', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0015', '{"id":"HS-0015","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-15.pdf","version":1,"fields":{"type":"nda","no":"015/2025/BMTT","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-13","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"015/2025/BMTT","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-03-13","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-03-13T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0015/luu.jpg","goc":"HS-0015/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0016', '{"id":"HS-0016","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-16.pdf","version":1,"fields":{"type":"annex","no":"016/2025/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-10-08","end":"2028-03-12","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"016/2025/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2025-10-08","end":"2028-03-12","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-08T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0016/luu.jpg","goc":"HS-0016/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0016', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0017', '{"id":"HS-0017","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-17.pdf","version":1,"fields":{"type":"annex","no":"017/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2026-04-06","end":"2028-03-12","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"017/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Lập trình viên","start":"2026-04-06","end":"2028-03-12","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-04-06T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0017/luu.jpg","goc":"HS-0017/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0017', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0018', '{"id":"HS-0018","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-18.pdf","version":1,"fields":{"type":"decision","no":"018/2026/QĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"decision","no":"018/2026/QĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-03T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0018/luu.jpg","goc":"HS-0018/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0018', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0019', '{"id":"HS-0019","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-19.pdf","version":1,"fields":{"type":"annex","no":"019/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-03","end":"2028-03-12","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"019/2026/PLHĐ","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"Trưởng nhóm phát triển","start":"2026-10-03","end":"2028-03-12","parent":"HS-0014","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-03T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0019/luu.jpg","goc":"HS-0019/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0019', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0020', '{"id":"HS-0020","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-20.pdf","version":1,"fields":{"type":"labor","no":"020/2026/HĐLĐ","code":"NV-0013","name":"Nguyễn Văn A","dept":"Kế toán","title":"Kế toán viên","start":"2026-05-16","end":"2027-05-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"020/2026/HĐLĐ","code":"NV-0013","name":"Nguyễn Văn A","dept":"Kế toán","title":"Kế toán viên","start":"2026-05-16","end":"2027-05-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-05-16T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0020/luu.jpg","goc":"HS-0020/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0020', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0021', '{"id":"HS-0021","candidate":"UV-0039","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-21.pdf","version":1,"fields":{"type":"trial","no":"021/2026/HĐTV","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-28","end":"2026-12-27","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"021/2026/HĐTV","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-28","end":"2026-12-27","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-29T16:37:02.691Z","log":[{"at":"2026-12-01T08:37:02.691Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0021/luu.jpg","goc":"HS-0021/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0021', '{"fields":{"salary":"21.500.000"},"doc":{"salary":"21.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0022', '{"id":"HS-0022","candidate":"","status":"stored","at":"2026-12-02T09:37:02.691Z","file":"ho-so-22.pdf","version":1,"fields":{"type":"cv","no":"022/2026/SYLL","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-28","end":"","parent":"","dob":"1999-11-30","phone":"0987 654 321","email":"nam.ngo@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"022/2026/SYLL","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-28","end":"","parent":"","dob":"1999-11-30","phone":"0987 654 321","email":"nam.ngo@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-29T16:37:02.691Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0022/luu.jpg","goc":"HS-0022/goc.pdf"},"skills":["Thuyết trình","Bán hàng B2B","Đàm phán","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0023', '{"id":"HS-0023","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-23.pdf","version":1,"fields":{"type":"health","no":"023/2026/GKSK","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-23","end":"2027-10-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"023/2026/GKSK","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-23","end":"2027-10-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-29T16:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0023/luu.jpg","goc":"HS-0023/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0024', '{"id":"HS-0024","candidate":"UV-0041","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-24.pdf","version":1,"fields":{"type":"trial","no":"024/2026/HĐTV","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-22","end":"2027-01-21","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"024/2026/HĐTV","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-22","end":"2027-01-21","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-12-01T08:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0024/luu.jpg","goc":"HS-0024/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0024', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0025', '{"id":"HS-0025","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-25.pdf","version":1,"fields":{"type":"labor","no":"025/2026/HĐLĐ","code":"NV-0002","name":"Lê Quang Minh","dept":"Kinh doanh","title":"Trưởng phòng Kinh doanh","start":"2026-02-05","end":"2028-02-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"025/2026/HĐLĐ","code":"NV-0002","name":"Lê Quang Minh","dept":"Kinh doanh","title":"Trưởng phòng Kinh doanh","start":"2026-02-05","end":"2028-02-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-02-05T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"self":true,"files":{"luu":"HS-0025/luu.jpg","goc":"HS-0025/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0025', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0026', '{"id":"HS-0026","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-26.pdf","version":1,"fields":{"type":"nda","no":"026/2026/BMTT","code":"NV-0008","name":"Mai Phương Thảo","dept":"Hành chính-HR","title":"Trưởng phòng Hành chính-HR","start":"2026-08-24","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"026/2026/BMTT","code":"NV-0008","name":"Mai Phương Thảo","dept":"Hành chính-HR","title":"Trưởng phòng Hành chính-HR","start":"2026-08-24","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-24T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"self":true,"files":{"luu":"HS-0026/luu.jpg","goc":"HS-0026/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0027', '{"id":"HS-0027","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-27.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2021-09-19","end":"2041-09-14","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2021-09-19","end":"2041-09-14","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-01-01T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0027/cccd.jpg","goc":"HS-0027/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0028', '{"id":"HS-0028","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-28.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2024-09-23","end":"2043-08-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2024-09-23","end":"2043-08-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-29T16:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0028/cccd.jpg","goc":"HS-0028/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0029', '{"id":"HS-0029","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-29.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2025-01-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0932 592 808","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 37 đường Láng Hạ, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2025-01-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0932 592 808","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 37 đường Láng Hạ, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-01-01T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0029/phieu.jpg","goc":"HS-0029/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0029', '{"fields":{"bank":"Techcombank","account":"102125674812","holder":"NGUYEN VAN A","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"},"doc":{"bank":"Techcombank","account":"102125674812","holder":"NGUYEN VAN A","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0030', '{"id":"HS-0030","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-30.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2026-10-27","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0959 799 601","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 118 đường Cầu Giấy, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2026-10-27","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0959 799 601","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 118 đường Cầu Giấy, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-29T16:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0030/phieu.jpg","goc":"HS-0030/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0030', '{"fields":{"bank":"MB Bank","account":"102408443139","holder":"NGO HAI NAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"},"doc":{"bank":"MB Bank","account":"102408443139","holder":"NGO HAI NAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0031', '{"id":"HS-0031","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-31.pdf","version":1,"fields":{"type":"termination","no":"031/2026/QĐCD","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-30","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"termination","no":"031/2026/QĐCD","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-30","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-12-02T04:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0031/luu.jpg","goc":"HS-0031/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0032', '{"id":"HS-0032","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-32.pdf","version":1,"fields":{"type":"cv","no":"032/2025/SYLL","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2025-10-28","end":"","parent":"","dob":"1995-04-12","phone":"0904 510 051","email":"quan.pham@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"032/2025/SYLL","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2025-10-28","end":"","parent":"","dob":"1995-04-12","phone":"0904 510 051","email":"quan.pham@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-28T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0032/luu.jpg","goc":"HS-0032/goc.pdf"},"skills":["Python","React","Docker","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0033', '{"id":"HS-0033","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-33.pdf","version":1,"fields":{"type":"degree","no":"033/2025/BC","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2025-10-28","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"033/2025/BC","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2025-10-28","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-28T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0033/luu.jpg","goc":"HS-0033/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0034', '{"id":"HS-0034","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-34.pdf","version":1,"fields":{"type":"trial","no":"034/2025/HĐTV","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2025-11-02","end":"2026-01-01","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"034/2025/HĐTV","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2025-11-02","end":"2026-01-01","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-11-02T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0034/luu.jpg","goc":"HS-0034/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0034', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0035', '{"id":"HS-0035","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-35.pdf","version":1,"fields":{"type":"labor","no":"035/2026/HĐLĐ","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-01-02","end":"2027-10-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"035/2026/HĐLĐ","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-01-02","end":"2027-10-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-01-02T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0035/luu.jpg","goc":"HS-0035/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0035', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0036', '{"id":"HS-0036","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-36.pdf","version":1,"fields":{"type":"health","no":"036/2026/GKSK","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"036/2026/GKSK","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0036/luu.jpg","goc":"HS-0036/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0037', '{"id":"HS-0037","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-37.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T14:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0037/cccd.jpg","goc":"HS-0037/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0038', '{"id":"HS-0038","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-38.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"","start":"2026-01-06","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0971 391 409","home":"Xóm 7, xã Yên Hòa, huyện Yên Mô, Hải Phòng","addr":"Số 154 đường Cầu Giấy, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"","start":"2026-01-06","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0971 391 409","home":"Xóm 7, xã Yên Hòa, huyện Yên Mô, Hải Phòng","addr":"Số 154 đường Cầu Giấy, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T10:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0038/phieu.jpg","goc":"HS-0038/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0038', '{"fields":{"bank":"BIDV","account":"102534117951","holder":"PHAM MINH QUAN","taxid":"Có","clinic":"Bệnh viện E","deps":"0"},"doc":{"bank":"BIDV","account":"102534117951","holder":"PHAM MINH QUAN","taxid":"Có","clinic":"Bệnh viện E","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0039', '{"id":"HS-0039","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-39.pdf","version":1,"fields":{"type":"nda","no":"039/2026/BMTT","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-01-02","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"039/2026/BMTT","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-01-02","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-01-02T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0039/luu.jpg","goc":"HS-0039/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0040', '{"id":"HS-0040","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-40.pdf","version":1,"fields":{"type":"annex","no":"040/2026/PLHĐ","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-10-18","end":"2027-10-28","parent":"HS-0035","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"040/2026/PLHĐ","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Kỹ sư Backend","start":"2026-10-18","end":"2027-10-28","parent":"HS-0035","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0040/luu.jpg","goc":"HS-0040/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0040', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0041', '{"id":"HS-0041","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-41.pdf","version":1,"fields":{"type":"cv","no":"041/2025/SYLL","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-10-13","end":"","parent":"","dob":"1997-08-22","phone":"0904 510 052","email":"linh.nguyen@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"041/2025/SYLL","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-10-13","end":"","parent":"","dob":"1997-08-22","phone":"0904 510 052","email":"linh.nguyen@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-13T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0041/luu.jpg","goc":"HS-0041/goc.pdf"},"skills":["React","Docker","JavaScript","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0042', '{"id":"HS-0042","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-42.pdf","version":1,"fields":{"type":"degree","no":"042/2025/BC","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-10-13","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"042/2025/BC","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-10-13","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-13T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0042/luu.jpg","goc":"HS-0042/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0043', '{"id":"HS-0043","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-43.pdf","version":1,"fields":{"type":"trial","no":"043/2025/HĐTV","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-10-18","end":"2025-12-17","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"043/2025/HĐTV","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-10-18","end":"2025-12-17","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0043/luu.jpg","goc":"HS-0043/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0043', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0044', '{"id":"HS-0044","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-44.pdf","version":1,"fields":{"type":"labor","no":"044/2025/HĐLĐ","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-12-18","end":"2027-11-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"044/2025/HĐLĐ","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-12-18","end":"2027-11-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-12-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0044/luu.jpg","goc":"HS-0044/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0044', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0045', '{"id":"HS-0045","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-45.pdf","version":1,"fields":{"type":"health","no":"045/2026/GKSK","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"045/2026/GKSK","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0045/luu.jpg","goc":"HS-0045/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0046', '{"id":"HS-0046","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-46.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T13:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0046/cccd.jpg","goc":"HS-0046/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0047', '{"id":"HS-0047","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-47.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"","start":"2025-12-22","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Đỗ Thị Mai","sos_rel":"Chị gái","sos_phone":"0972 432 468","home":"Xóm 8, xã Yên Hòa, huyện Yên Mô, Bắc Ninh","addr":"Số 157 đường Kim Mã, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"","start":"2025-12-22","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Đỗ Thị Mai","sos_rel":"Chị gái","sos_phone":"0972 432 468","home":"Xóm 8, xã Yên Hòa, huyện Yên Mô, Bắc Ninh","addr":"Số 157 đường Kim Mã, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T09:37:02.692Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0047/phieu.jpg","goc":"HS-0047/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0047', '{"fields":{"bank":"Techcombank","account":"102544590852","holder":"NGUYEN NGOC LINH","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"1"},"doc":{"bank":"Techcombank","account":"102544590852","holder":"NGUYEN NGOC LINH","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"1"}}'::jsonb);
insert into public.records (id, data) values ('HS-0048', '{"id":"HS-0048","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-48.pdf","version":1,"fields":{"type":"nda","no":"048/2025/BMTT","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-12-18","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"048/2025/BMTT","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2025-12-18","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-12-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0048/luu.jpg","goc":"HS-0048/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0049', '{"id":"HS-0049","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-49.pdf","version":1,"fields":{"type":"cv","no":"049/2025/SYLL","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-09-28","end":"","parent":"","dob":"1993-11-05","phone":"0904 510 053","email":"phuc.tran@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"049/2025/SYLL","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-09-28","end":"","parent":"","dob":"1993-11-05","phone":"0904 510 053","email":"phuc.tran@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-28T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0049/luu.jpg","goc":"HS-0049/goc.pdf"},"skills":["Docker","JavaScript","SQL","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0050', '{"id":"HS-0050","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-50.pdf","version":1,"fields":{"type":"degree","no":"050/2025/BC","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-09-28","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"050/2025/BC","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-09-28","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-28T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0050/luu.jpg","goc":"HS-0050/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0051', '{"id":"HS-0051","candidate":"","status":"stored","at":"2026-12-02T09:37:02.692Z","file":"ho-so-51.pdf","version":1,"fields":{"type":"trial","no":"051/2025/HĐTV","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-10-03","end":"2025-12-02","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"051/2025/HĐTV","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-10-03","end":"2025-12-02","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-03T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.692Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0051/luu.jpg","goc":"HS-0051/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0051', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0052', '{"id":"HS-0052","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-52.pdf","version":1,"fields":{"type":"labor","no":"052/2025/HĐLĐ","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-12-17","end":"2026-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"052/2025/HĐLĐ","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-12-17","end":"2026-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-12-17T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0052/luu.jpg","goc":"HS-0052/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0052', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0053', '{"id":"HS-0053","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-53.pdf","version":1,"fields":{"type":"health","no":"053/2026/GKSK","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"053/2026/GKSK","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0053/luu.jpg","goc":"HS-0053/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0054', '{"id":"HS-0054","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-54.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T12:37:02.693Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0054/cccd.jpg","goc":"HS-0054/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0055', '{"id":"HS-0055","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-55.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"","start":"2025-12-07","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Vũ Văn Toàn","sos_rel":"Anh trai","sos_phone":"0973 473 527","home":"Xóm 9, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 160 đường Giải Phóng, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"","start":"2025-12-07","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Vũ Văn Toàn","sos_rel":"Anh trai","sos_phone":"0973 473 527","home":"Xóm 9, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 160 đường Giải Phóng, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T08:37:02.693Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0055/phieu.jpg","goc":"HS-0055/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0055', '{"fields":{"bank":"VietinBank","account":"102555063753","holder":"TRAN HOANG PHUC","taxid":"Có","clinic":"Bệnh viện Đa khoa Đức Giang","deps":"2"},"doc":{"bank":"VietinBank","account":"102555063753","holder":"TRAN HOANG PHUC","taxid":"Có","clinic":"Bệnh viện Đa khoa Đức Giang","deps":"2"}}'::jsonb);
insert into public.records (id, data) values ('HS-0056', '{"id":"HS-0056","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-56.pdf","version":1,"fields":{"type":"nda","no":"056/2025/BMTT","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-12-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"056/2025/BMTT","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2025-12-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-12-03T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0056/luu.jpg","goc":"HS-0056/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0057', '{"id":"HS-0057","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-57.pdf","version":1,"fields":{"type":"annex","no":"057/2026/PLHĐ","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2026-10-18","end":"2026-12-16","parent":"HS-0052","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"057/2026/PLHĐ","code":"NV-0053","name":"Trần Hoàng Phúc","dept":"CNTT","title":"Chuyên viên DevOps","start":"2026-10-18","end":"2026-12-16","parent":"HS-0052","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0057/luu.jpg","goc":"HS-0057/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0057', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0058', '{"id":"HS-0058","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-58.pdf","version":1,"fields":{"type":"cv","no":"058/2025/SYLL","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-09-13","end":"","parent":"","dob":"1992-06-18","phone":"0904 510 054","email":"nhi.vu@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"058/2025/SYLL","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-09-13","end":"","parent":"","dob":"1992-06-18","phone":"0904 510 054","email":"nhi.vu@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-13T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0058/luu.jpg","goc":"HS-0058/goc.pdf"},"skills":["Thuyết trình","Bán hàng B2B","Đàm phán","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0059', '{"id":"HS-0059","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-59.pdf","version":1,"fields":{"type":"degree","no":"059/2025/BC","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-09-13","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"059/2025/BC","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-09-13","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-13T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0059/luu.jpg","goc":"HS-0059/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0060', '{"id":"HS-0060","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-60.pdf","version":1,"fields":{"type":"trial","no":"060/2025/HĐTV","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-09-18","end":"2025-11-17","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"060/2025/HĐTV","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-09-18","end":"2025-11-17","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0060/luu.jpg","goc":"HS-0060/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0060', '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0061', '{"id":"HS-0061","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-61.pdf","version":1,"fields":{"type":"labor","no":"061/2025/HĐLĐ","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-11-18","end":"2027-11-27","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"061/2025/HĐLĐ","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-11-18","end":"2027-11-27","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-11-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0061/luu.jpg","goc":"HS-0061/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0061', '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0062', '{"id":"HS-0062","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-62.pdf","version":1,"fields":{"type":"health","no":"062/2026/GKSK","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"062/2026/GKSK","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0062/luu.jpg","goc":"HS-0062/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0063', '{"id":"HS-0063","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-63.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T11:37:02.693Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0063/cccd.jpg","goc":"HS-0063/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0064', '{"id":"HS-0064","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-64.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"","start":"2025-11-22","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0974 514 586","home":"Xóm 1, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 163 đường Láng Hạ, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"","start":"2025-11-22","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0974 514 586","home":"Xóm 1, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 163 đường Láng Hạ, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T07:37:02.693Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0064/phieu.jpg","goc":"HS-0064/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0064', '{"fields":{"bank":"MB Bank","account":"102565536654","holder":"VU THAO NHI","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"},"doc":{"bank":"MB Bank","account":"102565536654","holder":"VU THAO NHI","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0065', '{"id":"HS-0065","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-65.pdf","version":1,"fields":{"type":"nda","no":"065/2025/BMTT","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-11-18","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"065/2025/BMTT","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Trưởng nhóm Kinh doanh","start":"2025-11-18","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-11-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0065/luu.jpg","goc":"HS-0065/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0066', '{"id":"HS-0066","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-66.pdf","version":1,"fields":{"type":"cv","no":"066/2025/SYLL","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-08-29","end":"","parent":"","dob":"1996-01-29","phone":"0904 510 055","email":"dat.le@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"066/2025/SYLL","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-08-29","end":"","parent":"","dob":"1996-01-29","phone":"0904 510 055","email":"dat.le@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-29T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0066/luu.jpg","goc":"HS-0066/goc.pdf"},"skills":["Bán hàng B2B","Đàm phán","Chăm sóc khách hàng","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0067', '{"id":"HS-0067","candidate":"","status":"stored","at":"2026-12-02T09:37:02.693Z","file":"ho-so-67.pdf","version":1,"fields":{"type":"degree","no":"067/2025/BC","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-08-29","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"067/2025/BC","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-08-29","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-29T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.693Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0067/luu.jpg","goc":"HS-0067/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0068', '{"id":"HS-0068","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-68.pdf","version":1,"fields":{"type":"trial","no":"068/2025/HĐTV","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-09-03","end":"2025-11-02","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"068/2025/HĐTV","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-09-03","end":"2025-11-02","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-03T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0068/luu.jpg","goc":"HS-0068/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0068', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0069', '{"id":"HS-0069","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-69.pdf","version":1,"fields":{"type":"labor","no":"069/2025/HĐLĐ","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-11-03","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"069/2025/HĐLĐ","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-11-03","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-11-03T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0069/luu.jpg","goc":"HS-0069/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0069', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0070', '{"id":"HS-0070","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-70.pdf","version":1,"fields":{"type":"health","no":"070/2026/GKSK","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"070/2026/GKSK","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0070/luu.jpg","goc":"HS-0070/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0071', '{"id":"HS-0071","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-71.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T10:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0071/cccd.jpg","goc":"HS-0071/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0072', '{"id":"HS-0072","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-72.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"","start":"2025-11-07","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Trần Văn Bình","sos_rel":"Bố","sos_phone":"0975 555 645","home":"Xóm 2, xã Yên Hòa, huyện Yên Mô, Nam Định","addr":"Số 166 đường Trần Duy Hưng, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"","start":"2025-11-07","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Trần Văn Bình","sos_rel":"Bố","sos_phone":"0975 555 645","home":"Xóm 2, xã Yên Hòa, huyện Yên Mô, Nam Định","addr":"Số 166 đường Trần Duy Hưng, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T06:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0072/phieu.jpg","goc":"HS-0072/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0072', '{"fields":{"bank":"Vietcombank","account":"102576009555","holder":"LE THANH DAT","taxid":"Có","clinic":"Bệnh viện Bạch Mai","deps":"1"},"doc":{"bank":"Vietcombank","account":"102576009555","holder":"LE THANH DAT","taxid":"Có","clinic":"Bệnh viện Bạch Mai","deps":"1"}}'::jsonb);
insert into public.records (id, data) values ('HS-0073', '{"id":"HS-0073","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-73.pdf","version":1,"fields":{"type":"nda","no":"073/2025/BMTT","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-11-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"073/2025/BMTT","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2025-11-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-11-03T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0073/luu.jpg","goc":"HS-0073/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0074', '{"id":"HS-0074","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-74.pdf","version":1,"fields":{"type":"annex","no":"074/2026/PLHĐ","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2026-10-18","end":"2027-12-07","parent":"HS-0069","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"074/2026/PLHĐ","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Chuyên viên B2B","start":"2026-10-18","end":"2027-12-07","parent":"HS-0069","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0074/luu.jpg","goc":"HS-0074/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0074', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0075', '{"id":"HS-0075","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-75.pdf","version":1,"fields":{"type":"cv","no":"075/2025/SYLL","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-08-14","end":"","parent":"","dob":"1998-09-14","phone":"0904 510 056","email":"huong.bui@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"075/2025/SYLL","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-08-14","end":"","parent":"","dob":"1998-09-14","phone":"0904 510 056","email":"huong.bui@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-14T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0075/luu.jpg","goc":"HS-0075/goc.pdf"},"skills":["Đàm phán","Chăm sóc khách hàng","CRM","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0076', '{"id":"HS-0076","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-76.pdf","version":1,"fields":{"type":"degree","no":"076/2025/BC","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-08-14","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"076/2025/BC","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-08-14","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-14T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0076/luu.jpg","goc":"HS-0076/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0077', '{"id":"HS-0077","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-77.pdf","version":1,"fields":{"type":"trial","no":"077/2025/HĐTV","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-08-19","end":"2025-10-18","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"077/2025/HĐTV","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-08-19","end":"2025-10-18","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-19T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0077/luu.jpg","goc":"HS-0077/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0077', '{"fields":{"salary":"17.000.000"},"doc":{"salary":"17.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0078', '{"id":"HS-0078","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-78.pdf","version":1,"fields":{"type":"labor","no":"078/2025/HĐLĐ","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-12-17","end":"2026-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"078/2025/HĐLĐ","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-12-17","end":"2026-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-12-17T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0078/luu.jpg","goc":"HS-0078/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0078', '{"fields":{"salary":"17.000.000"},"doc":{"salary":"17.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0079', '{"id":"HS-0079","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-79.pdf","version":1,"fields":{"type":"health","no":"079/2026/GKSK","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"079/2026/GKSK","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0079/luu.jpg","goc":"HS-0079/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0080', '{"id":"HS-0080","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-80.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T09:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0080/cccd.jpg","goc":"HS-0080/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0081', '{"id":"HS-0081","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-81.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"","start":"2025-10-23","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Lê Thị Hoa","sos_rel":"Vợ","sos_phone":"0976 596 704","home":"Xóm 3, xã Yên Hòa, huyện Yên Mô, Thanh Hóa","addr":"Số 169 đường Nguyễn Trãi, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"","start":"2025-10-23","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Lê Thị Hoa","sos_rel":"Vợ","sos_phone":"0976 596 704","home":"Xóm 3, xã Yên Hòa, huyện Yên Mô, Thanh Hóa","addr":"Số 169 đường Nguyễn Trãi, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T05:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0081/phieu.jpg","goc":"HS-0081/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0081', '{"fields":{"bank":"BIDV","account":"102586482456","holder":"BUI THU HUONG","taxid":"Có","clinic":"Bệnh viện E","deps":"2"},"doc":{"bank":"BIDV","account":"102586482456","holder":"BUI THU HUONG","taxid":"Có","clinic":"Bệnh viện E","deps":"2"}}'::jsonb);
insert into public.records (id, data) values ('HS-0082', '{"id":"HS-0082","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-82.pdf","version":1,"fields":{"type":"nda","no":"082/2025/BMTT","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-10-19","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"082/2025/BMTT","code":"NV-0056","name":"Bùi Thu Hương","dept":"Kinh doanh","title":"Nhân viên CSKH","start":"2025-10-19","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-19T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0082/luu.jpg","goc":"HS-0082/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0083', '{"id":"HS-0083","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-83.pdf","version":1,"fields":{"type":"cv","no":"083/2025/SYLL","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-07-30","end":"","parent":"","dob":"1991-03-07","phone":"0904 510 057","email":"huy.dang@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"083/2025/SYLL","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-07-30","end":"","parent":"","dob":"1991-03-07","phone":"0904 510 057","email":"huy.dang@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-30T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0083/luu.jpg","goc":"HS-0083/goc.pdf"},"skills":["Thuế","Báo cáo tài chính","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0084', '{"id":"HS-0084","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-84.pdf","version":1,"fields":{"type":"degree","no":"084/2025/BC","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-07-30","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"084/2025/BC","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-07-30","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-30T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0084/luu.jpg","goc":"HS-0084/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0085', '{"id":"HS-0085","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-85.pdf","version":1,"fields":{"type":"trial","no":"085/2025/HĐTV","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-08-04","end":"2025-10-03","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"085/2025/HĐTV","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-08-04","end":"2025-10-03","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0085/luu.jpg","goc":"HS-0085/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0085', '{"fields":{"salary":"18.500.000"},"doc":{"salary":"18.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0086', '{"id":"HS-0086","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-86.pdf","version":1,"fields":{"type":"labor","no":"086/2025/HĐLĐ","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-10-04","end":"2027-12-27","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"086/2025/HĐLĐ","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-10-04","end":"2027-12-27","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0086/luu.jpg","goc":"HS-0086/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0086', '{"fields":{"salary":"18.500.000"},"doc":{"salary":"18.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0087', '{"id":"HS-0087","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-87.pdf","version":1,"fields":{"type":"health","no":"087/2026/GKSK","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"087/2026/GKSK","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0087/luu.jpg","goc":"HS-0087/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0088', '{"id":"HS-0088","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-88.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T08:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0088/cccd.jpg","goc":"HS-0088/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0089', '{"id":"HS-0089","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-89.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"","start":"2025-10-08","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0977 637 763","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Nghệ An","addr":"Số 172 đường Cầu Giấy, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"","start":"2025-10-08","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0977 637 763","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Nghệ An","addr":"Số 172 đường Cầu Giấy, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T04:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0089/phieu.jpg","goc":"HS-0089/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0089', '{"fields":{"bank":"Techcombank","account":"102596955357","holder":"DANG QUANG HUY","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"},"doc":{"bank":"Techcombank","account":"102596955357","holder":"DANG QUANG HUY","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0090', '{"id":"HS-0090","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-90.pdf","version":1,"fields":{"type":"nda","no":"090/2025/BMTT","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-10-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"090/2025/BMTT","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2025-10-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-10-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0090/luu.jpg","goc":"HS-0090/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0091', '{"id":"HS-0091","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-91.pdf","version":1,"fields":{"type":"annex","no":"091/2026/PLHĐ","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2026-10-18","end":"2027-12-27","parent":"HS-0086","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"091/2026/PLHĐ","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2026-10-18","end":"2027-12-27","parent":"HS-0086","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0091/luu.jpg","goc":"HS-0091/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0091', '{"fields":{"salary":"18.500.000"},"doc":{"salary":"18.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0092', '{"id":"HS-0092","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-92.pdf","version":1,"fields":{"type":"cv","no":"092/2025/SYLL","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-07-15","end":"","parent":"","dob":"1994-12-25","phone":"0904 510 058","email":"tam.hoang@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"092/2025/SYLL","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-07-15","end":"","parent":"","dob":"1994-12-25","phone":"0904 510 058","email":"tam.hoang@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-15T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0092/luu.jpg","goc":"HS-0092/goc.pdf"},"skills":["Báo cáo tài chính","Excel","Kế toán tổng hợp"]}'::jsonb);
insert into public.records (id, data) values ('HS-0093', '{"id":"HS-0093","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-93.pdf","version":1,"fields":{"type":"degree","no":"093/2025/BC","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-07-15","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"093/2025/BC","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-07-15","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-15T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0093/luu.jpg","goc":"HS-0093/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0094', '{"id":"HS-0094","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-94.pdf","version":1,"fields":{"type":"trial","no":"094/2025/HĐTV","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-07-20","end":"2025-09-18","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"094/2025/HĐTV","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-07-20","end":"2025-09-18","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-20T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0094/luu.jpg","goc":"HS-0094/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0094', '{"fields":{"salary":"20.000.000"},"doc":{"salary":"20.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0095', '{"id":"HS-0095","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-95.pdf","version":1,"fields":{"type":"labor","no":"095/2025/HĐLĐ","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-09-19","end":"2028-01-06","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"095/2025/HĐLĐ","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-09-19","end":"2028-01-06","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-19T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0095/luu.jpg","goc":"HS-0095/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0095', '{"fields":{"salary":"20.000.000"},"doc":{"salary":"20.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0096', '{"id":"HS-0096","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-96.pdf","version":1,"fields":{"type":"health","no":"096/2026/GKSK","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"096/2026/GKSK","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0096/luu.jpg","goc":"HS-0096/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0097', '{"id":"HS-0097","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-97.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T07:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0097/cccd.jpg","goc":"HS-0097/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0098', '{"id":"HS-0098","candidate":"","status":"stored","at":"2026-12-02T09:37:02.694Z","file":"ho-so-98.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"","start":"2025-09-23","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Đỗ Thị Mai","sos_rel":"Chị gái","sos_phone":"0978 678 822","home":"Xóm 5, xã Yên Hòa, huyện Yên Mô, Hải Phòng","addr":"Số 175 đường Kim Mã, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"","start":"2025-09-23","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Đỗ Thị Mai","sos_rel":"Chị gái","sos_phone":"0978 678 822","home":"Xóm 5, xã Yên Hòa, huyện Yên Mô, Hải Phòng","addr":"Số 175 đường Kim Mã, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T03:37:02.694Z","log":[{"at":"2026-12-01T08:37:02.694Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0098/phieu.jpg","goc":"HS-0098/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0098', '{"fields":{"bank":"VietinBank","account":"102607428258","holder":"HOANG THI THANH TAM","taxid":"Có","clinic":"Bệnh viện Đa khoa Đức Giang","deps":"1"},"doc":{"bank":"VietinBank","account":"102607428258","holder":"HOANG THI THANH TAM","taxid":"Có","clinic":"Bệnh viện Đa khoa Đức Giang","deps":"1"}}'::jsonb);
insert into public.records (id, data) values ('HS-0099', '{"id":"HS-0099","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-99.pdf","version":1,"fields":{"type":"nda","no":"099/2025/BMTT","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-09-19","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"099/2025/BMTT","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2025-09-19","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-19T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0099/luu.jpg","goc":"HS-0099/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0100', '{"id":"HS-0100","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-100.pdf","version":1,"fields":{"type":"cv","no":"100/2025/SYLL","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-06-30","end":"","parent":"","dob":"1996-07-03","phone":"0904 510 059","email":"tram.ngo@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"100/2025/SYLL","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-06-30","end":"","parent":"","dob":"1996-07-03","phone":"0904 510 059","email":"tram.ngo@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-06-30T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0100/luu.jpg","goc":"HS-0100/goc.pdf"},"skills":["Excel","Kế toán tổng hợp","MISA"]}'::jsonb);
insert into public.records (id, data) values ('HS-0101', '{"id":"HS-0101","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-101.pdf","version":1,"fields":{"type":"degree","no":"101/2025/BC","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-06-30","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"101/2025/BC","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-06-30","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-06-30T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0101/luu.jpg","goc":"HS-0101/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0102', '{"id":"HS-0102","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-102.pdf","version":1,"fields":{"type":"trial","no":"102/2025/HĐTV","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-07-05","end":"2025-09-03","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"102/2025/HĐTV","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-07-05","end":"2025-09-03","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-05T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0102/luu.jpg","goc":"HS-0102/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0102', '{"fields":{"salary":"21.500.000"},"doc":{"salary":"21.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0103', '{"id":"HS-0103","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-103.pdf","version":1,"fields":{"type":"labor","no":"103/2025/HĐLĐ","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-09-04","end":"2028-01-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"103/2025/HĐLĐ","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"Chuyên viên kiểm soát","start":"2025-09-04","end":"2028-01-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-09-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0103/luu.jpg","goc":"HS-0103/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0103', '{"fields":{"salary":"21.500.000"},"doc":{"salary":"21.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0104', '{"id":"HS-0104","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-104.pdf","version":1,"fields":{"type":"cv","no":"104/2025/SYLL","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-06-15","end":"","parent":"","dob":"1994-02-19","phone":"0904 510 060","email":"khoa.phan@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"104/2025/SYLL","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-06-15","end":"","parent":"","dob":"1994-02-19","phone":"0904 510 060","email":"khoa.phan@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-06-15T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0104/luu.jpg","goc":"HS-0104/goc.pdf"},"skills":["Tuyển dụng","Bảo hiểm xã hội","Luật lao động","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0105', '{"id":"HS-0105","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-105.pdf","version":1,"fields":{"type":"degree","no":"105/2025/BC","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-06-15","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"105/2025/BC","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-06-15","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-06-15T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0105/luu.jpg","goc":"HS-0105/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0106', '{"id":"HS-0106","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-106.pdf","version":1,"fields":{"type":"trial","no":"106/2025/HĐTV","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-06-20","end":"2025-08-19","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"106/2025/HĐTV","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-06-20","end":"2025-08-19","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-06-20T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0106/luu.jpg","goc":"HS-0106/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0106', '{"fields":{"salary":"8.000.000"},"doc":{"salary":"8.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0107', '{"id":"HS-0107","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-107.pdf","version":1,"fields":{"type":"labor","no":"107/2025/HĐLĐ","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-08-20","end":"2028-01-26","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"107/2025/HĐLĐ","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-08-20","end":"2028-01-26","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-20T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0107/luu.jpg","goc":"HS-0107/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0107', '{"fields":{"salary":"8.000.000"},"doc":{"salary":"8.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0108', '{"id":"HS-0108","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-108.pdf","version":1,"fields":{"type":"health","no":"108/2026/GKSK","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"108/2026/GKSK","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0108/luu.jpg","goc":"HS-0108/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0109', '{"id":"HS-0109","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-109.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T05:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0109/cccd.jpg","goc":"HS-0109/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0110', '{"id":"HS-0110","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-110.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"","start":"2025-08-24","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0980 760 940","home":"Xóm 7, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 181 đường Láng Hạ, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"","start":"2025-08-24","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0980 760 940","home":"Xóm 7, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 181 đường Láng Hạ, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T01:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0110/phieu.jpg","goc":"HS-0110/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0110', '{"fields":{"bank":"Vietcombank","account":"102628374060","holder":"PHAN ANH KHOA","taxid":"Có","clinic":"Bệnh viện Bạch Mai","deps":"0"},"doc":{"bank":"Vietcombank","account":"102628374060","holder":"PHAN ANH KHOA","taxid":"Có","clinic":"Bệnh viện Bạch Mai","deps":"0"}}'::jsonb);
insert into public.records (id, data) values ('HS-0111', '{"id":"HS-0111","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-111.pdf","version":1,"fields":{"type":"nda","no":"111/2025/BMTT","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-08-20","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"111/2025/BMTT","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2025-08-20","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-20T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0111/luu.jpg","goc":"HS-0111/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0112', '{"id":"HS-0112","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-112.pdf","version":1,"fields":{"type":"cv","no":"112/2025/SYLL","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-05-31","end":"","parent":"","dob":"1997-05-30","phone":"0904 510 061","email":"huyen.do@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"112/2025/SYLL","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-05-31","end":"","parent":"","dob":"1997-05-30","phone":"0904 510 061","email":"huyen.do@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-31T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0112/luu.jpg","goc":"HS-0112/goc.pdf"},"skills":["Bảo hiểm xã hội","Luật lao động","Tính lương","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0113', '{"id":"HS-0113","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-113.pdf","version":1,"fields":{"type":"degree","no":"113/2025/BC","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-05-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"113/2025/BC","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-05-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-31T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0113/luu.jpg","goc":"HS-0113/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0114', '{"id":"HS-0114","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-114.pdf","version":1,"fields":{"type":"trial","no":"114/2025/HĐTV","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-06-05","end":"2025-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"114/2025/HĐTV","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-06-05","end":"2025-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-06-05T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0114/luu.jpg","goc":"HS-0114/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0114', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0115', '{"id":"HS-0115","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-115.pdf","version":1,"fields":{"type":"labor","no":"115/2025/HĐLĐ","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-08-05","end":"2028-02-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"115/2025/HĐLĐ","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-08-05","end":"2028-02-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-05T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0115/luu.jpg","goc":"HS-0115/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0115', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0116', '{"id":"HS-0116","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-116.pdf","version":1,"fields":{"type":"health","no":"116/2026/GKSK","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"116/2026/GKSK","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2026-08-04","end":"2027-08-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-08-04T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0116/luu.jpg","goc":"HS-0116/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0117', '{"id":"HS-0117","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-117.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"","start":"2023-02-01","end":"2040-01-23","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T04:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0117/cccd.jpg","goc":"HS-0117/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0118', '{"id":"HS-0118","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-118.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"","start":"2025-08-09","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Trần Văn Bình","sos_rel":"Bố","sos_phone":"0981 801 999","home":"Xóm 8, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 184 đường Trần Duy Hưng, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"","start":"2025-08-09","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Trần Văn Bình","sos_rel":"Bố","sos_phone":"0981 801 999","home":"Xóm 8, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 184 đường Trần Duy Hưng, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T00:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0118/phieu.jpg","goc":"HS-0118/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0118', '{"fields":{"bank":"BIDV","account":"102638846961","holder":"DO KHANH HUYEN","taxid":"Có","clinic":"Bệnh viện E","deps":"1"},"doc":{"bank":"BIDV","account":"102638846961","holder":"DO KHANH HUYEN","taxid":"Có","clinic":"Bệnh viện E","deps":"1"}}'::jsonb);
insert into public.records (id, data) values ('HS-0119', '{"id":"HS-0119","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-119.pdf","version":1,"fields":{"type":"nda","no":"119/2025/BMTT","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-08-05","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"119/2025/BMTT","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2025-08-05","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-08-05T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0119/luu.jpg","goc":"HS-0119/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0120', '{"id":"HS-0120","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-120.pdf","version":1,"fields":{"type":"annex","no":"120/2026/PLHĐ","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2026-10-18","end":"2028-02-05","parent":"HS-0115","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"annex","no":"120/2026/PLHĐ","code":"NV-0061","name":"Đỗ Khánh Huyền","dept":"Hành chính-HR","title":"Chuyên viên Tuyển dụng","start":"2026-10-18","end":"2028-02-05","parent":"HS-0115","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-10-18T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0120/luu.jpg","goc":"HS-0120/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0120', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0121', '{"id":"HS-0121","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-121.pdf","version":1,"fields":{"type":"cv","no":"121/2025/SYLL","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-05-16","end":"","parent":"","dob":"1995-10-11","phone":"0904 510 062","email":"kiet.ly@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"121/2025/SYLL","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-05-16","end":"","parent":"","dob":"1995-10-11","phone":"0904 510 062","email":"kiet.ly@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-16T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0121/luu.jpg","goc":"HS-0121/goc.pdf"},"skills":["Git","Python","React","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0122', '{"id":"HS-0122","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-122.pdf","version":1,"fields":{"type":"degree","no":"122/2025/BC","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-05-16","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"122/2025/BC","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-05-16","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-16T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0122/luu.jpg","goc":"HS-0122/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0123', '{"id":"HS-0123","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-123.pdf","version":1,"fields":{"type":"trial","no":"123/2025/HĐTV","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-05-21","end":"2025-07-20","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"123/2025/HĐTV","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-05-21","end":"2025-07-20","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-21T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0123/luu.jpg","goc":"HS-0123/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0123', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0124', '{"id":"HS-0124","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-124.pdf","version":1,"fields":{"type":"labor","no":"124/2025/HĐLĐ","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-07-21","end":"2028-02-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"124/2025/HĐLĐ","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2025-07-21","end":"2028-02-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-21T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0124/luu.jpg","goc":"HS-0124/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0124', '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0125', '{"id":"HS-0125","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-125.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"","start":"2023-08-20","end":"2039-07-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"","start":"2023-08-20","end":"2039-07-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T20:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0125/cccd.jpg","goc":"HS-0125/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0126', '{"id":"HS-0126","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-126.pdf","version":1,"fields":{"type":"termination","no":"126/2026/QĐCD","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2026-11-06","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"termination","no":"126/2026/QĐCD","code":"NV-0062","name":"Lý Gia Kiệt","dept":"CNTT","title":"Chuyên viên QA","start":"2026-11-06","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-12-01T18:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0126/luu.jpg","goc":"HS-0126/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0127', '{"id":"HS-0127","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-127.pdf","version":1,"fields":{"type":"cv","no":"127/2025/SYLL","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-05-01","end":"","parent":"","dob":"1998-03-17","phone":"0904 510 063","email":"yen.to@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"127/2025/SYLL","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-05-01","end":"","parent":"","dob":"1998-03-17","phone":"0904 510 063","email":"yen.to@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-01T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0127/luu.jpg","goc":"HS-0127/goc.pdf"},"skills":["CRM","Thuyết trình","Bán hàng B2B","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0128', '{"id":"HS-0128","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-128.pdf","version":1,"fields":{"type":"degree","no":"128/2025/BC","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-05-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"128/2025/BC","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-05-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-01T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0128/luu.jpg","goc":"HS-0128/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0129', '{"id":"HS-0129","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-129.pdf","version":1,"fields":{"type":"trial","no":"129/2025/HĐTV","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-05-06","end":"2025-07-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"129/2025/HĐTV","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-05-06","end":"2025-07-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-05-06T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0129/luu.jpg","goc":"HS-0129/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0129', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0130', '{"id":"HS-0130","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-130.pdf","version":1,"fields":{"type":"labor","no":"130/2025/HĐLĐ","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-07-06","end":"2028-02-25","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"130/2025/HĐLĐ","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2025-07-06","end":"2028-02-25","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-07-06T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0130/luu.jpg","goc":"HS-0130/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0130', '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0131', '{"id":"HS-0131","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-131.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"","start":"2023-08-20","end":"2039-07-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"","start":"2023-08-20","end":"2039-07-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-28T20:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0131/cccd.jpg","goc":"HS-0131/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0132', '{"id":"HS-0132","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-132.pdf","version":1,"fields":{"type":"termination","no":"132/2026/QĐCD","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2026-11-05","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"termination","no":"132/2026/QĐCD","code":"NV-0063","name":"Tô Hải Yến","dept":"Kinh doanh","title":"Nhân viên Kinh doanh","start":"2026-11-05","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-12-01T18:37:02.695Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0132/luu.jpg","goc":"HS-0132/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0133', '{"id":"HS-0133","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-133.pdf","version":1,"fields":{"type":"cv","no":"133/2025/SYLL","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-04-16","end":"","parent":"","dob":"1995-08-09","phone":"0904 510 064","email":"manh.truong@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"133/2025/SYLL","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-04-16","end":"","parent":"","dob":"1995-08-09","phone":"0904 510 064","email":"manh.truong@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-04-16T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0133/luu.jpg","goc":"HS-0133/goc.pdf"},"skills":["Excel","Kế toán tổng hợp","MISA"]}'::jsonb);
insert into public.records (id, data) values ('HS-0134', '{"id":"HS-0134","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-134.pdf","version":1,"fields":{"type":"degree","no":"134/2025/BC","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-04-16","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"134/2025/BC","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-04-16","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-04-16T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0134/luu.jpg","goc":"HS-0134/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0135', '{"id":"HS-0135","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-135.pdf","version":1,"fields":{"type":"trial","no":"135/2025/HĐTV","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-04-21","end":"2025-06-20","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"135/2025/HĐTV","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-04-21","end":"2025-06-20","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-04-21T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0135/luu.jpg","goc":"HS-0135/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0135', '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0136', '{"id":"HS-0136","candidate":"","status":"stored","at":"2026-12-02T09:37:02.695Z","file":"ho-so-136.pdf","version":1,"fields":{"type":"labor","no":"136/2025/HĐLĐ","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-06-21","end":"2026-11-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"136/2025/HĐLĐ","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2025-06-21","end":"2026-11-12","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2025-06-21T02:00:00.000Z","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0136/luu.jpg","goc":"HS-0136/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0136', '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0137', '{"id":"HS-0137","candidate":"","status":"review","at":"2026-12-02T09:37:02.695Z","file":"ho-so-137.pdf","version":1,"fields":{"type":"labor","no":"137/2026/HĐLĐ","code":"NV-0065","name":"Nguyễn Tuấn Kiệt","dept":"CNTT","title":"Kỹ sư dữ liệu","start":"2026-12-07","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"137/2026/HĐLĐ","code":"NV-0065","name":"Nguyễn Tuấn Kiệt","dept":"CNTT","title":"Kỹ sư dữ liệu","start":"2026-12-07","end":"2027-12-07","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{"salary":"AI đọc chưa chắc"},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0137/luu.jpg","goc":"HS-0137/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0137', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0138', '{"id":"HS-0138","candidate":"","status":"review","at":"2026-12-02T09:37:02.695Z","file":"ho-so-138.pdf","version":1,"fields":{"type":"trial","no":"138/2026/HĐTV","code":"NV-0066","name":"Lê Phương Anh","dept":"Kinh doanh","title":"Chuyên viên đối tác","start":"2026-12-05","end":"2027-02-03","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"138/2026/HĐTV","code":"NV-0066","name":"Lê Phương Anh","dept":"Kinh doanh","title":"Chuyên viên đối tác","start":"2026-12-05","end":"2027-02-03","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{"title":"AI đọc chưa chắc"},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0138/luu.jpg","goc":"HS-0138/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0138', '{"fields":{"salary":"17.000.000"},"doc":{"salary":"17.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0139', '{"id":"HS-0139","candidate":"","status":"review","at":"2026-12-02T09:37:02.695Z","file":"ho-so-139.pdf","version":1,"fields":{"type":"cv","no":"139/2026/SYLL","code":"NV-0067","name":"Phạm Gia Linh","dept":"Kế toán","title":"Kế toán viên","start":"2026-11-30","end":"","parent":"","dob":"1997-04-15","phone":"0918 222 333","email":"nv-0067@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"cv","no":"139/2026/SYLL","code":"NV-0067","name":"Phạm Gia Linh","dept":"Kế toán","title":"Kế toán viên","start":"2026-11-30","end":"","parent":"","dob":"1997-04-15","phone":"0918 222 333","email":"nv-0067@example.com","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{"phone":"AI đọc chưa chắc"},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0139/luu.jpg","goc":"HS-0139/goc.pdf"},"skills":["Thuế","Báo cáo tài chính","Excel"]}'::jsonb);
insert into public.records (id, data) values ('HS-0140', '{"id":"HS-0140","candidate":"","status":"review","at":"2026-12-02T09:37:02.695Z","file":"ho-so-140.pdf","version":1,"fields":{"type":"degree","no":"140/2026/BC","code":"NV-0068","name":"Võ Minh Trí","dept":"Hành chính-HR","title":"Chuyên viên đào tạo","start":"2026-11-02","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"degree","no":"140/2026/BC","code":"NV-0068","name":"Võ Minh Trí","dept":"Hành chính-HR","title":"Chuyên viên đào tạo","start":"2026-11-02","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0140/luu.jpg","goc":"HS-0140/goc.pdf"},"skills":["Tiếng Anh"]}'::jsonb);
insert into public.records (id, data) values ('HS-0141', '{"id":"HS-0141","candidate":"","status":"review","at":"2026-12-02T09:37:02.695Z","file":"ho-so-141.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"","start":"2024-06-15","end":"2040-08-10","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"idcard","no":"","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"","start":"2024-06-15","end":"2040-08-10","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải bản sao cccd v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0141/cccd.jpg","goc":"HS-0141/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0142', '{"id":"HS-0142","candidate":"","status":"review","at":"2026-12-02T09:37:02.695Z","file":"ho-so-142.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"","start":"2026-12-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Vũ Văn Toàn","sos_rel":"Anh trai","sos_phone":"0979 719 881","home":"Xóm 6, xã Yên Hòa, huyện Yên Mô, Bắc Ninh","addr":"Số 178 đường Giải Phóng, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0059","name":"Ngô Bảo Trâm","dept":"Kế toán","title":"","start":"2026-12-01","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Vũ Văn Toàn","sos_rel":"Anh trai","sos_phone":"0979 719 881","home":"Xóm 6, xã Yên Hòa, huyện Yên Mô, Bắc Ninh","addr":"Số 178 đường Giải Phóng, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0142/phieu.jpg","goc":"HS-0142/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0142', '{"fields":{"bank":"MB Bank","account":"102617901159","holder":"NGO BAO TRAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"2"},"doc":{"bank":"MB Bank","account":"102617901159","holder":"NGO BAO TRAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"2"}}'::jsonb);
insert into public.records (id, data) values ('HS-0143', '{"id":"HS-0143","candidate":"","status":"returned","at":"2026-12-02T09:37:02.695Z","file":"ho-so-143.pdf","version":1,"fields":{"type":"labor","no":"143/2026/HĐLĐ","code":"NV-0069","name":"Đoàn Thị Mỹ Duyên","dept":"CNTT","title":"Lập trình viên","start":"2026-12-09","end":"2027-12-09","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"143/2026/HĐLĐ","code":"NV-0069","name":"Đoàn Thị Mỹ Duyên","dept":"CNTT","title":"Lập trình viên","start":"2026-12-09","end":"2027-12-09","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[{"id":1,"field":"title","who":"Trưởng phòng","at":"2026-12-02T09:37:02.695Z","version":1,"text":"Cần ghi rõ cấp bậc Middle Developer.","replies":[]}],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0143/luu.jpg","goc":"HS-0143/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0143', '{"fields":{"salary":"21.500.000"},"doc":{"salary":"21.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0144', '{"id":"HS-0144","candidate":"","status":"returned","at":"2026-12-02T09:37:02.695Z","file":"ho-so-144.pdf","version":1,"fields":{"type":"trial","no":"144/2026/HĐTV","code":"NV-0070","name":"Huỳnh Tấn Phát","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-06","end":"2027-02-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"144/2026/HĐTV","code":"NV-0070","name":"Huỳnh Tấn Phát","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-12-06","end":"2027-02-04","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[{"id":1,"field":"end","who":"Giám đốc","at":"2026-12-02T12:37:02.695Z","version":1,"text":"Ngày kết thúc thử việc vượt quá 60 ngày.","replies":[]}],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0144/luu.jpg","goc":"HS-0144/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0144', '{"fields":{"salary":"8.000.000"},"doc":{"salary":"8.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0145', '{"id":"HS-0145","candidate":"","status":"returned","at":"2026-12-02T09:37:02.695Z","file":"ho-so-145.pdf","version":1,"fields":{"type":"decision","no":"145/2026/QĐ","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán trưởng","start":"2026-12-12","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"decision","no":"145/2026/QĐ","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán trưởng","start":"2026-12-12","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[{"id":1,"field":"no","who":"Trưởng phòng","at":"2026-12-02T08:37:02.695Z","version":1,"text":"Kiểm tra lại số quyết định.","replies":[]}],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0145/luu.jpg","goc":"HS-0145/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0145', '{"fields":{"salary":"18.500.000"},"doc":{"salary":"18.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0146', '{"id":"HS-0146","candidate":"","status":"tp","at":"2026-12-02T09:37:02.695Z","file":"ho-so-146.pdf","version":1,"fields":{"type":"labor","no":"146/2026/HĐLĐ","code":"NV-0065","name":"Nguyễn Tuấn Kiệt","dept":"CNTT","title":"Kỹ sư dữ liệu","start":"2026-12-08","end":"2027-12-08","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"146/2026/HĐLĐ","code":"NV-0065","name":"Nguyễn Tuấn Kiệt","dept":"CNTT","title":"Kỹ sư dữ liệu","start":"2026-12-08","end":"2027-12-08","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0146/luu.jpg","goc":"HS-0146/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0146', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0147', '{"id":"HS-0147","candidate":"","status":"tp","at":"2026-12-02T09:37:02.695Z","file":"ho-so-147.pdf","version":1,"fields":{"type":"nda","no":"147/2026/BMTT","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2026-12-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"147/2026/BMTT","code":"NV-0052","name":"Nguyễn Ngọc Linh","dept":"CNTT","title":"Kỹ sư Frontend","start":"2026-12-04","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0147/luu.jpg","goc":"HS-0147/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0148', '{"id":"HS-0148","candidate":"","status":"tp","at":"2026-12-02T09:37:02.695Z","file":"ho-so-148.pdf","version":1,"fields":{"type":"trial","no":"148/2026/HĐTV","code":"NV-0066","name":"Lê Phương Anh","dept":"Kinh doanh","title":"Chuyên viên đối tác","start":"2026-12-07","end":"2027-02-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"148/2026/HĐTV","code":"NV-0066","name":"Lê Phương Anh","dept":"Kinh doanh","title":"Chuyên viên đối tác","start":"2026-12-07","end":"2027-02-05","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0148/luu.jpg","goc":"HS-0148/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0148', '{"fields":{"salary":"17.000.000"},"doc":{"salary":"17.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0149', '{"id":"HS-0149","candidate":"","status":"tp","at":"2026-12-02T09:37:02.695Z","file":"ho-so-149.pdf","version":1,"fields":{"type":"decision","no":"149/2026/QĐ","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Phó phòng Kinh doanh","start":"2026-12-14","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"decision","no":"149/2026/QĐ","code":"NV-0054","name":"Vũ Thảo Nhi","dept":"Kinh doanh","title":"Phó phòng Kinh doanh","start":"2026-12-14","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0149/luu.jpg","goc":"HS-0149/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0149', '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0150', '{"id":"HS-0150","candidate":"","status":"tp","at":"2026-12-02T09:37:02.695Z","file":"ho-so-150.pdf","version":1,"fields":{"type":"labor","no":"150/2026/HĐLĐ","code":"NV-0067","name":"Phạm Gia Linh","dept":"Kế toán","title":"Kế toán viên","start":"2026-12-10","end":"2027-12-10","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"150/2026/HĐLĐ","code":"NV-0067","name":"Phạm Gia Linh","dept":"Kế toán","title":"Kế toán viên","start":"2026-12-10","end":"2027-12-10","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.695Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0150/luu.jpg","goc":"HS-0150/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0150', '{"fields":{"salary":"18.500.000"},"doc":{"salary":"18.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0151', '{"id":"HS-0151","candidate":"","status":"tp","at":"2026-12-02T09:37:02.696Z","file":"ho-so-151.pdf","version":1,"fields":{"type":"health","no":"151/2026/GKSK","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2026-11-28","end":"2027-11-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"health","no":"151/2026/GKSK","code":"NV-0058","name":"Hoàng Thị Thanh Tâm","dept":"Kế toán","title":"Kế toán thuế","start":"2026-11-28","end":"2027-11-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0151/luu.jpg","goc":"HS-0151/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0152', '{"id":"HS-0152","candidate":"","status":"tp","at":"2026-12-02T09:37:02.696Z","file":"ho-so-152.pdf","version":1,"fields":{"type":"labor","no":"152/2026/HĐLĐ","code":"NV-0068","name":"Võ Minh Trí","dept":"Hành chính-HR","title":"Chuyên viên đào tạo","start":"2026-12-11","end":"2027-12-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"152/2026/HĐLĐ","code":"NV-0068","name":"Võ Minh Trí","dept":"Hành chính-HR","title":"Chuyên viên đào tạo","start":"2026-12-11","end":"2027-12-11","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0152/luu.jpg","goc":"HS-0152/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0152', '{"fields":{"salary":"20.000.000"},"doc":{"salary":"20.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0153', '{"id":"HS-0153","candidate":"","status":"gd","at":"2026-12-02T09:37:02.696Z","file":"ho-so-153.pdf","version":1,"fields":{"type":"labor","no":"153/2026/HĐLĐ","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Trưởng nhóm Backend","start":"2026-12-17","end":"2028-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"153/2026/HĐLĐ","code":"NV-0051","name":"Phạm Minh Quân","dept":"CNTT","title":"Trưởng nhóm Backend","start":"2026-12-17","end":"2028-12-16","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-12-02T04:37:02.695Z","files":{"luu":"HS-0153/luu.jpg","goc":"HS-0153/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0153', '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0154', '{"id":"HS-0154","candidate":"","status":"gd","at":"2026-12-02T09:37:02.696Z","file":"ho-so-154.pdf","version":1,"fields":{"type":"decision","no":"154/2026/QĐ","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Trưởng nhóm B2B","start":"2026-12-22","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"decision","no":"154/2026/QĐ","code":"NV-0055","name":"Lê Thành Đạt","dept":"Kinh doanh","title":"Trưởng nhóm B2B","start":"2026-12-22","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-12-02T07:37:02.695Z","files":{"luu":"HS-0154/luu.jpg","goc":"HS-0154/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0154', '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0155', '{"id":"HS-0155","candidate":"","status":"gd","at":"2026-12-02T09:37:02.696Z","file":"ho-so-155.pdf","version":1,"fields":{"type":"nda","no":"155/2026/BMTT","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2026-12-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"nda","no":"155/2026/BMTT","code":"NV-0057","name":"Đặng Quang Huy","dept":"Kế toán","title":"Kế toán tổng hợp","start":"2026-12-03","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-12-02T09:37:02.695Z","files":{"luu":"HS-0155/luu.jpg","goc":"HS-0155/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0156', '{"id":"HS-0156","candidate":"","status":"gd","at":"2026-12-02T09:37:02.696Z","file":"ho-so-156.pdf","version":1,"fields":{"type":"labor","no":"156/2026/HĐLĐ","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2026-12-16","end":"2028-12-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"156/2026/HĐLĐ","code":"NV-0060","name":"Phan Anh Khoa","dept":"Hành chính-HR","title":"Chuyên viên C&B","start":"2026-12-16","end":"2028-12-15","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-12-02T10:37:02.695Z","files":{"luu":"HS-0156/luu.jpg","goc":"HS-0156/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0156', '{"fields":{"salary":"8.000.000"},"doc":{"salary":"8.000.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0157', '{"id":"HS-0157","candidate":"","status":"gd","at":"2026-12-02T09:37:02.696Z","file":"ho-so-157.pdf","version":1,"fields":{"type":"trial","no":"157/2026/HĐTV","code":"NV-0007","name":"Đoàn Minh Khang","dept":"CNTT","title":"Trưởng phòng CNTT","start":"2026-12-20","end":"2027-02-18","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"157/2026/HĐTV","code":"NV-0007","name":"Đoàn Minh Khang","dept":"CNTT","title":"Trưởng phòng CNTT","start":"2026-12-20","end":"2027-02-18","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"self":true,"files":{"luu":"HS-0157/luu.jpg","goc":"HS-0157/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0157', '{"fields":{"salary":"18.500.000"},"doc":{"salary":"18.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0158', '{"id":"HS-0158","candidate":"","status":"gd","at":"2026-12-02T09:37:02.696Z","file":"ho-so-158.pdf","version":1,"fields":{"type":"termination","no":"158/2026/QĐCD","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2026-12-14","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"termination","no":"158/2026/QĐCD","code":"NV-0064","name":"Trương Đức Mạnh","dept":"Kế toán","title":"Kế toán công nợ","start":"2026-12-14","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"tpOk":"2026-12-02T11:37:02.695Z","files":{"luu":"HS-0158/luu.jpg","goc":"HS-0158/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records (id, data) values ('HS-0159', '{"id":"HS-0159","candidate":"","status":"cancelled","at":"2026-12-02T09:37:02.696Z","file":"ho-so-159.pdf","version":1,"fields":{"type":"trial","no":"159/2026/HĐTV","code":"NV-0069","name":"Đoàn Thị Mỹ Duyên","dept":"CNTT","title":"Lập trình viên","start":"2026-10-23","end":"2026-12-22","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"trial","no":"159/2026/HĐTV","code":"NV-0069","name":"Đoàn Thị Mỹ Duyên","dept":"CNTT","title":"Lập trình viên","start":"2026-10-23","end":"2026-12-22","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0159/luu.jpg","goc":"HS-0159/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0159', '{"fields":{"salary":"21.500.000"},"doc":{"salary":"21.500.000"}}'::jsonb);
insert into public.records (id, data) values ('HS-0160', '{"id":"HS-0160","candidate":"","status":"cancelled","at":"2026-12-02T09:37:02.696Z","file":"ho-so-160.pdf","version":1,"fields":{"type":"labor","no":"160/2026/HĐLĐ","code":"NV-0070","name":"Huỳnh Tấn Phát","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-28","end":"2027-10-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"labor","no":"160/2026/HĐLĐ","code":"NV-0070","name":"Huỳnh Tấn Phát","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-10-28","end":"2027-10-28","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"","log":[{"at":"2026-12-01T08:37:02.696Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0160/luu.jpg","goc":"HS-0160/goc.pdf"},"skills":[]}'::jsonb);
insert into public.records_secret (id, data) values ('HS-0160', '{"fields":{"salary":"8.000.000"},"doc":{"salary":"8.000.000"}}'::jsonb);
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
