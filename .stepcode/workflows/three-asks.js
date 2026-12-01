// langRock 三问：理解度概率模型 / StepFun 韵律 / 跨情境自动回忆
// 用户原话（三件事）：
//   1) 掌握程度：想用小模型判断「这个词组/片段，我能理解的概率是多少」。输入是已掌握词库+
//      熟悉程度（可能很大）× 这个词，输出概率，用于决定要不要学、花多大精力。
//   2) 韵律：通过 StepFun 生成不一样的音色/调/节奏。
//   3) 无限跨情景重复：只能做成「可以自动回忆的东西」，问有什么办法。
//
// 已知本地事实（prompt 锚点，agent 仍需自行核实）：
//   - apps/lingq/backend/src/course/stepfun.ts: synthesize(text, lang, {speed, voice, tone})
//     带 instruction 字段承载语言+语调指令，voice 支持音色复刻 ID
//   - apps/lingq/backend/src/services/llm-client.ts: 双 provider（DeepSeek/Ark），flash/pro 两档
//   - apps/lingq/backend/src/services/tts-service.ts: reader 侧 Edge TTS，VOICES 按语种固定
//   - apps/lingq/backend/src/services/review-service.ts: reader SRS（Leitner level 1-5）
//   - apps/lingq/backend/src/course/library/analyze.ts: 理解度缺口引擎（本次已重做）
//   - course 模块被 shell 以 createRequire(shell/server.mjs) 挂载，解析根在 shell/，
//     那里只有 express —— 零第三方依赖是硬约束

// 仓库根：优先读 LANGROCK_REPO，否则用当前工作目录（避免硬编码本机路径）
const REPO = process.env.LANGROCK_REPO || process.cwd();

const ASK = `
【用户的三个问题】
Q1 掌握程度：想用一个小模型判断「这个词组或片段，我能理解的概率是多少？」。
   模型的输入可能是「我已掌握的词库 + 熟悉程度（可能很大）」和「这个词」的相乘，
   得出的概率用来判断我要不要学习、该花多大精力学习。
Q2 韵律：希望通过 StepFun 生成不一样的音色 / 调 / 节奏。
Q3 无限跨情景重复：只能做成「可以自动回忆起的东西」才可行，问有什么办法。
`;

const GROUND = `
【仓库】${REPO}（langRock：reader 阅读沉浸 × course 互动课程，单一网关 :4310）
【相关文件】
  apps/lingq/backend/src/course/stepfun.ts            StepFun TTS/ASR 封装
  apps/lingq/backend/src/course/library/analyze.ts   理解度缺口引擎
  apps/lingq/backend/src/course/routes/api.ts        /api/library/plan、/progress/video-session
  apps/lingq/backend/src/course/lib/store.ts         course 进度（lessons/phrases/review/videoSessions）
  apps/lingq/backend/src/services/review-service.ts  reader SRS（Leitner）
  apps/lingq/backend/src/services/vocabulary-service.ts  reader 词库 words 表 level 1-5
  apps/lingq/backend/src/db/database.ts              SQLite（better-sqlite3）
  apps/lingq/backend/src/services/llm-client.ts      LLM 双 provider
  apps/lingq/backend/src/services/tts-service.ts     reader Edge TTS
  apps/lingq/frontend/src/course/speech/speech.ts    前端发音（SpeakerButton）
  apps/lingq/frontend/src/course/views/VideoLearnView.tsx   cloze/shadow/rewatch 三阶段
  apps/lingq/frontend/src/course/views/LibraryVideoView.tsx
【硬约束】
  - course 模块生产里由 shell 以 createRequire(shell/server.mjs) 挂载，模块解析根在 shell/，
    那里只有 express：kuromoji / better-sqlite3 都不可直接 import，必须按绝对路径 require
    apps/lingq/backend/dist/*（见 src/course/lib/reader-vocab.ts 的既有做法）
  - 单视频字幕只有 200-400 token，且可能整份 0 个句末标点、副歌逐字重复
  - StepFun 调用计费；字幕有磁盘缓存，TTS 也应有缓存
`;

const reconSchema = {
  type: 'object',
  properties: {
    area: { type: 'string', description: '本次侦察的领域' },
    facts: {
      type: 'array', items: { type: 'string' },
      description: '核实过的具体事实，每条尽量带 文件:行号 或 URL',
    },
    constraints: { type: 'array', items: { type: 'string' }, description: '硬约束与边界' },
    gaps: { type: 'array', items: { type: 'string' }, description: '缺什么、拿不到什么' },
    sources: { type: 'array', items: { type: 'string' }, description: '引用来源' },
  },
  required: ['area', 'facts', 'constraints', 'gaps'],
};

const designSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    problem: { type: 'string', description: '这个问题在本仓库里的准确表述' },
    design: { type: 'string', description: '详细设计，markdown，可含公式与伪码' },
    dataInputs: { type: 'array', items: { type: 'string' } },
    codeTouchpoints: {
      type: 'array', items: { type: 'string' },
      description: '要改的文件与位置，带 文件:行号',
    },
    costAndLatency: { type: 'string', description: '调用次数/计费/首屏延迟的量化估计' },
    risks: { type: 'array', items: { type: 'string' } },
    openQuestions: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'problem', 'design', 'codeTouchpoints', 'risks'],
};

const reviewSchema = {
  type: 'object',
  properties: {
    designTitle: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          claim: { type: 'string', description: '设计里被质疑的具体论断' },
          evidence: { type: 'string', description: '代码/数据/文献证据，带 文件:行号 或 URL' },
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          verdict: { type: 'string', enum: ['confirmed', 'plausible', 'refuted'] },
        },
        required: ['claim', 'evidence', 'severity', 'verdict'],
      },
    },
  },
  required: ['designTitle', 'findings'],
};

const criticSchema = {
  type: 'object',
  properties: {
    missing: { type: 'array', items: { type: 'string' }, description: '三问里还没被回答的部分' },
    contradictions: { type: 'array', items: { type: 'string' } },
    cheapestPath: { type: 'string', description: '如果只能做一件事，做哪件、为什么' },
    sequencing: { type: 'array', items: { type: 'string' }, description: '建议的实施顺序' },
  },
  required: ['missing', 'cheapestPath', 'sequencing'],
};

function phase(t) { log(`\n===== ${t} =====`); }

/* ---------------- Phase 1：并行取事实 ---------------- */

const reconTasks = [
  {
    label: 'recon:词库与熟悉度信号',
    prompt: `你是只读侦察兵。任务：把 ${REPO} 里「可用于判断用户对某个词/词组熟悉程度」的**全部**数据信号摸清，供后续设计一个「理解概率」小模型使用。

必须查清并逐条给出 文件:行号：
1. reader SQLite 的 words 表：有哪些列、level 1-5 的确切语义、user_id 维度、同一 text 多条记录怎么处理。
2. reader 的 review_records 表 / services/review-service.ts：Leitner 还是 FSRS？有哪些可用于「熟悉度」的字段（reps/lapses/stability/difficulty/last_review/due）？getDueCards/getFlashcardQueue 返回什么？
3. lesson_tokens 表：分词产物怎么存的（text/part_of_speech/reading），能否反查一个词在哪些课程里出现过。
4. course 侧 store.ts 的 progress：lessons(score)/phrases/review/videoSessions 各是什么粒度，videoSessions.words 存的是什么。
5. 用户「见过但未学会」和「已掌握」在数据上怎么区分？「花多大精力」这个问题在现有数据里有没有对应信号。
6. 数据规模：真实库里 words/review_records 有多少行（可以直接读 ${REPO}/var/reader/lingq.db，用 node + apps/lingq/backend/dist/db/database.js）。

${GROUND}
只读，不要改任何文件。输出严格符合 schema。`,
  },
  {
    label: 'recon:StepFun 与韵律链路',
    prompt: `你是只读侦察兵。任务：把 ${REPO} 里 StepFun 的真实能力面和「韵律」能插进去的全部位置摸清。

必须查清并逐条给出 文件:行号：
1. src/course/stepfun.ts 完整读一遍：synthesize() 的入参、HTTP body 形状（model/voice/speed/instruction）、TONE_INSTRUCTION 有哪些档、getTtsVoice/getTtsModel 配置来源、keyPresent/capabilities、错误处理、有无缓存。
2. instruction 字段：现在承载什么？能否承载「音色/调/节奏」指令？StepFun 文档里 instruction 的语义边界（如果你能联网查 stepfun 官方文档就查，查不到就明确标注为未核实）。
3. voice 参数：音色复刻 ID 怎么来？仓库里有没有复刻入口/文档？
4. 前端发音链路：apps/lingq/frontend/src/course/speech/speech.ts 的 speak()/ttsVoiceFor()、settings 里的 voiceURI/ttsVoices/tone/speechRate 怎么流转到 SpeakerButton；course 的三处播放点（LibraryVideoView 字幕点击、VideoLearnView 的 cloze/shadow/rewatch）分别怎么发音。
5. reader 侧 services/tts-service.ts 的 Edge TTS 与 course 侧 StepFun 是两条独立链路吗？有没有统一的发音抽象层？
6. 缓存：TTS 结果缓存键包含什么（text/voice/rate/provider）？如果加「调」和「节奏」维度，缓存键要怎么改才不会串音。

${GROUND}
只读，不要改任何文件。输出严格符合 schema。`,
  },
  {
    label: 'research:理解概率模型',
    prompt: `你是研究员。任务：为「用一个小模型判断用户能否理解某个词/词组，输出概率」找到**在本仓库约束下真正可实现**的方法，并给出选型建议。

调研方向（能联网就联网查证并给 URL，查不到就明确标注「未核实，来自既有知识」）：
1. 词汇覆盖率路线：Laufer & Nation 的 lexical coverage、95%/98% 覆盖率门槛、textual lexical density。这些是「词组级理解概率」的经典基线，怎么用？
2. 项目反应理论 IRT（1PL/2PL/3PL）：把「词」当 item、「用户」当 person，用历史答题估计能力 θ 和词的难度 b，P(认识) = σ(θ - b)。冷启动怎么办？数据量要多少？
3. Bayesian Knowledge Tracing / DKT / ELO 式熟练度追踪：适合什么粒度？
4. 矩阵分解 / 因子分解机：user × item 稀疏矩阵，样本量要求。
5. 更轻的：基于「已掌握词表 + 词形/词族/词缀」的确定性启发式（词族覆盖率、词干匹配、transparent derivation），以及它们与概率输出的关系。
6. 关键判断：本仓库的现实是——单用户、词库几百到几万词、每个词的信号只有 level(1-5)+复习记录+出现次数。在这个数据量下，IRT/BKT/MF 哪个是过拟合？给出「最小可行模型」的具体形式（越简单越好，要能写进 Node 服务）。
7. 「已掌握词库可能很大 × 这个词」这个「相乘」在用户直觉里对应什么数学形式？是内积？是覆盖率的乘积？还是 log-linear 特征组合？

输出严格符合 schema，facts 里给出可引用的结论与来源。`,
  },
  {
    label: 'research:StepFun TTS 能力',
    prompt: `你是研究员。任务：查清 StepFun（阶跃星辰）TTS 的**当前**能力边界，特别是「音色 / 调 / 节奏」三个维度各自能控到什么程度。

必须查（能联网就查，查不到明确标注未核实）：
1. StepFun TTS 的模型名与版本（仓库里 getTtsModel() 的默认值是什么，线上最新是什么）。
2. 音色：预置音色列表、音色复刻（voice cloning）的流程、时长要求、配额、是否支持跨语种。
3. 「调」：emotion / style / instruction 字段支持哪些取值？是枚举还是自由文本？自由文本 instruction 的实际效果边界。
4. 「节奏」：speed 的取值范围与粒度；有没有 pause / 停顿控制；有没有 SSML 支持；有没有韵律标记。
5. 计费：按字符还是按时长？音色复刻怎么计费？并发限制。
6. 延迟：首包延迟与总时长，适合不适合「点击单词即时发音」这个交互。
7. 与 Edge TTS / 浏览器 Web Speech 相比，StepFun 在「为学习变体」上的独特优势是什么。

如果仓库里已有实测痕迹（var/course/ 下的缓存、README 里的记录），一并读。

输出严格符合 schema，sources 给 URL。`,
  },
  {
    label: 'research:跨情境自动回忆',
    prompt: `你是研究员。任务：为「无限跨情景重复」找到可落地为「能自动回忆的东西」的机制。用户的约束是：只能做成可以自动回忆起的东西。

调研方向（能联网就查证给 URL，查不到标注未核实）：
1. 间隔效应与「情境可变性 / 编码可变性」（spacing effect, contextual/encoding variability）：同一个词在**不同语境**里复习，迁移效果比同一语境重复好多少？有没有可引用的效应量？
2. 检索练习（retrieval practice / testing effect）与生成效应（generation effect）：为什么「想出来」比「再看一遍」强。
3. 最小对立/变体生成：怎么程序化地给一个词生成 N 个**不同**的语境句？可用手段：模板填充、LLM 生成、从语料库检索真实例句、同义替换、难度递增。
4. 「自动回忆」的工程形态：主动推送（通知/每日任务）vs 被动嵌入（下次打开时预热）vs 情境触发（看到相关词时）。哪些适合一个本地 Web 应用 + Electron 桌面端？
5. 与已有 SRS 的关系：现有 Leitner/FSRS 调度是「同一张卡重复」，怎么改成「同一张卡的 N 个变体语境轮换」？这会不会破坏 SRS 的稳定性估计？
6. 成本：LLM 生成语境句的计费与缓存策略；能否一次性批量生成后长期复用。
7. 本仓库已有什么可复用：transcriptapi 字幕缓存、lesson_tokens、phrases 生词簿、course 的 stepfun LLM 通道。

输出严格符合 schema。`,
  },
  {
    label: 'recon:成本延迟与工程边界',
    prompt: `你是只读侦察兵。任务：量化这个仓库加新功能时的成本/延迟/工程边界，供设计阶段做可行性判断。

必须查清并给出 文件:行号 或实测数字：
1. StepFun 调用的现有用量与缓存：var/course/ 下有哪些缓存目录、体积多大、TTL 策略（读 src/course/transcriptapi.ts 与 stepfun.ts 的缓存实现）。
2. LLM 通道：src/services/llm-client.ts 的超时、重试、降级、tier 选择；course 侧怎么调 LLM（有没有现成 helper）。
3. 前端交互延迟预算：SpeakerButton 点击到出声的链路；VideoLearnView 的 cloze 切片播放（YouTube IFrame seek）延迟。
4. 网关 :4310 的请求日志开关（LANGROCK_DEBUG_HTTP）与点检手段，便于验证新功能。
5. course 模块零依赖约束的准确边界：shell/server.mjs 挂载方式、哪些包在 shell/node_modules、既有 reader-vocab.ts 怎么绕开。
6. 测试与构建：apps/lingq/backend 的 vitest 怎么跑、frontend 的 vitest 怎么跑、build 产物在哪、改完后怎么重启网关。
7. 有没有既有的「批量预生成 + 磁盘缓存」先例可以照抄。

${GROUND}
只读，不要改任何文件。输出严格符合 schema。`,
  },
];

phase('Phase 1：并行取事实（6 路）');
const recon = (await parallel(reconTasks.map((t) => () =>
  agent(t.prompt, { schema: reconSchema, label: t.label })
))).filter(Boolean);
log(`Phase 1 完成：${recon.length}/${reconTasks.length} 路返回`);
const reconDigest = recon.map((r) =>
  `### [${r.area}]\n事实:\n${(r.facts || []).map((f) => `  - ${f}`).join('\n')}\n约束:\n${(r.constraints || []).map((f) => `  - ${f}`).join('\n')}\n缺口:\n${(r.gaps || []).map((f) => `  - ${f}`).join('\n')}${(r.sources || []).length ? `\n来源:\n${r.sources.map((s) => `  - ${s}`).join('\n')}` : ''}`
).join('\n\n');

/* ---------------- Phase 2：三份设计 ---------------- */

const designTasks = [
  {
    label: 'design:理解概率模型',
    prompt: `基于下面核实过的事实，为 Q1 设计一个**能在本仓库落地**的「理解概率」小模型。

${ASK}

【已核实的事实】
${reconDigest}

设计要求（硬性）：
- 必须是能在 Node 服务里跑的形式（可以是一张查表 + 几个系数，不需要训练框架）
- 必须处理冷启动（新词/新用户/空词库）
- 必须输出 0-1 概率，并且说明这个概率怎么驱动「要不要学」和「花多大精力」两个决策
- 必须说明与现有 analyze.ts 的覆盖率、readerLevel 的关系（是替换还是叠加）
- 必须给出校准方式：怎么知道这个概率准不准（哪怕只是人工抽检口径）
- 明确写出数学形式与伪码
- 指出哪些部分是启发式、哪些有文献支撑

不要写大而全的框架。最小可行、可验证、可回滚。输出严格符合 schema。`,
  },
  {
    label: 'design:StepFun 韵律',
    prompt: `基于下面核实过的事实，为 Q2 设计「用 StepFun 生成不一样的音色/调/节奏」。

${ASK}

【已核实的事实】
${reconDigest}

设计要求（硬性）：
- 区分三个维度各自的可控手段：音色（预置/复刻）、调（emotion/instruction）、节奏（speed/停顿/韵律标记）
- 给出与学习场景的映射：cloze 听辨要不要慢速、shadow 跟读要不要原速、rewatch 要不要常速；不同词性（名词/动词/语气词）要不要不同调
- 必须给出缓存键设计（加维度后不串音）
- 必须给出成本量化：一次学习闭环会产生多少次 TTS 调用
- 必须说明降级路径：StepFun 不可用/key 失效时回落到什么
- 必须指出哪些是 StepFun 确实支持的、哪些是未核实的，未核实的要给验证方法
- 给出前端 settings 要怎么暴露（不要一次暴露太多旋钮）

输出严格符合 schema。`,
  },
  {
    label: 'design:跨情境自动回忆',
    prompt: `基于下面核实过的事实，为 Q3 设计「无限跨情景重复」的可落地机制。用户的约束：只能做成**可以自动回忆起的东西**。

${ASK}

【已核实的事实】
${reconDigest}

设计要求（硬性）：
- 先说清「跨情境」在这里的具体含义：同一个词的 N 个不同语境（句子/片段/场景），不是同一张卡重复 N 次
- 语境的来源与生成策略：模板、LLM 批量生成、从已看视频字幕检索、难度递增；给出主选 + 备选，并说清成本
- 「自动回忆」的触发形态：主动（每日任务/通知）还是被动（下次打开预热）还是情境触发；本仓库是本地 Web + Electron，选哪个、为什么
- 与现有 SRS 的兼容：怎么不破坏 stability/due 估计；是改调度还是加一层
- 必须给出「最少实现」：能先跑起来的最小版本是什么，需要几张表/几个端点
- 必须回答：语境生成错了（歧义/不自然/超纲）怎么发现和降级
- 与 Q1 的理解概率怎么联动（学什么词→给它配几个语境）

输出严格符合 schema。`,
  },
];

phase('Phase 2：三份设计（并行）');
const designs = (await parallel(designTasks.map((t) => () =>
  agent(t.prompt, { schema: designSchema, label: t.label })
))).filter(Boolean);
log(`Phase 2 完成：${designs.length}/3 份设计`);
const designDigest = designs.map((d) =>
  `## ${d.title}\n问题: ${d.problem}\n设计:\n${d.design}\n数据输入: ${(d.dataInputs || []).join('; ')}\n改动点: ${(d.codeTouchpoints || []).join(' | ')}\n成本延迟: ${d.costAndLatency}\n风险: ${(d.risks || []).join('; ')}\n待决: ${(d.openQuestions || []).join('; ')}`
).join('\n\n---\n\n');

/* ---------------- Phase 3：对抗验证 ---------------- */

const skepticLenses = [
  {
    label: 'skeptic:工程可行性',
    prompt: `你是对抗性评审，专挑**工程可行性**问题。只读代码，逐条核实。

设计文档：
${designDigest}

${GROUND}

对每个设计，找出它会**跑不起来或跑错**的具体点，必须给出 文件:行号 证据。重点：
- course 模块零依赖约束是否被违反（新增 import 的包在 shell/node_modules 里有没有）
- 改动点是否真实存在、函数签名是否对得上
- 缓存键/并发/SQLite 读写是否会出问题
- 是否破坏了现有测试（apps/lingq/backend/src/course/library.test.ts 等）

只报你能指出代码位置的问题。verdict=refuted 表示「这个担忧不成立」。`,
  },
  {
    label: 'skeptic:成本与延迟',
    prompt: `你是对抗性评审，专挑**成本与延迟**问题。

设计文档：
${designDigest}

${GROUND}

对每个设计，算出真实调用量与花费，找出被低估的地方。重点：
- 一次学习闭环（看一遍→攻克→二刷）会产生多少次 LLM/TTS 调用
- 语境批量生成的一次性成本 vs 长期复用的摊薄
- 首屏/点击延迟预算（SpeakerButton 点击到出声）
- 有没有更便宜的替代路径被忽略
- 计费模式是字符还是时长，估算时用哪个

给出量化估算，标注哪些是实测、哪些是推算。verdict=refuted 表示「这个担忧不成立」。`,
  },
  {
    label: 'skeptic:学习科学与正确性',
    prompt: `你是对抗性评审，专挑**学习科学与统计正确性**问题。能联网就联网核实文献，查不到标注未核实。

设计文档：
${designDigest}

对每个设计，找出方法论错误。重点：
- 「理解概率」的数学形式是否自洽；输入信号是否支撑它声称的精度；冷启动是否被糊弄过去
- 概率怎么校准，不校准就用于决策意味着什么
- 「跨情境重复」是否真的利用了情境可变性，还是只是同一张卡换了件衣服
- 韵律变体是否真的有助于学习，还是只是花活；有没有反效果（变体过多干扰音素巩固）
- 频率/覆盖率类指标在本仓库「单视频 200-400 token、可能 0 句读、副歌逐字重复」的现实下是否成立

verdict=refuted 表示「这个担忧不成立」。`,
  },
  {
    label: 'skeptic:范围与必要性',
    prompt: `你是对抗性评审，专挑**范围蔓延与不必要复杂度**。

设计文档：
${designDigest}

${GROUND}

对每个设计，判断：这件事**现在**必须做吗？有没有 10 行代码能拿到 80% 收益的替代？哪些部分是用户没要求但被加上的？哪些「待决问题」其实应该先问用户而不是自己假设？

特别地：判断三件事的依赖关系——理解概率模型是否应该是另两件事的前置（没有它，语境不知道该给谁配）？韵律是否独立可先做？

verdict=refuted 表示「这个担忧不成立」。输出严格符合 schema。`,
  },
];

phase('Phase 3：对抗验证（4 路，各攻一个切面）');
const reviews = (await parallel(skepticLenses.map((t) => () =>
  agent(t.prompt, { schema: reviewSchema, label: t.label })
))).filter(Boolean);
log(`Phase 3 完成：${reviews.length}/4 路评审`);
const reviewDigest = reviews.map((r) =>
  `### 评审切面：${r.designTitle}\n${(r.findings || []).map((f) => `  [${f.severity}/${f.verdict}] ${f.claim}\n      证据: ${f.evidence}`).join('\n')}`
).join('\n\n');

/* ---------------- Phase 4：完备性批判 ---------------- */

phase('Phase 4：完备性批判');
const critic = await agent(
  `你是完备性批判者。下面是三份设计和四路对抗评审。找出**还没被回答的问题**、**相互矛盾的地方**，并给出如果只能做一件事的选择与实施顺序。

${ASK}

【设计】
${designDigest}

【对抗评审】
${reviewDigest}

${GROUND}

注意用户的原话细节：
- 「已掌握的词库和熟悉程度（可能很大）和这个词的相乘」——「相乘」这个词用户说了两次，是真的要乘法形式还是在描述特征组合？
- 「得出的概率可以用来判断我要不要学习，该花多大的精力学习」——两个决策，都要有对应物
- 「通过 stepfun 生成不一样的音色/调/节奏」——三个维度
- 「只能说是制作成可以自动回忆起的东西才能行」——用户自己已经限定了形态

输出严格符合 schema。`,
  { schema: criticSchema, label: 'critic:完备性' },
);

/* ---------------- 汇总 ---------------- */

return {
  recon,
  designs,
  reviews,
  critic,
  summary: {
    reconCount: recon.length,
    designCount: designs.length,
    reviewCount: reviews.length,
    blockerFindings: reviews.flatMap((r) => (r.findings || []).filter((f) => f.severity === 'blocker')),
    refutedFindings: reviews.flatMap((r) => (r.findings || []).filter((f) => f.verdict === 'refuted')).length,
  },
};
