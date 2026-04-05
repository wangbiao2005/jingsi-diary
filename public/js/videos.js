(function () {
  'use strict';

  var grid = document.getElementById('video-grid');
  var emptyEl = document.getElementById('video-empty');
  var paginationEl = document.getElementById('pagination');

  // FAB + Upload Modal
  var fab = document.getElementById('fab-btn');
  var overlay = document.getElementById('upload-overlay');
  var uploadClose = document.getElementById('upload-close');
  var uploadBtn = document.getElementById('upload-btn');
  var uploadStatus = document.getElementById('upload-status');
  var videoFileName = document.getElementById('video-file-name');

  // Video playback modal
  var modal = document.getElementById('video-modal');
  var modalVideo = document.getElementById('modal-video');
  var modalClose = document.getElementById('modal-close');

  var allItems = [];
  var currentPage = 1;
  var totalPages = 1;

  function loadVideos(page) {
    fetch('/api/videos?page=' + page + '&limit=16')
      .then(function (res) { return res.json(); })
      .then(function (data) {
        allItems = data.items;
        grid.innerHTML = '';
        totalPages = data.pages;
        currentPage = data.page;

        data.items.forEach(function (item) {
          grid.appendChild(createCard(item));
        });

        emptyEl.style.display = allItems.length ? 'none' : 'block';
        renderPagination(totalPages);
      })
      .catch(function () {
        if (typeof showToast === 'function') showToast('加载视频失败', 'error');
      });
  }

  function renderPagination(pages) {
    paginationEl.innerHTML = '';
    if (pages <= 1) return;
    for (var i = 1; i <= pages; i++) {
      (function (pageNum) {
        var btn = document.createElement('button');
        btn.className = 'page-btn' + (pageNum === currentPage ? ' active' : '');
        btn.textContent = pageNum;
        btn.onclick = function () { loadVideos(pageNum); window.scrollTo({ top: 0, behavior: 'smooth' }); };
        paginationEl.appendChild(btn);
      })(i);
    }
  }

  function createCard(item) {
    var card = document.createElement('div');
    card.className = 'video-card';
    card.setAttribute('data-id', item.id);

    var thumb = document.createElement('div');
    thumb.className = 'video-thumb';

    if (item.cover) {
      var img = document.createElement('img');
      img.src = item.cover;
      img.alt = item.name || '视频封面';
      img.loading = 'lazy';
      img.onerror = function () {
        img.remove();
      };
      thumb.appendChild(img);
    }

    var playBtn = document.createElement('div');
    playBtn.className = 'video-thumb-play';
    playBtn.innerHTML = '<svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
    thumb.appendChild(playBtn);

    thumb.addEventListener('click', function () {
      openModal(item.url);
    });

    card.appendChild(thumb);

    var info = document.createElement('div');
    info.className = 'video-card-info';

    var nameEl = document.createElement('span');
    nameEl.className = 'video-card-name';
    nameEl.textContent = item.name || '未命名视频';
    info.appendChild(nameEl);

    if (isAdmin()) {
      var del = document.createElement('button');
      del.className = 'delete-btn';
      del.textContent = '删除';
      del.style.display = 'inline-block';
      del.onclick = function (e) {
        e.stopPropagation();
        if (!confirm('确定要删除这个视频吗？')) return;
        fetch('/api/videos/' + item.id, {
          method: 'DELETE',
          headers: authHeaders()
        }).then(function (res) {
          if (res.ok) {
            card.remove();
            allItems = allItems.filter(function (i) { return i.id !== item.id; });
            if (!allItems.length) emptyEl.style.display = 'block';
            if (typeof showToast === 'function') showToast('已删除');
          }
        });
      };
      info.appendChild(del);
    }

    card.appendChild(info);
    return card;
  }

  // ── Video Playback Modal ──
  function openModal(url) {
    modalVideo.src = url;
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
    var playPromise = modalVideo.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(function () {
        if (typeof showToast === 'function') showToast('该视频可能编码不兼容，建议重新上传 MP4(H.264)', 'error');
      });
    }
  }

  function closeModal() {
    modalVideo.pause();
    modalVideo.src = '';
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }

  modalClose.addEventListener('click', closeModal);
  modal.addEventListener('click', function (e) {
    if (e.target === modal) closeModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal.classList.contains('active')) closeModal();
  });

  // ── Upload (admin only) ──
  function openUploadModal() {
    overlay.style.display = 'flex';
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
  }
  function closeUploadModal() {
    overlay.classList.remove('active');
    overlay.style.display = 'none';
    document.body.style.overflow = '';
  }

  function initUpload() {
    if (!isAdmin()) return;
    fab.style.display = 'flex';

    fab.addEventListener('click', openUploadModal);
    uploadClose.addEventListener('click', closeUploadModal);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeUploadModal();
    });

    var fileInput = document.getElementById('video-file');
    var coverInput = document.getElementById('cover-file');
    var coverFileName = document.getElementById('cover-file-name');
    fileInput.addEventListener('change', function () {
      videoFileName.textContent = fileInput.files.length ? fileInput.files[0].name : '';
    });
    coverInput.addEventListener('change', function () {
      coverFileName.textContent = coverInput.files.length ? coverInput.files[0].name : '';
    });

    uploadBtn.addEventListener('click', function () {
      var nameInput = document.getElementById('video-name');
      var descInput = document.getElementById('video-desc');

      if (!fileInput.files.length) {
        if (typeof showToast === 'function') showToast('请选择视频文件', 'error');
        return;
      }

      var fd = new FormData();
      fd.append('video', fileInput.files[0]);
      if (coverInput.files.length) fd.append('cover', coverInput.files[0]);
      if (nameInput.value.trim()) fd.append('name', nameInput.value.trim());
      if (descInput.value.trim()) fd.append('description', descInput.value.trim());

      uploadBtn.disabled = true;
      uploadStatus.textContent = '上传中…';

      var progressWrap = document.getElementById('upload-progress-wrap');
      var progressFill = document.getElementById('upload-progress-fill');
      var progressText = document.getElementById('upload-progress-text');
      progressWrap.style.display = 'flex';
      progressFill.style.width = '0';
      progressText.textContent = '0%';

      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/videos');
      var hdrs = authHeaders();
      Object.keys(hdrs).forEach(function (k) { xhr.setRequestHeader(k, hdrs[k]); });

      xhr.upload.addEventListener('progress', function (e) {
        if (e.lengthComputable) {
          var pct = Math.round(e.loaded / e.total * 100);
          progressFill.style.width = pct + '%';
          progressText.textContent = pct + '%';
          uploadStatus.textContent = pct < 100 ? '上传中… ' + pct + '%' : '服务器处理中…';
        }
      });

      xhr.onload = function () {
        var data;
        try { data = JSON.parse(xhr.responseText); } catch { data = {}; }
        if (xhr.status < 300 && data.id) {
          fileInput.value = '';
          videoFileName.textContent = '';
          coverInput.value = '';
          coverFileName.textContent = '';
          nameInput.value = '';
          descInput.value = '';
          uploadStatus.textContent = '';
          closeUploadModal();
          loadVideos(1);
          if (typeof showToast === 'function') showToast('视频上传成功');
        } else {
          uploadStatus.textContent = (data && data.error) || '上传失败';
          if (typeof showToast === 'function') showToast((data && data.error) || '上传失败', 'error');
        }
        uploadBtn.disabled = false;
        progressWrap.style.display = 'none';
      };

      xhr.onerror = function () {
        uploadStatus.textContent = '上传失败';
        if (typeof showToast === 'function') showToast('上传失败', 'error');
        uploadBtn.disabled = false;
        progressWrap.style.display = 'none';
      };

      xhr.send(fd);
    });
  }

  // ── Init ──
  document.addEventListener('DOMContentLoaded', function () {
    initUpload();
    loadVideos(1);
  });
})();
