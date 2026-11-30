# Triển khai bản chạy thật

App tĩnh nằm trên Vercel; dữ liệu, đăng nhập, file và phân quyền nằm trên Supabase.
Mọi dữ liệu demo là giả. Mật khẩu chung của tài khoản demo: `Demo@2026`.

## 1. Tạo Supabase trên cloud (khoảng 10 phút)

1. Vào supabase.com, tạo project mới. Chọn region **Singapore**, đặt mật khẩu database và tự giữ mật khẩu đó.
2. Mở **SQL Editor**, dán toàn bộ file `supabase/cai-dat-cloud.sql` rồi bấm **Run**. File này tạo bảng, phân quyền, 3 kho file, 8 tài khoản demo, 31 hồ sơ mẫu (có 2 bản sao CCCD, 2 phiếu thông tin, 1 quyết định chấm dứt hợp đồng) và danh mục kỹ năng.
3. Mở **Project Settings → API**, lấy:
   - **Project URL**.
   - **anon / publishable key**. Đây là khóa công khai.
   - Không lấy và không dán **service_role / secret key** vào đâu cả.
4. Sửa `app/assets/config.js`: thay `url` và `anonKey` bằng 2 giá trị vừa lấy.
5. Tải file của các hồ sơ mẫu lên kho. Script đăng nhập bằng tài khoản HR demo, không cần khóa bí mật:

   ```
   cd tools
   npm install
   node build-seed.mjs        # chỉ cần nếu chưa có thư mục tools/out/seed-files
   node upload-seed-files.mjs
   node check-rls.mjs --read-only   # kiểm tra phân quyền, không ghi dữ liệu: phải ra "31 ok, 0 lỗi"
   ```

### Đã cài trước ngày 30/11/2026?

Chạy thêm trong SQL Editor, theo thứ tự (chạy lại nhiều lần không sao):
1. `supabase/cap-nhat-chi-che-cccd.sql`: bỏ bản Trưởng phòng, Trưởng phòng thấy ngày sinh.
2. `supabase/cap-nhat-ban-sao-cccd.sql`: thêm loại "Bản sao CCCD" và kho `ban-cccd`, bỏ việc che, thêm 2 bản sao CCCD mẫu.
3. `supabase/cap-nhat-phieu-thong-tin.sql`: thêm loại "Phiếu thông tin nhân viên", kho `ban-phieu`, bảng ô mật `records_secret` (lương, tài khoản, bảo hiểm), 2 phiếu mẫu.
4. `supabase/cap-nhat-kho-nghi-viec.sql`: bảng `settings` (thời hạn lưu trữ), 1 quyết định chấm dứt hợp đồng mẫu. Phải chạy trước khi deploy bản có Kho mở rộng.

Sau đó chạy `node upload-seed-files.mjs` để tải ảnh của các hồ sơ mẫu mới (file đã có thì bỏ qua).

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
| Bước duyệt | Trigger chặn: người duyệt không sửa được form, HR không tự lưu kho (trừ bản sao CCCD đã có ảnh), GĐ không bỏ qua bước TP, hồ sơ đã lưu kho không sửa được |
| Đọc chữ | Tesseract.js chạy trên trình duyệt của HR. Quy tắc điền form cho 7 loại: thử việc, lao động, CV, giấy khám, bằng cấp, bản sao CCCD, phiếu thông tin |
| Không che | Không che nội dung nào. Số CCCD trong hợp đồng, CV để nguyên. Bản lưu (kho `ban-luu`) cho HR, Trưởng phòng, Giám đốc |
| Bản sao CCCD | Loại hồ sơ riêng. Ảnh ở kho `ban-cccd`, máy chủ chỉ cấp link cho HR và Giám đốc; Trưởng phòng chỉ thấy thông tin trên form. HR xác nhận là lưu kho, không qua duyệt. Thiếu bản sao CCCD thì hồ sơ cá nhân báo thiếu |
| Phiếu thông tin nhân viên | Tài khoản nhận lương, mã số thuế/BHXH (đã dùng CCCD hay chưa), nơi khám chữa bệnh, số người phụ thuộc, liên hệ khẩn cấp, địa chỉ. Ảnh ở kho `ban-phieu`, chỉ HR và GĐ xem; HR xác nhận là lưu kho; bắt buộc với mỗi nhân viên |
| Ô mật | Mức lương (hợp đồng, phụ lục, quyết định), tài khoản, bảo hiểm, người phụ thuộc nằm ở bảng `records_secret`: chỉ HR, GĐ đọc; máy chủ không gửi cho TP. TP vẫn thấy liên hệ khẩn cấp, địa chỉ. Lương vẫn đọc được trên ảnh hợp đồng TP xem (114A) |
| File gốc | Nằm trong kho `ban-goc`, app chỉ được ghi, không ai đọc được qua app |
| Xem file | Link ký tên hết hạn sau 5 phút, có chữ chìm tên người xem, mỗi lượt xem ghi nhật ký |
| Tải về | Chỉ HR và GĐ; file có chữ chìm tên người tải, có ghi nhật ký |
| Kho hồ sơ | Lọc kết hợp phòng ban, loại, tình trạng, ngày lưu kho; xuất Excel danh sách đang xem (không có cột mật); HR, GĐ tải zip toàn bộ hồ sơ một người, mỗi ảnh có chữ chìm. Mọi lượt xuất, tải ghi nhật ký |
| Nghỉ việc, lưu trữ | Quyết định chấm dứt hợp đồng (đi qua duyệt) đưa nhân viên sang mục "Đã nghỉ việc"; hồ sơ còn hạn thành "Đã chấm dứt". HR đặt số năm lưu cho từng loại; hồ sơ quá hạn hiện ở mục "Đến hạn tiêu hủy", app không tự xóa |
| Kỹ năng | Gợi ý từ CV và bằng cấp theo danh mục; HR tick; kỹ năng mới gắn nhãn "Mới" và có kiểm tra gần trùng; tra cứu ai có kỹ năng gì |

## Giới hạn hiện tại

- Quy tắc đọc chữ viết cho mẫu giấy tờ của bộ dữ liệu giả. Giấy tờ thật có bố cục khác sẽ cần thêm quy tắc. Không đọc được chữ viết tay.
- Ba loại phụ lục, bảo mật và quyết định vẫn đọc được chữ, nhưng chưa được kiểm thử kỹ. HR kiểm tra form như bình thường.
- Chưa có màn gộp kỹ năng trùng và ma trận kỹ năng theo phòng.
- Gói Supabase miễn phí tự tạm dừng nếu không dùng khoảng một tuần.
