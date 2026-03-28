/* ═══════════════════════════════════════
   退订页 JS
   ═══════════════════════════════════════ */
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    var params = new URLSearchParams(location.search);
    var tokenParam = params.get('token');
    var emailParam = params.get('email');

    var input = document.getElementById('unsub-email');
    var btn = document.getElementById('unsub-btn');
    var msg = document.getElementById('unsub-msg');

    if (tokenParam) {
      input.style.display = 'none';
      btn.textContent = '退订中...'; btn.disabled = true;
      fetch('/api/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenParam })
      }).then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
        .then(function (result) {
          if (result.ok) {
            msg.textContent = result.data.message || '退订成功';
            msg.className = 'sub-msg success';
            btn.textContent = '✓ 已退订';
            localStorage.removeItem('subscribed');
            localStorage.removeItem('subscribedEmail');
          } else {
            msg.textContent = result.data.error || '退订失败';
            msg.className = 'sub-msg error';
            btn.textContent = '退订失败';
          }
        }).catch(function () {
          msg.textContent = '网络错误，请稍后再试';
          msg.className = 'sub-msg error'; btn.textContent = '退订失败';
        });
    } else {
      if (emailParam) input.value = decodeURIComponent(emailParam);
      btn.addEventListener('click', function () {
        var email = input.value.trim();
        if (!email) { msg.textContent = '请输入邮箱地址'; msg.className = 'sub-msg error'; return; }
        btn.disabled = true; btn.textContent = '处理中...';
        fetch('/api/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email })
        }).then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
          .then(function (result) {
            if (result.ok) {
              msg.textContent = result.data.message || '退订成功';
              msg.className = 'sub-msg success';
              localStorage.removeItem('subscribed');
              localStorage.removeItem('subscribedEmail');
            } else {
              msg.textContent = result.data.error || '退订失败，请重试';
              msg.className = 'sub-msg error';
            }
          }).catch(function () {
            msg.textContent = '网络错误，请稍后再试';
            msg.className = 'sub-msg error';
          }).finally(function () {
            btn.disabled = false; btn.textContent = '确认退订';
          });
      });
    }
  });
})();
