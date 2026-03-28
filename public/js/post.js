/* ═══════════════════════════════════════
   文章详情页 JS
   ═══════════════════════════════════════ */
(function () {
  function loadPost() {
    var id = location.pathname.split('/').pop();
    Promise.all([
      fetch('/api/posts/' + id).then(function (r) { if (!r.ok) throw r; return r.json(); }),
      fetch('/api/posts?limit=4').then(function (r) { return r.json(); })
    ]).then(function (results) {
      var post = results[0], related = results[1];

      document.getElementById('page-title').textContent = post.title + ' · 静思日记';
      document.getElementById('meta-desc').content = post.summary || post.content.slice(0, 160);
      document.getElementById('og-title').content = post.title;
      document.getElementById('og-desc').content = post.summary || post.content.slice(0, 160);
      document.getElementById('og-url').content = window.location.href;
      if (post.cover) document.getElementById('og-image').content = window.location.origin + post.cover;

      // JSON-LD 结构化数据
      var jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: post.title,
        description: post.summary || post.content.slice(0, 160),
        datePublished: post.created_at,
        dateModified: post.updated_at || post.created_at,
        author: { '@type': 'Person', name: '林晓雨' },
        publisher: { '@type': 'Organization', name: '静思日记' },
        mainEntityOfPage: { '@type': 'WebPage', '@id': window.location.href }
      };
      if (post.cover) jsonLd.image = window.location.origin + post.cover;
      var ldScript = document.createElement('script');
      ldScript.type = 'application/ld+json';
      ldScript.textContent = JSON.stringify(jsonLd);
      document.head.appendChild(ldScript);

      var media = JSON.parse(post.media || '[]');
      var images = media.filter(function (m) { return m.type === 'image'; });
      var videos = media.filter(function (m) { return m.type === 'video'; });

      var coverHTML = post.cover
        ? '<img class="post-cover" src="' + post.cover + '" alt="' + post.title + '" loading="lazy" width="780" height="480">'
        : '<div class="post-cover-placeholder" style="background:' + (tagBg[post.tag] || 'linear-gradient(135deg,#f0e8d0,#d4e8c8)') + '">' + (tagEmojis[post.tag] || '✦') + '</div>';

      var paragraphs;
      if (typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined') {
        paragraphs = DOMPurify.sanitize(marked.parse(post.content), {
          ALLOWED_TAGS: ['p','h1','h2','h3','h4','h5','h6','blockquote','pre','code','ul','ol','li','a','img','em','strong','del','table','thead','tbody','tr','th','td','br','hr'],
          ALLOWED_ATTR: ['href','src','alt','title','class','target','rel']
        });
        // 给 <a> 添加 target="_blank" rel="noopener noreferrer"
        var tmp = document.createElement('div'); tmp.innerHTML = paragraphs;
        tmp.querySelectorAll('a').forEach(function (a) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); });
        paragraphs = tmp.innerHTML;
      } else {
        paragraphs = post.content.split(/\n\n+/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('');
      }

      var mediaHTML = '';
      var mediaItems = images.slice(1).concat(videos);
      if (mediaItems.length) {
        var items = mediaItems.map(function (m) {
          return m.type === 'image'
            ? '<div class="media-item"><img src="' + m.url + '" alt="' + (m.name || post.title + ' 附件图片') + '" loading="lazy" width="800" height="600"></div>'
            : '<div class="media-item"><video src="' + m.url + '" controls preload="metadata" aria-label="' + (m.name || post.title + ' 附件视频') + '"></video></div>';
        }).join('');
        mediaHTML = '<div class="post-media"><p class="post-media-title">附件媒体</p><div class="media-grid">' + items + '</div></div>';
      }

      var relatedPosts = related.posts.filter(function (p) { return p.id != post.id; }).slice(0, 2);
      var relatedHTML = relatedPosts.map(function (p) {
        var thumb = p.cover
          ? '<img class="related-thumb" src="' + p.cover + '" alt="' + p.title + '" loading="lazy" width="400" height="225">'
          : '<div class="related-thumb-placeholder" style="background:' + (tagBg[p.tag] || 'linear-gradient(135deg,#f0e8d0,#d4e8c8)') + '">' + (tagEmojis[p.tag] || '✦') + '</div>';
        return '<a class="related-card" href="/post/' + p.id + '">' + thumb + '<div class="related-body"><h4>' + p.title + '</h4><span>' + formatDate(p.created_at) + '</span></div></a>';
      }).join('');

      document.getElementById('loading').style.display = 'none';
      document.getElementById('content').style.display = 'block';
      document.getElementById('content').innerHTML =
        '<div class="reading-progress" id="reading-progress"></div>' +
        '<div class="post-wrap fade-in"><article class="post-card">' + coverHTML +
        '<div class="post-body"><div class="post-meta"><span class="post-tag">' + post.tag +
        '</span><span class="post-date">' + formatDate(post.created_at) +
        '</span></div><h1 class="post-title">' + post.title +
        '</h1><div class="post-divider"></div><div class="post-content">' + paragraphs + '</div>' + mediaHTML +
        '</div><div class="post-footer"><div><p class="share-label">分享这篇文章</p><div class="share-btns">' +
        '<button class="share-btn" id="share-copy">复制链接</button>' +
        '<button class="share-btn" id="share-weibo">微博</button>' +
        '<button class="share-btn" id="share-x">X / Twitter</button>' +
        (typeof navigator.share === 'function' ? '<button class="share-btn" id="share-native">分享</button>' : '') +
        '</div></div>' +
        '<div class="post-footer-right">' +
        (isLoggedIn() ? '<button class="post-delete-btn" id="delete-post" data-id="' + post.id + '">删除文章</button>' : '') +
        '<a href="/" class="back-btn">← 返回首页</a></div></div></article></div>' +
        (relatedHTML ? '<div class="related-wrap fade-in"><p class="related-title">你可能也喜欢</p><div class="related-grid">' + relatedHTML + '</div></div>' : '');

      // 删除按钮事件
      var deleteBtn = document.getElementById('delete-post');
      if (deleteBtn) {
        deleteBtn.addEventListener('click', function () {
          if (!confirm('确定要删除「' + post.title + '」吗？此操作不可撤销。')) return;
          deleteBtn.disabled = true; deleteBtn.textContent = '删除中……';
          fetch('/api/posts/' + post.id, {
            method: 'DELETE',
            headers: authHeaders()
          }).then(function (r) {
            if (!r.ok) throw new Error();
            showToast('文章已删除');
            setTimeout(function () { location.href = '/'; }, 800);
          }).catch(function () {
            showToast('删除失败，请重试', 'error');
            deleteBtn.disabled = false; deleteBtn.textContent = '删除文章';
          });
        });
      }

      // 分享按钮事件
      var title = post.title, url = location.href;
      var copyBtn = document.getElementById('share-copy');
      if (copyBtn) copyBtn.addEventListener('click', function () {
        navigator.clipboard.writeText(url).then(function () { copyBtn.textContent = '✓ 已复制'; setTimeout(function () { copyBtn.textContent = '复制链接'; }, 2000); });
      });
      var weiboBtn = document.getElementById('share-weibo');
      if (weiboBtn) weiboBtn.addEventListener('click', function () {
        window.open('https://service.weibo.com/share/share.php?title=' + encodeURIComponent(title + ' ' + url), '_blank', 'width=600,height=500');
      });
      var xBtn = document.getElementById('share-x');
      if (xBtn) xBtn.addEventListener('click', function () {
        window.open('https://x.com/intent/tweet?text=' + encodeURIComponent(title) + '&url=' + encodeURIComponent(url), '_blank', 'width=600,height=500');
      });
      var nativeBtn = document.getElementById('share-native');
      if (nativeBtn) nativeBtn.addEventListener('click', function () {
        navigator.share({ title: title, url: url }).catch(function () {});
      });

    }).catch(function () {
      document.getElementById('loading').style.display = 'none';
      document.getElementById('content').style.display = 'block';
      document.getElementById('content').innerHTML = '<div class="error-state"><h2>文章不存在</h2><p><a href="/">← 返回首页</a></p></div>';
    });
  }

  document.addEventListener('DOMContentLoaded', loadPost);

  // 阅读进度条
  window.addEventListener('scroll', function () {
    var bar = document.getElementById('reading-progress');
    if (!bar) return;
    var h = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.width = h > 0 ? (window.scrollY / h * 100) + '%' : '0';
  }, { passive: true });

  // 图片灯箱
  document.addEventListener('click', function (e) {
    var img = e.target.closest('.media-item img');
    if (!img) return;
    var triggerEl = document.activeElement;
    var overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '图片预览');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:500;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;cursor:zoom-out;animation:fadeIn 0.25s';
    var closeBtn = document.createElement('button');
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.style.cssText = 'position:absolute;top:16px;right:16px;background:none;border:none;color:#fff;font-size:2rem;cursor:pointer;z-index:1';
    closeBtn.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>';
    var clone = document.createElement('img');
    clone.src = img.src; clone.alt = img.alt;
    clone.style.cssText = 'max-width:92vw;max-height:88vh;border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,0.5)';
    overlay.appendChild(closeBtn);
    overlay.appendChild(clone);
    function closeLightbox() { overlay.remove(); if (triggerEl) triggerEl.focus(); }
    closeBtn.addEventListener('click', function (ev) { ev.stopPropagation(); closeLightbox(); });
    overlay.addEventListener('click', closeLightbox);
    overlay.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeLightbox(); });
    document.body.appendChild(overlay);
    closeBtn.focus();
  });
})();
