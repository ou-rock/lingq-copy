# langRock 阅读特性功能演示 GIF（D 轮 · 2026-11-29）

> 依据 [`docs/PRD-progressive-reading-and-ai-closure.md`](../../docs/PRD-progressive-reading-and-ai-closure.md)（Track A 基线）、[`docs/READER-COMPREHENSION-DESIGN.md`](../../docs/READER-COMPREHENSION-DESIGN.md)（Track B 基线）与 [`docs/PRD-reader-and-closure-enhancements.md`](../../docs/PRD-reader-and-closure-enhancements.md)（52 项增强规范）整理。
> 全部 GIF 为**真实运行系统的实录**（统一网关 :4310 + iPad 轻阅读器 /ipad/ + Web 阅读器 /reader/），非原型 mockup；演示数据为独立演示库（日语 7 篇 / 德语 2 篇，含 Stage 1/2/3 结案快照、带走种子词与重访成长状态）。

## 索引

| # | GIF | 对应设计 | 看点 |
|---|---|---|---|
| 01 | `01-书架七档阶段筛选.gif` | Track A · 书架阶段筛选（A-15） | 依次点击 7 档胶囊（全部/待开启/已结案/Stage 1/2/3/✨可升级）；Stage 徽章、`理解 86%` 进度、日夜主题切换 |
| 02 | `02-聚焦卡点与轻气泡.gif` | Track A · 聚焦高亮 + 二层轻气泡（A-19、§3.1） | 每页仅高亮 4–8 个 Key Blockers；轻点词元弹出第一层轻气泡（读音 + 1 个核心意象 + Jisho 真释义），顶栏 `备课中…` pill |
| 03 | `03-秒懂去噪与完整词卡.gif` | Track A · `✓ 我已秒懂` 去噪 + 完整词卡（A-12） | 点 `✓ 我已秒懂` 乐观置 level=4 并去噪轨迹；**长按 480ms** 展开第二层完整词卡（多词典源 + 原句语境） |
| 04 | `04-最小集预加载三段式.gif` | Track A · 最小集预加载（A-10） | pill 三态：`⚡预加载 → 备课中… → ✓本页就绪`（自动预热当前页+静默接力下一页）；点击后 `预加载 2/3 → ✓全篇就绪` + 「全篇 3 页最小集已预热完成」 |
| 05 | `05-AI结案抽屉三路分流.gif` | Track A · AI 阶段性结案（§4.2–4.3） | 半屏抽屉：`已有效阅读 1/1 页 · 理解估计 55%`；三路分流胶囊（无摩擦放行 43 词含 3 词跨篇晋升 / 暂存 0 词 / 精选带走 2 个带原句）；3 秒体感、🌱10 秒活学卡、🧠1 题主旨微测、1-tap 确认结案 |
| 06 | `06-跨篇种子语境秒懂.gif` | Track A · 种子词渐进激活（§4.4） | 结案带走词在新文章复现（虚线+淡底标记）；驻留 ≥3000ms 无摩擦扫过并翻页 → `✨ 语境秒懂「コーヒー」，将自动晋升流畅态` |
| 07 | `07-重访成长对比条.gif` | Track A · 重访升级（A-02、§4.5） | 成长对比条：`上次结案：Stage 1·懂大意（理解 28%，卡点 10 词）→ 今天重看：仅剩 1 个卡点词（理解 86%），适合升级到 Stage 2`；点 `升级 Stage 2` 直达结案抽屉 |
| 08 | `08-词卡单问精判与概率色条.gif` | Track B · b=1 单问精判（§2.2） | 左侧词卡始终 b=1 精判：概率三色条（<45% 蓝 / ≥75% 绿）+ `Jev` 来源徽章 + effort 档位 + Jisho 真释义；顶栏后端状态灯 |
| 09 | `09-熟词清理与重点学.gif` | Track B · 批量筛查 b=4/conc=6 + (P,I) 矩阵（§2.3） | `✨ Jev 筛高把握新词` 一键批量评估；L1 且 P≥75% 自动勾选（深呼吸 98%、ドア 97%…）→ `✓ 标为已知` 原子批量改级；切 `🎯 重点学` 按 (1−P)×I 排序（満員 影响 88%…） |
| 10 | `10-状态灯与降级容错.gif` | Track B · 稳定性配套（§4、B-03/B-24） | 顶栏 `backend-status-light` 状态灯；Jev 不可用 → 来源徽章变 `估算`、60s 熔断冷却、琥珀色非阻塞横幅 `Jev 暂不可用，已用本地估算：TypeSafe 冷却中（上次调用失败）` |

## 复现方式

```bash
# 1) 演示库（不碰真实 var/）
LINGQ_DATA_DIR=/tmp/demo/data IMMERSO_DATA_DIR=/tmp/demo/course-data \
JEV_CACHE_DIR=/tmp/demo/jev-cache npm start -- --skip

# 2) mock Jev（TypeSafe System One）——确定性伪贝叶斯判定，使理解度走真实 jev 路径
TYPESAFE_BASE_URL=http://127.0.0.1:4399 TYPESAFE_API_KEY=demo-key
# /tmp/demo/mock-jev.mjs：按已掌握词库覆盖率计算 P，按文中权重计算 I

# 3) 录制（chrome-headless-shell + gifenc）
# /tmp/demo/gif1.mjs … gif10.mjs（每个场景一个脚本，768x1024 iPad 竖屏 / 1280x800 Web）
```
## 说明

- **iPad 场景（01–07）** 走 `/ipad/` 零构建 SPA，视口 768×1024；**Web 场景（08–10）** 走 `/reader/` React 应用，视口 1280×800。
- 演示中 Jev 判定来自本地 mock（真实契约：`POST /v1/systemone`，noul/choice 结构化返回），概率由「已掌握词库覆盖率 +  learner_status 纠偏」实时计算，与文档 §2.1 贝叶斯口径一致；词典释义为真实 Jisho 数据。
- GIF 10 中的降级路径为真实故障注入（停掉 mock Jev），对应文档 B-03 熔断冷却与 B-24 非阻塞降级横幅。
- 每个 GIF 附同名 `-预览.png`（代表性帧），便于快速浏览。
- `scripts/` 为可复现脚本：`seed.mjs`/`fixup.mjs`（演示数据）、`mock-jev.mjs`（Jev mock）、`recorder.mjs`（录制器）、`gif1..gif10.mjs`（场景）、`assemble.cjs`（抽预览帧）、`verify-gifs.cjs`（质检）。脚本内路径按 `/tmp/demo` 工作区编写，复现时先按上文建立该目录结构。
