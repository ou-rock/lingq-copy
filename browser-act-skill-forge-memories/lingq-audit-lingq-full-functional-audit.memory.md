# lingq-full-functional-audit 执行记忆

working directory = /mnt/c/Users/DELL/lingq-rosetta（langRock 单体重构版）

- 2026-11-21: 重构后 API 前缀从 `/api/*` 变为 `/reader/api/*`（shell 网关单一入口 4310）→ 点检脚本需先 `sed "s|'/api/|'/reader/api/|g"` 复制到 tmp/audit/scripts 再用；原 skill 脚本直接跑会 404。
- 2026-11-21: 重构后新增登录墙，首启必须创建管理员；会话为 httpOnly cookie `lingq_session`。
- 2026-11-21: browser-act 自带 chrome 内核在 WSL 缺 libnspr4/libnss3/libasound → `apt-get download libnspr4 libnss3 libasound2t64` + `dpkg -x` 到 /tmp/chromelibs，再把内核 chrome 换成注入 LD_LIBRARY_PATH 的包装脚本（CLI 启动时会清洗环境变量，外部 export 无效）。
- 2026-11-21: WSL 内用 browser-act 自带 chrome 做 --print-to-pdf 静默 rc=16 无输出 → 改用 Windows `chrome.exe` + Windows 风格路径（C:\... 与 file:///C:\...）成功。
- 2026-11-21: 发现 P0（F-01）——shell server.mjs 全局 express.json() 早于 /reader/api devProxy 挂载，带 body 的请求经网关无限挂起；用三层日志实证（网关收 50B → 转发 0B → 后端死等）。修复后复检重点：登录/导入/存词/设置/AI 扫描的 POST/PUT。
- 2026-11-21(第2轮): 开发修 F-01 后复检又撞到两个回归——① `scripts/dev-all.mjs` 重复声明 `const selected`（新增的 backend 构建块插在 selected 声明之前），`npm run dev` 直接语法错误；② course POST 500：shell 是 express 5（body-parser 2 不设 `req._body`），course 应用（已并入 apps/lingq/backend/dist）是 express 4（body-parser 1 靠 `req._body`），shell 前置 jsonBody 抢流后 course 解析器硬读已消耗流 → `stream is not readable`。修法：shell 只给 /api/v1、/api/bridge 挂 jsonBody，/course 让应用自己解析（limit 写在 course app 内）。
- 2026-11-21(第2轮): 词典（F-03）开发加了浏览器 UA 修掉 403，但 3s 超时对 jisho（本机稳定 2s+）过紧仍误杀 → 词典抓取超时需放到 10s。另注意 dictionary-service 有 5 分钟内存缓存，失败结果也会被缓存，复测同词要等缓存过期或换词。
- 2026-11-21(第2轮): dev-all.mjs 现在会在启动前 `npm run build:backend`（course 已并入 reader 后端，shell 进程内 require dist/course/app.js）→ 改 dist 做插桩会被重编覆盖，要插就插 src；且 dev 栈启动要等 reader-api 真正 listen（/health 是 shell 自己的，不代表后端就绪）。
