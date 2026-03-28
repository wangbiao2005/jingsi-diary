/* ═══════════════════════════════════════
   订阅页 JS
   ═══════════════════════════════════════ */
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('sub-btn');
    var msg = document.getElementById('sub-msg');
    var input = document.getElementById('sub-email');

    btn.addEventListener('click', function () {
      var email = input.value.trim();
      msg.className = 'sub-msg'; msg.textContent = '';
      if (!email) { msg.textContent = '请输入邮箱地址'; msg.className = 'sub-msg error'; return; }
      btn.disabled = true; btn.textContent = '订阅中...';
      fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email })
      }).then(function (res) {
        return res.text().then(function (text) {
          var data; try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { error: text }; }
          return { ok: res.ok, data: data };
        });
      }).then(function (result) {
        if (result.ok) {
          msg.textContent = result.data.message || '订阅成功，请查收确认邮件';
          msg.className = 'sub-msg success';
          input.value = '';
          localStorage.setItem('subscribed', 'true');
          localStorage.setItem('subscribedEmail', email);
          btn.textContent = '✓ 已发送确认邮件';
        } else {
          msg.textContent = result.data.error || '订阅失败';
          msg.className = 'sub-msg error';
          btn.disabled = false; btn.textContent = '立即订阅 ✦';
        }
      }).catch(function () {
        msg.textContent = '网络错误，请重试'; msg.className = 'sub-msg error';
        btn.disabled = false; btn.textContent = '立即订阅 ✦';
      });
    });
  });
})();
