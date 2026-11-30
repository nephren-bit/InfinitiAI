-- Cập nhật project Supabase ĐÃ cài trước ngày 30/11/2026 (đã chạy cai-dat-cloud.sql, có thể đã chạy cap-nhat-chi-che-cccd.sql).
-- Bản sao CCCD (101B, 102B, 103B, 104A):
--   * Thêm loại hồ sơ "Bản sao CCCD". Ảnh nằm ở kho mới ban-cccd, chỉ HR và Giám đốc xem.
--   * HR xác nhận bản sao CCCD là lưu kho luôn, không qua Trưởng phòng, Giám đốc.
--   * Không che nội dung nào nữa; số CCCD trong hợp đồng, CV để nguyên.
--   * Thêm 2 bản sao CCCD mẫu (Nguyễn Văn A NV-0012, Ngô Hải Nam NV-0039), mã hồ sơ nối tiếp mã đang có.
-- Dán toàn bộ vào SQL Editor rồi bấm Run. Chạy lại nhiều lần không sao.
-- Project cài mới thì không cần file này: cai-dat-cloud.sql đã gồm thay đổi.

begin;

-- Kho ảnh bản sao CCCD: chỉ HR và Giám đốc đọc được.
insert into storage.buckets (id, name, public, file_size_limit) values ('ban-cccd', 'ban-cccd', false, 15728640)
  on conflict (id) do nothing;
drop policy if exists cccd_read on storage.objects;
create policy cccd_read on storage.objects for select to authenticated using (
  bucket_id = 'ban-cccd' and public.my_role() in ('hr', 'gd')
  and exists (select 1 from public.records r where r.id = split_part(name, '/', 1))
);
drop policy if exists files_add on storage.objects;
create policy files_add on storage.objects for insert to authenticated with check (
  bucket_id in ('ban-luu', 'ban-cccd', 'ban-goc') and public.my_role() = 'hr'
);

create or replace function public.current_dept(p_code text) returns text
language sql stable security definer set search_path = public as $$
  select data->'fields'->>'dept' from public.records
  where code = p_code and status = 'stored' and data->'fields'->>'type' <> 'idcard'
    and data->'fields'->>'start' <= to_char(now(), 'YYYY-MM-DD')
  order by data->'fields'->>'start' desc limit 1
$$;

drop policy if exists records_hr on public.records;
create policy records_hr on public.records for update to authenticated
  using (public.my_role() = 'hr' and status not in ('stored', 'cancelled'))
  with check (public.my_role() = 'hr' and (status in ('mask', 'review', 'returned', 'tp', 'gd', 'cancelled')
    or (status = 'stored' and data->'fields'->>'type' = 'idcard')));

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
    -- Chỉ bản sao CCCD đang chờ rà soát, có ảnh thật trong kho ban-cccd, mới được HR lưu kho thẳng.
    if not (old.data->>'status' = 'review' and new.data->'fields'->>'type' = 'idcard'
            and exists (select 1 from storage.objects o where o.bucket_id = 'ban-cccd' and o.name = new.data->'files'->>'cccd')) then
      raise exception 'Bước duyệt không hợp lệ';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Lịch sử: bỏ chữ "che ảnh CCCD" vì không còn che.
update public.records set data = replace(data::text, ', đã che ảnh CCCD', '')::jsonb where data::text like '%, đã che ảnh CCCD%';
update public.records set data = replace(data::text, ', che ảnh CCCD', '')::jsonb where data::text like '%, che ảnh CCCD%';

-- 2 bản sao CCCD mẫu, mã hồ sơ nối tiếp.
do $$
declare r jsonb; n int; nid text;
begin
  foreach r in array array[
    '{"id":"HS-0027","candidate":"","status":"stored","at":"2026-11-30T06:48:58.692Z","file":"ho-so-27.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2021-09-17","end":"2041-09-12","parent":"","dob":"","phone":"","email":""},"doc":{"type":"idcard","no":"","code":"NV-0012","name":"Nguyễn Văn A","dept":"CNTT","title":"","start":"2021-09-17","end":"2041-09-12","parent":"","dob":"","phone":"","email":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2024-12-30T02:00:00.000Z","log":[{"at":"2026-11-29T05:48:58.692Z","who":"Hành chính-HR","text":"Tải bản sao CCCD v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0027/cccd.jpg","goc":"HS-0027/goc.pdf"},"skills":[]}'::jsonb,
    '{"id":"HS-0028","candidate":"","status":"stored","at":"2026-11-30T06:48:58.692Z","file":"ho-so-28.pdf","version":1,"fields":{"type":"idcard","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2024-09-21","end":"2043-08-13","parent":"","dob":"","phone":"","email":""},"doc":{"type":"idcard","no":"","code":"NV-0039","name":"Ngô Hải Nam","dept":"Kinh doanh","title":"","start":"2024-09-21","end":"2043-08-13","parent":"","dob":"","phone":"","email":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-27T13:48:58.692Z","log":[{"at":"2026-11-29T05:48:58.692Z","who":"Hành chính-HR","text":"Tải bản sao CCCD v1, HR xác nhận và lưu kho"}],"files":{"cccd":"HS-0028/cccd.jpg","goc":"HS-0028/goc.pdf"},"skills":[]}'::jsonb
  ] loop
    if not exists (select 1 from public.records where code = r->'fields'->>'code' and data->'fields'->>'type' = 'idcard') then
      select coalesce(max(substring(id from 4)::int), 0) + 1 into n from public.records where id ~ '^HS-[0-9]+$';
      nid := 'HS-' || lpad(n::text, 4, '0');
      insert into public.records (id, data) values (nid, replace(r::text, r->>'id', nid)::jsonb);
    end if;
  end loop;
end $$;

commit;

-- Kiểm tra: phải ra co_kho_cccd = 1 và ban_sao_cccd = 2.
select (select count(*) from storage.buckets where id = 'ban-cccd') as co_kho_cccd,
       (select count(*) from public.records where data->'fields'->>'type' = 'idcard') as ban_sao_cccd;
