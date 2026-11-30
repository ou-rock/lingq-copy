# 沉浸语 Immerso · Rosetta Stone 复刻

复刻 Rosetta Stone **Dynamic Immersion（动态沉浸）** 教学法的语言学习软件。首发 **日语、德语** 两门课程（面向中文使用者），全程**不出现母语翻译**：通过图像、声音建立词汇与意义的直接关联；所有句子都只由**先前学过的词汇**组合而成，循序渐进。

语音是核心亮点：发音合成与跟读识别由 **StepFun 阶跃星辰语音模型**（StepAudio 3 TTS / ASR）驱动，不支持的能力自动、诚实地降级到浏览器语音。

---

## 快速开始

```bash
npm install     # 安装 jsdom（纯前端模块，运行期不再需要 express）
npm test        # 79 项纯前端测试（组件 / 播放器走查 / PWA / 视频学习闭环）

# course 服务端已并入 reader 后端（apps/lingq/backend/src/course），本模块不再独立起服务。
# 跑整个产品请从仓库根执行：npm run setup && npm run build && npm start
```

### 配置 StepFun 语音（推荐）

**方式一：设置页填写（推荐）** —— 启动后打开 `http://localhost:4310/course/#/settings`，在「阶跃星辰 StepFun API」卡片粘贴 Key → 保存 → 测试连接。Key 只保存在服务器 `var/course/stepfun.json`（权限 600），界面仅显示掩码（`sk-****7890`），可用「高级」区覆写 TTS/ASR 模型与音色。

**方式二：环境变量**（优先级更高，适合部署）

```bash
# Linux / macOS
export STEPFUN_API_KEY=sk-xxxxx
npm start

# Windows PowerShell
$env:STEPFUN_API_KEY="sk-xxxxx"; npm start
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `STEPFUN_API_KEY` | 空 | 阶跃星辰开放平台 API Key（platform.stepfun.com） |
| `TTS_CACHE_DIR` | `var/course/tts-cache` | TTS 音频磁盘缓存目录（测试可指向临时目录） |
| `STEPFUN_TTS_MODEL` | `stepaudio-3-tts` | TTS 模型 |
| `STEPFUN_TTS_VOICE` | `linjiajiejie` | 官方音色 ID |
| `STEPFUN_ASR_MODEL` | `stepaudio-2.5-asr` | ASR 模型 |
| `TRANSCRIPT_API_KEY` | 空 | TranscriptAPI Key（真实语料库 / 视频学习闭环，transcriptapi.com） |
| `IMMERSO_DATA_DIR` | `<repo>/var/course` | 运行期状态目录整体覆写（测试/隔离部署用）；不设则按仓库根解析 |
| `PROGRESS_STORE_PATH` | `var/course/progress.json` | 学习进度文件（细粒度覆写） |
| `STEPFUN_CONFIG_PATH` | `var/course/stepfun.json` | Key 与模型覆写配置文件（细粒度覆写） |
| `LIBRARY_CACHE_DIR` | `var/course/library-cache` | 字幕搜索/字幕结果磁盘缓存（细粒度覆写） |

未配置 Key 时应用完整可用（自动使用浏览器语音），设置页会如实显示各引擎状态。

> **网络要求**：服务器进程需要出站访问 `api.stepfun.com`（StepFun 语音）与 `transcriptapi.com`（语料库，TLS 443）。若语料库测试连接提示「网络层失败」，说明运行环境屏蔽了该域名（部分云/沙箱/代理环境如此）——在能访问该网站的电脑上 `npm start` 即可，Key 已保存无需重填。

---

## 教学法实现（对应 Rosetta Stone 核心体验）

1. **看图听音（intro）**：大图 + 目标语言文本 + 罗马音/音标，自动播放发音。
2. **图片四选一（choice）**：听音或看词，从四张图中选出对应项；答错抖动反馈，答对绿色确认。
3. **开口跟读（speak）**：麦克风录音 → 语音识别 → 与示范文本做编辑距离相似度评分（0-100）+ verdict 反馈。
4. **句子排序（build）**：把词块排成听到的句子——所有词块均为此前学过的词。
5. **图片-词条配对（match）**：双向连线游戏。
6. **听写（dictation）**：听音把整个句子打出来，判分容忍大小写/标点/空格，日语答案同时接受假名读音写法。
7. **完形填空（cloze）**：句子中挖空目标词，听完整句子补全。
8. **场景组合句**：多个 emoji 构成场景（如 `🙋📕` = "我有本书"），训练词汇组合能力。
9. **间隔复习（SRS）**：Leitner 五盒（0/1/3/7/21 天），闪卡先猜后验。
10. **生词簿 / 沉浸故事**：课程内一键收藏；故事只复用已学词汇，逐句点读。
11. **高频词汇库（主题音频闪卡）**：`#/vocab` 按知识域（自然/身体/家居/衣物/动物/城市/时间/形容/动作）浏览 A1 高频词，闪卡先猜后验、点读发音，一键加入生词簿或到期复习队列（`content/vocab-bank.json`，每语种 86 词）。
12. **情景对话（Role Play）**：听「母语者」说一句已教内容，从已教短语中选出应答并开口跟读——选对 + 跟读达标都会推进该短语的 SRS 盒位（`#/roleplay`）。

**严格递进由测试保障**：`tests/curriculum.test.js` 会校验每个活动页（含听写/完形填空）只用已教授内容——新词必须先进 intro 页再被使用，排序题/听写/挖空答案必须是已教短语或全部由已教单词组成，故事同样不得超纲。`tests/player.test.js` 会把每门课的每个题型完整走一遍并校验满分结算。

**当前内容规模**：每门课程 4 单元 / 17 课 / 约 240 个活动页 / 8 篇故事（约 120 个课程词条）+ 词汇库 86 词/语种（合计约 200 词/语种，达到设计文档 MVP「首批 200–500 词」目标）；A1→A2：问候→自我→数字→物品→颜色→动作→食物→饮品→地点→人与家庭→城中场所→形容词→时间→天气→爱好→出行→计划，含「〜ましょう / möchte / am Wochenende」等 A2 语气表达），覆盖七种题型；单元内容由 `scripts/add-unit2.py` ~ `add-unit4.py` 生成，递进规则由测试强制。到期复习队列优先返回已在学的词条，词库变大也不会把到期复习挤掉。
### 三档难度梯度（设计文档 2.2）

设置页选择难度，同一份课程内容按难度切换：

| 难度 | 语速 | 辅助标识 | 说明 |
| --- | --- | --- | --- |
| 简单 easy | 0.75× | 开 | 慢速音频 + 振假名/名词性别色标 + 选择题配对 |
| 中等 medium | 1.0× | 关 | 常速音频 + 隐藏辅助标识 + 听写/完形填空 |
| 困难 hard | 1.2× | 关 | 快读音频 + 无图无提示 + 自由跟读 |

播放器每个音频页都带 `0.75× / 1.0× / 1.2×` 倍速切换条；日语振假名以 `<ruby>` 渲染，德语名词以 der/die/das 色彩徽标标注（`shared/difficulty.js` 为前后端共用的唯一数据源）。

---

## 视频学习闭环：YouTube「预习 → 回看」（设计文档 2.4）

入口：语料库 → 任意视频 →「🧭 开始预习→回看学习」（`#/library/learn/:videoId/:lang`）。

1. **理解度缺口计算**：免费预检字幕语种 → 提取带时间戳字幕 → 断句清洗（合并碎片字幕）→ 与用户已掌握词库（已完成课程 + 生词簿 + SRS 进盒词）做差集 → 按片内频次选出 15–30 个关键生词，展示「当前预估理解度 40% → 攻克 22 个词后预计 88%」。每个生词带原视频切片定位。
2. **四步预习微课**：
   - ① **图音初识**：复用课程概念图 + 0.75×/1.0× 双速发音，标记认识/不认识；
   - ② **原视频切片听辨（Video Cloze）**：YouTube IFrame 按 `start~end` 精准播放该词出现的 3–5 秒原声，字幕挖空，输入听到的词；
   - ③ **原声影子跟读（Shadowing）**：跟读原声片段，走 StepFun ASR → 浏览器识别 → 录音自评的降级链（不伪造分数）；
   - ④ **快速复测**：四选一复测，≥80% 过关解锁二刷。
3. **二刷原视频验收（Magic Moment）**：完整观看原片，支持 **无字幕盲听 / 外语字幕（点击句子跳转对应时刻）/ 点击查词（逐词点读）** 三档模式。
4. **长期沉淀**：完成二刷后，攻克的新词自动写入 SRS 长期记忆库（review 条目带 `source: 'video'`），进入到期复习队列，形成飞轮。

所有网络调用经 `apps/lingq/backend/src/course/transcriptapi.ts`（Bearer 鉴权、搜索结果缓存 1 小时、字幕长期磁盘缓存），语种可用性先经免费的 `/youtube/info` 预检，无目标语种字幕不过度消耗额度；失败错误如实透传到前端。

---

## 语音架构（Provider 化，能力边界如实呈现）

```
浏览器 ──POST /api/tts──▶ StepFun stepaudio-3-tts（支持 中/英/日，磁盘缓存）
         ◀── audio/mpeg ──┘  不支持时 501 → 降级浏览器 SpeechSynthesis（de-DE 等）

浏览器 ──POST /api/asr──▶ StepFun stepaudio-2.5-asr（仅 中/英）
         ◀── {text} ──────┘  不支持时 501 → 浏览器 SpeechRecognition → 仍不支持则录音回放自评（不伪造分数）
```

- 跟读评分 = 识别文本与示范文本的 Levenshtein 相似度（`public/js/speech.js`）。
- **VAD 自动判停**：跟读录音时用 Web Audio API 实时能量检测人声，说完停顿约 1.2 秒自动停止录音并评分，同时显示音量条；不支持 VAD 的环境保留手动停止（`public/js/vad.js`，零外部依赖，替代设计文档建议的 Silero VAD WASM）。
- **纠音反馈**：评分后按编辑距离回溯做字符级对齐，漏读（红色删除线）/ 错读（金色，悬停显示实际读成的音）/ 多读（灰色波浪线）分级高亮，并给出「漏读 X 音 · 错读 Y 音」摘要；课程跟读页与视频影子跟读共用同一实现。
- TTS 音频按 `模型|语言|语速|音色|文本` 哈希缓存到 `var/course/tts-cache/`，重复播放零成本。
- 设置页实时展示：StepFun 是否连接、TTS/ASR 语言覆盖、浏览器识别可用性。

**分语种音色（音色复刻接入）**：设置页「🔊 发音」可按日语/德语分别填写 StepFun 音色 ID——在阶跃星辰平台用约 3 秒参考音频复刻出音色后，把音色 ID 填进去，课程、复习、故事、视频跟读都会按语种自动选用（留空则用服务端默认音色）；每行带「试听」可立即验证。

---

## 目录结构

```
rosetta-clone/               # 纯前端模块：服务端已并入 apps/lingq/backend/src/course/
├── content/                # 只读内容资源（与代码分离，随版本发布）
│   ├── courses.json        # 课程内容（日/德，唯一数据源，前后端共用）
│   ├── dialogues.json      # 情景对话脚本（只用已教授内容，测试强制校验）
│   └── vocab-bank.json     # 高频词汇库（每语种 86 个 A1 词条 + 领域标签）
├── shared/                 # 前后端共用的代码模块
│   └── difficulty.js       # 三档难度梯度（语速 + 辅助标识预设）
├── public/                 # 零构建 vanilla JS SPA（PWA）
│   ├── index.html          # 应用外壳（manifest / 图标 / SW 注册）
│   ├── manifest.webmanifest
│   ├── sw.js               # Service Worker：离线外壳 + TTS 音频缓存
│   ├── icons/              # 应用图标（192/512/maskable/apple-touch-icon）
│   ├── js/app.js           # 哈希路由 + 离线提示
│   ├── js/audio-pack.js    # 音频离线包下载（Audio Companion）
│   ├── js/views/           # dashboard / course / lesson / review / phrasebook / stories / library / video / roleplay / settings
│   ├── js/speech.js        # TTS/ASR/评分（Provider 降级链）+ 听写判分
│   ├── js/vad.js           # 端侧人声检测（Web Audio 能量 VAD，自动判停）
│   ├── js/views/vocab.js   # 词汇库：领域筛选 + 闪卡 + 一键入复习
│   └── css/style.css       # 深夜沉浸书房设计系统
└── ../var/course/          # 运行期状态在仓库根 var/course/（.gitignore 忽略，不随版本发布）
    ├── progress.json       # 学习进度（含 .bak / .tmp 中间态）
    ├── stepfun.json        # StepFun / TranscriptAPI Key（权限 600）
    ├── tts-cache/          # TTS 音频磁盘缓存
    └── library-cache/      # 字幕搜索结果缓存
```
├── scripts/
│   ├── augment-courses.py  # 课程数据扩充脚本（振假名/性别/听写/完形填空，幂等）
│   ├── add-unit2.py        # 第二单元课程内容脚本（动作/食物/饮品/地点，幂等）
│   ├── add-unit3.py        # 第三单元课程内容脚本（人与街/形容词/时间，幂等）
│   ├── add-unit4.py        # 第四单元课程内容脚本（天气/爱好/出行/计划，A1→A2，幂等）
│   ├── build-vocab-bank.py # 高频词汇库生成脚本（对齐设计文档概念/词条模型）
│   └── make-icons.py       # PWA 图标生成（纯 Python PNG 编码，无第三方依赖）
└── tests/                  # node --test，138 项（含 views-smoke 全视图冒烟 / sync 数据安全）
```

前端为**零构建 ES Modules SPA**（无打包步骤），`/data/courses.json` 作为离线回退数据源，可整体静态部署。

---

## 多设备同步（无账户体系的轻量方案）

设计文档把账户体系列为后续阶段；当前用**导出/导入**实现同等效果：

- 设置页「🔄 多设备同步」→ **导出进度**（`GET /api/progress/export`，带元数据与摘要）→ 在另一台设备**导入进度**。
- 导入前先预览（课程记录 / 复习词条 / 生词簿 / XP），再选策略：
  - **合并导入**：课程取更高分、复习取更先进盒位、生词簿取并集、视频会话按 (videoId, courseId) 合并完成状态、XP/连续天数取最大值（不叠加造虚数）；
  - **整体替换**：以文件为准（文件未包含的字段保留本机值，避免手工裁剪的文件把进度清空）。
- 学习偏好（难度/辅助标识/语速）随文件同步；仅「本机发音音色」保留本地（换设备后音色 ID 可能不存在）。
- 合并逻辑是 `apps/lingq/backend/src/course/lib/merge.ts` 里的纯函数，规则全部有测试覆盖。

---

## PWA 离线支持（ADR-3 · Web 优先 PWA）

- **应用外壳缓存**：`public/sw.js` 预缓存全部 JS 模块、样式、课程数据与图标；断网时打开应用仍可完整学习已下载的课程（导航请求回退到外壳）。
- **音频离线缓存（Audio Companion 轻量版）**：`/api/tts` 的响应（GET 与 POST）按内容哈希写入独立音频缓存——跟读播放过的发音无需再次联网；设置页「📥 音频离线包」可一键把整门课程的发音预合成入缓存（网络中断时重试可续传，501 = 该语言走浏览器语音，不计失败）。
- **可安装**：`manifest.webmanifest`（standalone、192/512/maskable 图标、快捷入口：继续学习 / 复习 / 语料库）；iOS 提供 apple-touch-icon 与 apple-mobile-web-app 元信息。
- **如实提示**：断网时底部显示「✈ 离线模式 · 已缓存的课程与发音可用」，恢复联网自动消失；联网恢复前进度写入会静默失败（不伪造成功）。
- **防漂移测试**：`tests/pwa.test.js` 校验 manifest 字段、图标 PNG 合法性、外壳清单与磁盘文件一一对应（新增前端模块若忘记入清单会直接失败）、服务端逐项 200。

---
## API 一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/courses` · `/api/courses/:id` · `/api/courses/:id/vocab` | 课程与词汇 |
| GET | `/api/progress` | 全量进度（含 videoSessions） |
| POST | `/api/progress/lesson` | 提交课程成绩（保留最高分， streak/XP） |
| POST | `/api/progress/phrase` | 生词簿增删 |
| POST | `/api/progress/review` | SRS 评分（推进 Leitner 盒） |
| POST | `/api/progress/settings` | 每日目标 / 难度 / 语速 / 音色 |
| GET | `/api/review/due?courseId=` | 到期复习队列（含视频攻克的新词） |
| GET | `/api/speech/status` | StepFun 语音能力矩阵 |
| POST | `/api/tts` · `/api/asr` | 语音合成 / 识别（不支持时 501 + fallback 提示） |
| GET/POST | `/api/speech/config` | 读取/保存 API Key 与模型覆写（Key 只回掩码） |
| POST | `/api/speech/test` | 连接测试（实际合成一句样本音频） |
| GET | `/api/library/search` | YouTube 视频搜索（缓存 1 小时） |
| GET | `/api/library/transcript` | 带时间戳字幕提取（长期缓存） |
| GET | `/api/library/info` | 免费元数据预检（可用字幕语种） |
| GET | `/api/library/plan?video=&courseId=` | 理解度缺口分析 + 关键生词切片 + 会话状态 |
| GET | `/api/library/channel?input=@handle` | 频道解析（**免费** resolve）|
| GET | `/api/library/channel/latest?channel=&limit=` | 频道最新视频（**免费** latest，30 分钟缓存）|
| POST | `/api/progress/video-session` | 记录视频会话；完成二刷则攻克词写入 SRS |
| GET | `/api/export.jsonl` | 课程资产导出为 JSONL（text_items 字段规范） |
| GET | `/api/progress/export` | 进度快照导出（带元数据与摘要，供其它设备导入） |
| POST | `/api/progress/import` | 进度导入（先校验；merge 合并 / replace 替换；学习偏好同步、音色偏好保留本机） |

---

## 打磨与质量（体验细节）

- **键盘可达性**：全局 `:focus-visible` 焦点环（触屏设备自动隐藏）、故事行 `role=button` + Enter/Space、课程地图用锚点（支持中键新标签页）、播放器 Esc 退出、翻页后焦点交还主操作按钮。
- **如实反馈**：播放器顶栏实时显示当前发音引擎（StepFun / 浏览器语音）；两条发音链路都不可用时明确提示而非静默失败；发音播放带 8 秒兜底，不会因事件不丢失停。
- **路由清理**：切换页面自动停止正在播放的语音，并刷新到期复习数与连续天数（复习完成后导航徽标立即更新）。
- **数据安全**：进度每次原子写入前先留 `.bak`；主文件丢失时自动从备份恢复（`recoverFromBackup`），杜绝单点文件故障导致进度全丢。
- **统一加载态**：`loadingBox()`（转圈 + 文案 + `role=status`）替代各处手写的「⏳」；生词簿移除最后一条后回到空态；词汇库闪卡背面展示知识域标签；复习结算展示本轮经验值。
- **窄屏适配**：播放器顶栏/底栏压缩、超窄屏 tabbar 图标化、离线提示抬到底部导航之上。
- **全视图冒烟测试**：`tests/views-smoke.test.js` 在 jsdom 中真实渲染每个视图，断言无运行时错误、空态/错误态可用，并守住上述打磨项。

---

## 与设计文档的对应关系

设计文档：`docs/design/`（从 `类 Rosetta Stone Sapphire 语言学习软件设计文档 (v0.1).zip` 解出）。

| 设计文档 | 落地情况 |
| --- | --- |
| 双引擎解耦（生产 + 排列组合） | 课程 JSON / 视频语料 = 生产侧；播放器题型与难度梯度 = 编排侧，二者经 `shared/` 与 API 解耦 |
| 三档难度（2.2） | `shared/difficulty.js` + 设置页 + 播放器倍速/辅助标识 |
| 六种练习形式（2.1） | flashcards(SRS) / image_match(choice) / writing(dictation+cloze) / speaking(speak+shadowing) / roleplay(情景对话) / video context player |
| 客户端语音采集（3.1 SpeechCapturePanel） | Web Audio API 能量 VAD：说话开始/停顿自动判停 + 实时音量条；不可用时如实保留手动停止 |
| 实时发音评估（TruAccent） | 跟读评分 + 字符级纠音（漏读/错读/多读高亮 + 摘要）；ASR 只回文本，故对齐到「音」而非完整音素（如实说明的轻量版） |
| YouTube 预习→回看闭环（2.4） | `apps/lingq/backend/src/course/library/analyze.ts` + `public/js/views/video.js` + `/api/library/plan` |
| TranscriptAPI 四步采集（2.4） | 发现（search）→ 免费预检（info）→ 时间戳字幕（transcript）→ 断句清洗与词库反哺（cleanSentences/tokenize） |
| 语种特有适配（1.3） | 日语振假名开关 + 读音等价判分；德语名词性别色标 |
| 三层存储 + JSONL 交换层（4.2） | JSON 文件存储（当前规模） + `GET /api/export.jsonl` |
| 语音可插拔路由（3.3） | StepFun 优先，不支持的语言/能力如实降级并展示当前引擎 |

**与设计文档的如实偏差**（当前实现刻意选择的更轻方案）：

- **存储**：用 JSON 文件（`var/course/`）替代 PostgreSQL + Prisma + Cloudflare R2；课程语料以 `content/courses.json` 为唯一数据源，媒体全部使用 emoji 场景图与 YouTube 官方 IFrame，零存储/带宽成本。数据量增长后可平滑迁移（JSONL 即交换层）。
- **前端**：零构建 vanilla JS SPA 替代 Next.js + React + Tailwind（同样支持响应式与 PWA 化，无构建步骤）。
- **SRS**：Leitner 五盒替代 `ts-fsrs`（FSRS v6 需 Node ≥ 24；当前运行时 Node 22）。调度数据结构已按「盒位 + 到期时间」建模，可平滑替换为 FSRS。
- **分词**：SudachiPy / spaCy 用同口径的确定性轻量规则替代（`apps/lingq/backend/src/course/library/analyze.ts`），保证已掌握词与视频字幕匹配一致。
- **德语 TTS**：MVP 阶段按 ADR-7 使用浏览器 Web Speech（`lang=de-DE`）零成本占位，StepFun 德语不支持时接口如实返回 501。

---

## 已验证

- `npm test`：138/138 完成（课程递进完整性、全部题型播放器走查、API 集成、SRS、前端组件、jsdom 语音降级、语料分析、视频学习闭环、JSONL 导出、PWA 清单/外壳一致性/SW 缓存行为、VAD 判停逻辑、多设备进度合并与导入往返、分语种音色透传、词汇库数据与闪卡交互、全视图冒烟、键盘可达性、数据安全（.bak 恢复 + 挂载抖动重试）、频道追踪）。
- 手工验证路径：首页 → 课程地图（4 单元）→ 播放器七种题型 → 结算 → 复习 → 生词簿 → 故事 → 词汇库闪卡 → 情景对话 → 设置（难度切换 / 音频离线包 / JSONL 导出 / 多设备同步 / 分语种音色）→ 语料库 → 视频学习闭环四步 + 二刷三档模式。
- 浏览器视觉验证（可选）：需安装 browser-act CLI 或 playwright 插件后截图确认。

## 路线图

- [x] 三档难度梯度 + 听写/完形填空（目标语言输入）
- [x] YouTube 真实语料与「预习 → 回看」学习闭环
- [x] JSONL 数据交换层
- [x] 情景对话（Role Play）
- [x] 扩充单元（每课程 4 单元 / 17 课，覆盖 A1→A2 语气表达）
- [x] 接入 StepFun 音色复刻：分语种音色 ID 配置 + 试听（课程/复习/故事/视频跟读全链路生效）
- [x] 高频词汇库（主题音频闪卡，86 词/语种 + 9 个知识域，可入 SRS）
- [x] 多设备同步（导出/导入 + 智能合并；完整账户体系仍待后续）
- [x] PWA 离线 + Audio Companion（音频离线包下载）
