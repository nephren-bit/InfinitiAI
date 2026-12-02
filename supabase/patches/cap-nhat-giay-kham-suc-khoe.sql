-- Bản vá: giấy khám sức khỏe (212A–215A) cho project Supabase đã cài trước đó.
-- Chạy sau cap-nhat-nhan-vien-tu-sua.sql. Chạy lại nhiều lần không sao.

begin;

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

commit;
