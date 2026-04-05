(function () {
  'use strict';

  var grid = document.getElementById('gallery-grid');
  var emptyEl = document.getElementById('gallery-empty');
  var paginationEl = document.getElementById('pagination');
  var fileInput = document.getElementById('gallery-file-input');

  // FAB + Modal
  var fab = document.getElementById('fab-btn');
  var overlay = document.getElementById('upload-overlay');
  var uploadClose = document.getElementById('upload-close');
  var uploadBtn = document.getElementById('upload-btn');
  var uploadStatus = document.getElementById('upload-status');
  var fileNameDisplay = document.getElementById('file-name-display');

  // Lightbox elements
  var lightbox = document.getElementById('lightbox');
  var lightboxImg = document.getElementById('lightbox-img');
  var lightboxClose = document.getElementById('lightbox-close');
  var lightboxPrev = document.getElementById('lightbox-prev');
  var lightboxNext = document.getElementById('lightbox-next');

  var allItems = [];
  var currentPage = 1;
  var totalPages = 1;
  var lightboxIndex = 0;

  function loadGallery(page) {
    fetch('/api/gallery?page=' + page + '&limit=24')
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
        if (typeof showToast === 'function') showToast('加载图片失败', 'error');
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
        btn.onclick = function () { loadGallery(pageNum); window.scrollTo({ top: 0, behavior: 'smooth' }); };
        paginationEl.appendChild(btn);
      })(i);
    }
  }

  function createCard(item) {
    var div = document.createElement('div');
    div.className = 'gallery-item';
    div.setAttribute('data-id', item.id);

    var img = document.createElement('img');
    img.src = item.url;
    img.alt = item.name || '图片';
    img.loading = 'lazy';
    img.onerror = function () {
      img.alt = '图片加载失败';
      img.style.opacity = '0.2';
    };
    div.appendChild(img);

    var info = document.createElement('div');
    info.className = 'gallery-item-info';

    var name = document.createElement('span');
    name.className = 'gallery-item-name';
    name.textContent = item.name || '';
    info.appendChild(name);

    if (isAdmin()) {
      var del = document.createElement('button');
      del.className = 'delete-btn';
      del.textContent = '删除';
      del.style.display = 'inline-block';
      del.onclick = function (e) {
        e.stopPropagation();
        if (!confirm('确定要删除这张图片吗？')) return;
        fetch('/api/gallery/' + item.id, {
          method: 'DELETE',
          headers: authHeaders()
        }).then(function (res) {
          if (res.ok) {
            div.remove();
            allItems = allItems.filter(function (i) { return i.id !== item.id; });
            if (!allItems.length) emptyEl.style.display = 'block';
            if (typeof showToast === 'function') showToast('已删除');
          }
        });
      };
      info.appendChild(del);
    }

    div.appendChild(info);

    // Click for lightbox
    img.addEventListener('click', function () {
      var idx = allItems.findIndex(function (i) { return i.id === item.id; });
      openLightbox(idx >= 0 ? idx : 0);
    });

    return div;
  }

  // ── Lightbox ──
  function openLightbox(index) {
    if (!allItems.length) return;
    lightboxIndex = index;
    lightboxImg.src = allItems[index].url;
    lightboxImg.alt = allItems[index].name || '图片预览';
    lightbox.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    lightbox.classList.remove('active');
    document.body.style.overflow = '';
  }

  lightboxClose.addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', function (e) {
    if (e.target === lightbox) closeLightbox();
  });
  lightboxPrev.addEventListener('click', function (e) {
    e.stopPropagation();
    lightboxIndex = (lightboxIndex - 1 + allItems.length) % allItems.length;
    lightboxImg.src = allItems[lightboxIndex].url;
  });
  lightboxNext.addEventListener('click', function (e) {
    e.stopPropagation();
    lightboxIndex = (lightboxIndex + 1) % allItems.length;
    lightboxImg.src = allItems[lightboxIndex].url;
  });
  document.addEventListener('keydown', function (e) {
    if (!lightbox.classList.contains('active')) return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowLeft') lightboxPrev.click();
    if (e.key === 'ArrowRight') lightboxNext.click();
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

    fileInput.addEventListener('change', function () {
      if (fileInput.files.length) {
        fileNameDisplay.textContent = fileInput.files.length > 1
          ? fileInput.files.length + ' 个文件'
          : fileInput.files[0].name;
      } else {
        fileNameDisplay.textContent = '';
      }
    });

    uploadBtn.addEventListener('click', function () {
      if (!fileInput.files.length) {
        if (typeof showToast === 'function') showToast('请选择图片文件', 'error');
        return;
      }
      var fd = new FormData();
      for (var i = 0; i < fileInput.files.length; i++) {
        fd.append('files', fileInput.files[i]);
      }
      uploadBtn.disabled = true;
      uploadStatus.textContent = '上传中…';

      var progressWrap = document.getElementById('upload-progress-wrap');
      var progressFill = document.getElementById('upload-progress-fill');
      var progressText = document.getElementById('upload-progress-text');
      progressWrap.style.display = 'flex';
      progressFill.style.width = '0';
      progressText.textContent = '0%';

      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/gallery');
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
        if (xhr.status < 300 && data.items) {
          fileInput.value = '';
          fileNameDisplay.textContent = '';
          uploadStatus.textContent = '';
          closeUploadModal();
          loadGallery(1);
          if (typeof showToast === 'function') showToast('上传成功，共 ' + data.count + ' 张');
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
    loadGallery(1);
  });
})();
