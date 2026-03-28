---
name: ui
description: Use when implementing or refining blog pages, landing sections, responsive layouts, visual polish, Figma-to-code work, page redesigns, CSS cleanup, accessibility fixes, or front-end interaction changes for this workspace.
---

# UI 实现技能

这个技能用于静思日记站点的页面实现、设计还原和前端体验修整。

## 何时使用

- 用户要你根据 Figma、截图、线框图或口述需求实现页面
- 用户要你优化首页、文章列表、文章详情页或其他 public/ 页面
- 用户要你修复移动端布局、交互细节、层级、留白或视觉一致性
- 用户要你改善可访问性、键盘操作、语义结构或页面状态反馈

## 工作流程

1. 先识别影响页面、对应的 HTML、CSS、JS 文件，再开始设计方案。
2. 如果用户提供 Figma 链接并且 Figma MCP 可用，优先读取结构化设计信息，不要只凭截图猜样式。
3. 优先复用现有样式变量、组件结构和文案语气，避免把页面改成通用后台模板。
4. 对布局修改同时检查桌面端和移动端，尤其关注导航、卡片、模态框、表单和长文本排版。
5. 涉及交互时，补上空状态、加载状态、错误提示和键盘可达性。
6. 如果 Playwright MCP 可用，在改动后实际打开页面验证而不是只做静态推断。

## 设计约束

- 保持中文站点的文学感和现有暖色系点缀
- 优先延续现有字体和页面节奏
- 不随意引入大型前端框架
- 非必要不重写整页，只改真正需要动的部分

## 结果要求

- 明确说明改动覆盖了哪些页面
- 明确说明是否做了实际页面验证
- 如果与 Figma 存在偏差，指出偏差来自设计稿缺失还是当前代码结构限制