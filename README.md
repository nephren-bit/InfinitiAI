# InfinitiAI · Hồ sơ nhân viên

Ứng dụng web lưu trữ hồ sơ nhân viên cho doanh nghiệp vừa và nhỏ. HR tải giấy tờ lên, máy đọc chữ và tự điền form. Hồ sơ đi qua Trưởng phòng và Giám đốc duyệt rồi mới vào kho. Ảnh bản sao CCCD và phiếu thông tin nhân viên là loại hồ sơ riêng, chỉ HR và Giám đốc xem; lương, tài khoản, bảo hiểm cũng chỉ HR và Giám đốc thấy.

Bản thử nghiệm cho AI Buildathon. **Toàn bộ dữ liệu là dữ liệu giả.**

- Bản chạy thử: https://ho-so-nhan-vien-two.vercel.app
- Danh sách chức năng: xem bảng [Chức năng chính](#chức-năng-chính) bên dưới.

## Tài khoản demo

Mật khẩu chung: `Demo@2026`. Màn đăng nhập có nút điền sẵn cho từng vai trò.

| Vai trò | Email | Làm được gì |
|---|---|---|
| HR | `hr@example.com` | Tải hồ sơ, rà soát form, tick kỹ năng, gửi duyệt |
| Trưởng phòng Kinh doanh | `tp.kinhdoanh@example.com` | Xác nhận hoặc trả lại hồ sơ của phòng mình |
| Trưởng phòng Kế toán | `tp.ketoan@example.com` | Như trên, phòng Kế toán |
| Trưởng phòng CNTT | `tp.cntt@example.com` | Như trên, phòng CNTT |
| Trưởng phòng Hành chính-HR | `tp.hanhchinh@example.com` | Như trên, phòng Hành chính-HR |
| Giám đốc | `giamdoc@example.com` | Duyệt lưu kho, duyệt cấp quyền |
| Admin kỹ thuật | `admin@example.com` | Quản lý tài khoản, xem nhật ký; không xem hồ sơ |

## Chức năng chính

| Nhóm | Nội dung |
|---|---|
| Tải hồ sơ | Chọn một lần tối đa 10 file của cùng một nhân viên; app đọc lần lượt, tự nhận loại hồ sơ từ tiêu đề, dùng chung phòng ban và mã nhân viên, mỗi file thành một hồ sơ chờ rà soát (file trùng số văn bản bị bỏ qua). File không ghi mã nhân viên: họ tên trùng đúng một người thì gợi ý mã người đó, trùng nhiều người thì HR chọn, người mới thì máy chủ cấp mã NV kế tiếp khi tải lên (hàm `next_employee_code`, chỉ HR gọi được). Đọc chữ tiếng Việt ngay trên trình duyệt (Tesseract.js). Tự điền form cho hợp đồng thử việc, hợp đồng lao động, CV, giấy khám sức khỏe, bằng cấp, bản sao CCCD, phiếu thông tin nhân viên, quyết định chấm dứt hợp đồng |
| Bản sao CCCD | Tải riêng như một hồ sơ. Ảnh nằm ở kho riêng, chỉ HR và Giám đốc xem; Trưởng phòng chỉ thấy thông tin trên form. HR xác nhận là lưu kho, không qua duyệt. Các giấy tờ khác không che nội dung. File gốc chỉ được ghi vào kho khóa, không ai mở lại qua app |
| Phiếu thông tin | Tài khoản nhận lương, nơi khám chữa bệnh, người phụ thuộc, liên hệ khẩn cấp, địa chỉ. Lương, tài khoản, bảo hiểm là ô mật: máy chủ để ở bảng riêng, Trưởng phòng không nhận được |
| Duyệt | Rà soát (HR) → Trưởng phòng → Giám đốc → Lưu kho (trừ bản sao CCCD và phiếu thông tin). Comment theo từng ô; trả lại thì HR tải bản mới (v2, v3…) |
| Kho | Xem theo phòng ban, loại hồ sơ hoặc theo người. Tìm không cần dấu, lọc kết hợp. Cảnh báo hồ sơ sắp hết hạn. Xuất Excel danh sách đang xem; HR, Giám đốc tải zip toàn bộ hồ sơ một người |
| Nghỉ việc | Quyết định chấm dứt hợp đồng đưa nhân viên sang mục "Đã nghỉ việc". HR đặt số năm lưu cho từng loại; hồ sơ quá hạn chỉ được cảnh báo, không tự xóa |
| Hồ sơ cá nhân | Tự ghép từ hồ sơ đã lưu kho: thông tin cơ bản, liên hệ, giấy tờ còn thiếu (hợp đồng, CV, bằng cấp, bản sao CCCD, phiếu thông tin; giấy khám sức khỏe tạm không bắt buộc), liên hệ khẩn cấp, lương và tài khoản (chỉ HR, Giám đốc), kỹ năng, mốc thời gian |
| Kỹ năng | Gợi ý từ CV và bằng cấp theo danh mục có từ đồng nghĩa. Tìm theo **bộ kỹ năng**: chọn nhiều kỹ năng (gõ không dấu, tính cả tên gọi khác), ra người có ít nhất một kỹ năng, cột "Khớp x/y", người khớp nhiều đứng trước. Kho hồ sơ có bộ lọc kỹ năng: hiện mọi hồ sơ của người khớp |
| Trang nhân viên | HR mời nhân viên đã có hồ sơ lưu kho từ màn Hồ sơ cá nhân. Nhân viên (`nhan-vien.html`, ưu tiên điện thoại) xem giấy tờ, trạng thái rút gọn, giấy tờ còn thiếu, thông tin và ô mật của chính mình, kỹ năng; gửi phiếu thông tin, bằng cấp, bản sao CCCD, CV (tối đa 10 file mỗi lần) vào kho chờ xử lý. HR nạp cả lượt vào ô tải hồ sơ để đọc chữ và rà soát, hoặc trả lại kèm lý do. Tài khoản tự khóa từ ngày nghỉ việc |
| Bảo mật | Phân quyền trên máy chủ (Postgres RLS). Link xem file hết hạn sau 5 phút. Chữ chìm tên người xem. Mọi lượt xem, tải đều ghi nhật ký |

## Cấu trúc thư mục

| Thư mục | Nội dung |
|---|---|
| `public/app/` | Frontend: 9 trang HTML nghiệp vụ và `public/app/assets/{core,pages}/` |
| `public/app/assets/core/config.js` | Địa chỉ Supabase và anon key (khóa công khai) |
| `public/app/du-lieu-mau/` | 36 hồ sơ giả để thử tải lên (5 người × 7 loại, thêm 1 quyết định chấm dứt), mỗi hồ sơ có bản sạch và bản scan, kèm đáp án |
| `public/{vendor,css,js,img}/` | Tài nguyên giao diện SB Admin 2 |
| `supabase/migrations/` | Backend: bảng, hàm, trigger, phân quyền RLS, 4 kho file |
| `supabase/patches/` | Các bản vá SQL lịch sử cho project đã cài trước |
| `supabase/seed.sql` | Dữ liệu demo cho Supabase chạy trên máy |
| `supabase/cai-dat-cloud.sql` | Lược đồ và dữ liệu demo gộp thành một file, để dán vào SQL Editor trên cloud |
| `tools/` | Sinh dữ liệu mẫu (`build-seed.mjs`), tải file mẫu lên (`upload-seed-files.mjs`) |
| `tests/` | Kiểm tra phân quyền (`check-rls.mjs`), unit test (`ocr-rules.test.mjs`), test E2E trên Chrome (`e2e.mjs`) |
| `docs/` | Tài liệu triển khai ([HUONG-DAN-TRIEN-KHAI.md](docs/HUONG-DAN-TRIEN-KHAI.md)) |

## Cài đặt

Chi tiết từng bước nằm trong [docs/HUONG-DAN-TRIEN-KHAI.md](docs/HUONG-DAN-TRIEN-KHAI.md). Tóm tắt:

**Trên cloud**
1. Tạo project Supabase.
2. Chạy `supabase/cai-dat-cloud.sql` trong SQL Editor.
3. Điền Project URL và anon key vào `public/app/assets/core/config.js`.
4. Chạy các lệnh sau để tải file mẫu lên và kiểm tra phân quyền:
   ```
   npm install
   npm run seed:build
   npm run seed:upload
   npm run test:rls:readonly
   ```
5. Deploy lên Vercel (`vercel.json` trỏ `outputDirectory` về `public/`, không cần bước build).

**Trên máy** (cần Docker):
```
npm install
npx supabase@2 start
npx supabase@2 db reset
npm run seed:upload
npm run dev
```
Sau đó mở http://127.0.0.1:5500/app/.

Không bao giờ đặt khóa `service_role` vào `config.js` hay vào repo.

## Công nghệ

- HTML, jQuery, Bootstrap 4 (giao diện [SB Admin 2](https://github.com/StartBootstrap/startbootstrap-sb-admin-2), giấy phép MIT).
- Supabase: Postgres, Auth, Storage, RLS.
- Tesseract.js 5 và pdf.js để đọc chữ trên trình duyệt.
- Vercel để chạy trang tĩnh (`public/`).

## Giới hạn hiện tại

- Quy tắc đọc chữ viết theo mẫu giấy tờ giả; giấy tờ thật có bố cục khác sẽ cần thêm quy tắc. Không đọc chữ viết tay.
- Nút gửi link đặt lại mật khẩu đang ở chế độ mô phỏng.
