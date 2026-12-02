-- Cập nhật project Supabase ĐÃ cài bằng cai-dat-cloud.sql trước ngày 30/11/2026.
-- Chỉ che ảnh CCCD (98A, 99A, 100B):
--   * Một bản che CCCD duy nhất (kho ban-luu) cho HR, Trưởng phòng, Giám đốc.
--   * File gốc vẫn ở kho khóa ban-goc, không ai đọc được qua app.
--   * Trưởng phòng thấy ngày sinh như mọi người.
-- Dán toàn bộ vào SQL Editor rồi bấm Run. Chạy lại nhiều lần không sao.
-- Project cài mới thì không cần file này: cai-dat-cloud.sql đã gồm thay đổi.

begin;

-- Trưởng phòng nhận đủ trường, kể cả ngày sinh.
create or replace view public.records_v with (security_invoker = true) as
  select id, data from public.records;

-- Trưởng phòng xem bản che CCCD của hồ sơ trong phạm vi của mình.
drop policy if exists luu_read on storage.objects;
create policy luu_read on storage.objects for select to authenticated using (
  bucket_id = 'ban-luu' and public.my_role() in ('hr', 'gd', 'tp')
  and exists (select 1 from public.records r where r.id = split_part(name, '/', 1))
);

-- Bỏ bản Trưởng phòng: không ai đọc hay ghi kho ban-tp nữa.
drop policy if exists tp_read on storage.objects;
drop policy if exists files_add on storage.objects;
create policy files_add on storage.objects for insert to authenticated with check (
  bucket_id in ('ban-luu', 'ban-goc') and public.my_role() = 'hr'
);

-- Hồ sơ không còn trỏ tới bản Trưởng phòng; sửa câu ghi trong lịch sử cho khớp.
update public.records set data = data #- '{files,tp}' where data->'files' ? 'tp';
update public.records
  set data = replace(data::text, ' (bản lưu) và lương, ngày sinh (bản Trưởng phòng)', '')::jsonb
  where data::text like '%(bản Trưởng phòng)%';
update public.records
  set data = replace(data::text, ' (bản lưu), lương và ngày sinh (bản Trưởng phòng)', '')::jsonb
  where data::text like '%(bản Trưởng phòng)%';

-- Trả HS-0003 về bước chờ Trưởng phòng (bài kiểm tra phân quyền đã chuyển nhầm sang chờ Giám đốc).
update public.records set data = jsonb_set(data, '{status}', '"tp"') where id = 'HS-0003' and status = 'gd';

commit;

-- Kiểm tra: phải ra 0 hồ sơ còn bản Trưởng phòng, HS-0003 ở trạng thái tp.
select (select count(*) from public.records where data->'files' ? 'tp') as con_ban_tp,
       (select status from public.records where id = 'HS-0003') as hs_0003;
