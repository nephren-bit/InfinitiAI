/* Trang ứng viên: chỉ tải CV và đồng ý xử lý dữ liệu */
(function ($) {
  'use strict';

  // 59A: trang ứng viên đang ẩn cùng phần tuyển dụng.
  if (!Store.RECRUIT) { location.replace('tong-quan.html'); return; }
  var s = Store.load();
  var job = Store.job(s, new URLSearchParams(location.search).get('vt') || 'VT01');
  var file = null;

  function message(icon, color, title, text) {
    $('#applyBody').html('<div class="text-center py-4" role="status"><i class="fas fa-' + icon + ' fa-4x text-' + color + ' mb-4"></i>' +
      '<h1 class="h4 text-gray-900">' + title + '</h1><p class="mb-0">' + text + '</p></div>');
  }

  if (!job) return message('unlink', 'warning', 'Link không hợp lệ', 'Vui lòng kiểm tra lại link tuyển dụng.');
  if (!Store.accepting(s, job)) return message('calendar-times', 'warning', 'Vị trí đã ngừng nhận CV', 'Cảm ơn bạn đã quan tâm.');

  $('#jobTitle').text(job.title);
  $('#jobMeta').text('Phòng ' + job.dept + ' · Hạn nộp ' + new Date(job.deadline).toLocaleDateString('vi-VN'));
  $('#applyForm').prop('hidden', false);

  function error(text) { $('#error').text(text).prop('hidden', !text); }

  function choose(f) {
    file = null;
    $('#fileName').text('Kéo thả CV vào đây hoặc bấm để chọn file');
    if (!f) return;
    if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) return error('Chỉ nhận file PDF, JPG hoặc PNG.');
    if (!f.size || f.size > 10485760) return error('File phải có nội dung và tối đa 10 MB.');
    file = f;
    $('#fileName').text(f.name);
    error('');
  }

  $('#cvFile').on('change', function () { choose(this.files[0]); });
  $('#drop')
    .on('dragover', function (e) { e.preventDefault(); $(this).addClass('over'); })
    .on('dragleave', function () { $(this).removeClass('over'); })
    .on('drop', function (e) { e.preventDefault(); $(this).removeClass('over'); choose(e.originalEvent.dataTransfer.files[0]); });

  $('#applyForm').on('submit', function (e) {
    e.preventDefault();
    if (!file) return error('Bạn chưa chọn CV hợp lệ.');
    if (!$('#consent').prop('checked')) return error('Bạn cần đồng ý cho xử lý dữ liệu cá nhân.');

    var now = Store.load();
    if (!Store.accepting(now, Store.job(now, job.id))) return error('Vị trí vừa ngừng nhận CV.');
    Store.addCandidate(now, { job: job.id, source: 'Link ứng tuyển', file: file.name });
    if (!Store.save(now)) return error('Không lưu được. Vui lòng thử lại.');
    message('check-circle', 'success', 'Đã nhận CV', 'Bộ phận tuyển dụng sẽ liên hệ với bạn.');
  });
})(jQuery);
