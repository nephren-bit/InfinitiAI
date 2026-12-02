/* Tương tác chọn loại giấy tờ trên trang sơ đồ luồng duyệt */
(function () {
  'use strict';

  var sel = document.getElementById('docPick');
  var res = document.getElementById('pickResult');
  var lanes = {
    main: document.getElementById('lane-main'),
    tp: document.getElementById('lane-tp'),
    direct: document.getElementById('lane-direct')
  };
  var messages = {
    main: 'Đi đủ 4 bước: HR rà soát -> Trưởng phòng xác nhận -> Giám đốc duyệt -> Lưu kho. Nếu sai sót, Trưởng phòng hoặc Giám đốc có thể trả lại cho HR.',
    tp: 'Đi 3 bước: HR rà soát -> (Bỏ qua Trưởng phòng để tránh tự duyệt mình) -> Giám đốc duyệt -> Lưu kho.',
    direct: 'Lưu kho thẳng (2 bước): HR kiểm tra xong bấm Xác nhận là vào kho luôn. Chỉ áp dụng cho Bản sao CCCD và Phiếu thông tin nhân viên (ảnh gốc chỉ HR và Giám đốc xem).'
  };

  function update() {
    var val = sel.value;
    res.textContent = messages[val] || '';
    Object.keys(lanes).forEach(function (k) {
      var el = lanes[k];
      if (!el) return;
      el.style.opacity = k === val ? '1' : '0.68';
    });
  }

  if (sel && res) {
    sel.addEventListener('change', update);
    update();
  }
})();
