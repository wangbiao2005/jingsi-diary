/* ═══════════════════════════════════════
   登录页 JS（含角色动画）
   ═══════════════════════════════════════ */
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    // 已登录则跳转
    if (isLoggedIn()) { location.href = '/'; return; }

    var stage = document.getElementById('stage');
    var emailInput = document.getElementById('login-email');
    var passInput = document.getElementById('login-password');
    var btn = document.getElementById('login-submit');
    var errEl = document.getElementById('login-error');
    var togglePwd = document.getElementById('togglePwd');
    var pupils = document.querySelectorAll('[data-pupil]');

    var currentState = 'idle';
    var mouseX = window.innerWidth / 2;
    var mouseY = window.innerHeight / 2;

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

    // ── 输入焦点状态 ──
    if (emailInput) {
      emailInput.addEventListener('focus', function () { setState('email'); });
      emailInput.addEventListener('blur', function () {
        if (document.activeElement !== passInput) setState('idle');
      });
    }
    if (passInput) {
      passInput.addEventListener('focus', function () { setState('password'); });
      passInput.addEventListener('blur', function () {
        if (document.activeElement !== emailInput) setState('idle');
      });
    }

    // ── 登录按钮 hover ──
    if (btn) {
      btn.addEventListener('mouseenter', function () { setState('login-hover'); });
      btn.addEventListener('mouseleave', function () {
        if (document.activeElement === emailInput) setState('email');
        else if (document.activeElement === passInput) setState('password');
        else setState('idle');
      });
    }

    // ── 密码显隐 ──
    if (togglePwd && passInput) {
      togglePwd.addEventListener('click', function () {
        var isP = passInput.type === 'password';
        passInput.type = isP ? 'text' : 'password';
        togglePwd.setAttribute('aria-label', isP ? '隐藏密码' : '显示密码');
      });
    }

    // ── 角色点击反应 ──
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

    // ── 回车提交 ──
    if (passInput) {
      passInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') btn.click();
      });
    }
    if (emailInput) {
      emailInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') passInput.focus();
      });
    }

    // ── 登录提交 ──
    btn.addEventListener('click', function () {
      var email = emailInput.value.trim();
      var password = passInput.value.trim();
      errEl.classList.remove('show');

      if (!email || !password) {
        errEl.textContent = '请填写邮箱和密码';
        errEl.classList.add('show');
        return;
      }

      btn.disabled = true;
      btn.textContent = '登录中……';
      setState('login-hover');

      fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password })
      })
      .then(function (res) {
        return res.json().then(function (data) { return { ok: res.ok, data: data }; });
      })
      .then(function (result) {
        if (!result.ok) {
          errEl.textContent = result.data.error || '登录失败';
          errEl.classList.add('show');
          setState('idle');
          return;
        }
        setToken(result.data.token);
        // 存储用户基本信息
        if (result.data.user) {
          localStorage.setItem('user_info', JSON.stringify(result.data.user));
        }
        showToast('✦ 登录成功');
        setTimeout(function () { location.href = '/'; }, 600);
      })
      .catch(function () {
        errEl.textContent = '网络错误，请稍后重试';
        errEl.classList.add('show');
        setState('idle');
      })
      .finally(function () {
        btn.disabled = false;
        btn.textContent = '登录';
      });
    });

    // 启动眼球追踪
    requestAnimationFrame(updateEyes);

    // ── 忘记密码切换 ──
    var loginWrap = document.querySelector('.login-form-wrap');
    var resetWrap = document.getElementById('reset-form-wrap');
    var showResetLink = document.getElementById('show-reset');
    var backToLoginLink = document.getElementById('back-to-login');

    if (showResetLink) {
      showResetLink.addEventListener('click', function (e) {
        e.preventDefault();
        loginWrap.style.display = 'none';
        resetWrap.style.display = 'block';
      });
    }
    if (backToLoginLink) {
      backToLoginLink.addEventListener('click', function (e) {
        e.preventDefault();
        resetWrap.style.display = 'none';
        loginWrap.style.display = 'block';
      });
    }

    // ── 发送重置验证码 ──
    var resetSendBtn = document.getElementById('reset-send-code');
    if (resetSendBtn) {
      resetSendBtn.addEventListener('click', function () {
        var email = document.getElementById('reset-email').value.trim();
        var errEl = document.getElementById('reset-error');
        errEl.classList.remove('show');
        if (!email) {
          errEl.textContent = '请输入邮箱';
          errEl.classList.add('show');
          return;
        }
        resetSendBtn.disabled = true;
        var countdown = 60;
        resetSendBtn.textContent = countdown + 's';
        var timer = setInterval(function () {
          countdown--;
          if (countdown <= 0) {
            clearInterval(timer);
            resetSendBtn.disabled = false;
            resetSendBtn.textContent = '发送验证码';
          } else {
            resetSendBtn.textContent = countdown + 's';
          }
        }, 1000);

        fetch('/api/send-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email, type: 'reset' })
        }).then(function (res) { return res.json(); })
          .then(function (data) {
            if (data.error) {
              errEl.textContent = data.error;
              errEl.classList.add('show');
              clearInterval(timer);
              resetSendBtn.disabled = false;
              resetSendBtn.textContent = '发送验证码';
            } else {
              if (typeof showToast === 'function') showToast('验证码已发送');
            }
          })
          .catch(function () {
            errEl.textContent = '发送失败，请稍后重试';
            errEl.classList.add('show');
            clearInterval(timer);
            resetSendBtn.disabled = false;
            resetSendBtn.textContent = '发送验证码';
          });
      });
    }

    // ── 重置密码提交 ──
    var resetSubmitBtn = document.getElementById('reset-submit');
    if (resetSubmitBtn) {
      resetSubmitBtn.addEventListener('click', function () {
        var email = document.getElementById('reset-email').value.trim();
        var code = document.getElementById('reset-code').value.trim();
        var password = document.getElementById('reset-password').value;
        var confirm = document.getElementById('reset-confirm').value;
        var errEl = document.getElementById('reset-error');
        errEl.classList.remove('show');

        if (!email || !code || !password) {
          errEl.textContent = '请填写完整信息';
          errEl.classList.add('show');
          return;
        }
        if (password.length < 6) {
          errEl.textContent = '密码至少 6 位';
          errEl.classList.add('show');
          return;
        }
        if (password !== confirm) {
          errEl.textContent = '两次密码不一致';
          errEl.classList.add('show');
          return;
        }

        resetSubmitBtn.disabled = true;
        resetSubmitBtn.textContent = '重置中……';

        fetch('/api/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email, code: code, password: password })
        }).then(function (res) {
          return res.json().then(function (data) { return { ok: res.ok, data: data }; });
        }).then(function (result) {
          if (!result.ok) {
            errEl.textContent = result.data.error || '重置失败';
            errEl.classList.add('show');
          } else {
            if (typeof showToast === 'function') showToast('密码已重置，请登录');
            resetWrap.style.display = 'none';
            loginWrap.style.display = 'block';
          }
        }).catch(function () {
          errEl.textContent = '网络错误，请稍后重试';
          errEl.classList.add('show');
        }).finally(function () {
          resetSubmitBtn.disabled = false;
          resetSubmitBtn.textContent = '重置密码';
        });
      });
    }
  });
})();
