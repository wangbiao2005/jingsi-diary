/* ═══════════════════════════════════════
   静思日记 — Service Worker
   策略：
     静态资源 → StaleWhileRevalidate (快速响应 + 后台更新)
     HTML     → NetworkFirst (保证最新，离线回退缓存)
     API      → NetworkFirst (保证最新，离线回退缓存)
   ═══════════════════════════════════════ */
var CACHE = 'jingsi-v16';

var PRECACHE = [
  '/css/style.css',
  '/css/home.css',
  '/css/posts.css',
  '/css/post.css',
  '/css/about.css',
  '/css/login.css',
  '/css/gallery.css',
  '/css/videos.css',
  '/css/music.css',
  '/css/profile.css',
  '/js/app.js',
  '/js/home.js',
  '/js/posts.js',
  '/js/post.js',
  '/js/login.js',
  '/js/gallery.js',
  '/js/videos.js',
  '/js/music.js',
  '/js/profile.js',
  '/js/marked.min.js',
  '/js/purify.min.js'
];

/* ── 安装：预缓存静态资源（绕过 HTTP 缓存，始终拿最新） ── */
self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return Promise.all(
        PRECACHE.map(function (url) {
          return fetch(url, { cache: 'no-store' }).then(function (res) {
            if (!res.ok) throw new Error(url + ' responded ' + res.status);
            return cache.put(url, res);
          }).catch(function () {
            // 单个资源失败不阻断安装，后续 fetch 时会走网络
            return;
          });
        })
      );
    }).then(function () { return self.skipWaiting(); })
  );
});

/* ── 激活：清理旧缓存 ── */
self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(
        names.filter(function (n) { return n !== CACHE; })
             .map(function (n) { return caches.delete(n); })
      );
    }).then(function () { return self.clients.claim(); })
  );
});

/* ── 判断是否静态资源 ── */
function isStatic(url) {
  return /\.(css|js|woff2?|ttf|eot|png|jpe?g|gif|webp|svg|ico)(\?|$)/i.test(url.pathname)
    || url.hostname === 'fonts.googleapis.com'
    || url.hostname === 'fonts.gstatic.com';
}

/* ── 拦截请求 ── */
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;

  var url = new URL(e.request.url);

  /* API 请求 → NetworkFirst */
  if (url.pathname.startsWith('/api/')) {
    e.respondWith(
      fetch(e.request).then(function (res) {
        if (res && res.status === 200) {
          var clone = res.clone();
          caches.open(CACHE).then(function (c) { c.put(e.request, clone); });
        }
        return res;
      }).catch(function () { return caches.match(e.request); })
    );
    return;
  }

  /* 静态资源 → StaleWhileRevalidate：先返回缓存，后台更新 */
  if (isStatic(url)) {
    e.respondWith(
      caches.open(CACHE).then(function (cache) {
        return cache.match(e.request).then(function (cached) {
          var fetchPromise = fetch(e.request).then(function (res) {
            if (res && res.status === 200) {
              cache.put(e.request, res.clone());
            }
            return res;
          }).catch(function () { return cached; });
          return cached || fetchPromise;
        });
      })
    );
    return;
  }

  /* HTML / 其他 → NetworkFirst */
  e.respondWith(
    fetch(e.request).then(function (res) {
      if (res && res.status === 200) {
        var clone = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, clone); });
      }
      return res;
    }).catch(function () { return caches.match(e.request); })
  );
});
