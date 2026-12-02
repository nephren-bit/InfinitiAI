/* Tương tác chọn loại giấy tờ trên trang sơ đồ luồng duyệt */
(function () {
  'use strict';

  var sel = document.getElementById('docPick');
  var res = document.getElementById('pickResult');
  var stepper = document.getElementById('liveStepper');
  var liveTitle = document.getElementById('liveTitle');

  var lanes = {
    main: document.getElementById('lane-main'),
    tp: document.getElementById('lane-tp'),
    direct: document.getElementById('lane-direct')
  };

  var docs = {
    labor: {
      lane: 'main',
      alert: 'alert-primary',
      title: 'Hợp đồng lao động / Thử việc (Luồng chính 4 bước)',
      msg: 'BẮT BUỘC qua Trưởng phòng và Giám đốc duyệt. Ảnh/bản lưu cho HR, TP phòng đó và Giám đốc xem; mức lương ẩn với Trưởng phòng.',
      steps: [
        ['ok', 'Rà soát (HR)'],
        ['ok', 'Trưởng phòng duyệt'],
        ['ok', 'Giám đốc duyệt'],
        ['ok', 'Lưu kho']
      ]
    },
    annex: {
      lane: 'main',
      alert: 'alert-primary',
      title: 'Phụ lục / Quyết định nhân sự / Thỏa thuận bảo mật (Luồng chính 4 bước)',
      msg: 'BẮT BUỘC qua Trưởng phòng và Giám đốc duyệt. Phụ lục còn gắn với Hợp đồng gốc đã lưu kho.',
      steps: [
        ['ok', 'Rà soát (HR)'],
        ['ok', 'Trưởng phòng duyệt'],
        ['ok', 'Giám đốc duyệt'],
        ['ok', 'Lưu kho']
      ]
    },
    cv: {
      lane: 'main',
      alert: 'alert-primary',
      title: 'Sơ yếu lý lịch (CV) / Bằng cấp / Giấy khám sức khỏe (Luồng chính 4 bước)',
      msg: 'BẮT BUỘC qua Trưởng phòng và Giám đốc duyệt. CV và Bằng cấp còn tự động gợi ý kỹ năng nhân viên.',
      steps: [
        ['ok', 'Rà soát (HR)'],
        ['ok', 'Trưởng phòng duyệt'],
        ['ok', 'Giám đốc duyệt'],
        ['ok', 'Lưu kho']
      ]
    },
    termination: {
      lane: 'main',
      alert: 'alert-primary',
      title: 'Quyết định chấm dứt hợp đồng (Luồng chính 4 bước)',
      msg: 'BẮT BUỘC qua Trưởng phòng và Giám đốc duyệt. Khi lưu kho, nhân viên chuyển sang trạng thái Đã nghỉ việc.',
      steps: [
        ['ok', 'Rà soát (HR)'],
        ['ok', 'Trưởng phòng duyệt'],
        ['ok', 'Giám đốc duyệt'],
        ['ok', 'Lưu kho']
      ]
    },
    tp: {
      lane: 'tp',
      alert: 'alert-info',
      title: 'Hồ sơ của chính Trưởng phòng (Chống tự duyệt · 3 bước)',
      msg: 'Bỏ qua bước Trưởng phòng để người đó không tự duyệt hồ sơ của chính mình; HR gửi thẳng lên Giám đốc duyệt.',
      steps: [
        ['ok', 'Rà soát (HR)'],
        ['skip', 'Trưởng phòng (bỏ qua)'],
        ['ok', 'Giám đốc duyệt'],
        ['ok', 'Lưu kho']
      ]
    },
    idcard: {
      lane: 'direct',
      alert: 'alert-warning',
      title: 'Bản sao CCCD (Giấy tờ cá nhân · Lưu kho thẳng)',
      msg: 'Đây là loại trong ảnh Zalo: HR đối chiếu ảnh rồi bấm Xác nhận là vào kho luôn, bỏ qua TP & GĐ. Ảnh CCCD chỉ HR và Giám đốc xem.',
      steps: [
        ['ok', 'Rà soát (HR)'],
        ['skip', 'Trưởng phòng (bỏ qua)'],
        ['skip', 'Giám đốc (bỏ qua)'],
        ['ok', 'Lưu kho']
      ]
    },
    info: {
      lane: 'direct',
      alert: 'alert-warning',
      title: 'Phiếu thông tin nhân viên (Giấy tờ cá nhân · Lưu kho thẳng)',
      msg: 'HR đối chiếu rồi bấm Xác nhận là lưu kho thẳng. Ảnh phiếu và tài khoản ngân hàng/BHXH chỉ HR và Giám đốc xem.',
      steps: [
        ['ok', 'Rà soát (HR)'],
        ['skip', 'Trưởng phòng (bỏ qua)'],
        ['skip', 'Giám đốc (bỏ qua)'],
        ['ok', 'Lưu kho']
      ]
    }
  };

  function renderSteps(steps) {
    return steps.map(function (st) {
      var skip = st[0] === 'skip';
      var icon = skip ? '<i class="fas fa-forward" aria-hidden="true"></i>' : '<i class="fas fa-check" aria-hidden="true"></i>';
      return '<li class="' + (skip ? '' : 'ok') + '"><b>' + icon + '</b>' + st[1] + '</li>';
    }).join('');
  }

  function update() {
    var d = docs[sel.value] || docs.labor;
    res.className = 'alert small mb-0 font-weight-bold ' + d.alert;
    res.textContent = d.msg;
    liveTitle.textContent = 'Đường đi của: ' + d.title;
    stepper.innerHTML = renderSteps(d.steps);

    Object.keys(lanes).forEach(function (k) {
      var el = lanes[k];
      if (!el) return;
      if (k === d.lane) {
        el.style.opacity = '1';
        el.style.outline = '2px solid #4e73df';
      } else {
        el.style.opacity = '0.42';
        el.style.outline = 'none';
      }
    });
  }

  if (sel && res && stepper) {
    sel.addEventListener('change', update);
    update();
  }
})();
