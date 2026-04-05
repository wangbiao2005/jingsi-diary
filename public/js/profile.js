(function () {
  'use strict';

  var guestView = document.getElementById('guest-view');
  var userView = document.getElementById('user-view');

  function loadProfile() {
    if (!isLoggedIn()) {
      guestView.style.display = 'block';
      userView.style.display = 'none';
      return;
    }

    guestView.style.display = 'none';
    userView.style.display = 'block';

    fetch('/api/user/profile', { headers: authHeaders() })
      .then(function (res) { return res.json(); })
      .then(function (user) {
        document.getElementById('profile-nickname').textContent = user.nickname || user.email;
        document.getElementById('profile-email').textContent = user.email;
        document.getElementById('nickname-input').value = user.nickname || '';

        var roleEl = document.getElementById('profile-role');
        if (user.role === 'admin') {
          roleEl.textContent = '管理员';
          roleEl.className = 'profile-role admin';
        } else {
          roleEl.textContent = '普通用户';
          roleEl.className = 'profile-role user';
        }

        var joinedEl = document.getElementById('profile-joined');
        if (user.created_at) {
          var d = new Date(user.created_at);
          joinedEl.textContent = '注册于 ' + d.toLocaleDateString('zh-CN');
        }

        var avatarEl = document.getElementById('profile-avatar');
        if (user.avatar) {
          avatarEl.innerHTML = '<img src="' + user.avatar + '" alt="头像">';
        }

        document.getElementById('greeting').textContent = '你好，' + (user.nickname || user.email);
      })
      .catch(function () {
        if (typeof showToast === 'function') showToast('加载个人信息失败', 'error');
      });
  }

  // ── 头像上传 ──
  var avatarOverlay = document.getElementById('avatar-upload-overlay');
  var avatarFileInput = document.getElementById('avatar-file-input');
  if (avatarOverlay && avatarFileInput) {
    avatarOverlay.addEventListener('click', function () { avatarFileInput.click(); });
    avatarFileInput.addEventListener('change', function () {
      var file = this.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        if (typeof showToast === 'function') showToast('图片不能超过 5MB', 'error');
        return;
      }
      var fd = new FormData();
      fd.append('avatar', file);
      if (typeof showToast === 'function') showToast('正在上传头像…');
      fetch('/api/user/avatar', {
        method: 'POST',
        headers: authHeaders(),
        body: fd
      }).then(function (res) { return res.json(); })
        .then(function (data) {
          if (data.error) {
            if (typeof showToast === 'function') showToast(data.error, 'error');
          } else {
            var avatarEl = document.getElementById('profile-avatar');
            avatarEl.innerHTML = '<img src="' + data.avatar + '" alt="头像">';
            var info = getUserInfo();
            if (info) {
              info.avatar = data.avatar;
              localStorage.setItem('user_info', JSON.stringify(info));
            }
            if (typeof showToast === 'function') showToast('头像已更新');
          }
        })
        .catch(function () {
          if (typeof showToast === 'function') showToast('上传失败', 'error');
        });
      this.value = '';
    });
  }

  // ── 修改昵称 ──
  document.getElementById('save-nickname-btn').addEventListener('click', function () {
    var nickname = document.getElementById('nickname-input').value.trim();
    var btn = this;
    btn.disabled = true;

    fetch('/api/user/profile', {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ nickname: nickname })
    }).then(function (res) { return res.json(); })
      .then(function (data) {
        if (data.error) {
          if (typeof showToast === 'function') showToast(data.error, 'error');
        } else {
          document.getElementById('profile-nickname').textContent = data.nickname || data.email;
          document.getElementById('greeting').textContent = '你好，' + (data.nickname || data.email);
          // Update localStorage
          var info = getUserInfo();
          if (info) {
            info.nickname = data.nickname;
            localStorage.setItem('user_info', JSON.stringify(info));
          }
          if (typeof showToast === 'function') showToast('昵称已更新');
        }
      })
      .catch(function () {
        if (typeof showToast === 'function') showToast('保存失败', 'error');
      })
      .finally(function () { btn.disabled = false; });
  });

  // ── 修改密码 ──
  document.getElementById('save-password-btn').addEventListener('click', function () {
    var oldPwd = document.getElementById('old-password').value;
    var newPwd = document.getElementById('new-password').value;
    var confirmPwd = document.getElementById('confirm-password').value;
    var btn = this;

    if (!oldPwd || !newPwd) {
      if (typeof showToast === 'function') showToast('请填写完整', 'error');
      return;
    }
    if (newPwd.length < 6) {
      if (typeof showToast === 'function') showToast('新密码至少 6 位', 'error');
      return;
    }
    if (newPwd !== confirmPwd) {
      if (typeof showToast === 'function') showToast('两次密码不一致', 'error');
      return;
    }

    btn.disabled = true;

    fetch('/api/user/password', {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ oldPassword: oldPwd, newPassword: newPwd })
    }).then(function (res) { return res.json(); })
      .then(function (data) {
        if (data.error) {
          if (typeof showToast === 'function') showToast(data.error, 'error');
        } else {
          document.getElementById('old-password').value = '';
          document.getElementById('new-password').value = '';
          document.getElementById('confirm-password').value = '';
          if (typeof showToast === 'function') showToast('密码已更新');
        }
      })
      .catch(function () {
        if (typeof showToast === 'function') showToast('修改失败', 'error');
      })
      .finally(function () { btn.disabled = false; });
  });

  // ── 退出登录 ──
  document.getElementById('logout-btn').addEventListener('click', function () {
    clearToken();
    window.location.href = '/';
  });

  // ── Init ──
  document.addEventListener('DOMContentLoaded', function () {
    loadProfile();
  });
})();
