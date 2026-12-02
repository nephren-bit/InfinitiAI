-- Cập nhật project Supabase ĐÃ cài trước ngày 01/12/2026. Chạy sau cap-nhat-chi-che-cccd.sql và cap-nhat-ban-sao-cccd.sql.
-- Phiếu thông tin nhân viên và ô mật (105A–114A):
--   * Thêm bảng records_secret cho ô mật (lương, tài khoản, bảo hiểm): chỉ HR, Giám đốc đọc; chỉ HR ghi khi hồ sơ chưa lưu kho.
--   * Thêm kho ban-phieu cho ảnh phiếu thông tin, chỉ HR và Giám đốc xem.
--   * HR xác nhận phiếu thông tin là lưu kho luôn, như bản sao CCCD.
--   * Ghi mức lương của các hợp đồng, phụ lục, quyết định mẫu vào ô mật.
--   * Thêm 2 phiếu thông tin mẫu (NV-0012, NV-0039), mã hồ sơ nối tiếp mã đang có.
-- Dán toàn bộ vào SQL Editor rồi bấm Run. Chạy lại nhiều lần không sao.
-- Project cài mới thì không cần file này: cai-dat-cloud.sql đã gồm thay đổi.

begin;

create table if not exists public.records_secret (
  id text primary key references public.records (id),
  data jsonb not null default '{}'
);
alter table public.records_secret enable row level security;
drop policy if exists secret_read on public.records_secret;
drop policy if exists secret_add on public.records_secret;
drop policy if exists secret_edit on public.records_secret;
create policy secret_read on public.records_secret for select to authenticated using (
  public.my_role() in ('hr', 'gd') and exists (select 1 from public.records r where r.id = records_secret.id)
);

create policy secret_add on public.records_secret for insert to authenticated with check (
  public.my_role() = 'hr' and exists (select 1 from public.records r where r.id = records_secret.id and r.status in ('mask', 'review', 'returned'))
);

create policy secret_edit on public.records_secret for update to authenticated
  using (public.my_role() = 'hr' and exists (select 1 from public.records r where r.id = records_secret.id and r.status in ('mask', 'review', 'returned')))
  with check (public.my_role() = 'hr');

insert into storage.buckets (id, name, public, file_size_limit) values ('ban-phieu', 'ban-phieu', false, 15728640)
  on conflict (id) do nothing;
drop policy if exists cccd_read on storage.objects;
drop policy if exists han_che_read on storage.objects;
create policy han_che_read on storage.objects for select to authenticated using (
  bucket_id in ('ban-cccd', 'ban-phieu') and public.my_role() in ('hr', 'gd')
  and exists (select 1 from public.records r where r.id = split_part(name, '/', 1))
);

drop policy if exists files_add on storage.objects;
create policy files_add on storage.objects for insert to authenticated with check (
  bucket_id in ('ban-luu', 'ban-cccd', 'ban-phieu', 'ban-goc') and public.my_role() = 'hr'
);


create or replace function public.current_dept(p_code text) returns text
language sql stable security definer set search_path = public as $$
  select data->'fields'->>'dept' from public.records
  where code = p_code and status = 'stored' and data->'fields'->>'type' not in ('idcard', 'info')
    and data->'fields'->>'start' <= to_char(now(), 'YYYY-MM-DD')
  order by data->'fields'->>'start' desc limit 1
$$;

drop policy if exists records_hr on public.records;
create policy records_hr on public.records for update to authenticated
  using (public.my_role() = 'hr' and status not in ('stored', 'cancelled'))
  with check (public.my_role() = 'hr' and (status in ('mask', 'review', 'returned', 'tp', 'gd', 'cancelled')
    or (status = 'stored' and data->'fields'->>'type' in ('idcard', 'info'))));

create or replace function public.records_guard() returns trigger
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

-- Mức lương của hồ sơ mẫu (khớp theo mã nhân viên, loại, số văn bản).
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0022' and r.data->'fields'->>'type' = 'labor' and r.data->'fields'->>'no' = '002/2026/HĐLĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb from public.records r
  where r.code = 'NV-0023' and r.data->'fields'->>'type' = 'labor' and r.data->'fields'->>'no' = '003/2026/HĐLĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"14.000.000"},"doc":{"salary":"14.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0024' and r.data->'fields'->>'type' = 'trial' and r.data->'fields'->>'no' = '004/2026/HĐTV'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"15.500.000"},"doc":{"salary":"15.500.000"}}'::jsonb from public.records r
  where r.code = 'NV-0025' and r.data->'fields'->>'type' = 'labor' and r.data->'fields'->>'no' = '005/2026/HĐLĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb from public.records r
  where r.code = 'NV-0003' and r.data->'fields'->>'type' = 'labor' and r.data->'fields'->>'no' = '008/2026/HĐLĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0012' and r.data->'fields'->>'type' = 'trial' and r.data->'fields'->>'no' = '013/2025/HĐTV'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0012' and r.data->'fields'->>'type' = 'labor' and r.data->'fields'->>'no' = '014/2025/HĐLĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0012' and r.data->'fields'->>'type' = 'annex' and r.data->'fields'->>'no' = '016/2025/PLHĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0012' and r.data->'fields'->>'type' = 'annex' and r.data->'fields'->>'no' = '017/2026/PLHĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0012' and r.data->'fields'->>'type' = 'decision' and r.data->'fields'->>'no' = '018/2026/QĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0012' and r.data->'fields'->>'type' = 'annex' and r.data->'fields'->>'no' = '019/2026/PLHĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"12.500.000"},"doc":{"salary":"12.500.000"}}'::jsonb from public.records r
  where r.code = 'NV-0013' and r.data->'fields'->>'type' = 'labor' and r.data->'fields'->>'no' = '020/2026/HĐLĐ'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"21.500.000"},"doc":{"salary":"21.500.000"}}'::jsonb from public.records r
  where r.code = 'NV-0039' and r.data->'fields'->>'type' = 'trial' and r.data->'fields'->>'no' = '021/2026/HĐTV'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"9.500.000"},"doc":{"salary":"9.500.000"}}'::jsonb from public.records r
  where r.code = 'NV-0041' and r.data->'fields'->>'type' = 'trial' and r.data->'fields'->>'no' = '024/2026/HĐTV'
on conflict (id) do nothing;
insert into public.records_secret (id, data) select r.id, '{"fields":{"salary":"11.000.000"},"doc":{"salary":"11.000.000"}}'::jsonb from public.records r
  where r.code = 'NV-0002' and r.data->'fields'->>'type' = 'labor' and r.data->'fields'->>'no' = '025/2026/HĐLĐ'
on conflict (id) do nothing;

-- 2 phiếu thông tin mẫu, mã hồ sơ nối tiếp.
do $$
declare x text[]; r jsonb; n int; nid text;
begin
  foreach x slice 1 in array array[
    array['{"id":"HS-0029","candidate":"","status":"stored","at":"2026-11-30T13:28:03.438Z","file":"ho-so-29.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2024-12-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0932 592 808","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 37 đường Láng Hạ, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2024-12-31","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Nguyễn Thị Lan","sos_rel":"Mẹ","sos_phone":"0932 592 808","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Hà Nội","addr":"Số 37 đường Láng Hạ, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2024-12-31T02:00:00.000Z","log":[{"at":"2026-11-29T12:28:03.438Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0029/phieu.jpg","goc":"HS-0029/goc.pdf"},"skills":[]}', '{"fields":{"bank":"Techcombank","account":"102125674812","holder":"NGUYEN VAN A","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"},"doc":{"bank":"Techcombank","account":"102125674812","holder":"NGUYEN VAN A","taxid":"Có","clinic":"Bệnh viện Thanh Nhàn","deps":"0"}}'],
    array['{"id":"HS-0030","candidate":"","status":"stored","at":"2026-11-30T13:28:03.438Z","file":"ho-so-30.pdf","version":1,"fields":{"type":"info","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2026-10-26","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0959 799 601","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 118 đường Cầu Giấy, Hà Nội"},"doc":{"type":"info","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2026-10-26","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"Phạm Văn Hùng","sos_rel":"Chồng","sos_phone":"0959 799 601","home":"Xóm 4, xã Yên Hòa, huyện Yên Mô, Đà Nẵng","addr":"Số 118 đường Cầu Giấy, Hà Nội"},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T20:28:03.438Z","log":[{"at":"2026-11-29T12:28:03.438Z","who":"Hành chính-HR","text":"Tải phiếu thông tin nhân viên v1, HR xác nhận và lưu kho"}],"files":{"phieu":"HS-0030/phieu.jpg","goc":"HS-0030/goc.pdf"},"skills":[]}', '{"fields":{"bank":"MB Bank","account":"102408443139","holder":"NGO HAI NAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"},"doc":{"bank":"MB Bank","account":"102408443139","holder":"NGO HAI NAM","taxid":"Có","clinic":"Bệnh viện Xanh Pôn","deps":"0"}}']
  ] loop
    r := x[1]::jsonb;
    if not exists (select 1 from public.records where code = r->'fields'->>'code' and data->'fields'->>'type' = 'info') then
      select coalesce(max(substring(id from 4)::int), 0) + 1 into n from public.records where id ~ '^HS-[0-9]+$';
      nid := 'HS-' || lpad(n::text, 4, '0');
      insert into public.records (id, data) values (nid, replace(r::text, r->>'id', nid)::jsonb);
      insert into public.records_secret (id, data) values (nid, x[2]::jsonb);
    end if;
  end loop;
end $$;

commit;

-- Kiểm tra: phải ra co_kho_phieu = 1, phieu_thong_tin = 2, co_luong = 15.
select (select count(*) from storage.buckets where id = 'ban-phieu') as co_kho_phieu,
       (select count(*) from public.records where data->'fields'->>'type' = 'info') as phieu_thong_tin,
       (select count(*) from public.records_secret where data->'fields' ? 'salary') as co_luong;
