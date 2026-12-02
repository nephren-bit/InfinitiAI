-- Bản vá P0 cho project Supabase đã cài trước đó. Chạy sau cap-nhat-cap-ma-nhan-vien.sql.
-- Có thể chạy lại nhiều lần.

begin;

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

commit;
