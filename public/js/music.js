(function () {
  'use strict';

  var list = document.getElementById('music-list');
  var emptyEl = document.getElementById('music-empty');
  var paginationEl = document.getElementById('pagination');

  // FAB + Upload Modal
  var fab = document.getElementById('fab-btn');
  var overlay = document.getElementById('upload-overlay');
  var uploadClose = document.getElementById('upload-close');
  var uploadBtn = document.getElementById('upload-btn');
  var uploadStatus = document.getElementById('upload-status');
  var musicFileName = document.getElementById('music-file-name');
  var coverFileName = document.getElementById('cover-file-name');

  // Player elements
  var player = document.getElementById('music-player');
  var audio = document.getElementById('audio-el');
  var playerCover = document.getElementById('player-cover');
  var playerName = document.getElementById('player-name');
  var playerArtist = document.getElementById('player-artist');
  var playerPlay = document.getElementById('player-play');
  var playerPrev = document.getElementById('player-prev');
  var playerNext = document.getElementById('player-next');
  var playerSeek = document.getElementById('player-seek');
  var playerCurrent = document.getElementById('player-current');
  var playerDuration = document.getElementById('player-duration');

  var allItems = [];
  var currentPage = 1;
  var totalPages = 1;
  var currentIndex = -1;
  var isPlaying = false;

  function formatTime(s) {
    if (!s || isNaN(s)) return '0:00';
    var m = Math.floor(s / 60);
    var sec = Math.floor(s % 60);
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function loadMusic(page) {
    fetch('/api/music?page=' + page + '&limit=10')
      .then(function (res) { return res.json(); })
      .then(function (data) {
        allItems = data.items;
        list.innerHTML = '';
        totalPages = data.pages;
        currentPage = data.page;

        data.items.forEach(function (item, i) {
          list.appendChild(createItem(item, i));
        });

        emptyEl.style.display = allItems.length ? 'none' : 'block';
        renderPagination(totalPages);
      })
      .catch(function () {
        if (typeof showToast === 'function') showToast('加载音乐失败', 'error');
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
        btn.onclick = function () { loadMusic(pageNum); window.scrollTo({ top: 0, behavior: 'smooth' }); };
        paginationEl.appendChild(btn);
      })(i);
    }
  }

  function createItem(item, index) {
    var div = document.createElement('div');
    div.className = 'music-item';
    div.setAttribute('data-id', item.id);
    div.setAttribute('data-index', index);

    var cover = document.createElement('div');
    cover.className = 'music-item-cover';
    if (item.cover) {
      var img = document.createElement('img');
      img.src = item.cover;
      img.alt = '';
      img.loading = 'lazy';
      img.onerror = function () {
        cover.innerHTML = '🎵';
      };
      cover.appendChild(img);
    } else {
      cover.textContent = '🎵';
    }
    div.appendChild(cover);

    var info = document.createElement('div');
    info.className = 'music-item-info';

    var name = document.createElement('div');
    name.className = 'music-item-name';
    name.textContent = item.name || '未命名歌曲';
    info.appendChild(name);

    if (item.artist) {
      var artist = document.createElement('div');
      artist.className = 'music-item-artist';
      artist.textContent = item.artist;
      info.appendChild(artist);
    }

    div.appendChild(info);

    if (isAdmin()) {
      var del = document.createElement('button');
      del.className = 'delete-btn';
      del.textContent = '删除';
      del.style.display = 'inline-block';
      del.onclick = function (e) {
        e.stopPropagation();
        if (!confirm('确定要删除这首歌曲吗？')) return;
        fetch('/api/music/' + item.id, {
          method: 'DELETE',
          headers: authHeaders()
        }).then(function (res) {
          if (res.ok) {
            div.remove();
            var idx = allItems.findIndex(function (i) { return i.id === item.id; });
            if (idx >= 0) allItems.splice(idx, 1);
            if (!allItems.length) emptyEl.style.display = 'block';
            if (typeof showToast === 'function') showToast('已删除');
          }
        });
      };
      div.appendChild(del);
    }

    div.addEventListener('click', function () {
      var idx = allItems.findIndex(function (i) { return i.id === item.id; });
      playSong(idx >= 0 ? idx : 0);
    });

    return div;
  }

  // ── Player ──
  function playSong(index) {
    if (index < 0 || index >= allItems.length) return;
    currentIndex = index;
    var song = allItems[index];

    audio.src = song.url;
    var playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(function () {
        if (typeof showToast === 'function') showToast('音乐加载失败，可能是文件格式不兼容或资源异常', 'error');
      });
    }
    isPlaying = true;
    playerPlay.textContent = '⏸';

    playerName.textContent = song.name || '未命名歌曲';
    playerArtist.textContent = song.artist || '';
    if (song.cover) {
      playerCover.innerHTML = '<img src="' + song.cover + '" alt="">';
      var playerImg = playerCover.querySelector('img');
      if (playerImg) {
        playerImg.onerror = function () {
          playerCover.innerHTML = '🎵';
        };
      }
    } else {
      playerCover.innerHTML = '🎵';
    }
    player.classList.add('active');

    // Highlight active item
    document.querySelectorAll('.music-item').forEach(function (el) {
      el.classList.remove('active');
    });
    var activeEl = document.querySelector('.music-item[data-id="' + song.id + '"]');
    if (activeEl) activeEl.classList.add('active');
  }

  playerPlay.addEventListener('click', function () {
    if (currentIndex < 0) {
      if (allItems.length) playSong(0);
      return;
    }
    if (isPlaying) {
      audio.pause();
      isPlaying = false;
      playerPlay.textContent = '▶';
    } else {
      audio.play();
      isPlaying = true;
      playerPlay.textContent = '⏸';
    }
  });

  playerPrev.addEventListener('click', function () {
    if (!allItems.length) return;
    var idx = currentIndex <= 0 ? allItems.length - 1 : currentIndex - 1;
    playSong(idx);
  });

  playerNext.addEventListener('click', function () {
    if (!allItems.length) return;
    var idx = (currentIndex + 1) % allItems.length;
    playSong(idx);
  });

  audio.addEventListener('timeupdate', function () {
    if (audio.duration) {
      var pct = (audio.currentTime / audio.duration * 100).toFixed(1);
      playerSeek.value = pct;
      playerCurrent.textContent = formatTime(audio.currentTime);
      // 已播放部分用金色渐变填充
      playerSeek.style.background = 'linear-gradient(90deg, var(--gold) 0%, #d4b07a ' + pct + '%, var(--glass-border) ' + pct + '%)';
    }
  });

  audio.addEventListener('loadedmetadata', function () {
    playerDuration.textContent = formatTime(audio.duration);
  });

  audio.addEventListener('ended', function () {
    // Auto play next
    if (allItems.length) {
      var idx = (currentIndex + 1) % allItems.length;
      playSong(idx);
    }
  });

  audio.addEventListener('error', function () {
    if (typeof showToast === 'function') showToast('当前音乐无法播放，请尝试重新上传为 mp3/m4a', 'error');
  });

  playerSeek.addEventListener('input', function () {
    if (audio.duration) {
      audio.currentTime = (playerSeek.value / 100) * audio.duration;
      playerSeek.style.background = 'linear-gradient(90deg, var(--gold) 0%, #d4b07a ' + playerSeek.value + '%, var(--glass-border) ' + playerSeek.value + '%)';
    }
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

    var fileInput = document.getElementById('music-file');
    var coverInput = document.getElementById('music-cover');

    fileInput.addEventListener('change', function () {
      musicFileName.textContent = fileInput.files.length ? fileInput.files[0].name : '';
    });
    coverInput.addEventListener('change', function () {
      coverFileName.textContent = coverInput.files.length ? coverInput.files[0].name : '';
    });

    uploadBtn.addEventListener('click', function () {
      var nameInput = document.getElementById('music-name');
      var artistInput = document.getElementById('music-artist');

      if (!fileInput.files.length) {
        if (typeof showToast === 'function') showToast('请选择音乐文件', 'error');
        return;
      }

      var fd = new FormData();
      fd.append('audio', fileInput.files[0]);
      if (coverInput.files.length) fd.append('cover', coverInput.files[0]);
      if (nameInput.value.trim()) fd.append('name', nameInput.value.trim());
      if (artistInput.value.trim()) fd.append('artist', artistInput.value.trim());

      uploadBtn.disabled = true;
      uploadStatus.textContent = '上传中…';

      var progressWrap = document.getElementById('upload-progress-wrap');
      var progressFill = document.getElementById('upload-progress-fill');
      var progressText = document.getElementById('upload-progress-text');
      progressWrap.style.display = 'flex';
      progressFill.style.width = '0';
      progressText.textContent = '0%';

      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/music');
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
          coverInput.value = '';
          musicFileName.textContent = '';
          coverFileName.textContent = '';
          nameInput.value = '';
          artistInput.value = '';
          uploadStatus.textContent = '';
          closeUploadModal();
          loadMusic(1);
          if (typeof showToast === 'function') showToast('音乐上传成功');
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
    loadMusic(1);
  });
})();
