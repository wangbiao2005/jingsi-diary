/* ═══════════════════════════════════════
   注册页 JS（含角色动画 + 验证码发送）
   ═══════════════════════════════════════ */
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    // 已登录则跳转
    if (isLoggedIn()) { location.href = '/'; return; }

    var stage = document.getElementById('stage');
    var emailInput = document.getElementById('reg-email');
    var codeInput = document.getElementById('reg-code');
    var passInput = document.getElementById('reg-password');
    var pass2Input = document.getElementById('reg-password2');
    var btnSendCode = document.getElementById('btn-send-code');
    var btn = document.getElementById('register-submit');
    var errEl = document.getElementById('register-error');
    var togglePwd = document.getElementById('togglePwd');
    var pupils = document.querySelectorAll('[data-pupil]');

    var currentState = 'idle';
    var mouseX = window.innerWidth / 2;
    var mouseY = window.innerHeight / 2;
    var countdown = 0;
    var countdownTimer = null;

    // ── 状态机 ──
    function setState(s) {
      if (currentState === s) return;
      if (stage) {
        stage.classList.remove('state-idle', 'state-email', 'state-password', 'state-login-hover');
        stage.classList.add('state-' + s);
      }
      currentState = s;
    }

    // ── 眼球追踪 ──
    function updateEyes() {
      pupils.forEach(function (pupil) {
        var eye = pupil.parentElement;
        var rect = eye.getBoundingClientRect();
        var cx = rect.left + rect.width / 2;
        var cy = rect.top + rect.height / 2;
        var dx = mouseX - cx;
        var dy = mouseY - cy;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var maxMove = Math.min(rect.width, rect.height) * 0.22;
        var moveX = (dx / Math.max(dist, 1)) * Math.min(dist * 0.04, maxMove);
        var moveY = (dy / Math.max(dist, 1)) * Math.min(dist * 0.04, maxMove);
        pupil.style.transform = 'translate(' + moveX + 'px, ' + moveY + 'px)';
      });
      requestAnimationFrame(updateEyes);
    }

    document.addEventListener('mousemove', function (e) {
      mouseX = e.clientX;
      mouseY = e.clientY;
    });

    // ── 输入焦点 → 角色状态 ──
    function focusEmail() { setState('email'); }
    function focusPassword() { setState('password'); }
    function blurToIdle() {
      var a = document.activeElement;
      if (a === emailInput || a === codeInput) setState('email');
      else if (a === passInput || a === pass2Input) setState('password');
      else setState('idle');
    }

    emailInput.addEventListener('focus', focusEmail);
    emailInput.addEventListener('blur', blurToIdle);
    codeInput.addEventListener('focus', focusEmail);
    codeInput.addEventListener('blur', blurToIdle);
    passInput.addEventListener('focus', focusPassword);
    passInput.addEventListener('blur', blurToIdle);
    pass2Input.addEventListener('focus', focusPassword);
    pass2Input.addEventListener('blur', blurToIdle);

    // ── 注册按钮 hover ──
    btn.addEventListener('mouseenter', function () { setState('login-hover'); });
    btn.addEventListener('mouseleave', function () { blurToIdle(); });

    // ── 密码显隐 ──
    if (togglePwd) {
      togglePwd.addEventListener('click', function () {
        var isP = passInput.type === 'password';
        passInput.type = isP ? 'text' : 'password';
        togglePwd.setAttribute('aria-label', isP ? '隐藏密码' : '显示密码');
      });
    }

    // ── 角色点击 ──
    var characters = document.querySelectorAll('.character');
    characters.forEach(function (char) {
      char.addEventListener('click', function (e) {
        e.stopPropagation();
        char.classList.remove('clicked');
        void char.offsetWidth;
        char.classList.add('clicked');
        char.addEventListener('animationend', function handler() {
          char.classList.remove('clicked');
          char.removeEventListener('animationend', handler);
        });
      });
    });

    // ── 错误显示 ──
    function showErr(msg) {
      errEl.textContent = msg;
      errEl.classList.add('show');
    }
    function clearErr() { errEl.classList.remove('show'); }

    // ── 发送验证码 ──
    function startCountdown() {
      countdown = 60;
      btnSendCode.disabled = true;
      btnSendCode.textContent = countdown + 's';
      countdownTimer = setInterval(function () {
        countdown--;
        if (countdown <= 0) {
          clearInterval(countdownTimer);
          btnSendCode.disabled = false;
          btnSendCode.textContent = '发送验证码';
        } else {
          btnSendCode.textContent = countdown + 's';
        }
      }, 1000);
    }

    btnSendCode.addEventListener('click', function () {
      var email = emailInput.value.trim();
      clearErr();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showErr('请输入有效的邮箱地址');
        return;
      }
      btnSendCode.disabled = true;
      btnSendCode.textContent = '发送中…';

      fetch('/api/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, type: 'register' })
      })
      .then(function (res) {
        return res.json().then(function (data) { return { ok: res.ok, data: data }; });
      })
      .then(function (result) {
        if (!result.ok) {
          showErr(result.data.error || '发送失败');
          btnSendCode.disabled = false;
          btnSendCode.textContent = '发送验证码';
          return;
        }
        showToast('✦ 验证码已发送');
        startCountdown();
      })
      .catch(function () {
        showErr('网络错误，请稍后重试');
        btnSendCode.disabled = false;
        btnSendCode.textContent = '发送验证码';
      });
    });

    // ── 注册提交 ──
    btn.addEventListener('click', function () {
      var email = emailInput.value.trim();
      var code = codeInput.value.trim();
      var password = passInput.value.trim();
      var password2 = pass2Input.value.trim();
      clearErr();

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showErr('请输入有效的邮箱地址'); return;
      }
      if (!code || code.length !== 6) {
        showErr('请输入 6 位验证码'); return;
      }
      if (!password || password.length < 6) {
        showErr('密码至少 6 位'); return;
      }
      if (password !== password2) {
        showErr('两次密码不一致'); return;
      }

      btn.disabled = true;
      btn.textContent = '注册中……';
      setState('login-hover');

      fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, code: code, password: password })
      })
      .then(function (res) {
        return res.json().then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
      })
      .then(function (result) {
        if (!result.ok) {
          showErr(result.data.error || '注册失败');
          setState('idle');
          return;
        }
        // 注册成功 → 自动登录
        setToken(result.data.token);
        if (result.data.user) {
          localStorage.setItem('user_info', JSON.stringify(result.data.user));
        }
        showToast('✦ 注册成功，欢迎加入！');
        setTimeout(function () { location.href = '/'; }, 800);
      })
      .catch(function () {
        showErr('网络错误，请稍后重试');
        setState('idle');
      })
      .finally(function () {
        btn.disabled = false;
        btn.textContent = '注册';
      });
    });

    // 启动眼球追踪
    requestAnimationFrame(updateEyes);
  });
})();
