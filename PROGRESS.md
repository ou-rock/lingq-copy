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


