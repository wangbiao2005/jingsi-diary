/* ═══════════════════════════════════════
   静思日记 — 公共 JS（所有页面共享）
   ═══════════════════════════════════════ */

// ── 工具函数 ──
function formatDate(str) {
  const d = new Date(str);
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

const tagEmojis = {
  '生活随笔': '🌿', '旅行日记': '✈️', '读书笔记': '📖',
  '城市速写': '🌃', '四季更迭': '🍂', '人间烟火': '☕'
};
const tagBg = {
  '生活随笔': 'linear-gradient(135deg,#f0e8d0,#d4e8c8)',
  '旅行日记': 'linear-gradient(135deg,#d0e0f0,#e8f0f8)',
  '读书笔记': 'linear-gradient(135deg,#e8d4c0,#f5e8d8)',
  '城市速写': 'linear-gradient(135deg,#1a2030,#2d3a50)',
  '四季更迭': 'linear-gradient(135deg,#f0d8e0,#f8e8d0)',
  '人间烟火': 'linear-gradient(135deg,#ede0c8,#f8f0e0)'
};

// ── 认证管理 ──
function getToken() { return localStorage.getItem('admin_token'); }
function setToken(token) { localStorage.setItem('admin_token', token); }
function clearToken() { localStorage.removeItem('admin_token'); localStorage.removeItem('user_info'); }
function isLoggedIn() {
  const token = getToken();
  if (!token) return false;
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.exp * 1000 > Date.now();
  } catch { clearToken(); return false; }
}
function isAdmin() {
  if (!isLoggedIn()) return false;
  try {
    const payload = JSON.parse(atob(getToken().split('.')[1]));
    return payload.role === 'admin';
  } catch { return false; }
}
function getUserInfo() {
  try { return JSON.parse(localStorage.getItem('user_info') || 'null'); } catch { return null; }
}
function authHeaders() {
  const token = getToken();
  return token ? { 'Authorization': 'Bearer ' + token } : {};
}

// ── Toast 通知 ──
function showToast(msg, type) {
  type = type || 'success';
  var container = document.getElementById('toast-container');
  if (!container) {
    // 回退：其他页面可能还没有 toast-container
    var old = document.getElementById('toast');
    if (old) { old.textContent = msg; old.className = 'toast show ' + type; setTimeout(function () { old.classList.remove('show'); }, 3000); }
    return;
  }
  var icons = { success: '✓', error: '✗', info: 'i' };
  var t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML = '<span class="toast-icon">' + (icons[type] || 'i') + '</span>' + msg;
  container.appendChild(t);
  requestAnimationFrame(function () { t.classList.add('show'); });
  setTimeout(function () {
    t.classList.remove('show');
    setTimeout(function () { t.remove(); }, 350);
  }, 3200);
}

// ── 主题切换 ──
var sunSVG = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
var moonSVG = '<svg viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
function initTheme() {
  var btn = document.getElementById('theme-btn');
  if (!btn) return;
  var saved = localStorage.getItem('theme');
  if (saved) {
    document.documentElement.setAttribute('data-theme', saved);
  }
  btn.innerHTML = document.documentElement.getAttribute('data-theme') === 'dark' ? sunSVG : moonSVG;
  btn.addEventListener('click', function () {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    var next = dark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    btn.innerHTML = dark ? moonSVG : sunSVG;
    localStorage.setItem('theme', next);
  });
}

// ── Service Worker 管理 ──
function initSW() {
  if ('serviceWorker' in navigator) {
    var reloading = false;
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then(function (reg) {
        console.log('SW registered', reg.scope);
        // 主动检查更新，减少不同浏览器拿到不同版本静态资源的时间差。
        reg.update();

        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        reg.addEventListener('updatefound', function () {
          var newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', function () {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              newWorker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(function (err) { console.warn('SW registration failed', err); });

    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    });
  }
}

// ── 导航滚动效果 ──
function initNavScroll() {
  var nav = document.getElementById('nav');
  if (!nav) return;
  window.addEventListener('scroll', function () {
    if (window.scrollY > 60) { nav.classList.add('scrolled'); }
    else { nav.classList.remove('scrolled'); }
  }, { passive: true });
}

// ── 汉堡菜单 ──
function initHamburger() {
  var btn = document.getElementById('hamburger');
  var drawer = document.getElementById('mobile-drawer');
  if (!btn || !drawer) return;
  btn.addEventListener('click', function () {
    btn.classList.toggle('open');
    drawer.classList.toggle('open');
  });
  // 点击链接后关闭
  drawer.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () {
      btn.classList.remove('open');
      drawer.classList.remove('open');
    });
  });
}

// ── Intersection Observer 动画 ──
function initReveal() {
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e, i) {
      if (e.isIntersecting) {
        setTimeout(function () { e.target.classList.add('visible'); }, i * 80);
        io.unobserve(e.target);
      }
    });
  }, { threshold: 0.08 });
  document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
}

// ── 导航栏登录/管理员状态 ──
function initNavAuth() {
  var navRight = document.querySelector('.nav-right');
  if (!navRight) return;
  // 首页有自己的 updateAdminUI，跳过
  if (document.getElementById('bg-menu')) return;
  if (isLoggedIn()) {
    var info = getUserInfo();
    // 头像
    if (info && info.avatar) {
      var avatarImg = document.createElement('img');
      avatarImg.className = 'nav-avatar';
      avatarImg.src = info.avatar;
      avatarImg.alt = '头像';
      avatarImg.onclick = function () { location.href = '/profile'; };
      navRight.insertBefore(avatarImg, navRight.firstChild);
    }
    var logoutBtn = document.createElement('button');
    logoutBtn.className = 'logout-btn'; logoutBtn.textContent = '退出';
    logoutBtn.onclick = function () { clearToken(); location.reload(); };
    navRight.insertBefore(logoutBtn, navRight.firstChild);
    if (isAdmin()) {
      var badge = document.createElement('span');
      badge.className = 'admin-badge'; badge.textContent = '管理员';
      navRight.insertBefore(badge, navRight.firstChild);
    }
  } else {
    var loginLink = document.createElement('a');
    loginLink.href = '/login';
    loginLink.textContent = '登录';
    loginLink.style.cssText = 'font-size:0.82rem;color:var(--text-muted);text-decoration:none;letter-spacing:0.06em;transition:color 0.2s';
    loginLink.onmouseover = function () { this.style.color = 'var(--gold)'; };
    loginLink.onmouseout = function () { this.style.color = 'var(--text-muted)'; };
    navRight.insertBefore(loginLink, navRight.firstChild);
  }
}

// ── 焦点陷阱（模态框无障碍） ──
function trapFocus(modal) {
  var focusable = modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])');
  if (!focusable.length) return null;
  var first = focusable[0], last = focusable[focusable.length - 1];
  function handler(e) {
    if (e.key !== 'Tab') return;
    if (e.shiftKey) { if (document.activeElement === first) { e.preventDefault(); last.focus(); } }
    else { if (document.activeElement === last) { e.preventDefault(); first.focus(); } }
  }
  modal.addEventListener('keydown', handler);
  first.focus();
  return function () { modal.removeEventListener('keydown', handler); };
}

// ── 页面初始化 ──
document.addEventListener('DOMContentLoaded', function () {
  initTheme();
  initSW();
  initNavScroll();
  initHamburger();
  initReveal();
  initNavAuth();
});
