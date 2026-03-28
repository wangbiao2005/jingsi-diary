/* ═══════════════════════════════════════
   登录页 JS
   ═══════════════════════════════════════ */
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    var errEl = document.getElementById('login-error');
    var btn = document.getElementById('login-submit');
    var passInput = document.getElementById('login-password');

    // 已登录则跳转
    if (isLoggedIn()) { location.href = '/'; return; }

    passInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') btn.click();
    });

    btn.addEventListener('click', function () {
      var username = document.getElementById('login-username').value.trim();
      var password = passInput.value.trim();
      errEl.classList.remove('show');
      if (!username || !password) { errEl.textContent = '请填写用户名和密码'; errEl.classList.add('show'); return; }
      btn.disabled = true; btn.textContent = '登录中……';
      fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username, password: password })
      }).then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok) { errEl.textContent = result.data.error || '登录失败'; errEl.classList.add('show'); return; }
          setToken(result.data.token);
          showToast('✦ 登录成功');
          setTimeout(function () { location.href = '/'; }, 600);
        }).catch(function () {
          errEl.textContent = '网络错误，请稍后重试'; errEl.classList.add('show');
        }).finally(function () {
          btn.disabled = false; btn.textContent = '✦ 登录';
        });
    });
  });
})();
