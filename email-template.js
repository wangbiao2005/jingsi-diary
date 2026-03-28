/**
 * 邮件 HTML 模板
 */

const BRAND_COLOR = '#c8a96e';
const BRAND_NAME = '静思日记';

/**
 * 包裹统一的邮件外层模板
 */
function wrapTemplate(innerContent, unsubscribeUrl) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f3ef;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f3ef;padding:32px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.06);">
        <!-- Header -->
        <tr>
          <td style="background:${BRAND_COLOR};padding:24px 32px;text-align:center;">
            <h1 style="margin:0;color:#fff;font-size:22px;font-weight:600;letter-spacing:2px;">✦ ${BRAND_NAME}</h1>
          </td>
        </tr>
        <!-- Body -->
        <tr>
          <td style="padding:32px;">
            ${innerContent}
          </td>
        </tr>
        <!-- Footer -->
        <tr>
          <td style="padding:20px 32px;background:#faf8f5;border-top:1px solid #ece8e1;text-align:center;font-size:12px;color:#999;">
            <p style="margin:0 0 8px;">此邮件由「${BRAND_NAME}」自动发送</p>
            ${unsubscribeUrl ? `<p style="margin:0;"><a href="${unsubscribeUrl}" style="color:#999;text-decoration:underline;">退订邮件</a></p>` : ''}
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/**
 * 订阅确认邮件
 */
function confirmSubscription(confirmUrl, unsubscribeUrl) {
  const inner = `
    <h2 style="margin:0 0 16px;color:#333;font-size:20px;">欢迎订阅${BRAND_NAME}！</h2>
    <p style="color:#555;line-height:1.8;margin:0 0 24px;">请点击下面的按钮完成确认订阅，确认后您将收到最新文章推送。</p>
    <p style="text-align:center;margin:0 0 24px;">
      <a href="${confirmUrl}" style="display:inline-block;background:${BRAND_COLOR};color:#fff;padding:12px 32px;text-decoration:none;border-radius:8px;font-size:16px;font-weight:500;">确认订阅</a>
    </p>
    <p style="color:#999;font-size:13px;margin:0 0 8px;">如果这不是您的操作，请忽略此邮件。</p>
    <p style="color:#999;font-size:13px;margin:0;">本链接 24 小时内有效。</p>
  `;
  return wrapTemplate(inner, unsubscribeUrl);
}

/**
 * 新文章通知邮件
 */
function newPostNotification(post, postUrl, unsubscribeUrl) {
  const preview = post.summary || (post.content || '').slice(0, 160);
  const coverHtml = post.cover
    ? `<img src="${postUrl.replace(/\/post\/\d+$/, '')}${post.cover}" alt="${post.title}" style="width:100%;max-height:240px;object-fit:cover;border-radius:8px;margin:0 0 20px;">`
    : '';

  const inner = `
    ${coverHtml}
    <h2 style="margin:0 0 12px;color:#333;font-size:20px;">《${post.title}》</h2>
    <p style="color:#666;line-height:1.8;margin:0 0 24px;font-size:15px;">${preview}</p>
    <p style="text-align:center;margin:0 0 8px;">
      <a href="${postUrl}" style="display:inline-block;background:${BRAND_COLOR};color:#fff;padding:12px 32px;text-decoration:none;border-radius:8px;font-size:16px;font-weight:500;">阅读全文</a>
    </p>
  `;
  return wrapTemplate(inner, unsubscribeUrl);
}

/**
 * 通讯/群发邮件
 */
function newsletter(subject, content, unsubscribeUrl) {
  const inner = `
    <h2 style="margin:0 0 16px;color:#333;font-size:20px;">${subject}</h2>
    <div style="color:#555;line-height:1.8;font-size:15px;margin:0 0 16px;">${content}</div>
  `;
  return wrapTemplate(inner, unsubscribeUrl);
}

module.exports = { wrapTemplate, confirmSubscription, newPostNotification, newsletter };
