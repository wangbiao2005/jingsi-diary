/* ═══════════════════════════════════════
   首页 JS
   ═══════════════════════════════════════ */
(function () {
  var page = 1, currentTag = '', hasMore = true, selectedFiles = [];

  // ── 管理员 UI 更新 ──
  function updateAdminUI() {
    var fab = document.getElementById('fab-btn');
    var navRight = document.querySelector('.nav-right');
    document.querySelectorAll('.admin-badge, .logout-btn').forEach(function (el) { el.remove(); });
    // FAB 始终可见：未登录点击会弹出登录框
    fab.style.display = 'flex';
    if (isLoggedIn()) {
      var badge = document.createElement('span');
      badge.className = 'admin-badge'; badge.textContent = '管理员';
      var logoutBtn = document.createElement('button');
      logoutBtn.className = 'logout-btn'; logoutBtn.textContent = '退出';
      logoutBtn.onclick = function () { clearToken(); updateAdminUI(); showToast('已退出登录'); };
      navRight.appendChild(badge);
      navRight.appendChild(logoutBtn);
    }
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
    var adminBtn = isLoggedIn()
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
          case 'link': insertMd('[', '](url)', '链接文字'); break;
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

      // Ctrl+B / Ctrl+I 快捷键
      textarea.addEventListener('keydown', function (e) {
        if (e.ctrlKey && e.key === 'b') { e.preventDefault(); insertMd('**', '**', '加粗文字'); }
        if (e.ctrlKey && e.key === 'i') { e.preventDefault(); insertMd('*', '*', '斜体文字'); }
      });

      // ── AI 写作辅助 ──
      toolbar.addEventListener('click', function (e) {
        var aiBtn = e.target.closest('[data-ai]');
        if (!aiBtn) return;
        var action = aiBtn.getAttribute('data-ai');
        var text = textarea.value.trim();
        if (!text) { showToast('请先写一些内容', 'error'); return; }

        var allAiBtns = toolbar.querySelectorAll('.ai-btn');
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
            if (action === 'continue') {
              textarea.value = text + '\n\n' + data.result;
            } else {
              textarea.value = data.result;
            }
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
      if (!isLoggedIn()) {
        openModal(document.getElementById('login-modal'));
        return;
      }
      openModal(document.getElementById('modal'));
    });

    // ── 登录模态框 ──
    document.getElementById('login-modal-close').addEventListener('click', function () {
      closeModal(document.getElementById('login-modal'));
    });
    document.getElementById('login-modal').addEventListener('click', function (e) {
      if (e.target.id === 'login-modal') closeModal(document.getElementById('login-modal'));
    });
    document.getElementById('login-password').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('login-btn').click();
    });
    document.getElementById('login-btn').addEventListener('click', function () {
      var username = document.getElementById('login-username').value.trim();
      var password = document.getElementById('login-password').value.trim();
      var errEl = document.getElementById('login-error');
      errEl.classList.remove('show');
      if (!username || !password) { errEl.textContent = '请填写用户名和密码'; errEl.classList.add('show'); return; }
      var btn = document.getElementById('login-btn');
      btn.disabled = true; btn.textContent = '登录中……';
      fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username, password: password })
      }).then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok) { errEl.textContent = result.data.error || '登录失败'; errEl.classList.add('show'); return; }
          setToken(result.data.token);
          closeModal(document.getElementById('login-modal'));
          document.getElementById('login-username').value = '';
          document.getElementById('login-password').value = '';
          updateAdminUI();
          showToast('登录成功，可以发布文章了');
          openModal(document.getElementById('modal'));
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

    // ── 侧栏订阅 ──
    var subBtn = document.getElementById('sub-btn');
    if (subBtn) {
      subBtn.addEventListener('click', function () {
        var email = document.getElementById('sub-email').value.trim();
        var messageEl = document.getElementById('sub-message');
        var inputEl = document.getElementById('sub-email');
        var btnEl = subBtn;
        messageEl.className = 'subscribe-message';
        inputEl.classList.remove('error');
        var emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!email) { messageEl.textContent = '请输入邮箱地址'; messageEl.classList.add('error'); inputEl.classList.add('error'); return; }
        if (!emailRegex.test(email)) { messageEl.textContent = '请输入有效的邮箱地址'; messageEl.classList.add('error'); inputEl.classList.add('error'); return; }
        btnEl.disabled = true; btnEl.textContent = '订阅中...';
        fetch('/api/subscribe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email })
        }).then(function (res) { return res.text().then(function (text) { var data; try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { error: text }; } return { ok: res.ok, data: data }; }); })
          .then(function (result) {
            if (result.ok) {
              messageEl.textContent = result.data.message || '订阅成功，请查收确认邮件';
              messageEl.classList.add('success');
              btnEl.textContent = '✓ 已订阅';
              inputEl.value = '';
              localStorage.setItem('subscribed', 'true');
              localStorage.setItem('subscribedEmail', email);
            } else {
              messageEl.textContent = result.data.error || '请求失败，请稍后再试';
              messageEl.classList.add('error');
              btnEl.disabled = false; btnEl.textContent = '订阅日记';
            }
          }).catch(function () {
            messageEl.textContent = '网络错误，请稍后再试';
            messageEl.classList.add('error');
            btnEl.disabled = false; btnEl.textContent = '订阅日记';
          });
      });
    }

    // 退订链接
    document.getElementById('unsub-link').addEventListener('click', function (e) {
      e.preventDefault();
      var email = prompt('请输入要退订的邮箱地址：');
      if (!email) return;
      fetch('/api/unsubscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email })
      }).then(function (res) { return res.json(); }).then(function (data) {
        alert(data.message || data.error);
        localStorage.removeItem('subscribed');
        localStorage.removeItem('subscribedEmail');
      }).catch(function () { alert('网络错误，请稍后再试'); });
    });

    // ── 全部标签按钮 ──
    var allTag = document.getElementById('tag-filter').querySelector('[data-tag=""]');
    if (allTag) {
      allTag.onclick = function () {
        document.querySelectorAll('.filter-tag').forEach(function (t) { t.classList.remove('active'); });
        allTag.classList.add('active'); currentTag = ''; loadPosts(true);
      };
    }

    // 检查订阅状态
    if (localStorage.getItem('subscribed') === 'true') {
      var btn2 = document.getElementById('sub-btn');
      if (btn2) { btn2.textContent = '✓ 已订阅'; btn2.disabled = true; }
      var emailInput = document.getElementById('sub-email');
      if (emailInput) emailInput.value = localStorage.getItem('subscribedEmail') || '';
    }

    // ── 初始化 ──
    loadPosts(); loadTags(); loadRecent(); updateAdminUI();
  });

})();
