# LRC-1 实现结果：reader 与 course 学习页实时显示天气 / 城市 / 时间

票：https://linear.app/anki-card-stduio/issue/LRC-1/学习时在-reader-和-course-实时显示天气城市和时间
分支：`lrc-1-claude`（独立 worktree，未 push）

## 一句话结论

新增一个免密钥的后端天气能力（`GET /reader/api/weather`）+ 一个 reader/course 共用的前端组件
`StudyMetaBar`，挂到阅读页、课程答题页、视频闭环页三处。天气与城市来自后端同一份缓存，
时间在浏览器本地按学习者时区每秒走；任何一环失败都只降级成占位文案，学习流程不受影响。

---

## 1. 改了什么

### 后端（新增能力，不动既有路由语义）

| 文件 | 说明 |
| --- | --- |
| `apps/lingq/backend/src/services/weather-service.ts` | **新增**。天气/城市服务：Open-Meteo（天气 + 城市地理编码）、BigDataCloud（坐标→城市名）、ipwho.is（公网 IP→城市）三个**免密钥**源，全部经统一出站层 `egressFetch`；内存 TTL 缓存（天气 10min、失败 60s、地名 24h、IP 30min）+ in-flight 去重 + 有界驱逐；WMO 天气码→中文文案与日/夜图标的映射在这里定稿，两侧不可能各说一套 |
| `apps/lingq/backend/src/routes/weather.ts` | **新增**。`GET /api/weather`。挂在会话边界之前（响应不含任何用户数据，且 course 学习页在首管注册前也可访问），自带三道闸：① `Sec-Fetch-Site: cross-site` 拒绝；② 每 IP 30 次/分钟限流，**限流键只取 socket 地址、绝不取 XFF**（XFF 可伪造，拿它当键等于没限流），且参数合法才吃额度；③ `Cache-Control: private, no-store`（IP 兜底时所有人 URL 相同而响应随客户端 IP 变化，前置共享缓存不许存）。定位/天气失败一律返回 **200 + `{ok:false, stage, message}`**，只有参数非法(400)/跨站(403)/超频(429) 是错误码 |
| `apps/lingq/backend/src/ai/egress.ts` | `egressFetch` 增加可选第三参 `{ recordLast?: boolean }`（默认 true，既有 12 个调用点行为不变）。天气传 `false`：它是每 10 分钟一次的高频出站，若占用 `getLastEgress()` 那个**单一全局槽**，设置页的「出口可视化」会长期停在 open-meteo 上，AI 出口排障时被带偏（那正是 egress 层当初要修的两个缺陷之一）。出口模式/代理/超时/错误归一/`EXTERNAL_*` 日志一律不受影响 |
| `apps/lingq/backend/src/server.ts` | 挂载 `/api/weather`（`app.use('/api', requireSession)` 之前）+ 把它加进 `requestLogging` 的 mounts，日志里 route 显示 `/api/weather` 而不是 `unmatched` |
| `apps/lingq/shared/production-log.js` | 在 `externalOperations` 登记 `weather: [forecast, geocode, reverse-geocode, ip-locate]`，外部调用日志才不会被归一成 `unknown` |
| `…/services/weather-service.test.ts`、`…/routes/weather.test.ts` | **新增** 33 例（16 + 17），全程 stub `fetch`，不出网 |

接口形状：

```
GET /reader/api/weather?city=上海              # 手动城市（优先）
GET /reader/api/weather?lat=31.2304&lon=121.4737   # 设备定位坐标
GET /reader/api/weather                        # 都不带 → 后端用请求方公网 IP 兜底

200 {ok:true, place:{name,admin1,country,latitude,longitude,source}, timezone,
     weather:{code,summary,icon,temperatureC,apparentTemperatureC,humidity,windKph,isDay,observedAt},
     fetchedAt, source:"open-meteo"}
200 {ok:false, stage:"location"|"weather", message, place?, source}   # 降级，不是 5xx
400 参数非法 · 403 跨站 · 429 超频
```

### 前端（一个组件，三处挂载）

| 文件 | 说明 |
| --- | --- |
| `apps/lingq/frontend/src/utils/study-meta.ts` | **新增**。共用数据层：偏好读写（`localStorage['langrock.study-meta']`）、时区/时间格式化、设备定位封装、后端响应收口、位置优先级编排（`loadStudyWeather`）。reader 与 course 都只从这里取数，保证「同一套数据来源和展示规则」 |
| `apps/lingq/frontend/src/components/shared/StudyMetaBar.tsx` | **新增**。共用组件：天气 + 城市 + 时间 + 换城市/重新定位/收起。时钟**直接写 DOM，不 setState**（每秒零重渲染，也不会在测试里触发 act 警告），首帧用 `useLayoutEffect` 画，不闪 `--:--:--` |
| `apps/lingq/frontend/src/styles/learning-material.css` | 追加 `.study-meta*` 样式。选这个文件是因为它已被 reader(`main.tsx`) 与 course(`main-course.tsx`) **两个入口同时 import**，且配色全走 `--material-*` 令牌 → 两侧按各自 `data-material-surface` 换肤但形态一致；同时不会给 course 外壳 index.html 增加新的 css link（那里有 4806 字节硬断言） |
| `apps/lingq/frontend/src/pages/ReaderPage.tsx` | 阅读页：`ReaderTopBar` 之后插入（与既有「来源」「原文音频」两条信息条同一形态，天然被 `!zenMode` 包住） |
| `apps/lingq/frontend/src/course/views/LessonView.tsx` | 课程答题页：`renderTop()` 里作为 `.player-top` 的第三个 chip（CSS 让它独占一行，不与分数/引擎徽章抢位） |
| `apps/lingq/frontend/src/course/views/VideoLearnView.tsx` | 视频闭环学习页：`shell()` 顶部工具条之后 |
| `…/utils/study-meta.test.ts`、`…/components/shared/study-meta-bar.test.tsx` | **新增** 43 例（28 + 15） |
| `apps/immerso/public/{index.html,sw.js,js/course-CgC3OJMO.js,js/course-UHFBkeez.css,js/shell-5c7078….html}` | course 构建产物（本仓惯例：course 产物入库，reader 产物 gitignore）。由 `npm run build` → `publish-course.mjs` 生成，外壳仍是 4806B |

未改：`packages/shared/contract.js`（契约表只管 `/api/v1/*` 7 条，reader 侧路由不在其中）、
`shell/server.mjs`、`shell/lib/course-url-check.mjs`（没有新增 course 端点）。

---

## 2. 展示与刷新口径（两侧完全一致）

- **位置优先级**：手动城市 → 上次自动定位的缓存（24h 内，localStorage）→ 设备定位 → 后端公网 IP 兜底。
  缓存命中让二次进入**秒出城市**，不必等定位。
- **时间**：`Intl` 按 `Intl.DateTimeFormat().resolvedOptions().timeZone`（学习者自己的时区）渲染，
  24 小时制 `HH:MM:SS`（显式 `hourCycle:'h23'`，避开个别 ICU 把午夜写成 24:00:00）；每秒一次。
  `visibilitychange` 回前台立即重画一次 —— **离开页面再回来不会停在旧值**。
- **天气刷新**：挂载取一次 → 之后每 10 分钟一次 → 回前台且已过期补一次 → 换城市/重新定位**立即**刷新。
  **绝不按秒刷**（组件测试里有一条专门断言：推进 5 秒仍只请求 1 次，推进 10 分钟才第 2 次）。
- **收起**：收起后是左下角一个 `position:fixed` 小胶囊（图标 + 气温 + 时间），**完全脱离布局流**，
  因此不挤占学习内容；状态写 localStorage，刷新/换页/reader↔course 之间都保持。
  位置与层级都做了让位：reader 移动端抬到 64px 翻页条之上、course 移动端抬到 `.tabbar` 之上，
  且 z-index(20) 低于 tabbar(30)，不会抢走翻页/切 tab 的点击。
- **一致性**：同一个组件、同一份数据层、同一个后端端点、同一个 localStorage key（同 origin，
  `/reader/*` 与 `/course/*` 共享），后端 10 分钟缓存 ⇒ 两侧看到的城市/天气/时间必然一致。
- **失败降级**：定位失败 → 「📍 位置未获取（后端给的原因，例如『没有找到该城市』）」；
  天气失败但城市已知 → 城市照显 + 「天气暂不可用（原因）」；接口 404 / 返回脏数据 → 同样只占位。
  **定期刷新撞上瞬时失败时，不会把已经显示着的城市一起抹掉**（只降级天气）；失败后重试窗口缩到
  1 分钟（与后端 60s 的失败短缓存对齐），不把一条错误挂满 10 分钟。**时钟与以上全部无关，永远在走**。
- **不打扰**：只有在「没有缓存位置且此前没有定位结果」时才会触发一次浏览器定位授权；
  已授权过的设备会在后台静默核对位置（换了城市自愈），**不会再弹授权框**；
  未授权过则不主动追问，直接走 IP 兜底。

---

## 3. 怎么验证

### 3.1 自动化（本机实跑）

```
# 新 worktree 必须先补齐依赖（npm run setup 不含 packages/shared 的 ts-fsrs，见「已知限制 8」）
npm ci --prefix packages/shared && npm run setup
npm run build                      # 后端 tsc + reader vite + course vite（发布产物）→ EXIT=0

npm run test:backend --prefix apps/lingq     # 后端全量 vitest
  Test Files  1 failed | 93 passed (94)
       Tests  1 failed | 1137 passed (1138)   # 唯一失败是既有环境问题，见「已知限制 8」

npm run test:frontend --prefix apps/lingq    # 前端全量 vitest（reader + course）
  Test Files  45 passed (45)
       Tests  434 passed (434)                # 含 course views-smoke（答题页已带 StudyMetaBar）
                                              # 与 reader-state-regression（阅读页已带 StudyMetaBar）

node --test scripts/production-log.test.mjs scripts/child-log.test.mjs   # pass 13 / fail 0（改了 production-log.js）
node shell/lib/course-url-check.mjs     # ✓ 端点面 + 静态别名 + 404 信封（含 / → 4806B 断言）
node shell/lib/contract-check.mjs       # ✓ 7 条 /api/v1 契约路由 + 静态路由
npm test                                # 仓库根全量 8 套：只有第 1 套因上面那条既有失败退出 1，
                                        # 其余 7 套全 ✓（dev 编排冒烟 / 聚合复习来源 / 桌面外观持久化 /
                                        # course URL 自检 / shell 契约自检 / Bug 录制回放 / 字幕导入）

# 定向
npx vitest run src/services/weather-service.test.ts src/routes/weather.test.ts \
               src/ai/egress.test.ts src/routes/settings-egress.test.ts \
               src/authentication-boundary.test.ts        # 后端 58 例全绿（含 egress 既有回归）
npx vitest run src/utils/study-meta.test.ts src/components/shared/study-meta-bar.test.tsx   # 前端新增 43 例
npx tsc -b                             # 前端类型检查（tsconfig include src/**/*，含测试文件）→ 0 error
```

新增测试覆盖的验收点：三件套同时展示、时间每秒走、回前台立即纠正、天气不按秒刷、
收起后变小胶囊且状态持久化、换城立即重新请求、瞬时失败不抹掉城市、后端原因可见、失败只降级不卡死、
后端四种位置来源分流、上游 5xx/断网/脏数据降级、缓存 TTL 与 in-flight 去重、不占用 `getLastEgress()`、
公开挂载点（无会话可读）、跨站拒绝、参数校验、`Cache-Control`、限流与「400 不吃额度」、
XFF 只信回环跳之后的第一跳、内网/CGNAT/非法 IP 不外发。

### 3.2 真网冒烟（已实跑，走真实 Open-Meteo / BigDataCloud / ipwho.is）

`node /tmp/lrc1-smoke/weather-smoke.cjs`（脚本放在仓库外，只读调用 `dist/services/weather-service.js`）：

```
手动城市 → OK 2192ms | 上海(city) | ☁️ 14.9°C 局部多云 | tz=Asia/Shanghai
设备坐标 → OK 691ms  | 東京都(device) | 🌙 16.3°C 大致晴朗 | tz=Asia/Tokyo
公网 IP 兜底 → OK 1059ms | San Jose(ip) | ☁️ 12.3°C 阴 | tz=America/Los_Angeles
内网 IP（应降级） → 降级 932ms | stage=location | IP 定位不可用
查不到的城市（应降级） → 降级 986ms | stage=location | 没有找到该城市
缓存命中 → 0ms（应接近 0）ok=true
```

### 3.3 手工验收（未跑，需真人点一遍；按 AGENTS.md 只能用 4320 demo 实例）

```bash
LANGROCK_PORT=4320 \
LINGQ_DATA_DIR=/tmp/demo-aha/data \
IMMERSO_DATA_DIR=/tmp/demo-aha/course-data \
node shell/server.mjs
```

1. 开 `http://127.0.0.1:4320/reader/lessons/<id>`：顶栏下方应出现「☁️ 15°C 局部多云 · 📍 上海 设备定位 · 12/03 周四 19:20:31」，秒数在跳。
2. 开 `http://127.0.0.1:4320/course/#/lesson/ja/ja-u1-l1`：答题页顶栏第二行同样一条，城市/天气/时间与 reader 一致。
3. 点「换城市」输入 `Tokyo` 回车 → 立刻变东京；刷新页面仍是东京；点「用我的位置」→ 回到自动定位。
4. 点「收起 ✕」→ 变成左下角小胶囊（只剩图标/气温/时间）；刷新页面仍收起；reader 收起后 course 也是收起。
5. 断网（或 `LANGROCK_EGRESS=proxy HTTPS_PROXY=http://127.0.0.1:1` 起服务）→ 显示「天气暂不可用」，**时间仍在走**，页面其余功能正常。
6. 切到别的标签页 2 分钟再回来 → 时间立刻是当前值，不是走停的旧值。

---

## 4. 已知限制

1. **reader 沉浸(zen)模式下不显示**：与顶栏、「来源」条、「原文音频」条一致地被 `!zenMode` 隐藏。
   沉浸模式的设计意图就是去掉一切非学习 chrome；如果要求 zen 下也留一个时钟胶囊，需要再加一个
   `forceCollapsed` 入口（组件已具备收起态，改动很小）。
2. **course 独立部署（不经网关、根路径直开）时天气不可用**：组件固定打 `/reader/api/weather`，
   独立部署下没有这个路径 → 只显示时间 + 「天气暂不可用」占位。经网关（唯一正式入口 4310）时正常；
   course 的 Service Worker 已经把 `/reader/api/*` 归到「私有 API 直通、不缓存」，不受影响。
3. **纯 LAN 的 http 部署下自动定位拿不到**（`http://192.168.x.x:4310` 这类访问）：浏览器只在
   secure context 下给 `getCurrentPosition`，http + 非 localhost 会被直接拒；同时客户端是内网地址，
   IP 兜底也不适用（内网 IP 不外发给第三方，是刻意的）。这类用户会看到「位置未获取」，
   **手动输入一次城市即可**——城市写进 localStorage，之后一直生效。
   `http://127.0.0.1:4310`、`https://…`（Tailscale Serve 等）不受影响。
4. **IP 兜底会把请求方公网 IP 发给 ipwho.is**：仅在「没有手动城市、没有缓存位置、设备定位不可用/被拒」
   时才发生。判定规则：socket 是公网地址就直接用它并**忽略 XFF**（否则请求方能自己指定「我在哪」）；
   socket 是内网/回环时才看 XFF，且**从最右往左只允许跳过回环跳**（自己的反代是「追加 socket peer」），
   遇到第一个非回环跳就停——请求方自己写在左边的公网 IP 一律不信。
   回环、RFC1918、CGNAT 100.64/10（Tailscale 用的就是这段）、链路本地、组播/保留段、以及语法不成立的
   字符串（`net.isIP` 校验）全部**不外发**。坐标与城市名只进内存缓存，不落盘、不进课程包、不进日志字段。
5. **重名城市**取 Open-Meteo geocoding 的第一个结果（人口最多者优先），不提供候选列表。
6. **时间用学习者时区，不是城市所在时区**（需求原文即「时间按学习者时区显示」）。
   手动指定 Tokyo 时，天气是东京的、时间仍是学习者本地的；城市旁边不额外显示当地时区时间。
   时区在挂载与「回到前台」时重解析；标签页一直可见时改系统时区，要等切走再回来才生效。
7. **未做**：天气预报/多日预报、统计页与课程列表等非学习页、把天气写进课程包或分享链接（均在票的「不包含」里）。
8. **一个既有失败未修（与本次无关）**：`apps/lingq/backend/src/course/library.test.ts` 的
   「两份官方课程包导入后…」用例把 fixture 路径硬编码成 `/workspace/ling-copy/var/exported-packs`
   与 `/workspace/pack-handoff/packs`，本机不存在这两个目录（真实文件在
   `/home/abc/lingq-copy/var/exported-packs/`）→ 断言「找不到官方包」失败。
   连带影响：`npm test --prefix apps/lingq` 是 `test:backend && test:frontend`，后端这一红会让
   **前端套件被短路跳过**，所以前端要单独跑（上面 3.1 已单独跑过，434/434 全绿）。
9. **本次没有跑起来的验证**：3.3 的手工点验与 GIF 录制未做（需要真人/浏览器）。
   自动化测试里 jsdom 没有 `navigator.geolocation`，因此「浏览器弹授权」这条真实路径只做了逻辑降级覆盖；
   真网冒烟（3.2）覆盖了后端四种位置来源，但不覆盖浏览器授权弹窗本身。
10. **移动端收起态胶囊会浮在正文上**：为了不挤占布局，收起态是 `position:fixed`，
    已按页面让开底部翻页条/tabbar，但极窄屏上仍可能压住少量正文边角（点开即恢复）。

---

## 5. 安全与约定自检

- **零密钥**：三个上游全部免密钥；前端不直连任何第三方（只打自己的后端）；课程包/导出/分享链接
  完全不涉及天气（未改任何 pack 相关代码）。`git diff` 中不含任何 key/token 字样。
- **未触碰 4310**：全程没有启动/停止任何常驻服务；只跑了构建与测试（测试用 `listen(0)` 随机端口）。
- **未触碰 `/home/abc/lingq-copy`**：只读取过它的 `var/exported-packs` 目录列表，用于确认第 8 条既有失败。
- **未 push**，改动全部提交在本 worktree 的 `lrc-1-claude` 分支。
- 新增出站点全部走 `ai/egress.ts`（`LANGROCK_EGRESS` 的 direct/proxy/auto 与超时兜底自动生效），
  外部调用日志走 `measureExternal('weather', …)`，组件与 4 个 operation 已在
  `production-log.js` 的封闭词表里登记，不会被归一成 `unknown`。
  但天气**不写 `getLastEgress()`**（`recordLast:false`）：那是设置页「出口可视化」用来排 AI 连通性问题的
  单一全局槽，天气每 10 分钟一次会把它长期霸占成 open-meteo，等于把既有诊断能力带偏。
  既有 `egress.test.ts` / `settings-egress.test.ts` 全绿（默认行为未变）。
- **公开端点的滥用面**已按「无会话 + 会触发出站」的标准收过一遍：跨站拒绝、每 IP 限流（键只取 socket，
  400 不吃额度，表有界）、`private, no-store`、坐标/城市名严格校验、上游 host 全部写死（无 SSRF 面）、
  内网与非法 IP 不外发。以上都有对应单测。
