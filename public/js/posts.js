/* ═══════════════════════════════════════
   文章列表页 JS（含搜索高亮 + 建议）
   ═══════════════════════════════════════ */
(function () {
  var page = 1, limit = 10, currentTag = '', searchQuery = '';
  var suggestBox = null;

  // ── URL 状态同步 ──
  function syncToUrl() {
    var params = new URLSearchParams();
    if (searchQuery) params.set('q', searchQuery);
    if (currentTag) params.set('tag', currentTag);
    if (page > 1) params.set('page', page);
    var qs = params.toString();
    var newUrl = window.location.pathname + (qs ? '?' + qs : '');
    if (newUrl !== window.location.pathname + window.location.search) {
      history.pushState({ q: searchQuery, tag: currentTag, page: page }, '', newUrl);
    }
  }

  function readFromUrl() {
    var params = new URLSearchParams(window.location.search);
    searchQuery = params.get('q') || '';
    currentTag = params.get('tag') || '';
    page = Math.max(1, Number(params.get('page')) || 1);
  }

  function loadTags() {
    fetch('/api/tags').then(function (r) { return r.json(); }).then(function (data) {
      var container = document.getElementById('tag-filter');
      var allBtn = document.createElement('button');
      allBtn.className = 'tag-pill active';
      allBtn.textContent = '全部';
      allBtn.onclick = function () { currentTag = ''; page = 1; syncToUrl(); loadPosts(); updateActive(); };
      container.appendChild(allBtn);
      data.forEach(function (t) {
        var btn = document.createElement('button');
        btn.className = 'tag-pill';
        btn.textContent = t.tag + ' (' + t.count + ')';
        btn.onclick = function () { currentTag = t.tag; page = 1; syncToUrl(); loadPosts(); updateActive(); };
        container.appendChild(btn);
      });
      updateActive();
    }).catch(function () {});
  }

  function updateActive() {
    document.querySelectorAll('.tag-pill').forEach(function (btn) {
      btn.classList.remove('active');
      if ((currentTag === '' && btn.textContent === '全部') || (currentTag !== '' && btn.textContent.startsWith(currentTag))) {
        btn.classList.add('active');
      }
    });
  }

  function loadPosts() {
    hideSuggest();
    // 搜索词 >= 1 个字符时使用 /api/search 端点
    var useSearch = searchQuery && searchQuery.length >= 1;
    var endpoint = useSearch ? '/api/search' : '/api/posts';
    var url = new URL(endpoint, window.location.origin);
    url.searchParams.set('page', page);
    url.searchParams.set('limit', limit);
    if (currentTag && !useSearch) url.searchParams.set('tag', currentTag);
    if (useSearch) url.searchParams.set('q', searchQuery);

    fetch(url).then(function (r) {
      if (r.status === 429) { showToast('请求过于频繁，请稍后再试', 'error'); return { posts: [], total: 0, page: 1, pages: 0 }; }
      if (!r.ok) return { posts: [], total: 0, page: 1, pages: 0 };
      return r.json();
    }).then(function (data) {
      var container = document.getElementById('posts');
      container.innerHTML = '';
      if (data.posts.length === 0) {
        var emptyIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>';
        container.innerHTML = '<div class="no-result">' + emptyIcon +
          (useSearch
            ? '<p>没有找到与「' + searchQuery + '」相关的日记</p><p class="no-result-hint">试试其他关键词，或 <a href="/posts">浏览全部日记</a></p>'
            : '<p>暂无文章</p>') + '</div>';
      } else {
        var list = document.createElement('div');
        list.className = 'post-card-list';
        data.posts.forEach(function (p) {
          // 优先使用后端返回的高亮字段
          var title = p.highlightTitle || p.title;
          var summary = p.highlightSummary || p.summary || p.content.slice(0, 140);
          var div = document.createElement('a');
          div.className = 'post-item';
          div.href = '/post/' + p.id;
          div.innerHTML =
            '<h3>' + title + '</h3>' +
            '<div class="post-item-meta">' +
            '<span class="post-item-tag">' + p.tag + '</span>' +
            '<span class="post-item-date">' + formatDate(p.created_at) + '</span>' +
            '</div>' +
            '<p>' + summary + '</p>' +
            '<span class="post-item-link">阅读全文 →</span>';
          list.appendChild(div);
        });
        container.appendChild(list);
      }
      renderPagination(data.pages);
    }).catch(function () {});
  }

  function renderPagination(pages) {
    var container = document.getElementById('pagination');
    container.innerHTML = '';
    for (var i = 1; i <= pages; i++) {
      (function (pageNum) {
        var btn = document.createElement('button');
        btn.className = 'page-btn' + (pageNum === page ? ' active' : '');
        btn.textContent = pageNum;
        btn.onclick = function () { page = pageNum; syncToUrl(); loadPosts(); window.scrollTo(0, 0); };
        container.appendChild(btn);
      })(i);
    }
  }

  // ── 搜索建议 ──
  function createSuggestBox() {
    if (suggestBox) return suggestBox;
    suggestBox = document.createElement('div');
    suggestBox.className = 'suggest-box';
    var searchBar = document.querySelector('.search-bar');
    if (searchBar) searchBar.appendChild(suggestBox);
    return suggestBox;
  }

  function showSuggest(items) {
    var box = createSuggestBox();
    box.innerHTML = '';
    if (!items.length) { box.style.display = 'none'; return; }
    items.forEach(function (item) {
      var a = document.createElement('a');
      a.className = 'suggest-item';
      a.href = '/post/' + item.id;
      a.innerHTML = '<span class="suggest-title">' + (item.highlightTitle || item.title) + '</span>' +
        '<span class="suggest-tag">' + item.tag + '</span>';
      box.appendChild(a);
    });
    box.style.display = 'block';
  }

  function hideSuggest() {
    if (suggestBox) suggestBox.style.display = 'none';
  }

  function loadSuggestions(q) {
    if (!q || q.length < 1) { hideSuggest(); return; }
    fetch('/api/search/suggest?q=' + encodeURIComponent(q))
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (data) { showSuggest(data); })
      .catch(function () { hideSuggest(); });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var searchTimer, suggestTimer;
    var searchInput = document.getElementById('search');

    searchInput.addEventListener('input', function (e) {
      searchQuery = e.target.value.trim();
      page = 1;
      // 搜索时重置标签过滤
      if (searchQuery) { currentTag = ''; updateActive(); }
      // 搜索建议：150ms 防抖
      clearTimeout(suggestTimer);
      suggestTimer = setTimeout(function () { loadSuggestions(searchQuery); }, 150);
      // 搜索结果：400ms 防抖
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { syncToUrl(); loadPosts(); }, 400);
    });

    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        clearTimeout(searchTimer);
        clearTimeout(suggestTimer);
        hideSuggest();
        syncToUrl();
        loadPosts();
      }
    });

    // 点击空白处关闭建议
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.search-bar')) hideSuggest();
    });

    // 浏览器前进/后退
    window.addEventListener('popstate', function () {
      readFromUrl();
      searchInput.value = searchQuery;
      updateActive();
      loadPosts();
    });

    // 从 URL 恢复初始状态
    readFromUrl();
    if (searchQuery) searchInput.value = searchQuery;

    loadTags();
    loadPosts();

    // 从 about 页面跳转过来时自动聚焦搜索框
    if (new URLSearchParams(window.location.search).get('focus') === 'search') {
      searchInput.focus();
    }
  });
})();
