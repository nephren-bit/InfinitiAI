-- Bản vá trang nhân viên (179A–195A) cho project Supabase đã cài trước đó. Chạy sau cap-nhat-hieu-nang-ky-nang.sql.
-- Thêm vai trò nv, hàm invite_employee, bảng submissions, kho ban-cho, hàm my_profile. Chạy lại nhiều lần không sao.

begin;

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

commit;
