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
4. Sửa `public/app/assets/core/config.js`: thay `url` và `anonKey` bằng 2 giá trị vừa lấy.
5. Tải file của các hồ sơ mẫu lên kho. Script đăng nhập bằng tài khoản HR demo, không cần khóa bí mật:

   ```
   npm install
   npm run seed:build         # chỉ cần nếu chưa có thư mục tools/out/seed-files
   npm run seed:upload
   npm run test:rls:readonly  # kiểm tra phân quyền, không ghi dữ liệu: phải ra "31 ok, 0 lỗi"
   ```

### Đã cài trước ngày 30/11/2026?

Chạy thêm trong SQL Editor, theo thứ tự (chạy lại nhiều lần không sao):
1. `supabase/patches/cap-nhat-chi-che-cccd.sql`: bỏ bản Trưởng phòng, Trưởng phòng thấy ngày sinh.
2. `supabase/patches/cap-nhat-ban-sao-cccd.sql`: thêm loại "Bản sao CCCD" và kho `ban-cccd`, bỏ việc che, thêm 2 bản sao CCCD mẫu.
3. `supabase/patches/cap-nhat-phieu-thong-tin.sql`: thêm loại "Phiếu thông tin nhân viên", kho `ban-phieu`, bảng ô mật `records_secret` (lương, tài khoản, bảo hiểm), 2 phiếu mẫu.
4. `supabase/patches/cap-nhat-kho-nghi-viec.sql`: bảng `settings` (thời hạn lưu trữ), 1 quyết định chấm dứt hợp đồng mẫu. Phải chạy trước khi deploy bản có Kho mở rộng.
5. `supabase/patches/cap-nhat-cap-ma-nhan-vien.sql`: hàm `next_employee_code()` cấp mã nhân viên kế tiếp ở máy chủ.
6. `supabase/patches/cap-nhat-bao-mat-dong-thoi.sql`: cấp mã `HS-xxxx`/`TK` trên server, unique số văn bản, optimistic locking (`_rev`), khóa `audit_stamp` + trigger ghi nhật ký tự động, dọn file Storage mồ côi.
7. `supabase/patches/cap-nhat-hieu-nang-ky-nang.sql`: phân trang `records_page()`, `dashboard_summary()`, `merge_skills()`, quy trình đề xuất/duyệt tiêu hủy hồ sơ quá hạn.

Sau đó chạy `npm run seed:upload` để tải ảnh của các hồ sơ mẫu mới (file đã có thì bỏ qua).

## 2. Đưa lên Vercel

Deploy thư mục `public/` dưới dạng trang tĩnh (`vercel.json` đã đặt `"outputDirectory": "public"`), không có bước build.
- File `vercel.json` đưa trang gốc `/` và `/app` về màn đăng nhập `/app/dang-nhap.html`.

Sau khi có link Vercel, vào Supabase **Authentication → URL Configuration**, đặt **Site URL** bằng link đó.

## 3. Chạy thử trên máy (không cần cloud)

Cần Docker Desktop đang chạy.

```
npx supabase@2 start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,realtime,mailpit,postgres-meta
npx supabase@2 db reset
npm run seed:upload
npm run dev                  # mở http://127.0.0.1:5500/app/
npm run test:e2e             # test toàn bộ luồng trên Chrome
```

Khi chạy trên máy, `config.js` phải trỏ về `http://127.0.0.1:54321`, kèm anon key cục bộ lấy bằng `npx supabase@2 status`.

## 4. Triển khai lên VPS riêng (Nginx + Certbot, Zero-Downtime)

Phù hợp cho VPS đã chạy nhiều hệ thống khác trên Nginx:
1. Đồng bộ thư mục `public/` lên `/var/www/infiniti-ai/public`.
2. Cài snippet `deploy/nginx/infiniti-ai-security-headers.conf` vào `/etc/nginx/snippets/` và vhost `deploy/nginx/infiniti-ai.xyz.conf` vào `/etc/nginx/sites-available/infiniti-ai.xyz.conf`, tạo symlink trong `/etc/nginx/sites-enabled/`.
3. Kiểm tra `nginx -t` rồi dùng `systemctl reload nginx` (không dùng `restart`, không đặt `default_server`).
4. Khi DNS `infiniti-ai.xyz` phân giải đúng IP VPS, cấp chứng chỉ SSL bằng webroot:
   ```bash
   certbot certonly --webroot -w /var/www/certbot -d infiniti-ai.xyz -d www.infiniti-ai.xyz
   ```
   rồi chuyển vhost sang `deploy/nginx/infiniti-ai.xyz.ssl.conf`, chạy `nginx -t && systemctl reload nginx`.
5. Trong Supabase **Authentication → URL Configuration**, đặt **Site URL** = `https://infiniti-ai.xyz` và thêm `https://infiniti-ai.xyz/**` vào **Redirect URLs**.
6. **Rollback nhanh nếu cần:** xóa symlink `/etc/nginx/sites-enabled/infiniti-ai.xyz.conf && nginx -t && systemctl reload nginx`.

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
