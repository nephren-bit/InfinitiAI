-- Bản vá: nhân viên tự cập nhật thông tin liên hệ (207A–211A) cho project Supabase đã cài trước đó.
-- Chạy sau cap-nhat-trang-nhan-vien.sql. Chạy lại nhiều lần không sao.

begin;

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

commit;
