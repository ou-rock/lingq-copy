const REPO = '/mnt/e/langrock';
const PRD = `${REPO}/docs/PRD-seed-companion-aha-loop.md`;
const OUT = `${REPO}/docs/SRS-seed-companion-aha-loop.md`;

phase('阶段 1 · 分域勘察（4 个只读侦察）');

const factsSchema = {
  type: 'object',
  properties: {
    domain: { type: 'string' },
    facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          detail: { type: 'string' },
          source: { type: 'string', description: '文件:行号或章节' },
        },
        required: ['topic', 'detail', 'source'],
      },
    },
    risks: { type: 'array', items: { type: 'string' } },
  },
  required: ['domain', 'facts', 'risks'],
};

const domainPrompts = [
  {
    label: 'backend-facts',
    prompt: `你是只读侦察员。工作目录 ${REPO}。通读 PRD：${PRD}（重点第 3、4、6、7、8、9 章）。
然后阅读以下后端代码，提炼「种子词成长系统」落地所需的事实清单（≤25 条）：
- apps/lingq/backend/src/services/closure-service.ts（commitLessonClosure 全流程、carryOver 逻辑、silentPass、findWordWithBaseForm、previewLessonClosure、feedbackToLearnerProfile）
- apps/lingq/backend/src/services/vocabulary-service.ts（updateWordStatus / applyReviewResult / seed_priority 清零 / resolveWordStatus）
- apps/lingq/backend/src/db/schema.sql 与 apps/lingq/backend/src/db/database.ts（words 表现有字段、索引、迁移写法、lesson_closures、word_contexts）
- apps/lingq/backend/src/routes/closure.ts 与 routes/vocabulary.ts（路由注册、错误处理、requireAuth）
- apps/lingq/backend/src/types/index.ts（ClosureCommitRequest / ReadingTrajectoryInput / WordDbRow 等类型）
- apps/lingq/backend/src/course/lib/gist-quiz.ts（主旨微测能力）
每条事实必须带「文件:行号或章节」出处。风险列表列出拆解时需注意的约束（如零 review_records、VITEST 隔离、多用户 COALESCE(user_id,'') 隔离、withCourseOwner、lesson_catalog_revision、索引维护）。只读，不写任何文件。`,
  },
  {
    label: 'ipad-facts',
    prompt: `你是只读侦察员。工作目录 ${REPO}。通读 PRD：${PRD}（重点第 4、5 章 iPad 相关）。
然后阅读 iPad 轻阅读器代码，提炼事实清单（≤25 条）：
- shell/public/ipad/app.js（reencounterSeeds 构建、checkSilentSeedOnPageLeave、showToast、showQuickBubble、openClosureDrawer/handleCommitClosure、renderLibrary、goToPage、autoPreloadCurrentAndNext、buildTrajectoryPayload、词元渲染与 data-seed/data-blocker 注入）
- shell/public/ipad/api.js（API 封装、commitLessonClosure/previewLessonClosure/preloadPageMinimalSet 签名）
- shell/public/ipad/index.html 与 ipad.css（#closure-modal、#toast、#revisit-banner、书架与阶段胶囊、[data-seed] 样式、Aa 面板）
每条带出处（文件:行号）。风险列表注明：无构建体系（原生 ES Module）、Hash 路由、localStorage 用法、iOS WebKit 约束。只读，不写任何文件。`,
  },
  {
    label: 'web-facts',
    prompt: `你是只读侦察员。工作目录 ${REPO}。通读 PRD：${PRD}（重点第 4、5、7 章 Web 相关）。
然后阅读 Web 阅读器代码，提炼事实清单（≤25 条）：
- apps/lingq/frontend/src/pages/ReaderPage.tsx（handleCardComprehensionLoaded、keyBlockerWords 双向反写、切课重置、handleBatchUpdateLevel）
- apps/lingq/frontend/src/components/Reader/ArticleArea.tsx（词元渲染、levelVisual/keyBlocker/underline/block 样式分支、is-key-blocker）
- apps/lingq/frontend/src/components/Reader/CardArea.tsx（理解度渲染、概率色条、来源徽章、重点横幅）
- apps/lingq/frontend/src/components/Reader/WordListPanel.tsx（triage 触发、熟词清理 L1 限定、重点学排序、applyBatchLevel）
- apps/lingq/frontend/src/api/client.ts（getBatchWordComprehension 等 AbortSignal 透传）
- apps/lingq/frontend/src/hooks/useBackendHealth.ts 与 components/Reader/ReaderTopBar.tsx（状态灯）
每条带出处。风险列表注明 React 重渲染边界、AbortController、frontend 测试方式（vitest）。只读，不写任何文件。`,
  },
  {
    label: 'test-facts',
    prompt: `你是只读侦察员。工作目录 ${REPO}。通读 PRD：${PRD}（重点第 9、11 章）。
然后阅读测试与运维基建，提炼事实清单（≤20 条）：
- apps/lingq/backend/src/services/closure-service.test.ts、routes/closure.test.ts（既有结案测试怎么造数据、断言风格）
- apps/lingq/backend/src/course/comprehension.ts 缓存读写（jev-cache 目录、CACHE_VERSION）——了解埋点可复用的缓存/落盘模式
- scripts/test-all.mjs、shell/lib/contract-check.mjs（验收命令编排）
- apps/lingq/backend/src/runtime-paths.ts、apps/lingq/backend/src/course/paths.ts（运行期目录解析、VITEST 隔离惯例）
- apps/lingq/frontend/src/pages/reader-state-regression.test.tsx（前端回归测试风格）
每条带出处。风险列表注明：验收门禁命令清单（build:backend/build:frontend/test:build/指定测试集/contract-check）、VITEST 磁盘隔离守卫、var/ 污染禁区。只读，不写任何文件。`,
  },
];

const domainResults = (await parallel(
  domainPrompts.map(d => () => agent(d.prompt, { label: d.label, schema: factsSchema }))
)).filter(Boolean);
log(`阶段 1 完成：${domainResults.length}/4 个域勘察返回`);

const factsBrief = domainResults.map(r =>
  `【${r.domain}】\n` + r.facts.map(f => `- ${f.topic}：${f.detail}（${f.source}）`).join('\n') +
  (r.risks.length ? `\n风险：${r.risks.join('；')}` : '')
).join('\n\n');

phase('阶段 2 · 逐 FR 需求拆解（5 组并行）');

const reqSchema = {
  type: 'object',
  properties: {
    fr_ids: { type: 'array', items: { type: 'string' } },
    requirements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '如 SEED-REQ-01' },
          fr: { type: 'string' },
          title: { type: 'string' },
          priority: { enum: ['P0', 'P1', 'P2'] },
          complexity: { enum: ['S', 'M', 'L'] },
          description: { type: 'string' },
          acceptance: { type: 'array', items: { type: 'string' }, description: '可验证的验收标准，每条可独立判定' },
          dependencies: { type: 'array', items: { type: 'string' }, description: '需求 ID 或外部条件' },
          files: { type: 'array', items: { type: 'string' }, description: '仓库相对路径' },
          data_model: { type: 'array', items: { type: 'string' } },
          api: { type: 'array', items: { type: 'string' }, description: '方法 路径 契约' },
          ui_spec: { type: 'array', items: { type: 'string' } },
          test_points: { type: 'array', items: { type: 'string' } },
          open_questions: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'fr', 'title', 'priority', 'complexity', 'description', 'acceptance', 'dependencies', 'files', 'test_points'],
      },
    },
  },
  required: ['fr_ids', 'requirements'],
};

const groups = [
  {
    label: 'breakdown-algo',
    frs: 'FR-01（种子词选择增强：struggle 加权 + 跨篇复发间隔预测）、FR-02（seed_state/seed_carried_at/seed_met_count 字段与迁移）、FR-06（ripe(w) 重逢窗口计算与 ripe 词友下发）',
    focus: '算法与数据层。需定义：种子评分公式（在既有频次×关键度×查词摩擦+互斥加分基础上加 struggle 与复发间隔维度，给出可计算定义与常量）；words 表迁移 SQL 与 database.ts 迁移写法（对齐既有 idx 维护风格）；ripe(w) 判定与 GET /reader/api/lessons/:id/seeds 契约；consolidating 冷却 2 篇、retired 8 篇的常量与批量扫描时机（挂既有哪个任务/入口）。',
  },
  {
    label: 'breakdown-store',
    frs: 'FR-03（seed_journal 词友记表与 GET /reader/api/seeds/companions）、FR-04（aha_events 事件表与指标聚合）、FR-05（POST /reader/api/seeds/capture 幂等即时收服 + 离线补账）',
    focus: '存储与接口层。需定义：两张新表 DDL（含索引、COALESCE(user_id,\'\') 隔离）；capture 端点的事务边界（晋升 fluent/清零 seed_priority/写 journal/写 event 四步一事务）、幂等语义（二次请求返回 captured:false）、离线补账（客户端待发队列 + 下次 commit 随轨迹合并，定义去重键）；companions 查询参数与分页；aha_events 聚合口径（channel=toast/silent、reunion_count）。',
  },
  {
    label: 'breakdown-ui',
    frs: 'FR-07（老熟人纸面标记 + 悬停溯源）、FR-08（啊哈即时判定：600ms 静默确认、三否决）、FR-09（啊哈动效 + toast + 90s 连击降级）、FR-10（词友记 UI：收集册/lineage/空态）',
    focus: '端上层。iPad（app.js/index.html/ipad.css，原生 ES Module 无构建）与 Web（ArticleArea/CardArea/ReaderPage，React）分别给规格：判定信号（滚动位置/视口停留/600ms 定时器/反向操作取消）、动效参数（600ms 亮起→淡出、400ms 点头微动效）、文案模板（含 {词}/{N}/{M月D日}/{结识篇} 占位）、每页≤1 toast 与 silent 计数、词友记入口与条目结构。注意既有 data-seed/[data-seed="1"] 与 #toast/showToast 复用。',
  },
  {
    label: 'breakdown-closure',
    frs: 'FR-11（结案改造：默认带走 3 颗 + 有效存档判定 + awaitingSeeds 下发）、FR-12（Stage 升级 BOSS 战：主旨微测接入升级流、Δ 阈值分级）',
    focus: '结案与晋级层。需定义：SEED_DEFAULT_PER_LESSON=3 与 carryOverWords 兜底逻辑（前端不传时服务端按评分取前 3）；有效存档判定（silent_exposures 新增/晋升或降级发生/带走集合变化 三者的布尔组合）与响应字段 effectiveClosure；summary 增返 awaitingSeeds；升级流程改造（revisitReady 阈值 0.15/0.25 分级 + gist-quiz 接入点：在哪个入口答、答对写什么状态、答错文案与不惩罚语义）；自评 vs 系统评定分离的呈现规则。',
  },
  {
    label: 'breakdown-telemetry',
    frs: 'FR-14（埋点：seed.*/closure.* 事件族）、FR-15（指标看板：北极星 + 过程 + 护栏）',
    focus: '数据层。需定义：事件名/触发点/载荷字段（seed.carried、seed.reunion_seen、seed.aha_fired、seed.retired、closure.committed、closure.effective）、双端埋点位置（iPad 无构建环境用既有 fetch 通道或日志；Web 用既有请求通道）；指标计算口径（weekly_aha_learners、seed_reunion_rate 10 篇窗口、capture_rate、aha_per_active_week、closure_to_next_read_rate 48h、revisit_upgrade_rate、duplicate_closure_rate、post_closure_abandon_rate 14d）与数据来源表；最小看板落地形式（先 SQL/脚本查询，不做 BI）。',
  },
];

const breakdowns = (await parallel(
  groups.map(g => () => agent(
    `你是系统需求拆解专家。工作目录 ${REPO}。先通读 PRD：${PRD}，再按需阅读相关代码。
【分域事实（来自侦察员，供参考但要以代码为准）】
${factsBrief}
【你的拆解范围】${g.frs}
【拆解要求】${g.focus}
把每个 FR 拆成若干条可开发、可验收的需求（每条有唯一 ID，如 SEED-REQ-01）。要求：
- acceptance 每条可独立判定（含常量、阈值、状态码、SQL 行为等硬标准）；
- dependencies 写清需求间与外部依赖（含对既有不变量：零 review_records、VITEST 隔离、COALESCE(user_id,'') 多用户隔离、ARCHITECTURE B-1~B-10）；
- files 用仓库相对路径；data_model 给字段级定义；api 给「方法 路径 契约」；
- ui_spec 只在你负责端有时给；test_points 对应既有 vitest/node --test 风格；
- 遇到 PRD 未定事宜放 open_questions，不要自行拍板进入 acceptance。
只读代码，不写文件。`,
    { label: g.label, schema: reqSchema }
  ))
)).filter(Boolean);
log(`阶段 2 完成：${breakdowns.length}/5 组返回，共 ${breakdowns.reduce((n, b) => n + b.requirements.length, 0)} 条需求`);

const allReqs = breakdowns.flatMap(b => b.requirements);
const reqBrief = JSON.stringify(allReqs.map(r => ({
  id: r.id, fr: r.fr, title: r.title, priority: r.priority, complexity: r.complexity,
  deps: r.dependencies, files: r.files, acceptance: r.acceptance,
})), null, 1);

phase('阶段 3 · 独立校验（一致性 + 完整性双审）');

const reviewSchema = {
  type: 'object',
  properties: {
    verdict: { enum: ['PASS', 'FAIL'] },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { enum: ['blocker', 'major', 'minor'] },
          target: { type: 'string', description: '需求 ID 或 FR' },
          issue: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['severity', 'target', 'issue', 'fix'],
      },
    },
    coverage_gaps: { type: 'array', items: { type: 'string' } },
  },
  required: ['verdict', 'issues', 'coverage_gaps'],
};

const reviews = (await parallel([
  () => agent(
    `你是一致性审稿人（只读）。工作目录 ${REPO}。PRD：${PRD}。
下面是需求拆解结果（JSON）：
${reqBrief}
审查：① 需求间依赖是否成环或缺失；② 多需求是否改同一文件却无冲突说明（尤其 closure-service.ts / app.js / ReaderPage.tsx / database.ts / schema.sql）；③ 是否违反既有不变量（零 review_records、VITEST 磁盘隔离、多用户 COALESCE(user_id,'') 隔离、lesson_catalog_revision 翻页语义、ARCHITECTURE B-1~B-10、契约先行 shell/lib/contract-check.mjs）；④ 常量是否与 PRD 一致（3 颗默认/5 硬顶、3000ms、600ms、90s、0.15/0.25、8 篇 retired、2 篇冷却）。给出 blocker/major/minor 分级与修复建议。不写文件。`,
    { label: 'review-consistency', schema: reviewSchema }
  ),
  () => agent(
    `你是完整性审稿人（只读）。工作目录 ${REPO}。PRD：${PRD}。
逐条核对 PRD 第 14 章 FR-01~FR-15 与第 3~11 章全部设计条款（状态机六态、ripe 算法、aha 五条件、稀缺纪律、收服五态、图鉴三态、词友记 lineage、Hook 四格、防刷四项、BOSS 战、数据表、接口、非目标、指标、开放问题）是否被下列需求覆盖：
${reqBrief}
列出 coverage_gaps（PRD 有设计但需求未覆盖的点）与 issues。verdict=FAIL 当有 blocker。不写文件。`,
    { label: 'review-coverage', schema: reviewSchema }
  ),
])).filter(Boolean);

const allIssues = reviews.flatMap(r => r.issues || []);
const allGaps = reviews.flatMap(r => r.coverage_gaps || []);
const blockers = allIssues.filter(i => i.severity === 'blocker');
log(`阶段 3 完成：${allIssues.length} 个问题（blocker ${blockers.length}）、${allGaps.length} 个覆盖缺口`);

phase('阶段 4 · 汇总写入 SRS');

const writer = await agent(
  `你是技术写作与架构整合专家。工作目录 ${REPO}。请把已拆解的需求写成正式《系统需求规格（SRS）》并写入文件：${OUT}
先读 PRD：${PRD}（保证术语、常量、章节引用一致）。
【需求数据（JSON）】
${JSON.stringify(allReqs, null, 1)}
【审稿问题（须在文档「风险与待决」或对应需求 open_questions 中体现，不得静默丢弃）】
${JSON.stringify(allIssues, null, 1)}
【覆盖缺口】
${JSON.stringify(allGaps, null, 1)}
文档要求（中文，markdown，目标 500-800 行）：
1. 文档头：状态 v1.0、关联 PRD 路径、范围（iPad 主载体 + Web 呈现 + 服务端）、与前两份 PRD/SRS 的关系（只扩展不改动既有不变量）。
2. 需求总览表：ID / FR / 标题 / 优先级 / 复杂度 / 主要依赖 / 建议里程碑。
3. 里程碑规划：M1 数据与服务端内核（FR-01~06）、M2 iPad 啊哈体验（FR-07~10）、M3 结案与晋级改造（FR-11~12）、M4 埋点与指标（FR-14~15）；给出每个里程碑的出口准则（exit criteria，含验收命令）。
4. 逐需求详细规格：每条含 描述/验收标准/依赖/涉及文件/数据模型/接口/UI 规格/测试点/开放问题（无则写「无」）。
5. 不变量与约束清单：零 review_records、VITEST 磁盘隔离、多用户隔离、lesson_catalog_revision、契约先行、ARCHITECTURE B-1~B-10、iPad 无构建约束、iOS WebKit 约束。
6. 风险与缓解（含审稿发现的 blocker/major）。
7. 附录：FR-01~15 → 需求 ID 映射表；验收门禁命令清单（build:backend/build:frontend/test:build/指定测试集/contract-check/node --check）。
用 write_file 一次性写入 ${OUT}。写完后自查：行数、FR 覆盖 15/15、每个需求字段齐全。返回 {path, lines, requirement_count, fr_coverage}。`,
  { label: 'write-srs', schema: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      lines: { type: 'number' },
      requirement_count: { type: 'number' },
      fr_coverage: { type: 'string' },
    },
    required: ['path', 'lines', 'requirement_count', 'fr_coverage'],
  } }
);

log(`SRS 已写入：${writer.path}（${writer.lines} 行，${writer.requirement_count} 条需求，FR 覆盖 ${writer.fr_coverage}）`);
return { srs: writer, issues: allIssues.length, blockers: blockers.length, gaps: allGaps.length, requirements: allReqs.length };
