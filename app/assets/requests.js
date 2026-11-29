/* Màn Yêu cầu tuyển */
(function ($) {
  'use strict';

  var esc = UI.esc, button = UI.button, q = new URLSearchParams(location.search);
  var id = q.get('id'), filter = q.get('status') || '', editing = false, s, j, app;

  function list() {
    var jobs = s.jobs.filter(function (x) {
      if (!Store.canViewJob(s, x)) return false;
      return !filter || (filter === 'late' ? !!Store.late(s, x) : x.status === filter);
    });
    var options = [['', 'Tất cả'], ['open', 'Đang tuyển'], ['late', 'Đang trễ'], ['pending', 'Chờ duyệt'], ['closed', 'Đã đóng'], ['rejected', 'Từ chối']];
    if (s.role === 'tp') options.push(['draft', 'Nháp']);

    $('#main').html(UI.head('Yêu cầu tuyển', s.role === 'tp' ? button('new', 'Tạo yêu cầu', 'primary', 'plus') : '') +
      '<div class="form-group"><select class="custom-select custom-select-sm w-auto" id="jobFilter" aria-label="Lọc trạng thái">' + options.map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === filter ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div>' +
      UI.card('Danh sách yêu cầu', UI.table(['Vị trí', 'Phòng', 'Đã tuyển', 'Hạn nộp CV', 'Trạng thái', ''], jobs.map(function (x) {
        var days = Store.late(s, x);
        return [
          '<b class="text-gray-800">' + esc(x.title) + '</b><div class="small">' + x.id + '</div>',
          esc(x.dept), Store.hired(s, x) + '/' + (x.need || '—'), x.deadline ? UI.date(x.deadline) : '—',
          UI.jobBadge(s, x) + (days ? '<div class="small text-danger">Trễ ' + days + ' ngày</div>' : ''),
          '<button class="btn btn-sm btn-outline-primary" data-open="' + x.id + '">Xem</button>'];
      }), 'Không có yêu cầu phù hợp.')));
  }

  function field(key, label, value, type, locked, extra) {
    return '<div class="form-group col-md-6"><label for="r-' + key + '">' + label + '</label>' +
      '<input class="form-control" id="r-' + key + '" type="' + (type || 'text') + '" value="' + esc(value) + '"' + (locked ? ' disabled' : '') + ' ' + (extra || '') + '></div>';
  }

  function criterion(k) {
    var uid = 'must' + Math.random().toString(36).slice(2);
    return '<div class="form-row align-items-center criterion mb-3">' +
      '<div class="col-12 col-md-6 mb-2 mb-md-0"><input class="form-control" data-k="name" maxlength="120" aria-label="Tên tiêu chí" placeholder="Tên tiêu chí" value="' + esc(k.name) + '"></div>' +
      '<div class="col-5 col-md-2"><div class="input-group"><input class="form-control" data-k="weight" type="number" min="1" max="100" aria-label="Trọng số" value="' + (k.weight || '') + '">' +
        '<div class="input-group-append"><span class="input-group-text px-2">%</span></div></div></div>' +
      '<div class="col-5 col-md-3"><div class="custom-control custom-checkbox small"><input class="custom-control-input" type="checkbox" data-k="must" id="' + uid + '"' + (k.must ? ' checked' : '') + '>' +
        '<label class="custom-control-label" for="' + uid + '">Bắt buộc</label></div></div>' +
      '<div class="col-2 col-md-1 text-right"><button class="btn btn-link text-danger p-1" data-act="removeCriterion" aria-label="Bỏ tiêu chí">' + UI.icon('trash') + '</button></div></div>';
  }

  function form() {
    var x = j || { title: '', need: 1, criteria: [], reason: '', desc: '' };
    // Vị trí đang tuyển chỉ được đổi tiêu chí (30A).
    var live = x.status === 'open';
    var criteria = x.criteria.length ? x.criteria : [{ name: '', weight: 100 }];

    $('#main').html(UI.head(!j ? 'Tạo yêu cầu tuyển' : live ? 'Đề nghị đổi tiêu chí' : 'Sửa yêu cầu tuyển',
      '<button class="btn btn-sm btn-light border" data-act="cancel">Hủy</button>') +
      (x.note ? '<div class="alert alert-warning"><b>Ý kiến Giám đốc:</b> ' + esc(x.note) + '</div>' : '') +
      (live ? '<div class="alert alert-info">Tiêu chí mới có hiệu lực khi Giám đốc duyệt. AI sẽ chấm lại các hồ sơ chưa qua vòng CV.</div>' : '') +
      UI.card('Thông tin · Phòng ' + esc(x.dept || Store.dept(s)),
        '<div class="form-row">' +
          field('title', 'Vị trí *', x.title, 'text', live, 'maxlength="100"') +
          field('need', 'Số lượng *', x.need || '', 'number', live, 'min="1" max="999"') +
          field('deadline', 'Hạn nộp CV *', UI.inputDate(x.deadline), 'date', live) +
          field('needBy', 'Cần người trước *', UI.inputDate(x.needBy), 'date', live) +
        '</div>' +
        '<div class="form-group"><label for="r-reason">Lý do tuyển *</label><input class="form-control" id="r-reason" value="' + esc(x.reason) + '"' + (live ? ' disabled' : '') + '></div>' +
        '<div class="form-group mb-0"><label for="r-desc">Mô tả công việc</label><textarea class="form-control" id="r-desc" rows="3"' + (live ? ' disabled' : '') + '>' + esc(x.desc) + '</textarea></div>') +
      UI.card('Tiêu chí AI chấm CV',
        '<div id="criteria">' + criteria.map(criterion).join('') + '</div>' +
        '<div class="d-flex justify-content-between align-items-center"><button class="btn btn-link px-0" data-act="addCriterion">' + UI.icon('plus', 'mr-1') + 'Thêm tiêu chí</button>' +
          '<b>Tổng <span id="total"></span></b></div>' +
        '<p class="small mb-0">Thiếu tiêu chí bắt buộc thì AI chỉ cảnh báo, không tự loại.</p>') +
      '<div class="card shadow mb-4 action-bar"><div class="card-body py-2 text-right">' +
        (live ? '' : button('saveDraft', 'Lưu nháp', 'secondary', 'save')) +
        button('submit', 'Gửi Giám đốc duyệt', 'primary', 'paper-plane') + '</div></div>');
    total();
  }

  function total() {
    var n = 0;
    $('[data-k=weight]').each(function () { n += Number(this.value) || 0; });
    $('#total').text(n + '%').attr('class', n === 100 ? 'text-success' : 'text-danger');
  }

  function view() {
    var accepting = Store.accepting(s, j), actions = '', days = Store.late(s, j);
    if (s.role === 'tp') {
      if (j.status === 'draft') actions = button('edit', 'Sửa yêu cầu', 'primary', 'pen');
      if (j.status === 'open' && !j.proposed) actions = button('edit', 'Đề nghị đổi tiêu chí', 'primary', 'pen');
    }
    if (s.role === 'hr' && j.status === 'open') actions = button('askClose', 'Đóng vị trí', 'secondary', 'door-closed');
    if (s.role === 'gd' && (j.status === 'pending' || j.proposed)) actions = '<a class="btn btn-sm btn-primary" href="cho-duyet.html?item=job:' + j.id + '">Mở để duyệt</a>';

    var link = '';
    if (j.status === 'open') {
      var url = 'ung-tuyen.html?vt=' + j.id;
      link = UI.card('Link ứng tuyển', accepting
        ? '<div class="input-group"><input class="form-control" id="link" readonly aria-label="Link ứng tuyển" value="' + esc(url) + '">' +
            '<div class="input-group-append"><button class="btn btn-primary" data-act="copy">Sao chép</button></div></div>' +
            '<a class="small d-inline-block mt-2" target="_blank" href="ung-tuyen.html?vt=' + j.id + '">Mở trang ứng tuyển</a>'
        : '<p class="mb-0 text-danger">Link đã tự ngừng nhận CV vì đủ người hoặc hết hạn. HR đóng vị trí khi xử lý xong.</p>');
    }

    $('#main').html(UI.head(esc(j.title), '<button class="btn btn-sm btn-light border" data-act="back">' + UI.icon('arrow-left', 'mr-1') + 'Về danh sách</button>') +
      (j.note ? '<div class="alert alert-info text-break"><b>Ý kiến Giám đốc:</b> ' + esc(j.note) + '</div>' : '') +
      (j.proposed ? '<div class="alert alert-warning">Tiêu chí mới đang chờ Giám đốc duyệt. AI vẫn dùng tiêu chí hiện tại.</div>' : '') +
      '<div class="row"><div class="col-lg-6">' +
        UI.card('Thông tin', '<p>' + UI.jobBadge(s, j) + (days ? ' <span class="text-danger small ml-2">Trễ ' + days + ' ngày</span>' : '') + '</p>' + UI.jobInfo(s, j)) + '</div>' +
      '<div class="col-lg-6">' + UI.card('Tiêu chí AI chấm CV', UI.criteria(j.criteria)) +
        (j.proposed ? UI.card('Tiêu chí đề nghị', UI.criteria(j.proposed)) : '') + link + '</div></div>' +
      (actions ? '<div class="text-right mb-4" id="actions">' + actions + '</div>' : '') +
      UI.modal('closeModal', 'Đóng vị trí này?', '<p class="mb-0">Link sẽ ngừng nhận CV. Hồ sơ đang xử lý vẫn đi tiếp quy trình.</p>', button('close', 'Đóng vị trí', 'danger', 'door-closed')));
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không xem dữ liệu tuyển dụng.', 'tai-khoan.html'));
      return;
    }
    j = id && Store.job(s, id);
    if (s.role !== 'tp') editing = false;
    if (j && !Store.canViewJob(s, j)) {
      $('#main').html(UI.denied('Yêu cầu này ngoài phạm vi của bạn.', 'yeu-cau-tuyen.html'));
      return;
    }
    if (editing && (!j || j.status === 'draft' || (j.status === 'open' && !j.proposed))) form();
    else if (j) view();
    else list();
  }

  function iso(v) { return v ? new Date(v + 'T23:59:00').toISOString() : ''; }

  function save(submit) {
    var live = j && j.status === 'open';
    var v = {
      title: $('#r-title').val().trim(), need: Number($('#r-need').val()),
      deadline: iso($('#r-deadline').val()), needBy: iso($('#r-needBy').val()),
      reason: $('#r-reason').val().trim(), desc: $('#r-desc').val().trim()
    };
    var old = j ? j.criteria : [];
    var criteria = $('.criterion').map(function () {
      var name = $(this).find('[data-k=name]').val().trim();
      var same = old.filter(function (k) { return k.name === name; })[0];
      return { name: name, weight: Number($(this).find('[data-k=weight]').val()), must: $(this).find('[data-k=must]').prop('checked'), words: same ? same.words : Store.keywords(name) };
    }).get();

    function fail(message) { UI.toast(message, 'danger'); }

    if (!live && !v.title) return fail('Cần nhập tên vị trí.');
    if (submit && !live) {
      if (!Number.isInteger(v.need) || v.need < 1 || v.need > 999) return fail('Số lượng phải là số nguyên từ 1 đến 999.');
      if (!v.deadline || new Date(v.deadline) < new Date()) return fail('Hạn nộp CV phải từ hôm nay trở đi.');
      if (!v.needBy || new Date(v.needBy) < new Date(v.deadline)) return fail('Ngày cần người phải từ hạn nộp CV trở đi.');
      if (!v.reason) return fail('Cần nhập lý do tuyển.');
    }
    if (submit) {
      if (!criteria.length || criteria.some(function (k) { return !k.name || !Number.isInteger(k.weight) || k.weight < 1; })) return fail('Mỗi tiêu chí cần tên và trọng số nguyên dương.');
      var names = criteria.map(function (k) { return k.name.toLowerCase(); });
      if (names.some(function (n, i) { return names.indexOf(n) !== i; })) return fail('Tên tiêu chí bị trùng.');
      if (criteria.reduce(function (n, k) { return n + k.weight; }, 0) !== 100) return fail('Tổng trọng số phải bằng 100%.');
    }

    var target = id, expected = j && j.status, saved = null;
    var text = live ? 'Đã gửi đề nghị đổi tiêu chí' : submit ? 'Đã gửi Giám đốc duyệt yêu cầu tuyển' : 'Đã lưu nháp yêu cầu tuyển';
    editing = false;
    var done = app.commit(text, function (now) {
      var x = target ? Store.job(now, target) : null;
      if (target && (!x || x.status !== expected || x.proposed || x.dept !== Store.dept(now))) return false;
      if (live) {
        x.proposed = criteria;
        x.proposedAt = new Date().toISOString();
        x.note = '';
        saved = x.id;
        return;
      }
      if (!x) {
        x = { id: 'VT' + String(now.nextJob++).padStart(2, '0'), dept: Store.dept(now) };
        now.jobs.push(x);
      }
      $.extend(x, v);
      x.criteria = criteria;
      x.status = submit ? 'pending' : 'draft';
      x.sentAt = new Date().toISOString();
      if (submit) x.note = '';
      saved = x.id;
    });
    if (done) { id = saved; app.refresh(); }
  }

  app = UI.mount('request', render);
  app.refresh();

  $('#main')
    .on('change', '#jobFilter', function () { filter = this.value; list(); })
    .on('click', '[data-open]', function () { id = $(this).data('open'); editing = false; app.refresh(); })
    .on('input', '[data-k=weight]', total)
    .on('click', '[data-act]', function () {
      var target = id;
      switch ($(this).data('act')) {
        case 'new': id = null; editing = true; app.refresh(); break;
        case 'edit': editing = true; app.refresh(); break;
        case 'cancel': editing = false; app.refresh(); break;
        case 'back': id = null; app.refresh(); break;
        case 'addCriterion': $('#criteria').append(criterion({ name: '' })); total(); break;
        case 'removeCriterion': $(this).closest('.criterion').remove(); total(); break;
        case 'saveDraft': save(false); break;
        case 'submit': save(true); break;
        case 'askClose': $('#closeModal').modal('show'); break;
        case 'close':
          UI.closeModal();
          app.commit('Đã đóng vị trí ' + target, function (now) {
            var x = Store.job(now, target);
            if (!x || x.status !== 'open') return false;
            x.status = 'closed';
            delete x.proposed;
          });
          break;
        case 'copy':
          // Ô chỉ hiện link ngắn để không lộ đường dẫn máy khi trình chiếu; sao chép thì lấy link đầy đủ.
          var full = new URL($('#link').val(), location.href).href;
          var temp = $('<textarea readonly></textarea>').val(full).appendTo('body').trigger('select');
          var copied = document.execCommand('copy');
          temp.remove();
          UI.toast(copied ? 'Đã sao chép link đầy đủ.' : 'Trình duyệt chặn sao chép. Hãy bấm Mở trang ứng tuyển rồi lấy link trên thanh địa chỉ.', copied ? 'success' : 'warning');
      }
    });
})(jQuery);
