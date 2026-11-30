# LingQ v3.0 Release Candidate (多用户家庭/小团队版)

LingQ v3.0 是面向家庭与小团队使用的多语言学习与沉浸式阅读平台。全面支持多用户数据隔离、公开网络内容发现闭环、全视口（手机/iPad/桌面）自适应适配与旧数据零损迁移。

---

## 🌟 v3.0 核心特性

1. **多用户严格隔离与权限管理**
   - 首次启动自动引导初始化首位管理员，免除未授权公开注册风险。
   - 所有业务表（课程、词汇、生词复习、词组、设置、发现收件箱）强制按 `user_id` 隔离。
   - 客户端提交的 `user_id` 参数彻底被忽略，后端统一由 HttpOnly 安全 Cookie (`lingq_session`) 确定用户身份。
   - 旧版单用户数据在首位管理员注册时通过事务化操作完整无损认领 (`user_id IS NULL -> admin.id`)，并在迁移前自动写入数据库备份。

2. **全网内容发现与收件箱闭环**
   - 输入公开网页或 RSS/Atom 订阅地址即可抓取文章；也可以给指定文章网址添加关键词标签。旧关键词来源可在发现页补充网址。
   - 内置 SSRF 安全防护，自动拦截内网与私有 IP 访问，合规抓取公开文本。
   - URL 规范化与 SHA-256 哈希去重，避免重复内容打扰。
   - 自动分析文本难度（A1-A2, B1-B2, C1-C2），提供 1-Click 一键导入正式课程闭环。

3. **手机与 iPad 视口自适应**
   - 完美自适应 6 种典型视口：360x800, 390x844, 430x932 (手机), 768x1024, 1024x768 (iPad), 1440x900 (桌面)。
   - 所有交互元素满足 44x44px 最小触摸响应面积，适配 Mobile Safe-Area 避让。
   - 无障碍支持：遵循 `prefers-reduced-motion` 减弱动画，全站支持键盘 Tab 导航与 Focus 聚焦。

---

## 🚀 快速启动与验证

### 1. 运行测试套件
```bash
npm.cmd test
```
*验证 650+ 测试全绿（0 skipped, 0 failed）。*

### 2. 构建与诊断
```bash
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
node tools/verify-v3-release.mjs
```

### 3. 本地启动
```bash
npm run dev
```

详细发布与部署说明请参阅 [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md)。
