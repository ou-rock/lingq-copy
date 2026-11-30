---
name: demo-gif-recorder
description: >-
  Record high-readability feature demo GIFs and preview PNGs using the generic
  headless browser recorder (Puppeteer + gifenc). Use when the user asks to
  record a feature demo GIF, capture UI interaction animations, or produce
  visual acceptance artifacts for live web/iPad pages or HTML prototypes.
---

# Demo GIF Recorder

通用功能演示 GIF 录制工作流：统一通过真实无头浏览器（而非手绘 Canvas）录制，自带虚拟光标/点击波纹、串行抓帧与自动预览图导出。

## 1. 录制路线选择

- **已落地功能（首选）**：起独立数据目录的本地服务，用 `BASE_URL=http://127.0.0.1:4310` 录真实页面（`/ipad/` 或 `/reader/`）。
- **未开发完的设计评审**：写单文件 HTML/CSS 交互页（参考 [aha-moment-demo.html](./examples/aha-moment-demo.html)），用 `fileUrl()` 交给同一引擎录制，避免手算 Canvas 坐标和缺 Emoji 豆腐块；功能落地后仅换入口 URL 即可复录真机版。

## 1b. 隔离启动实机服务与灌数（Live App 必读）

绝不污染真实 `var/` 数据，也避免与已在跑的 `:4310` 冲突。`shell/server.mjs` 使用 **`LANGROCK_PORT`**（注意不是 `PORT`）：

```bash
wsl -e bash -lc "rm -rf /tmp/demo-run && mkdir -p /tmp/demo-run/data /tmp/demo-run/course-data && cd /mnt/e/Langrock && LANGROCK_PORT=4320 LINGQ_DATA_DIR=/tmp/demo-run/data IMMERSO_DATA_DIR=/tmp/demo-run/course-data npm run start --prefix shell"
```

- **真实路由**：iPad 为 `/ipad/`；Web 阅读器为 **`/reader/lessons/:id`**（注意复数 `lessons`，写成 `/lesson/` 会被 SPA 重定向回列表页）。
- **幂等灌数与登录**：请求须带 `Origin` 头（过 `requireSameOrigin`）；先 `POST /reader/api/auth/login`，失败再 `POST /reader/api/auth/register-first-admin`；刚导入课程的词汇列表从 `GET /reader/api/lessons/:id` 的 `tokens` 提取（此时 `/words/:lang` 尚无记录）。
- **实机范本**：参考 `design-demos/F-seed-companion-live-gifs/scripts/seed-aha.mjs` 与 `record-all-live.mjs`；录制完成后务必停止临时服务进程。

## 2. 依赖与运行环境

核心引擎位于 [demo-recorder.mjs](./scripts/demo-recorder.mjs)，按顺序自动探测：
- 依赖模块：`DEMO_NODE_MODULES` → `/tmp/demo/node_modules`（WSL 现成含 `puppeteer`/`gifenc`/`pngjs`）→ 当前目录 `node_modules`。
- 浏览器：`CHROME_PATH` → WSL `/tmp/demo/chrome-headless-shell-linux64/chrome-headless-shell` → Linux/Windows 本机 Chrome/Edge → Puppeteer 内置浏览器。

在 Windows 宿主上通过 WSL 一键运行（已实测）：
```bash
wsl -e bash -lc "cd /mnt/e/Langrock && node .agents/skills/demo-gif-recorder/examples/record-aha-moment.mjs"
```

## 3. 编写新场景脚本（25 行模板）

参考练手脚本 [record-aha-moment.mjs](./examples/record-aha-moment.mjs)：

```js
import { launchDemo, DemoRecorder, clickCenter, fileUrl, sleep } from '../scripts/demo-recorder.mjs';

const { browser, page, baseUrl } = await launchDemo({
  viewport: 'ipad',            // 'ipad'(768x1024) | 'web'(1280x800) | 'mobile'(390x844)
  cookieJar: process.env.COOKIE_JAR || null, // Live App 需登录态时传入
  showCursor: true,            // 自动注入紫色虚拟光标 + 点击波纹
});
const rec = new DemoRecorder(page, { fps: 12, maxFrames: 140 });

try {
  await page.goto(`${baseUrl}/ipad/`, { waitUntil: 'networkidle2' }); // 或 fileUrl(localHtml)
  await sleep(300);
  rec.start();

  await clickCenter(page, '#target-btn');           // 支持 { holdMs: 700 } 长按
  await sleep(600);
  rec.markPreview();                                // 标记当前高光帧为 -预览.png
  await sleep(1000);

  await rec.save('/path/to/demo.gif', { delay: 85, maxColors: 128 });
} finally {
  await browser.close();
}
```

## 4. 按需 Debug 模式（`DEBUG=1`）

默认运行**不产生任何额外中间产物**（仓库只留 `.gif` 和 `-预览.png`）。仅在需要让 Agent 排查交互/动效/接口 Bug 时加 `DEBUG=1`：

```bash
wsl -e bash -lc "cd /mnt/e/Langrock && DEBUG=1 node .agents/skills/demo-gif-recorder/examples/record-aha-moment.mjs"
```

开启后自动在已 gitignore 的 `tmp/demo-debug/`（可用 `DEBUG_DIR` 覆盖，不污染仓库）产出三件套：
- `<name>-timecode.gif`：烧录版 GIF（每帧右上角常驻 `F帧号 · 秒数`，直接播放报帧号）；
- `<name>-filmstrip.png`：全帧带帧号胶片串（一次 `read_file` 看全流程状态变化）；
- `<name>-debug.json`：按毫秒对齐的点击坐标、`mark()` 帧号、`pageerror`/`console.error` 与 `HTTP >= 400` 失败请求。

## 5. 录制后必做质检

1. 用 `read_file` 亲眼查看自动生成的 `*-预览.png`（确认无缺字豆腐块、无元素遮挡、近场反馈与虚拟光标位置正确）。
2. 检查体积与帧数：单支 GIF 控制在 **`1–2.5MB`**（`maxColors: 128`、`fps: 10–12`）。
3. 按 [ooui-checklist.md](./references/ooui-checklist.md) 核对动效时长与 OOUI 规范。

## 5b. 实战避坑记录（练手 Aha Moment 实测总结）

- **串行抓帧替代 `setInterval`**：`DemoRecorder` 用串行 `while` 截屏，避免慢帧并发导致画面倒退或乱序。
- **零豆腐块**：无头 Linux 环境常缺彩色 Emoji 字体，关键徽章/toast 图标一律用内联 SVG（12–16px），不要依赖裸 Unicode Emoji。
- **高光预览帧显式打点**：在动效最完整的一刻调用 `rec.markPreview()`，避免默认抽帧落在过渡黑屏或收尾空帧。
- **帧率分档与光标自动淡出**：长流程录屏用 `fps: 10–12` 控体积（`1–2.5MB`）；短时精细动效（如 `200ms` 上浮标签）用 `fps: 20, delay: 50` 保持顺滑。虚拟光标在 `mouseup` 后 `420ms` 自动淡出，避免高光帧抢镜。
- **按需求分层录制**：纯后端需求（迁移/状态机/指标）走 Vitest，不录 GIF；前端可见需求按状态递进合并为 4–6 支实机 GIF，首遍开 `DEBUG=1` 一次打包给另一 Agent 做视觉与交互体检（能直接暴露「短文无滚动条不触发 scroll」这类单测盲区）。

## 6. GIF 缺陷定位与报缺陷协议（scripts/gif-inspect.mjs）

看 GIF 发现问题时**不要猜帧号**。检查器把「感觉不对」变成「第几帧的哪个区域」：

```bash
cd .agents/skills/demo-gif-recorder/scripts

# ① 胶片串（报缺陷主工具）：全帧平铺 + 烧录帧号/累计时间，一张图看完整支 GIF
node gif-inspect.mjs filmstrip <gif> [--cols 11] [--scale 0.2]   # → <gif>-胶片串.png

# ② 变化检测：把「大概气泡弹出那一刻」换算成帧号区间
node gif-inspect.mjs diff <gif> [--threshold 0.004]              # → 动效区间 F011–F039（1.1s–3.9s）

# ③ 烧录版：每帧右上角叠加 F帧号 · 秒数，直接播放也能报帧号
node gif-inspect.mjs timecode <gif> [--out debug.gif]
```

**报缺陷三要素**（人 → agent 的最小可定位信息）：

| 要素 | 示例 |
|---|---|
| 哪支 GIF + 帧号/时间 | `01-结案带走特写.gif` 第 47 帧（约 4.7s） |
| 画面区域 | 抽屉下半部 / 词元右上方 / 屏幕底部 toast |
| 期望 vs 实际 | 期望：活学卡与主按钮间距 16px；实际：浮层压住主按钮 |

**agent 侧还原现场**（一条命令）：omggif 解出指定帧 → pngjs 转 PNG → `read_file` 查看。
注意 `read_file` 直接读 `.gif` **只能看到第一帧**，任意帧必须解码后读。

