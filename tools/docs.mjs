// Mẫu giấy tờ giả có chữ chìm "MẪU". Dùng chung cho dữ liệu seed và bộ file thử tải lên.
// Mọi người, số CCCD, mức lương đều là giả.

export const TITLES = {
  trial: 'HỢP ĐỒNG THỬ VIỆC', labor: 'HỢP ĐỒNG LAO ĐỘNG', annex: 'PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG',
  nda: 'THỎA THUẬN BẢO MẬT THÔNG TIN', decision: 'QUYẾT ĐỊNH NHÂN SỰ', health: 'GIẤY KHÁM SỨC KHỎE',
  cv: 'SƠ YẾU LÝ LỊCH', degree: 'BẰNG TỐT NGHIỆP ĐẠI HỌC', idcard: 'BẢN SAO CĂN CƯỚC CÔNG DÂN',
  info: 'PHIẾU THÔNG TIN NHÂN VIÊN',
  termination: 'QUYẾT ĐỊNH CHẤM DỨT HỢP ĐỒNG LAO ĐỘNG'
};
export const PAID = ['trial', 'labor', 'annex', 'decision'];
// Loại ghi số CCCD bằng chữ trong nội dung (không kèm ảnh thẻ).
export const WITH_ID_NO = ['trial', 'labor', 'cv'];
const BODY = {
  trial: 'Người lao động làm thử việc theo vị trí nêu trên, tuân thủ nội quy lao động và quy định của Công ty trong thời gian thử việc.',
  labor: 'Hai bên cam kết thực hiện đúng các điều khoản của hợp đồng lao động này và các quy định của pháp luật lao động hiện hành.',
  annex: 'Phụ lục này điều chỉnh chức danh và mức lương. Các điều khoản khác của hợp đồng gốc giữ nguyên hiệu lực.',
  nda: 'Nhân viên cam kết không tiết lộ thông tin nội bộ, dữ liệu khách hàng và bí mật kinh doanh trong và sau thời gian làm việc.',
  decision: 'Quyết định có hiệu lực kể từ ngày ký. Phòng Hành chính-HR và các phòng ban liên quan chịu trách nhiệm thi hành.',
  health: 'Kết luận: Đủ sức khỏe để làm việc. Không phát hiện bệnh lý ảnh hưởng đến công việc.',
  cv: 'Tôi xin cam đoan những lời khai trên là đúng sự thật và chịu trách nhiệm về nội dung đã khai.',
  idcard: 'Bản sao y bản chính, nộp kèm hồ sơ nhân viên.',
  termination: 'Chấm dứt hợp đồng lao động kể từ ngày nghỉ việc nêu trên. Người lao động bàn giao công việc, tài sản trước ngày nghỉ.',
  degree: 'Hình thức đào tạo: Chính quy. Bằng được cấp theo quy định của Bộ Giáo dục và Đào tạo.'
};
const SKILLS = {
  'CNTT': ['JavaScript', 'SQL', 'Git', 'Python', 'React', 'Docker'],
  'Kinh doanh': ['Bán hàng B2B', 'Đàm phán', 'Chăm sóc khách hàng', 'CRM', 'Thuyết trình'],
  'Kế toán': ['Kế toán tổng hợp', 'MISA', 'Thuế', 'Báo cáo tài chính', 'Excel'],
  'Hành chính-HR': ['Tuyển dụng', 'Bảo hiểm xã hội', 'Luật lao động', 'Tính lương', 'Word']
};
const MAJOR = { 'CNTT': 'Công nghệ thông tin', 'Kinh doanh': 'Quản trị kinh doanh', 'Kế toán': 'Kế toán', 'Hành chính-HR': 'Quản trị nhân lực' };
const HOME = ['Hà Nội', 'Nam Định', 'Thanh Hóa', 'Nghệ An', 'Hải Phòng', 'Bắc Ninh', 'Đà Nẵng'];
const BANK = ['Vietcombank', 'BIDV', 'Techcombank', 'VietinBank', 'MB Bank'];
const CLINIC = ['Bệnh viện Bạch Mai', 'Bệnh viện E', 'Bệnh viện Thanh Nhàn', 'Bệnh viện Đa khoa Đức Giang', 'Bệnh viện Xanh Pôn'];
const REL = ['Mẹ', 'Bố', 'Vợ', 'Chồng', 'Chị gái', 'Anh trai'];
const SOS = ['Nguyễn Thị Lan', 'Trần Văn Bình', 'Lê Thị Hoa', 'Phạm Văn Hùng', 'Đỗ Thị Mai', 'Vũ Văn Toàn'];
const STREET = ['Láng Hạ', 'Trần Duy Hưng', 'Nguyễn Trãi', 'Cầu Giấy', 'Kim Mã', 'Giải Phóng'];
const ascii = v => String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, m => m === 'đ' ? 'd' : 'D');

const num = code => Number(String(code).replace(/\D/g, '')) || 1;
const vnDate = iso => iso ? iso.split('-').reverse().join('/') : '';
const money = v => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// Thông tin cá nhân cố định theo mã nhân viên.
export function personOf(code, f = {}) {
  const n = num(code);
  const y = 1985 + (n * 7) % 15, m = n % 12 + 1, d = (n * 3) % 27 + 1;
  const skills = SKILLS[f.dept] || SKILLS.CNTT;
  return {
    dob: f.dob || `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    cccd: '0' + String(1094000000 + n * 7919).padStart(11, '0'),
    phone: f.phone || `09${String(10 + n % 89)} ${String(100 + (n * 37) % 900)} ${String(100 + (n * 53) % 900)}`,
    email: f.email || `nv${String(n).padStart(4, '0')}@example.com`,
    home: HOME[n % HOME.length],
    salary: money(8000000 + (n % 10) * 1500000),
    skills: [skills[n % skills.length], skills[(n + 1) % skills.length], skills[(n + 2) % skills.length], 'Excel'].filter((v, i, a) => a.indexOf(v) === i),
    major: MAJOR[f.dept] || 'Công nghệ thông tin',
    cert: n % 2 ? 'TOEIC 750' : 'IELTS 6.5',
    // Phiếu thông tin nhân viên (mọi số liệu đều giả).
    bank: BANK[n % BANK.length],
    account: String(1020000000 + n * 104729).slice(0, 10) + String(n % 100).padStart(2, '0'),
    holder: ascii(f.name || '').toUpperCase(),
    taxid: 'Có',
    clinic: CLINIC[n % CLINIC.length],
    deps: String(n % 3),
    sos_name: SOS[n % SOS.length],
    sos_rel: REL[n % REL.length],
    sos_phone: `09${String(20 + n % 79)} ${String(100 + (n * 41) % 900)} ${String(100 + (n * 59) % 900)}`,
    home: `Xóm ${n % 9 + 1}, xã Yên Hòa, huyện Yên Mô, ${HOME[(n + 2) % HOME.length]}`,
    addr: `Số ${n * 3 % 200 + 1} đường ${STREET[n % STREET.length]}, Hà Nội`
  };
}

// Kỹ năng mà file thể hiện (để làm đáp án và seed).
export function skillsOf(f) {
  const p = personOf(f.code, f);
  if (f.type === 'cv') return p.skills;
  if (f.type === 'degree') return ['Tiếng Anh'];
  return [];
}

const CSS = `
@page { size: A4; margin: 0 }
* { box-sizing: border-box }
body { margin: 0; background: #888; font-family: "Times New Roman", Times, serif; color: #111 }
.page { position: relative; width: 794px; height: 1123px; margin: 0 auto 12px; padding: 64px 72px; background: #fff; overflow: hidden; page-break-after: always }
.page:last-child { margin-bottom: 0; page-break-after: auto }
@media print { body { background: #fff } .page { margin: 0 } }
.wm { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%) rotate(-30deg); font: 700 190px Arial, sans-serif; color: rgba(0,0,0,.05); pointer-events: none; white-space: nowrap }
.hd { display: flex; justify-content: space-between; font-size: 15px; text-align: center; line-height: 1.35 }
.hd b { display: block }
h1 { margin: 44px 0 6px; text-align: center; font-size: 25px; letter-spacing: .5px }
.no { text-align: center; font-size: 17px; margin: 0 0 30px }
.ln { font-size: 19px; line-height: 1.5; margin: 0 0 9px; padding: 1px 4px }
.body { font-size: 18px; line-height: 1.6; margin-top: 22px; text-align: justify }
.sign { display: flex; justify-content: space-around; margin-top: 60px; font-size: 16px; font-weight: 700; text-align: center }
.sign span { display: block; font-weight: 400; font-style: italic; margin-top: 70px }
.foot { position: absolute; bottom: 30px; left: 0; right: 0; text-align: center; font-size: 12px; color: #666 }
.idh { font-size: 21px; font-weight: 700; text-align: center; margin: 10px 0 30px }
.card { width: 560px; margin: 0 auto; border: 2px solid #335; border-radius: 14px; padding: 22px 26px; display: flex; gap: 24px; background: #eef3f8 }
.photo { width: 120px; height: 160px; background: #b9c4cf; border: 1px solid #889; display: flex; align-items: center; justify-content: center; font: 13px Arial }
.card .t { font: 700 16px Arial; margin-bottom: 10px }
.card p { margin: 0 0 6px; font-size: 16px }
.card.back { margin-top: 26px; display: block }
.note { margin-top: 40px; font-size: 18px; line-height: 1.6 }
`;

function page(inner, foot) {
  return `<section class="page"><div class="wm">MẪU</div>${inner}<div class="foot">${foot}</div></section>`;
}

// Bản photocopy CCCD (mặt trước, mặt sau) kèm ghi chú của HR.
function idcardHtml(rec) {
  const f = rec.fields, p = personOf(f.code, f);
  const foot = `Tài liệu mẫu cho buổi demo · ${rec.id || ''} · dữ liệu giả`;
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${page(`
    <h1>${TITLES.idcard}</h1><p class="no">(Mẫu giả, không phải giấy tờ thật)</p>
    <div class="card"><div class="photo">ẢNH MẪU</div><div>
      <div class="t">CĂN CƯỚC CÔNG DÂN · MẪU</div>
      <p>Số: ${p.cccd}</p><p>Họ và tên: ${f.name}</p><p>Ngày sinh: ${vnDate(p.dob)}</p><p>Quê quán: ${p.home}</p>
      <p>Có giá trị đến: ${vnDate(f.end)}</p>
    </div></div>
    <div class="card back"><p>Đặc điểm nhận dạng: Nốt ruồi cách 2 cm dưới mắt trái</p><p>Ngày cấp: ${vnDate(f.start)}</p><p>Cục trưởng Cục Cảnh sát quản lý hành chính về trật tự xã hội</p></div>
    <div class="note"><p class="ln">Kèm hồ sơ nhân viên: ${f.code}</p><p class="ln">Phòng ban: ${f.dept}</p><p class="body">${BODY.idcard}</p></div>`, foot)}</body></html>`;
}

// Phiếu thông tin nhân viên tự khai (105A, 106ABCD, 107A).
export const INFO_KEYS = ['bank', 'account', 'holder', 'taxid', 'clinic', 'deps', 'sos_name', 'sos_rel', 'sos_phone', 'home', 'addr'];
function infoHtml(rec) {
  const f = rec.fields, p = personOf(f.code, f);
  const foot = `Tài liệu mẫu cho buổi demo · ${rec.id || ''} · dữ liệu giả`;
  const sec = (title, rows) => `<p class="ln"><b>${title}</b></p>` + rows.map(r => `<p class="ln">${r}</p>`).join('');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${page(`
    <div class="hd"><div><b>CÔNG TY TNHH MINH HỌA</b>Phòng Hành chính-HR</div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b>Độc lập - Tự do - Hạnh phúc</div></div>
    <h1>${TITLES.info}</h1><p class="no">(Nhân viên tự khai)</p>
    ${sec('I. Thông tin chung', [`Họ và tên: ${f.name}`, `Mã nhân viên: ${f.code}`, `Phòng ban: ${f.dept}`, `Ngày khai: ${vnDate(f.start)}`])}
    ${sec('II. Tài khoản nhận lương', [`Ngân hàng: ${p.bank}`, `Số tài khoản: ${p.account}`, `Chủ tài khoản: ${p.holder}`])}
    ${sec('III. Thuế, bảo hiểm', [`Đã dùng CCCD làm mã số thuế, mã BHXH: ${p.taxid}`, `Nơi khám chữa bệnh ban đầu: ${p.clinic}`, `Số người phụ thuộc: ${p.deps}`])}
    ${sec('IV. Liên hệ', [`Địa chỉ thường trú: ${p.home}`, `Chỗ ở hiện tại: ${p.addr}`, `Người liên hệ khẩn cấp: ${p.sos_name}`, `Quan hệ: ${p.sos_rel}`, `SĐT khẩn cấp: ${p.sos_phone}`])}
    <div class="sign"><div>NGƯỜI KHAI<span>(đã ký)</span></div><div>PHÒNG HÀNH CHÍNH-HR<span>(đã nhận)</span></div></div>`, foot)}</body></html>`;
}

// rec: { id, fields: {type,no,code,name,dept,title,start,end,parent,dob,phone,email} }, parentNo: số văn bản hợp đồng gốc
export function documentHtml(rec, opts = {}) {
  const f = rec.fields, p = personOf(f.code, f), t = f.type;
  if (t === 'idcard') return idcardHtml(rec);
  if (t === 'info') return infoHtml(rec);
  const lines = [
    `Họ và tên: ${f.name}`,
    `Mã nhân viên: ${f.code}`,
    `Ngày sinh: ${vnDate(p.dob)}`
  ];
  // 103B: số CCCD ghi bằng chữ, không che.
  if (WITH_ID_NO.includes(t)) lines.push(`Số CCCD: ${p.cccd}`);
  lines.push(`Phòng ban: ${f.dept}`, `Chức danh: ${f.title}`);
  if (t === 'cv') lines.push(`Ngày lập: ${vnDate(f.start)}`, `Điện thoại: ${p.phone}`, `Email: ${p.email}`, `Học vấn: Đại học, ${p.major}`, `Kỹ năng: ${p.skills.join(', ')}`);
  else if (t === 'degree') lines.push(`Ngày cấp: ${vnDate(f.start)}`, `Chuyên ngành: ${p.major}`, 'Xếp loại tốt nghiệp: Khá', `Chứng chỉ kèm theo: ${p.cert}`);
  else if (t === 'termination') lines.push(`Ngày nghỉ việc: ${vnDate(f.start)}`);
  else lines.push(`Thời hạn: từ ngày ${vnDate(f.start)}` + (f.end ? ` đến ngày ${vnDate(f.end)}` : ', không xác định thời hạn'));
  if (PAID.includes(t)) lines.push(`Mức lương: ${p.salary} đồng/tháng`);
  if (t === 'annex') lines.push(`Kèm theo hợp đồng số: ${opts.parentNo || ''}`);

  const foot = `Tài liệu mẫu cho buổi demo · ${rec.id || ''} · dữ liệu giả`;
  const first = page(`
    <div class="hd"><div><b>CÔNG TY TNHH MINH HỌA</b>Phòng Hành chính-HR</div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b>Độc lập - Tự do - Hạnh phúc</div></div>
    <h1>${TITLES[t]}</h1><p class="no">Số: ${f.no}</p>
    ${lines.map(l => `<p class="ln">${l}</p>`).join('')}
    <p class="body">${BODY[t]}</p>
    <div class="sign"><div>NGƯỜI LAO ĐỘNG<span>(đã ký)</span></div><div>ĐẠI DIỆN CÔNG TY<span>(đã ký, đóng dấu)</span></div></div>`, foot);
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>${CSS}</style></head>
    <body>${first}</body></html>`;
}

// Biến ảnh chụp các trang thành bản "scan": nghiêng nhẹ, xám, nhòe, có hạt.
export function scanHtml(pngDataUrls) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 0 } body { margin: 0 }
    .pg { width: 794px; height: 1123px; overflow: hidden; position: relative; background: #f4f2ec; page-break-after: always }
    .pg:last-child { page-break-after: auto }
    .pg img { width: 794px; transform: rotate(0.7deg) translate(6px, 4px); filter: grayscale(1) contrast(1.15) blur(.45px) brightness(.97) }
    .pg::after { content: ''; position: absolute; inset: 0; opacity: .22; mix-blend-mode: multiply;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E") }
  </style></head><body>${pngDataUrls.map(u => `<div class="pg"><img src="${u}"></div>`).join('')}</body></html>`;
}
