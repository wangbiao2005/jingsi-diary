/* ═══════════════════════════════════════
   首页 JS
   ═══════════════════════════════════════ */
(function () {
  var page = 1, currentTag = '', hasMore = true, selectedFiles = [];

  // ── 用户 UI 更新（按角色分层） ──
  function updateAdminUI() {
    var fab = document.getElementById('fab-btn');
    var navRight = document.querySelector('.nav-right');
    var bgMenu = document.getElementById('bg-menu');
    document.querySelectorAll('.admin-badge, .user-badge, .logout-btn').forEach(function (el) { el.remove(); });

    if (isLoggedIn()) {
      var info = getUserInfo();
      var admin = isAdmin();

      // FAB（发布文章）仅管理员可见
      fab.style.display = admin ? 'flex' : 'none';

      // 背景管理：所有登录用户可见
      if (bgMenu) bgMenu.style.display = '';

      // 角色标识
      var badge = document.createElement('span');
      badge.className = admin ? 'admin-badge' : 'user-badge';
      badge.textContent = admin ? '管理员' : (info && info.nickname ? info.nickname : '已登录');

      var logoutBtn = document.createElement('button');
      logoutBtn.className = 'logout-btn'; logoutBtn.textContent = '退出';
      logoutBtn.onclick = function () { clearToken(); updateAdminUI(); showToast('已退出登录'); };
      navRight.appendChild(badge);
      navRight.appendChild(logoutBtn);

      // 导航栏头像
      if (info && info.avatar) {
        var avatarImg = document.createElement('img');
        avatarImg.className = 'nav-avatar';
        avatarImg.src = info.avatar;
        avatarImg.alt = '头像';
        avatarImg.onclick = function () { location.href = '/profile'; };
        navRight.appendChild(avatarImg);
      }
    } else {
      // 游客：隐藏 FAB 和背景管理
      fab.style.display = 'none';
      if (bgMenu) bgMenu.style.display = 'none';
    }
  }

  // ── 侧栏头像/昵称绑定（登录时同步当前用户，否则显示博主） ──
  function loadAdminProfile() {
    var nameEl = document.getElementById('author-name');
    var avatarEl = document.getElementById('author-avatar');

    function applyProfile(nickname, avatar) {
      if (nameEl && nickname) nameEl.textContent = nickname;
      if (avatarEl && avatar) {
        var img = document.createElement('img');
        img.src = avatar;
        img.alt = nickname || '作者';
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%';
        avatarEl.innerHTML = '';
        avatarEl.appendChild(img);
      }
    }

    if (isLoggedIn()) {
      var info = getUserInfo();
      if (info) applyProfile(info.nickname, info.avatar);
      return;
    }

    fetch('/api/admin-profile')
      .then(function (res) { return res.json(); })
      .then(function (data) { applyProfile(data.nickname, data.avatar); })
      .catch(function () { /* 静默 */ });
  }

  // ── 渲染卡片 ──
  function renderCard(post) {
    var media = JSON.parse(post.media || '[]');
    var hasVideo = media.some(function (m) { return m.type === 'video'; });
    var coverFile = media.find(function (m) { return m.type === 'image'; });
    var mediaHTML = '';
    if (post.cover || coverFile) {
      mediaHTML = '<img class="card-cover" src="' + (post.cover || coverFile.url) + '" alt="' + post.title + '" loading="lazy" decoding="async" width="400" height="250">';
      if (hasVideo) mediaHTML = '<div class="video-wrap">' + mediaHTML + '</div>';
    } else {
      var emoji = tagEmojis[post.tag] || '✦';
      var bg = tagBg[post.tag] || 'linear-gradient(135deg,#f0e8d0,#d4e8c8)';
      mediaHTML = '<div class="card-cover-placeholder" style="background:' + bg + '">' + emoji + '</div>';
    }
    var adminBtn = isAdmin()
      ? '<button class="card-delete-btn" data-id="' + post.id + '" title="删除这篇文章" aria-label="删除文章：' + post.title + '">✕</button>'
      : '';
    var el = document.createElement('a');
    el.className = 'card reveal'; el.href = '/post/' + post.id;
    el.innerHTML = adminBtn + mediaHTML +
      '<div class="card-body"><p class="card-tag">' + post.tag + (hasVideo ? ' · 视频' : '') +
      '</p><h3>' + post.title + '</h3><p>' + (post.summary || '') +
      '</p><div class="card-footer"><span class="card-date">' + formatDate(post.created_at) +
      '</span><span class="read-more">阅读全文 →</span></div></div>';
    return el;
  }

  // ── 加载文章 ──
  function loadPosts(reset) {
    if (reset) { page = 1; hasMore = true; document.getElementById('cards-container').innerHTML = ''; }
    if (!hasMore) return;
    var btn = document.getElementById('load-more-btn');
    btn.disabled = true; btn.textContent = '加载中……';
    var url = '/api/posts?page=' + page + '&limit=6' + (currentTag ? '&tag=' + encodeURIComponent(currentTag) : '');
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (data) {
      var container = document.getElementById('cards-container');
      data.posts.forEach(function (p) {
        var card = renderCard(p);
        container.appendChild(card);
        setTimeout(function () { card.classList.add('visible'); }, 80);
      });
      // 少量卡片时居中展示，避免单卡片挤在左侧
      var total = container.children.length;
      if (total <= 2 && currentTag) {
        container.style.gridTemplateColumns = total === 1 ? 'minmax(0, 480px)' : '';
        container.style.justifyContent = total === 1 ? 'center' : '';
      } else {
        container.style.gridTemplateColumns = '';
        container.style.justifyContent = '';
      }
      page++;
      hasMore = page <= data.pages;
      btn.style.display = hasMore ? 'block' : 'none';
      btn.disabled = false; btn.textContent = '加载更多';
    }).catch(function (err) {
      var msg = err && err.message === '429' ? '请求过于频繁，请稍后再试' : '加载失败，请刷新重试';
      showToast(msg, 'error');
      btn.disabled = false; btn.textContent = '重试';
    });
  }

  // ── 加载标签 ──
  function loadTags() {
    fetch('/api/tags').then(function (r) { return r.json(); }).catch(function () { return []; }).then(function (data) {
      var filter = document.getElementById('tag-filter');
      var sidebar = document.getElementById('sidebar-tags');
      data.forEach(function (item) {
        var ft = document.createElement('span');
        ft.className = 'filter-tag'; ft.dataset.tag = item.tag;
        ft.textContent = item.tag + ' (' + item.count + ')';
        ft.onclick = function () {
          document.querySelectorAll('.filter-tag').forEach(function (t) { t.classList.remove('active'); });
          ft.classList.add('active'); currentTag = item.tag; loadPosts(true);
        };
        filter.appendChild(ft);

        var st = document.createElement('span');
        st.className = 'tag'; st.textContent = item.tag;
        st.onclick = function () {
          currentTag = item.tag; loadPosts(true);
          document.querySelector('#posts').scrollIntoView({ behavior: 'smooth' });
        };
        sidebar.appendChild(st);
      });
    });
  }

  // ── 加载最新文章 ──
  function loadRecent() {
    fetch('/api/posts?limit=3').then(function (r) { return r.json(); }).catch(function () { return { posts: [] }; }).then(function (data) {
      var list = document.getElementById('recent-list');
      list.innerHTML = '';
      data.posts.forEach(function (p) {
        var media = JSON.parse(p.media || '[]');
        var thumb = p.cover || (media.find(function (m) { return m.type === 'image'; }) || {}).url;
        var emoji = tagEmojis[p.tag] || '✦';
        var a = document.createElement('a');
        a.className = 'recent-item'; a.href = '/post/' + p.id;
        a.innerHTML = '<div class="recent-thumb">' +
          (thumb ? '<img src="' + thumb + '" style="width:100%;height:100%;object-fit:cover;border-radius:8px" loading="lazy" decoding="async" alt="' + p.title + '">' : emoji) +
          '</div><div class="recent-info"><h4>' + p.title + '</h4><span>' + formatDate(p.created_at) + '</span></div>';
        list.appendChild(a);
      });
    });
  }

  // ── 文件上传预览 ──
  function renderPreviews() {
    var container = document.getElementById('file-previews');
    container.innerHTML = '';
    selectedFiles.forEach(function (f, i) {
      var div = document.createElement('div'); div.className = 'file-preview';
      var rm = document.createElement('div'); rm.className = 'remove'; rm.textContent = '✕';
      rm.onclick = function () { selectedFiles.splice(i, 1); renderPreviews(); };
      if (f.type.startsWith('image')) {
        var img = document.createElement('img'); img.src = URL.createObjectURL(f);
        div.appendChild(img);
      } else {
        var vd = document.createElement('div'); vd.className = 'vid-icon'; vd.textContent = '🎬';
        div.appendChild(vd);
      }
      div.appendChild(rm); container.appendChild(div);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    // 文件上传
    document.getElementById('upload-input').addEventListener('change', function (e) {
      selectedFiles = selectedFiles.concat(Array.from(e.target.files));
      renderPreviews();
    });

    // 点击上传 & 拖放
    var dz = document.getElementById('drop-zone');
    dz.addEventListener('click', function () { document.getElementById('upload-input').click(); });
    dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.style.borderColor = 'var(--gold)'; });
    dz.addEventListener('dragleave', function () { dz.style.borderColor = ''; });
    dz.addEventListener('drop', function (e) {
      e.preventDefault(); dz.style.borderColor = '';
      selectedFiles = selectedFiles.concat(Array.from(e.dataTransfer.files));
      renderPreviews();
    });

    // ── Markdown 工具栏 ──
    (function () {
      var toolbar = document.getElementById('md-toolbar');
      var textarea = document.getElementById('post-content');
      var preview = document.getElementById('md-preview');
      if (!toolbar || !textarea) return;

      function insertMd(before, after, defaultText) {
        var start = textarea.selectionStart, end = textarea.selectionEnd;
        var selected = textarea.value.substring(start, end) || defaultText;
        textarea.value = textarea.value.substring(0, start) + before + selected + (after || '') + textarea.value.substring(end);
        textarea.selectionStart = start + before.length;
        textarea.selectionEnd = start + before.length + selected.length;
        textarea.focus();
      }
      function insertLine(prefix) {
        var start = textarea.selectionStart;
        var lineStart = textarea.value.lastIndexOf('\n', start - 1) + 1;
        textarea.value = textarea.value.substring(0, lineStart) + prefix + textarea.value.substring(lineStart);
        textarea.selectionStart = textarea.selectionEnd = start + prefix.length;
        textarea.focus();
      }

      toolbar.addEventListener('click', function (e) {
        var btn = e.target.closest('button');
        if (!btn) return;
        var cmd = btn.getAttribute('data-md');
        switch (cmd) {
          case 'bold': insertMd('**', '**', '加粗文字'); break;
          case 'italic': insertMd('*', '*', '斜体文字'); break;
          case 'heading': insertLine('## '); break;
          case 'quote': insertLine('> '); break;
          case 'ul': insertLine('- '); break;
          case 'ol': insertLine('1. '); break;
          case 'code': insertMd('```\n', '\n```', '代码'); break;
          case 'link': openMdInputDialog('link'); break;
          case 'image': openMdInputDialog('image'); break;
          case 'preview':
            var showing = preview.style.display !== 'none';
            if (showing) {
              preview.style.display = 'none';
              textarea.style.display = '';
              btn.classList.remove('active');
            } else {
              if (typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined') {
                preview.innerHTML = DOMPurify.sanitize(marked.parse(textarea.value));
              } else {
                preview.textContent = textarea.value;
              }
              preview.style.display = 'block';
              textarea.style.display = 'none';
              btn.classList.add('active');
            }
            break;
        }
      });

      // 快捷键：Ctrl+B 加粗, Ctrl+I 斜体, Ctrl+K 链接, Ctrl+Shift+K 图片, Ctrl+Shift+V 预览
      textarea.addEventListener('keydown', function (e) {
        if (e.ctrlKey && !e.shiftKey && e.key === 'b') { e.preventDefault(); insertMd('**', '**', '加粗文字'); }
        if (e.ctrlKey && !e.shiftKey && e.key === 'i') { e.preventDefault(); insertMd('*', '*', '斜体文字'); }
        if (e.ctrlKey && !e.shiftKey && e.key === 'k') { e.preventDefault(); openMdInputDialog('link'); }
        if (e.ctrlKey && e.shiftKey && e.key === 'K') { e.preventDefault(); openMdInputDialog('image'); }
        if (e.ctrlKey && e.shiftKey && e.key === 'V') {
          e.preventDefault();
          var previewBtn = document.getElementById('md-preview-toggle');
          if (previewBtn) previewBtn.click();
        }
        // Tab 缩进：插入两个空格，Shift+Tab 反向缩进
        if (e.key === 'Tab') {
          e.preventDefault();
          var start = textarea.selectionStart, end = textarea.selectionEnd;
          if (e.shiftKey) {
            // 反向缩进：删除行首两个空格
            var lineStart = textarea.value.lastIndexOf('\n', start - 1) + 1;
            var lineText = textarea.value.substring(lineStart, end);
            if (lineText.startsWith('  ')) {
              textarea.value = textarea.value.substring(0, lineStart) + lineText.substring(2) + textarea.value.substring(end);
              textarea.selectionStart = Math.max(start - 2, lineStart);
              textarea.selectionEnd = Math.max(end - 2, lineStart);
            }
          } else {
            textarea.value = textarea.value.substring(0, start) + '  ' + textarea.value.substring(end);
            textarea.selectionStart = textarea.selectionEnd = start + 2;
          }
        }
      });

      // ── 链接/图片 输入对话框 ──
      function openMdInputDialog(type) {
        var modal = document.getElementById('md-input-modal');
        var titleEl = document.getElementById('md-input-title');
        var textInput = document.getElementById('md-input-text');
        var urlInput = document.getElementById('md-input-url');
        var labelText = document.getElementById('md-input-label-text');
        var labelUrl = document.getElementById('md-input-label-url');
        var confirmBtn = document.getElementById('md-input-confirm');

        if (type === 'image') {
          titleEl.textContent = '插入图片';
          labelText.textContent = '图片描述';
          labelUrl.textContent = '图片地址';
          textInput.placeholder = '图片描述文字';
          urlInput.placeholder = 'https://example.com/image.jpg';
        } else {
          titleEl.textContent = '插入链接';
          labelText.textContent = '链接文字';
          labelUrl.textContent = '网址';
          textInput.placeholder = '显示的文字';
          urlInput.placeholder = 'https://';
        }

        // 如果有选中文字，自动填入
        var selected = textarea.value.substring(textarea.selectionStart, textarea.selectionEnd);
        textInput.value = selected || '';
        urlInput.value = '';
        modal.classList.add('open');
        urlInput.focus();

        function handleConfirm() {
          var text = textInput.value.trim();
          var url = urlInput.value.trim();
          if (!url) { urlInput.classList.add('error'); setTimeout(function(){ urlInput.classList.remove('error'); }, 600); return; }
          if (!text) text = url;
          modal.classList.remove('open');
          var prefix = type === 'image' ? '!' : '';
          var start = textarea.selectionStart, end = textarea.selectionEnd;
          var insert = prefix + '[' + text + '](' + url + ')';
          textarea.value = textarea.value.substring(0, start) + insert + textarea.value.substring(end);
          textarea.selectionStart = textarea.selectionEnd = start + insert.length;
          textarea.focus();
          cleanup();
        }
        function handleKeydown(e) {
          if (e.key === 'Enter') { e.preventDefault(); handleConfirm(); }
          if (e.key === 'Escape') { modal.classList.remove('open'); cleanup(); }
        }
        function cleanup() {
          confirmBtn.removeEventListener('click', handleConfirm);
          textInput.removeEventListener('keydown', handleKeydown);
          urlInput.removeEventListener('keydown', handleKeydown);
          document.getElementById('md-input-close').removeEventListener('click', handleClose);
        }
        function handleClose() { modal.classList.remove('open'); cleanup(); }

        confirmBtn.addEventListener('click', handleConfirm);
        textInput.addEventListener('keydown', handleKeydown);
        urlInput.addEventListener('keydown', handleKeydown);
        document.getElementById('md-input-close').addEventListener('click', handleClose);
      }

      // ── 字数统计 ──
      var wordCountEl = document.getElementById('word-count');
      function updateWordCount() {
        var text = textarea.value;
        var count = text.replace(/\s/g, '').length;
        wordCountEl.textContent = count + ' 字';
      }
      textarea.addEventListener('input', updateWordCount);
      updateWordCount();

      // ── AI 写作辅助（含撤销） ──
      var aiPreviousContent = null;
      var aiUndoBtn = document.getElementById('ai-undo-btn');

      toolbar.addEventListener('click', function (e) {
        var aiBtn = e.target.closest('[data-ai]');
        if (!aiBtn) return;
        var action = aiBtn.getAttribute('data-ai');

        // 撤销 AI 修改
        if (action === 'undo') {
          if (aiPreviousContent !== null) {
            textarea.value = aiPreviousContent;
            aiPreviousContent = null;
            aiUndoBtn.style.display = 'none';
            updateWordCount();
            showToast('已撤销 AI 修改');
          }
          return;
        }

        var text = textarea.value.trim();
        if (!text) { showToast('请先写一些内容', 'error'); return; }

        var allAiBtns = toolbar.querySelectorAll('.ai-btn:not(#ai-undo-btn)');
        allAiBtns.forEach(function (b) { b.classList.add('loading'); });
        var origText = aiBtn.textContent;
        aiBtn.textContent = '处理中…';

        fetch('/api/ai-assist', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
          body: JSON.stringify({ content: text, action: action })
        }).then(function (r) { return r.json(); })
          .then(function (data) {
            if (data.error) { showToast(data.error, 'error'); return; }
            if (action === 'summarize') {
              showToast('摘要已复制到剪贴板');
              navigator.clipboard.writeText(data.result).catch(function () {});
              return;
            }
            // 保存当前内容用于撤销
            aiPreviousContent = textarea.value;
            if (action === 'continue') {
              textarea.value = text + '\n\n' + data.result;
            } else {
              textarea.value = data.result;
            }
            aiUndoBtn.style.display = '';
            updateWordCount();
            showToast('AI ' + (action === 'polish' ? '润色' : action === 'expand' ? '扩写' : '续写') + '完成');
          }).catch(function () { showToast('AI 请求失败', 'error'); })
          .finally(function () {
            allAiBtns.forEach(function (b) { b.classList.remove('loading'); });
            aiBtn.textContent = origText;
          });
      });
    })();

    // ── 发布文章（含认证头） ──
    document.getElementById('publish-btn').addEventListener('click', function () {
      var title = document.getElementById('post-title').value.trim();
      var content = document.getElementById('post-content').value.trim();
      var tag = document.getElementById('post-tag').value;
      if (!title || !content) return showToast('请填写标题和内容', 'error');
      var btn = document.getElementById('publish-btn');
      btn.disabled = true; btn.textContent = '发布中……';
      var fd = new FormData();
      fd.append('title', title); fd.append('content', content); fd.append('tag', tag);
      selectedFiles.forEach(function (f) { fd.append('files', f); });
      fetch('/api/posts', {
        method: 'POST', body: fd,
        headers: authHeaders()
      }).then(function (res) {
        if (!res.ok) throw new Error();
        showToast('文章发布成功！');
        closeModal(document.getElementById('modal'));
        document.getElementById('post-title').value = '';
        document.getElementById('post-content').value = '';
        var mdPreview = document.getElementById('md-preview');
        if (mdPreview) { mdPreview.style.display = 'none'; document.getElementById('post-content').style.display = ''; }
        selectedFiles = []; renderPreviews();
        loadPosts(true); loadRecent(); loadTags();
      }).catch(function () {
        showToast('发布失败，请重试', 'error');
      }).finally(function () {
        btn.disabled = false; btn.textContent = '确认发布';
      });
    });

    // ── FAB 按钮 ──
    var _releaseTrap = null, _triggerEl = null;
    function openModal(modalEl) {
      _triggerEl = document.activeElement;
      modalEl.classList.add('open');
      _releaseTrap = typeof trapFocus === 'function' ? trapFocus(modalEl) : null;
    }
    function closeModal(modalEl) {
      modalEl.classList.remove('open');
      if (_releaseTrap) { _releaseTrap(); _releaseTrap = null; }
      if (_triggerEl) { _triggerEl.focus(); _triggerEl = null; }
    }

    document.getElementById('fab-btn').addEventListener('click', function () {
      if (!isAdmin()) return;
      openModal(document.getElementById('modal'));
    });

    // ── 登录模态框 ──
    document.getElementById('login-modal-close').addEventListener('click', function () {
      closeModal(document.getElementById('login-modal'));
    });
    document.getElementById('login-modal').addEventListener('click', function (e) {
      if (e.target.id === 'login-modal') closeModal(document.getElementById('login-modal'));
    });
    document.getElementById('login-modal-password').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('login-modal-btn').click();
    });
    document.getElementById('login-modal-btn').addEventListener('click', function () {
      var email = document.getElementById('login-modal-email').value.trim();
      var password = document.getElementById('login-modal-password').value.trim();
      var errEl = document.getElementById('login-modal-error');
      errEl.classList.remove('show');
      if (!email || !password) { errEl.textContent = '请填写邮箱和密码'; errEl.classList.add('show'); return; }
      var btn = document.getElementById('login-modal-btn');
      btn.disabled = true; btn.textContent = '登录中……';
      fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password })
      }).then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok) { errEl.textContent = result.data.error || '登录失败'; errEl.classList.add('show'); return; }
          setToken(result.data.token);
          if (result.data.user) localStorage.setItem('user_info', JSON.stringify(result.data.user));
          closeModal(document.getElementById('login-modal'));
          document.getElementById('login-modal-email').value = '';
          document.getElementById('login-modal-password').value = '';
          updateAdminUI();
          showToast('登录成功');
          if (isAdmin()) openModal(document.getElementById('modal'));
        }).catch(function () {
          errEl.textContent = '网络错误，请稍后重试'; errEl.classList.add('show');
        }).finally(function () {
          btn.disabled = false; btn.textContent = '登录';
        });
    });

    // ── 发布弹窗 ──
    document.getElementById('modal-close').addEventListener('click', function () {
      closeModal(document.getElementById('modal'));
    });
    document.getElementById('modal').addEventListener('click', function (e) {
      if (e.target === document.getElementById('modal')) closeModal(document.getElementById('modal'));
    });

    // ── 键盘快捷键：Esc 关闭弹窗 ──
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var loginModal = document.getElementById('login-modal');
        var publishModal = document.getElementById('modal');
        if (loginModal.classList.contains('open')) {
          closeModal(loginModal);
        } else if (publishModal.classList.contains('open')) {
          closeModal(publishModal);
        }
      }
    });

    // ── 加载更多 ──
    document.getElementById('load-more-btn').addEventListener('click', function () { loadPosts(); });

    // ── 删除文章（事件委托） ──
    document.getElementById('cards-container').addEventListener('click', function (e) {
      var btn = e.target.closest('.card-delete-btn');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      var id = btn.dataset.id;
      var card = btn.closest('.card');
      var title = card ? card.querySelector('h3').textContent : '这篇文章';
      if (!confirm('确定要删除「' + title + '」吗？此操作不可撤销。')) return;
      fetch('/api/posts/' + id, {
        method: 'DELETE',
        headers: authHeaders()
      }).then(function (r) {
        if (!r.ok) throw new Error();
        if (card) { card.style.transition = 'opacity .3s, transform .3s'; card.style.opacity = '0'; card.style.transform = 'scale(.95)'; setTimeout(function () { card.remove(); }, 300); }
        showToast('文章已删除');
      }).catch(function () {
        showToast('删除失败，请重试', 'error');
      });
    });

    // ── 背景管理 ──
    function resetBg() {
      var bg = document.getElementById('bg-image');
      bg.style.backgroundImage = ''; bg.classList.remove('loaded');
      document.getElementById('bg-layer').style.opacity = '1';
      localStorage.removeItem('bgImage');
    }
    document.getElementById('bg-file-input').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return;
      var fd = new FormData(); fd.append('file', f);
      fetch('/api/upload-bg', { method: 'POST', body: fd, headers: authHeaders() })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data.url) {
            var bg = document.getElementById('bg-image');
            bg.style.backgroundImage = 'url(' + data.url + ')';
            bg.classList.add('loaded');
            document.getElementById('bg-layer').style.opacity = '0.2';
            localStorage.setItem('bgImage', data.url);
          }
        }).catch(function () { showToast('背景上传失败', 'error'); });
    });

    document.getElementById('bg-upload-btn').addEventListener('click', function (e) {
      e.stopPropagation();
      document.getElementById('bg-file-input').click();
    });
    document.getElementById('bg-reset-btn').addEventListener('click', function (e) {
      e.stopPropagation();
      resetBg();
    });
    document.getElementById('bg-menu').addEventListener('click', function (e) {
      e.stopPropagation();
      document.getElementById('bg-options').classList.toggle('show');
    });
    document.addEventListener('click', function () {
      document.getElementById('bg-options').classList.remove('show');
    });

    // 恢复背景
    var savedBg = localStorage.getItem('bgImage');
    if (savedBg) {
      var bg = document.getElementById('bg-image');
      bg.style.backgroundImage = 'url(' + savedBg + ')';
      bg.classList.add('loaded');
      document.getElementById('bg-layer').style.opacity = '0.2';
    }

    // ── 全部标签按钮 ──
    var allTag = document.getElementById('tag-filter').querySelector('[data-tag=""]');
    if (allTag) {
      allTag.onclick = function () {
        document.querySelectorAll('.filter-tag').forEach(function (t) { t.classList.remove('active'); });
        allTag.classList.add('active'); currentTag = ''; loadPosts(true);
      };
    }

    // ── 初始化 ──
    loadPosts(); loadTags(); loadRecent(); updateAdminUI(); loadAdminProfile();
  });

})();
