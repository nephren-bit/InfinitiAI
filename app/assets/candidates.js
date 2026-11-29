/* Màn Danh sách hồ sơ */
(function ($) {
  'use strict';

  var esc = UI.esc, q = new URLSearchParams(location.search);
  var f = { status: q.get('status') || '', job: q.get('job') || '', dept: q.get('dept') || '', open: q.get('open') || '', text: '', sort: 'score' };
  var s, app;

  var GROUPS = [['', 'Mọi trạng thái'], ['hired,done', 'Đã tuyển'], ['cvRejected,ivRejected,gdRejected,declined', 'Không tuyển']];

  function rows() {
    var text = f.text.toLowerCase();
    var list = s.list.filter(function (c) {
      if (!Store.canView(s, c)) return false;
      var j = Store.job(s, c.job);
      return (!f.status || f.status.split(',').indexOf(c.status) >= 0) && (!f.job || f.job === c.job) &&
        (!f.dept || f.dept === j.dept) && (!f.open || j.status === 'open') &&
        (!text || [c.id, c.fields.name, c.fields.phone, c.fields.email].join(' ').toLowerCase().indexOf(text) >= 0);
    }).sort(function (a, b) {
      if (f.sort === 'new') return b.id.localeCompare(a.id);
      // Chỉ so điểm trong cùng một vị trí vì mỗi vị trí có bộ tiêu chí riêng.
      return a.job.localeCompare(b.job) || (b.ai ? b.ai.score : -1) - (a.ai ? a.ai.score : -1);
    });

    $('#count').text(list.length + ' hồ sơ');
    if (s.role === 'tp') return headRows(list);
    $('#rows').html(UI.table(['Ứng viên', 'Vị trí', 'Điểm AI', 'Trạng thái', ''], list.map(function (c) {
      var j = Store.job(s, c.job), review = c.status === 'review' && s.role === 'hr' && !c.del;
      var missing = c.ai && c.ai.items.some(function (x) { return x.must && !x.proof; });
      return [
        '<b class="text-gray-800">' + (esc(c.fields.name) || '(chưa rõ tên)') + '</b><div class="small">' + c.id + '</div>',
        esc(j.title) + '<div class="small">' + esc(j.dept) + '</div>',
        c.ai ? '<b>' + c.ai.score + '</b>' + (missing ? '<div class="small text-danger">Thiếu tiêu chí bắt buộc</div>' : '') : 'Chưa chấm',
        UI.badge(c.status) + (c.del ? '<div class="small text-danger">Chờ duyệt xóa</div>' : ''),
        '<a class="btn btn-sm btn-' + (review ? 'primary' : 'outline-primary') + '" href="' + (review ? 'so-hoa.html' : 'ho-so-chi-tiet.html') + '?id=' + c.id + '">' + (review ? 'Rà soát' : 'Xem') + '</a>'];
    }), 'Không có hồ sơ phù hợp.'));
  }

  // Trưởng phòng chỉ có hồ sơ phòng mình, nên thay cột phòng bằng thông tin liên hệ và CV.
  function headRows(list) {
    $('#rows').html(UI.table(['Họ tên', 'SĐT', 'Email', 'Vị trí', 'CV', 'Điểm AI', 'Trạng thái'], list.map(function (c) {
      var url = 'ho-so-chi-tiet.html?id=' + c.id;
      var missing = c.ai && c.ai.items.some(function (x) { return x.must && !x.proof; });
      return [
        '<a class="font-weight-bold" href="' + url + '">' + (esc(c.fields.name) || '(chưa rõ tên)') + '</a><div class="small">' + c.id + '</div>',
        '<span class="text-nowrap">' + (esc(c.fields.phone) || '—') + '</span>',
        '<span class="small text-break">' + (esc(c.fields.email) || '—') + '</span>',
        esc(Store.job(s, c.job).title),
        '<a class="btn btn-sm btn-outline-primary text-nowrap" href="' + url + '&amp;tab=cv">' + UI.icon('file-alt', 'mr-1') + 'Xem CV</a>',
        c.ai ? '<b>' + c.ai.score + '</b>' + (missing ? '<div class="small text-danger">Thiếu tiêu chí bắt buộc</div>' : '') : 'Chưa chấm',
        UI.badge(c.status) + (c.del ? '<div class="small text-danger">Chờ duyệt xóa</div>' : '')];
    }), 'Không có hồ sơ phù hợp.'));
  }

  function select(key, label, options) {
    return '<div class="col-md-6 col-xl-3 mb-3"><label class="small" for="filter-' + key + '">' + label + '</label>' +
      '<select class="custom-select custom-select-sm" id="filter-' + key + '" data-f="' + key + '">' + options.map(function (o) {
        return '<option value="' + esc(o[0]) + '"' + (o[0] === f[key] ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
      }).join('') + '</select></div>';
  }

  function render(state) {
    s = state;
    if (s.role === 'admin') {
      $('#main').html(UI.denied('Admin kỹ thuật không được xem hồ sơ ứng viên.', 'tai-khoan.html'));
      return;
    }
    var jobs = s.jobs.filter(function (j) { return Store.canViewJob(s, j) && (j.status === 'open' || j.status === 'closed'); });
    var statuses = GROUPS.concat(Object.keys(Store.STATUS).filter(function (k) {
      return s.role !== 'tp' || (k !== 'review' && k !== 'duplicate');
    }).map(function (k) { return [k, Store.STATUS[k][0]]; }));
    var narrowed = [f.dept && 'Phòng ' + f.dept, f.open && 'Vị trí đang tuyển'].filter(Boolean).join(' · ');

    $('#main').html(UI.head('Hồ sơ ứng viên', '<span class="small" id="count"></span>') +
      (narrowed ? '<div class="alert alert-info small py-2">Đang lọc: ' + esc(narrowed) + ' <a class="ml-2" href="danh-sach.html">Bỏ lọc</a></div>' : '') +
      UI.card('Danh sách hồ sơ', '<div class="row">' +
        '<div class="col-md-6 col-xl-3 mb-3"><label class="small" for="search">Tìm kiếm</label>' +
          '<input class="form-control form-control-sm" id="search" type="search" placeholder="Tên, mã, điện thoại, email" value="' + esc(f.text) + '"></div>' +
        select('job', 'Vị trí', [['', 'Mọi vị trí']].concat(jobs.map(function (j) { return [j.id, j.title]; }))) +
        select('status', 'Trạng thái', statuses) +
        select('sort', 'Sắp xếp', [['score', 'Điểm AI theo từng vị trí'], ['new', 'Mới nhất']]) +
        '</div><div id="rows"></div>'));
    rows();
  }

  app = UI.mount('detail', render);
  app.refresh();

  $('#main')
    .on('input', '#search', function () { f.text = this.value.trim(); rows(); })
    .on('change', '[data-f]', function () { f[$(this).data('f')] = this.value; rows(); });
})(jQuery);
