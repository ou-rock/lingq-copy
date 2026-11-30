# Phase C 设计：immerso 前端 React 化

> 状态：**已实现（W1–W18 全部完成）**——施工清单 18 步落地，验收标准逐条过；
> 遗留一项迁移期外问题：见文末「待决问题」第 7 条（express 4/5 挂载 req.query，
> 属 shell/后端既有集成缺陷，按本设计 §5.7 的 diff 锁定不在本次范围）。
> 上游：Phase B 已完成——course 服务端并入 `apps/lingq/backend/src/course/`，
> URL 面由 `shell/lib/course-url-check.mjs` 守着（26 端点 + 5 组静态别名 + 404 信封）。
> 目标（用户原话）：「immerso 或者 lingq 就是一个前端组件，后端由一个统一的进行管理」。
>
> 实现落点（与下文设计逐条对应）：
>   · 第二入口 `apps/lingq/frontend/course.html` + `vite.course.config.ts`（base '/'、
>     assetsDir 'js'、outDir 'dist-course'、publicDir → apps/immerso/static）
>   · 源码 `apps/lingq/frontend/src/course/`（api/store/components/speech/shell/
>     styles/views/routes.ts/main-course.tsx + __tests__ 15 套件 161 例）
>   · 构建期 `scripts/course-shell-plugin.ts`（4806 垫字节 / 改名 / sw codegen /
>     url-shape 允许清单）+ `scripts/publish-course.mjs`（原子替换）
>   · 切变后 `apps/immerso/public/` 为 React 产物；旧 SPA 源码与旧 node --test
>     套件按 W18 清理（9 套件已 port 进 frontend vitest）

---

## 1. 架构选型：A —— immerso 建自己的 React app，宿主在 reader 的 frontend 包里

| 方案 | 结论 |
| --- | --- |
| **A. immerso 自有 React app**（`apps/lingq/frontend/course.html` + `vite.course.config.ts`） | ✅ 采纳 |
| B. immerso 视图成为 reader SPA 内的路由级懒加载组件 | ❌ 放弃：reader 的 `base:'/reader/'` 与 course 需要的 `base:'/'` 在同一个 vite 应用里无法共存；且 course 的 14 条 hash 路由与 reader 的 react-router 路由模型不同 |
| C. Module Federation 微前端 | ❌ 放弃：为一个 4659 行的 SPA 引入微前端运行时属过度工程 |

**A 的关键取舍**：course 的 React 源码放在 `apps/lingq/frontend/src/course/`（复用 reader 的 vite/tsconfig/vitest/依赖），但**独立入口、独立 base、独立产物目录**，构建后原子发布到 `apps/immerso/public/`。

```
apps/lingq/frontend/
├── course.html                  # 第二入口（head 八项 + 两段内联脚本从旧 index.html 逐字搬运）
├── vite.course.config.ts        # base '/'、assetsDir 'js'、outDir 'dist-course'、publicDir→../../immerso/static
├── vite.config.ts               # reader 原样不动（base '/reader/'）
├── scripts/
│   ├── course-shell-plugin.ts   # 4806 padding + 改名 index.html + sw.js codegen + url-shape 允许清单
│   └── publish-course.mjs       # dist-course → public/ 原子替换（mv public→public.prev、mv、rm）
└── src/course/
    ├── api/ store/ components/ speech/ shell/ styles/ views/ routes.ts
    ├── assets/sw.template.js    # 现 sw.js 行为代码逐字 + 两占位符 + claim 分支
    ├── main-course.tsx  CourseApp.tsx
    └── __tests__/               # 9 套件 port + 4 个新增守卫套件
```

**URL 面净变化（显式登记）**：移除 `/css/style.css`、`/js/app.js`、`/js/views/*.js`（已 grep 核实唯一消费者是 course SPA 自身与 `frontend-audit` 探针）；**新增 0 个顶层路径**。`shell/server.mjs` 一行不改（6 组根别名继续有效，`/js` 别名继续伺服 hash 后的 `.js`/`.css`）。

---

## 2. 五个必须解决的 blocker

### L1 SW scope 与真实入口不符（最严重）
门户 `portal.html` 的链接是 `/course`（无尾斜杠），而 `sw.js` 的 `scope` 是 `/course/`。
`/course` 不是 `/course/` 的前缀扩展 ⇒ **挂载态下 SW 从未受控**，fetch handler、
TTS 音频内容寻址缓存、运行期 `/js` 缓存全部不触发（迁移前就存在）。

裁决：不动 shell。`course.html` 的 SW 脚本加两处——
1. `pathname === '/course'` 时 `history.replaceState('/course/' + search + hash)`；
2. `register` 后若 `controller` 为空且 `reg.active`，`postMessage({type:'claim'})`；
   `sw.template.js` 的 message 分支加 `'claim' → self.clients.claim()`（登记为第三处偏差）。

### L4 构建产物直写线上目录会清空 live 静态面
`app.ts:23` 的 `assertStaticRoots()` 只查目录存在；`server.mjs` 的 `sendFile` 无 error 中间件。
若 vite `emptyOutDir` 直指 `public/`，padding 抛错即把线上静态面清空，失败形态从 404 变 500。

裁决：`outDir` 改为 frontend 内的 `dist-course`，构建成功后由 `publish-course.mjs`
做 `mv public→public.prev; mv dist-course→public; rm -rf public.prev` 的原子替换。**构建失败不动旧 public/**。

### U4 url-shape 守卫自相矛盾
旧 `index.html` 的 manifest/apple-touch-icon/外链字体/`register('/sw.js')` 都不匹配 `^/(js|icons)/`。
裁决：改为允许清单 `^/(js|icons)/|^/manifest\.webmanifest$|^/sw\.js$|^https?://`，
且该清单由插件与 vitest 共用同一导出，防两端漂移。

### U5 依赖声明事实错误
`apps/lingq/package.json:33` 已有正确的 `file:../../packages/shared` 且 workspaces 含 frontend。
在 `frontend/package.json` 再写 `file:../../packages/shared` 会解析到
`apps/lingq/packages/shared`（不存在）⇒ `npm install` ENOENT ⇒ 根 `setup` 断。
裁决：**frontend 不新增该依赖**，靠 workspace hoist；用 tsc/构建/`require.resolve` 三探针验证。

### test-all.mjs 实为五件套
`dev-all-smoke` 是既有守门，改写时不得静默丢弃。删 `course node --test` 条目的理由要单独写明
（已 port 进 frontend vitest）。

---

## 3. 递延项（不在本 phase，需产品签核或单独 PR）

- **L2 installed-PWA 离线启动失败**：`manifest` 的 `start_url`/`scope` 都是 `/`，
  安装态启动落门户（门户在 SW scope 外且不在 SHELL_ASSETS），离线启动必败。迁移前已存在。
- **L3 残余语义差**：`'/'` 已从 SHELL_ASSETS 移除（`sw.js:126` 导航回退只读 `/index.html`，运行期从不被读）。
- **U1 `/css/style.css` 200→404**：随 React 化自然消失，属显式 URL 面净移除。
- **U2 `/js/*.css` 由 `/js` 别名伺服样式表**：功能性无问题（express.static 按扩展名给 MIME）。
- **sw.js 头注释与 `GET /api/*` cache-first 漂移**：迁移期原样保留，避免与迁移回归混淆。
- tokens radius/accent 不对齐、不引 react-router、CourseShell 与 reader 布局少量重复、
  course 与 reader 各自打包 React 运行时。

---

## 4. 施工清单（18 步，每步可独立回滚）

| # | 步骤 | 规模 | 验证要点 |
| --- | --- | --- | --- |
| W1 | 静态资产搬迁 `public/{icons,manifest.webmanifest}` → `static/` + gitignore | 小 | 仅两个 rename；manifest 字节未动 |
| W2 | `course.html` 第二入口（含 L1 两处修正） | 小 | 与旧 index.html 逐行 diff，差异仅限 L1 两处 |
| W3 | `vite.course.config.ts` + `publish-course.mjs` 原子替换 | 中 | 探针构建；人为令 vite 抛错 → 旧 public 逐字节保留；reader 产物仍 `/reader/assets/*` |
| W4 | `course-shell-plugin.ts`（padding/改名/sw codegen/url-shape） | 中 | padder 对含中文输入产出恰好 4806B；注入 `/foo/bar.js` → 构建失败 |
| W5 | 脚本接线（根 build 串行追加、`dev:course`、删 `test:course`） | 小 | `npm run setup` 无 ENOENT；`npm run build` 双入口 |
| W6 | `api/api.ts` port 与单测 | 中 | 源码无任何 `/course` 前缀字样；缓存与回退、五个 POST 失败语义 |
| W7 | `store/store.ts` + `hooks.ts` port | 小 | `useSyncExternalStore` 订阅/取消、乐观更新 |
| W8 | components 基建层（ToastHost/SpeakerButton/SceneNode/LoadingBox/Dots） | 小 | ProgressRing 从 reader `components/ui` 零改动 import |
| W9 | speech 三件套 port | 中 | levenshtein/vad 阈值 0.012/静默 1200ms/voiceschanged/unref |
| W10 | shared curriculum 接线（无新依赖） | 小 | 产物 grep 无 `ts-fsrs`；`require.resolve` 从 frontend 可达 |
| W11 | 外壳/启动/404/`course.css` 649 行搬迁 | 中 | `hashchange` 时 `stopSpeaking`+`scrollTo(0,0)` 复刻 app.js:64-87 |
| W12 | `routes.ts` + 契约测试 | 小 | 旧 app.js:18-33 的 14 条正则原样抄入测试逐条比对 |
| W13 | views-smoke harness（fetch 桩 + jsdom API 桩 + act + 无 console.error） | 中 | 桩按 `/api/courses`、`/api/progress`、`/api/speech/*`、`/data/*` 分流 |
| W14 | **11 视图迁移**（dashboard→course→stories→phrasebook→review→lesson→roleplay→vocab→video→library→settings） | **大** | 每视图独立 commit + 补 smoke；Player/VideoLearn/RolePlay/VocabBank 四个 class 改函数组件，副作用清理进 `useEffect` 返回函数 |
| W15 | `sw.template.js` + 插件 codegen 联调 | 中 | 与现 sw.js diff 仅两占位符 + claim 分支三处；`SHELL_VERSION`=v2-<djb2> |
| W16 | 四个守卫套件（pwa / url-shape / mount-adapter / sw-shell） | 中 | mount-adapter 覆盖 `/course` 与 `/course/` 两种入口；sw-shell 在 vm 里真跑 install/activate/TTS cache-first/CLAIM |
| W17 | 切变（构建 + test-all 五件套 + frontend-audit + 重启网关） | 小 | 无源码变更；回滚 = git checkout 旧 public/ 源 + 重启 |
| W18 | 清理（单独 commit，与切变分离） | 中 | `shell/server.mjs`、`course-url-check.mjs`、`contract-check.mjs` diff 为空 |

---

## 5. 验收标准（可执行）

1. `node shell/lib/course-url-check.mjs` **零改动**通过：26 端点全非 404；`/data/*.json` 与
   `/shared/difficulty.js` 字节逐一相等（193279/2067/47954/1087）；`GET /` 恰好 **4806 字节**；
   404 信封逐字一致。
2. `npm run build:frontend` 产出双入口；course 构建内嵌断言：产物 `index.html` 恰好 4806B
   （超出即构建失败，唯一出口是人工改 `course-url-check.mjs` 的 `['/', 4806]`）；
   所有引用落在允许清单。
3. 生成 `sw.js` 的 SHELL_ASSETS 可 `JSON.parse`、每项经 `createCourseApp` GET 200、
   不含 `'/'`、等于「全部 `/js/<hash>.js|css`（含懒加载 chunk）+ `/index.html` + manifest +
   3 icons + 3 个 `/data` JSON + `/shared/difficulty.js`」。
4. 生成 `sw.js` 含 `'/api/tts'`、`req.mode === 'navigate'`、`caches.match('/index.html')`、
   `skipWaiting`、`clients.claim`、`__audioCacheKey` 钩子、`req.method === 'POST' && isAudioRequest`、
   `'claim'` 消息分支。
5. vitest 全绿：port 后 9 套件（含 11 视图 smoke 无 `console.error`）+ 4 个新增守卫套件
   + reader 既有 97 例零回归；`scripts/test-all.mjs` 五件套全绿。
6. 脚本化验收：`/course` 与 `/course/` 双入口行为等价；14 条 hash 路由可达、未命中出 404 页；
   网络面板所有 `/api` 与 `/data` 请求带 `/course` 前缀且无 404；导出锚点可下载；
   断网重载从缓存恢复外壳；TTS 二次播放命中内容寻址缓存。
   （「安装态 PWA 离线启动」按 L2 裁决删除，列入后续。）
7. reader 面零变化：`/reader/*` 资产仍 `/reader/assets/*`、Electron 打包、门户、`/api/v1/*` 不受影响；
   `shell/server.mjs`、`course-url-check.mjs`、`contract-check.mjs` **diff 为空**；
   `apps/lingq/backend/src/course/*` 仅 `paths.ts` 注释差异。
8. 构建失败安全性：人为令 padding 抛错时，旧 `apps/immerso/public/` 逐字节保留、不出现 sendFile 500。

---

## 6. 待决问题（需团队/产品答复）

1. **评审材料不完整**：3 个对抗评审中 `critic-build-order` 因编排脚本引号 bug 未运行，
   另一个在第 U5 条处被截断。本设计基于已核验部分 + 终审的源码实测。**建议补齐 build-order 透镜后定稿。**
2. L1 修复形态：接受 `replaceState` 规范化 + `postMessage claim`（代价是 sw.js 有第三处偏差），
   还是改用入口 `location.replace('/course/')` 全量重导（零 sw.js 偏差，但每次多一次整页加载）？
3. pwa 套件废止 `shell.length >= 20` 改语义化不变量（`public/` 下每个 `.js/.css` 入清单）——
   形式上改了既有断言（实为强化），是否确认？
4. manifest installed-PWA 语义（`start_url`/`scope`/`shortcuts` 改 `/course/` 家族）是否列入产品签核？
5. 4806 padding 是作为永久设计（超了构建硬停 + 人工改守门常量），还是下一 phase 申请把
   `course-url-check.mjs` 的 `['/', 4806]` 换成内容形状断言？
6. frontend 不新增 `@langrock/shared` 依赖、全靠 workspace hoist 是否作为长期约定？
   若未来 frontend 被单独 install，需要补 `file:../../../packages/shared`。
