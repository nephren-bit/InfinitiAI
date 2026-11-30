# Triển khai bản chạy thật

App tĩnh nằm trên Vercel; dữ liệu, đăng nhập, file và phân quyền nằm trên Supabase.
Mọi dữ liệu demo là giả. Mật khẩu chung của tài khoản demo: `Demo@2026`.

## 1. Tạo Supabase trên cloud (khoảng 10 phút)

1. Vào supabase.com, tạo project mới. Chọn region **Singapore**, đặt mật khẩu database và tự giữ mật khẩu đó.
2. Mở **SQL Editor**, dán toàn bộ file `supabase/cai-dat-cloud.sql` rồi bấm **Run**. File này tạo bảng, phân quyền, 3 kho file, 8 tài khoản demo, 26 hồ sơ mẫu và danh mục kỹ năng.
3. Mở **Project Settings → API**, lấy:
   - **Project URL**.
   - **anon / publishable key**. Đây là khóa công khai.
   - Không lấy và không dán **service_role / secret key** vào đâu cả.
4. Sửa `app/assets/config.js`: thay `url` và `anonKey` bằng 2 giá trị vừa lấy.
5. Tải file của 26 hồ sơ mẫu lên kho. Script đăng nhập bằng tài khoản HR demo, không cần khóa bí mật:

   ```
   cd tools
   npm install
   node build-seed.mjs        # chỉ cần nếu chưa có thư mục tools/out/seed-files
   node upload-seed-files.mjs
   node check-rls.mjs --read-only   # kiểm tra phân quyền, không ghi dữ liệu: phải ra "15 ok, 0 lỗi"
   ```

### Đã cài trước ngày 30/11/2026?

Chạy thêm `supabase/cap-nhat-chi-che-cccd.sql` trong SQL Editor. File này chuyển sang chỉ che ảnh CCCD: Trưởng phòng xem chung bản che với HR, Giám đốc và thấy ngày sinh. Chạy lại nhiều lần không sao.

## 2. Đưa lên Vercel

Deploy thư mục `startbootstrap-sb-admin-2-gh-pages` dưới dạng trang tĩnh, không có bước build.
- File `vercel.json` đưa trang gốc về màn đăng nhập.
- File `.vercelignore` bỏ ra ngoài: `tools/`, `supabase/` và ảnh chụp.

Sau khi có link Vercel, vào Supabase **Authentication → URL Configuration**, đặt **Site URL** bằng link đó.

## 3. Chạy thử trên máy (không cần cloud)

Cần Docker Desktop đang chạy.

```
npx supabase@2 start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,realtime,mailpit,postgres-meta
npx supabase@2 db reset
node tools/upload-seed-files.mjs
python -m http.server 5500 --bind 127.0.0.1     # rồi mở http://127.0.0.1:5500/app/
node tools/e2e.mjs http://127.0.0.1:5500/app/     # test toàn bộ luồng trên Chrome
```

Khi chạy trên máy, `config.js` phải trỏ về `http://127.0.0.1:54321`, kèm anon key cục bộ lấy bằng `npx supabase@2 status`.

## Những gì đã chạy thật

| Phần | Cách làm |
|---|---|
| Đăng nhập | Supabase Auth. Quyền lấy từ bảng tài khoản: Admin đề nghị, Giám đốc duyệt |
| Phạm vi xem | RLS trên máy chủ: HR và GĐ xem toàn công ty; TP xem phòng mình, tính theo phòng hiện tại của nhân viên; Admin không xem hồ sơ |
| Bước duyệt | Trigger chặn: người duyệt không sửa được form, HR không tự lưu kho, GĐ không bỏ qua bước TP, hồ sơ đã lưu kho không sửa được |
| Đọc chữ | Tesseract.js chạy trên trình duyệt của HR. Quy tắc điền form cho 5 loại: thử việc, lao động, CV, giấy khám, bằng cấp |
| Che dữ liệu | Chỉ che ảnh CCCD. Một bản che duy nhất cho HR, Trưởng phòng, Giám đốc; lương và ngày sinh không che |
| File gốc | Nằm trong kho `ban-goc`, app chỉ được ghi, không ai đọc được qua app |
| Xem file | Link ký tên hết hạn sau 5 phút, có chữ chìm tên người xem, mỗi lượt xem ghi nhật ký |
| Tải về | Chỉ HR và GĐ; file có chữ chìm tên người tải, có ghi nhật ký |
| Kỹ năng | Gợi ý từ CV và bằng cấp theo danh mục; HR tick; kỹ năng mới gắn nhãn "Mới" và có kiểm tra gần trùng; tra cứu ai có kỹ năng gì |

## Giới hạn hiện tại

- Quy tắc đọc chữ viết cho mẫu giấy tờ của bộ dữ liệu giả. Giấy tờ thật có bố cục khác sẽ cần thêm quy tắc. Không đọc được chữ viết tay.
- Ba loại phụ lục, bảo mật và quyết định vẫn đọc được chữ, nhưng chưa được kiểm thử kỹ. HR kiểm tra form như bình thường.
- Chưa có màn gộp kỹ năng trùng và ma trận kỹ năng theo phòng.
- Gói Supabase miễn phí tự tạm dừng nếu không dùng khoảng một tuần.
