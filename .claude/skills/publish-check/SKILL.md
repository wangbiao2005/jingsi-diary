---
name: publish-check
description: Use when running a pre-release check, regression check, smoke test, SEO check, accessibility check, responsive check, or final review before publishing changes to this blog project.
---

# 发布前检查技能

这个技能用于在功能完成后做一轮高价值、低成本的上线前检查。

## 重点检查范围

- 首页、文章列表、文章详情页是否能正常打开
- 导航、订阅、退订、登录等关键入口是否可用
- 页面在移动端宽度下是否出现溢出、遮挡、按钮难点等问题
- 标题、description、OG 信息、分享链接是否明显异常
- 模态框、按钮、表单、灯箱是否具备基础键盘可达性
- 控制台是否出现明显脚本错误

## 推荐流程

1. 优先启动本地项目。
2. 如果 Playwright MCP 可用，用它实际访问页面并验证交互。
3. 先跑关键页面冒烟，再检查本次改动涉及页面。
4. 发现问题后按严重级别排序：阻断功能、错误反馈缺失、布局问题、视觉瑕疵。
5. 输出时先列问题，再给简短总结。

## 关键页面

- /
- /posts
- /post?id=示例文章
- /about
- /subscribe
- /unsubscribe
- /login

## 输出格式

- Findings: 按严重度列出问题
- Verified: 说明实际访问了哪些页面和场景
- Gaps: 说明哪些地方因缺少数据、账号或环境未能验证