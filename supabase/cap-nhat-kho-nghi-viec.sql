-- Cập nhật project Supabase ĐÃ cài trước ngày 01/12/2026. Chạy sau cap-nhat-phieu-thong-tin.sql.
-- Kho hồ sơ mở rộng (115A–120A):
--   * Thêm bảng settings (thời hạn lưu trữ sau khi nghỉ việc): mọi vai trò nghiệp vụ đọc, chỉ HR ghi.
--   * Thêm 1 quyết định chấm dứt hợp đồng mẫu (Phan Gia Bảo, NV-0041), mã hồ sơ nối tiếp mã đang có.
-- Loại hồ sơ "Quyết định chấm dứt hợp đồng" không cần đổi cấu trúc: đi qua duyệt như hợp đồng.
-- Dán toàn bộ vào SQL Editor rồi bấm Run. Chạy lại nhiều lần không sao.

begin;

create table if not exists public.settings (
  key text primary key,
  value jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
drop policy if exists settings_read on public.settings;
drop policy if exists settings_add on public.settings;
drop policy if exists settings_edit on public.settings;
create policy settings_read on public.settings for select to authenticated using (public.my_role() in ('hr', 'gd', 'tp'));
create policy settings_add on public.settings for insert to authenticated with check (public.my_role() = 'hr');
create policy settings_edit on public.settings for update to authenticated using (public.my_role() = 'hr') with check (public.my_role() = 'hr');

-- Quyết định chấm dứt hợp đồng mẫu.
do $$
declare r jsonb; n int; nid text;
begin
  foreach r in array array[
    '{"id":"HS-0031","candidate":"","status":"stored","at":"2026-11-30T14:19:26.442Z","file":"ho-so-31.pdf","version":1,"fields":{"type":"termination","no":"031/2026/QĐCD","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-29","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"doc":{"type":"termination","no":"031/2026/QĐCD","code":"NV-0041","name":"Phan Gia Bảo","dept":"Kinh doanh","title":"Nhân viên kinh doanh","start":"2026-11-29","end":"","parent":"","dob":"","phone":"","email":"","sos_name":"","sos_rel":"","sos_phone":"","home":"","addr":""},"flags":{},"checked":{},"masks":[],"comments":[],"storedAt":"2026-11-30T09:19:26.442Z","log":[{"at":"2026-11-29T13:19:26.442Z","who":"Hành chính-HR","text":"Tải hồ sơ v1"}],"files":{"luu":"HS-0031/luu.jpg","goc":"HS-0031/goc.pdf"},"skills":[]}'::jsonb
  ] loop
    if not exists (select 1 from public.records where code = r->'fields'->>'code' and data->'fields'->>'type' = 'termination') then
      select coalesce(max(substring(id from 4)::int), 0) + 1 into n from public.records where id ~ '^HS-[0-9]+$';
      nid := 'HS-' || lpad(n::text, 4, '0');
      insert into public.records (id, data) values (nid, replace(r::text, r->>'id', nid)::jsonb);
    end if;
  end loop;
end $$;

commit;

-- Kiểm tra: phải ra co_bang_cai_dat = 1, cham_dut = 1.
select (select count(*) from pg_tables where schemaname = 'public' and tablename = 'settings') as co_bang_cai_dat,
       (select count(*) from public.records where data->'fields'->>'type' = 'termination') as cham_dut,
       (select string_agg(id, ',') from public.records where data->'fields'->>'type' = 'termination') as ma_ho_so;
