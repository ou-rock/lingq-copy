# 第一轮全面扫描报告（只记录 · 不修复）

- 扫描时间：2026-11-19（Round 1）
- 基准文档：《类 Rosetta Stone Sapphire 语言学习软件设计文档 v1.2》（Downloads zip，与 docs/design/ 一致）
- 扫描范围：server/（10 模块）+ public/js/（18 模块）+ shared/（4 数据文件）+ tests/（17 套件，共 20,094 行）
- 测试基线：**119 项，111 通过，8 失败**（失败均为 jsdom 测试环境噪音，见 BUG-01）
- 运行冒烟：8 个核心端点全部 200；课程 477 个活动页；词汇库 ja/de 各 86 词 × 9 领域；对话脚本各 4 段

---

## 一、功能实现情况（对照设计文档）

图例：✅ 已实现并可用 · 🟡 部分实现/等价替代 · ❌ 未实现

### 1. 双引擎架构（文档 §2）

| # | 设计文档功能 | 状态 | 实现方式与证据 |
|---|---|---|---|
| F-01 | 语言材料生产模块·文本结构化标注 | ✅ | courses.json（CEFR 递进）+ vocab-bank.json（cefr_level=A1、kana 振假名、gender 名词性别） |
| F-02 | 语音多维变体（0.75×/1.0×/1.2× 语速） | ✅ | difficulty.js 三档 + 设置页语速 + TTS `speed` 参数贯通 |
| F-03 | 语音多维变体（语调 tone/多音色） | ❌ | TTS 仅 speed；无 tone/voice_id 变体维度（设置页仅单音色） |
| F-04 | 图片资产三级可视觉化分层（visual_tier） | 🟡 | scene 用 emoji 组合场景替代图片资产；无 visual_tier 1/2/3 分层 |
| F-05 | 内容哈希去重（TTS 不重复调用） | ✅ | server TTS 磁盘缓存 sha1(model\|lang\|speed\|text)；前端 audioCache |
| F-06 | 资产质检状态机（draft→reviewing→approved→archived） | ❌ | 无状态机；数据文件即终态 |
| F-07 | YouTube 采集·发现检索（search） | ✅ | /api/library/search + 字幕语种富化 + 过滤/排序 |
| F-08 | YouTube 采集·播放列表/频道追踪（playlist/videos、channel/latest） | ❌ | 未实现（规范确认 channel/latest 免费、playlist 1 credit） |
| F-09 | YouTube 采集·免费字幕预检（info，优先人工字幕） | ✅ | /api/library/info + plan 的 captionWarning（asr 告警） |
| F-10 | 带时间戳字幕提取（language 指定） | ✅ | /api/library/transcript?language=ja/de + send_metadata |
| F-11 | LLM 断句清洗与词库反哺 | 🟡 | cleanSentences 规则合并（<1.5s 无标点碎片）；SudachiPy/spaCy 用自研确定性规则替代；反哺 SRS ✅ |

### 2. 排列组合模块·练习形式（文档 §2.1）

| # | 功能 | 状态 | 证据 |
|---|---|---|---|
| F-12 | 主题闪卡（Flashcards + SRS） | ✅ | views/vocab.js 闪卡（翻面/领域筛选/振假名检索）+ review.js SRS 队列 |
| F-13 | 四宫格图音配对（Immersion Matching） | ✅ | lesson.js choice 题型（106 个活动页） |
| F-14 | 听音拼写/写作（Writing/Dictation） | ✅ | lesson.js renderDictation（34 页）+ renderCloze 完形填空（32 页） |
| F-15 | 跟读发音评测（Speaking） | ✅ | lesson.js speak（34 页）：录音→识别→评分→字级纠音 diffText |
| F-16 | 情景对话（Role Play） | ✅ | views/roleplay.js + dialogues.json（ja/de 各 4 段，选应答→跟读） |
| F-17 | 视频语境玩法（IFrame 切片/Cloze/Shadowing） | ✅ | views/video.js 四步微课 + 二刷三档模式 |
| F-18 | 难度梯度三档（easy/medium/hard） | ✅ | difficulty.js（0.75×/1.0×/1.2× + hints 开关）贯通设置页与播放器 |

### 3. 核心产品闭环：预习→回看（文档 §2.4）

| # | 功能 | 状态 | 证据 |
|---|---|---|---|
| F-19 | 导入与切片 | ✅ | library 搜索→视频页→四步微课 |
| F-20 | 理解度缺口计算（15–30 关键生词+切片定位+可视化预期） | ✅ | library/analyze.js analyzeVideo：coverageBefore/After、keyWords≤30 带 clips 定位；实测 1%→48% |
| F-21 | 四步预习微课（图音初识→切片听辨→影子跟读→快速复测） | ✅ | views/video.js 全流程（jsdom 走查测试通过） |
| F-22 | 二刷原视频三档模式（无字幕/外语字幕/点击查词） | ✅ | video.js mode-bar 三档 + token-btn 点词 |
| F-23 | 攻克词写入长期记忆库（飞轮） | ✅ | /api/progress/video-session（二刷完成才写 SRS，source:'video' 优先进队列） |

### 4. 上层消费层（文档 §3，Phase 2 规划）

| # | 功能 | 状态 | 证据 |
|---|---|---|---|
| F-24 | 沉浸式学习路径（Learning Path） | ✅ | 课程地图 + 单元/课程进度 + 首页继续学习 |
| F-25 | 实时发音评估引擎（TruAccent） | 🟡 | 编辑距离+字级 diff 评分；无音素级对齐/音调（Pitch Accent）评测 |
| F-26 | AI 定制学习工坊（Sapphire Studio） | ❌ | 无 LLM 内容生成 |
| F-27 | 场景对话任务（Chat Missions） | 🟡 | roleplay 文本对话已实现；语音版实时对话（StepAudio Realtime）未接 |
| F-28 | 主题音频闪卡 | ✅ | 同 F-12 |

### 5. 技术架构（文档 §3）

| # | 功能 | 状态 | 证据 |
|---|---|---|---|
| F-29 | Web-First PWA | ✅ | sw.js 外壳缓存+TTS cache-first+离线回退；manifest；图标 |
| F-30 | 客户端五组件（LessonShell/ImmersionGrid/LingTextRenderer/AudioController/SpeechCapturePanel） | ✅ | lesson.js（关卡生命周期/进度评分）、components.js sceneNode、lesson.js furigana ruby 渲染、speech.js、vad.js+speech.js |
| F-31 | VAD 端侧人声检测 | 🟡 | vad.js 自研 RMS 能量检测（替代 Silero WASM，诚实降级注释） |
| F-32 | 课程状态机（Course→Unit→Lesson→Exercise） | ✅ | 路由+进度模型 |
| F-33 | SRS 间隔重复（文档指定 FSRS） | 🟡 | srs.js Leitner 5 盒（0/1/3/7/21 天）——算法等价、非 ts-fsrs |
| F-34 | 每日个性化复习队列 | ✅ | /api/review/due（学习期+新词优先级，视频攻克词优先） |
| F-35 | 可插拔语音路由（SpeechEvaluator/TTSProvider/RealtimeVoiceProvider） | ✅ | speech.js Provider 降级链（StepFun→浏览器→自评）；stepfun.js 能力矩阵 |
| F-36 | 混合校准流水线（ASR 字级+LLM 语气点评+JSON Schema） | 🟡 | 字级时间戳/diff ✅；StepAudio Chat/LLM 语气点评 ❌ |
| F-37 | AI 内容生成引擎（LLM Orchestrator+JSON Schema 校验） | ❌ | 无 |
| F-38 | 三层存储（PostgreSQL+JSONB+R2+JSONL 交换层） | 🟡 | JSON 文件+JSONL 导出（/api/export.jsonl）+进度导出导入；MVP 等价 |
| F-39 | 5+2 张核心表 | 🟡 | 数据模型等价（courses/vocab-bank/dialogues/progress/videoSessions/review），无 RDBMS |

### 6. 首发语种适配（文档 §1.3）

| # | 功能 | 状态 | 证据 |
|---|---|---|---|
| F-40 | 日语书写系统三档开关（纯假名/汉字+振假名/标准） | 🟡 | furigana ruby 渲染 + hints 总开关；无三档独立选择器 |
| F-41 | 日语 Pitch Accent 高低音调标注 | ❌ | vocab-bank 无 pitch_accent 字段 |
| F-42 | 日语敬体/简体区分 | 🟡 | 课程内容自然覆盖（です/ます），无显式标注 |
| F-43 | 德语名词性别色彩编码（der/die/das） | ✅ | gender-badge CSS 三色（vocab.js + lesson.js） |
| F-44 | 德语四格变位情景对比 | ❌ | 无变位教学内容 |
| F-45 | 德语发音评测侧重（ä/ö/ü、小舌音） | 🟡 | 通用评分，无专项反馈 |

### 7. 其他已交付（超出文档 MVP 但相关）

- ✅ 多设备进度同步（导出/导入 + merge 策略，tests/sync.test.js）
- ✅ 音频离线包（audio-pack.js：收集全部可发音文本逐条 TTS，tests 覆盖）
- ✅ 生词簿、 streak/每日目标/XP、首页仪表盘
- ✅ API Key 设置页（StepFun + TranscriptAPI 双 Key，掩码/测试连接）

---

## 二、Bug 清单（第一轮 · 只记录不修复）

| # | 严重度 | 位置 | 描述 | 建议修法（第二轮） |
|---|---|---|---|---|
| BUG-01 | 中（测试） | tests/views-smoke.test.js | 8 个冒烟测试失败：jsdom 未实现 HTMLMediaElement.play/pause，console.error 被断言判负 | 测试 setup 中 stub `HTMLMediaElement.prototype.play/pause` 为 no-op |
| BUG-02 | 低 | public/js/speech.js:39,65 | `audioCache` Map 条目在 blob URL revoke（60s）后不删除，Map 无限增长；revoke 后缓存命中会播放失败再回源 fetch（功能正确但浪费一次请求） | revoke 时同步 `audioCache.delete(key)` |
| BUG-03 | 低 | public/js/views/lesson.js autoSpeak | 快速连续切屏时多个 autoSpeak 并发，旧屏幕的 TTS 回调仍可能播放/覆盖新屏幕 | autoSpeak 前记录 screenIdx，回调时校验；或 speak() 串行化 |
| BUG-04 | 低 | server/data/store.js:31 | 进度内存缓存不感知外部文件修改（手动编辑 progress.json 后不生效，需重启） | load() 加 mtime 校验或提供 reload 端点 |
| BUG-05 | 低 | server/routes/api.js library/search | 每次搜索并发 12 个 info 调用，延迟 1–3s（info 免费但慢）；无超时保护，单点慢会拖累整体 | 加 AbortSignal.timeout(8s) 与并发上限（如 6） |
| BUG-06 | 信息 | server/data/srs.js | Leitner 与文档 FSRS 的偏差：无稳定性/难度维度，长期调度精度低于 ts-fsrs | 评估迁入 FSRS（或记录为 MVP 有意简化） |
| BUG-07 | 信息 | server/routes/api.js review/due | 队列上限 50 且视频攻克词优先——词量大时普通词汇可能被截断 | 前端分页/游标或提高上限 |
| BUG-08 | 低 | public/js/views/library.js | 搜索失败时若错误信息不含 "TranscriptAPI Key"（如 502），无设置页引导 | 失败态统一给出去设置页链接 |

---

## 三、第一轮结论

- **核心教学闭环完整可用**：无翻译沉浸课程（6 题型/477 页）→ 跟读评分（字级纠音）→ SRS 复习 → 生词簿 → 真实语料库 → 四步微课 → 二刷验收 → SRS 反哺，全链路实测通过。
- **与设计文档的差距集中在"生成式"与"生产管线"侧**：AI Studio、LLM 断句、多音色/语调变体、资产状态机、FSRS、Pitch Accent、播放列表/频道采集、混合校准的 LLM 点评。
- **红色项仅 BUG-01（测试环境噪音）**，无用户可见功能性 bug；产品冒烟全 200。
- 下一轮（Round 2）：修复 BUG-01～08 并重扫。
