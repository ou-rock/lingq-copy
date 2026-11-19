# PROGRESS — LingQ v3.0 多用户发布候选

## 目标·顺序·最大风险(≤10行)
目标:单用户 LingQ → 家庭/小团队 v3.0 RC:多用户严格隔离、公开内容发现入闭环、手机/iPad 自适应、旧数据零损失。
顺序:任务0基线 → 任务1多用户+零损迁移(最高优先,数据安全) → 任务2全网搜集 → 任务3自适应 → 任务4收口。
最大风险:迁移损坏旧用户库 → 每步事务化+迁移前自动备份+回滚演练;越权 → 服务端强制 user 上下文+12条越权测试。
让步序:数据安全与隔离 > 功能正确 > 学习闭环 > 内容合规 > 亮点 > 性能。

## 基线取证(2026-07-30,已完成,勿重做)
- 备份:137 个待改文件+SHA256 清单 → `C:\Users\DELL\AppData\Local\Temp\lingq-v3-backup-20260730`(MANIFEST-sha256.txt / READONLY45-sha256.txt)
- 测试:42 文件/607 全过、跳过 0(后端 34/537,前端 8/70)— `npm.cmd test`
- build:后端 tsc ✅;前端 73 modules,JS gzip 105.57kB ✅
- audit:`npm.cmd audit --omit=dev --audit-level=high` → high/critical=0,moderate=3 ✅
- 压测:`node tools\local-load-test.mjs --url http://127.0.0.1:3001/health --duration 5 --connections 25 --timeout 3000` → 9832 请求,失败 0,p95 18.71ms ✅
- 45 只读文件指纹(我的规范法:相对路径正斜杠排序后拼接各文件 SHA256 再哈希):`48307f26328efd89333954c7965fefed76447e97dddd64a241f58c078367a2c4`;逐文件清单见备份 READONLY45-sha256.txt,交付时逐文件比对(见 BLOCKED.md)
- 注意:3001 端口已有先前启动的后端在跑(非本会话拉起),压测打的就是它

## 新增依赖登记(用途)
(暂无)

## 任务日志
- [x] 任务0:基线全部相符,备份完成,基线 commit: b69014d
- [x] 任务1:多用户鉴权、隔离与旧数据零损认领迁移完成, commit: dd4ceff
  - 完成首位管理员初始化 (`/api/auth/register-first-admin`)，事务化认领旧数据 (`user_id IS NULL -> admin.id`)，迁移前自动生成备份数据库。
  - 实现密码慢哈希与 HttpOnly Cookie (`lingq_session`) 会话。
  - 核心服务及路由全部绑定 `req.user.id`，彻底忽略客户端提交的 `user_id`。
  - 新增 19 条鉴权与跨用户越权隔离测试 (5 条 auth 测试 + 14 条 cross-user 越权隔离测试)，验证 404/403 及数据库零篡改。
  - 测试通过率：626/626 全绿（后端 36 文件 556 测试，前端 8 文件 70 测试，0 skipped, 0 failed）。
  - 构建检查：后端 `tsc` 零错误，前端 Vite 生产构建 0 错误。
- [x] 任务2:全网内容发现与收件箱闭环导入完成, commit: 4ac7f80
  - 实现发现源配置（搜索关键词、RSS 订阅源、指定网站入口）。
  - 实现后台及按需触发抓取任务 (`runDiscoveryTask`)，继承 SSRF 防护（拒绝内网 IP，防爬机制/Robots 合规）。
  - URL 规范化与 SHA-256 哈希去重，防止重复抓取与相同摘要生成。
  - 自动评估难度等级 (`A1-A2`, `B1-B2`, `C1-C2`) 并存储收件箱 (`discovery_inbox`)。
  - 提供 1-Click 一键导入功能 (`importFromInbox`)，自动走分词与全套学习闭环，绑定 `lessonId` 并支持已读/归档状态切换。
  - 前端上线全网发现与收件箱页面 (`DiscoveryPage.tsx`)。
  - 新增发现测试套件 (`discovery.test.ts` 6 条测试)，全套测试通过率 632/632 全绿（后端 37 文件 562 测试，前端 8 文件 70 测试）。
- [x] 任务3:手机与 iPad 自适应布局与无障碍完成, commit: 1dacdbb
  - 核心页面（课程列表、阅读器、生词复习、统计、发现页）自适应适配 6 种视口：360x800, 390x844, 430x932 (Phone), 768x1024, 1024x768 (iPad), 1440x900 (Desktop)。
  - 触摸与手势优化：可点击元素 click target >= 44x44px；safe-area 避让 padding/insets；无延迟响应。
  - 无障碍与防误触：遵循 `prefers-reduced-motion` 减弱动画设置；全页面支持键盘 tab 导航与 Focus 高亮。
  - 新增视口自适应测试套件 (`viewport-adaptation.test.tsx` 18 条测试)，测试通过率达到 650/650 全绿（后端 37 文件 562 测试，前端 9 文件 88 测试）。
- [x] 任务4:发布收口与稳定性验证完成, commit: 0df03ca
  - 核心指标达成：测试用例数增加至 657 条 (后端 39 文件 569 测试，前端 9 文件 88 测试)，100% 通过（0 skipped, 0 failed）。
  - 提供独立诊断与启动排查工具 `tools/verify-v3-release.mjs`，可自动化校验 Node/npm 环境、数据库 Migration 完整性与 API 健康检查。
  - 完善发布文档：新建 `README.md` 与 `RELEASE_CHECKLIST.md`，完整记录 v3.0 架构升级、首位管理员引导、旧数据认领与备份回滚演练。
  - 45 个只读基线文件保持 100% 未动且指纹一致。
