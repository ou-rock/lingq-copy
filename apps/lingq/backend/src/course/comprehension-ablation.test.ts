// Phase 1–3 四维理解度闭环验收 & 四组独立消融控制实验（设计文档 §14.6 Exp-1 ~ Exp-4）。
//
// 严格隔离：所有状态路径指向临时目录，不打真实网络、不花额度、不触碰用户 var/ 目录。
import { withCourseOwner } from './lib/account-context';
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'comp-ablation-'));
process.env.PROGRESS_STORE_PATH = path.join(tmp, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmp, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmp, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmp, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmp, 'runtime');
process.env.TYPESAFE_CONFIG_PATH = path.join(tmp, 'typesafe.json');
process.env.JEV_CACHE_DIR = path.join(tmp, 'jev-cache');
process.env.TEXT_DEMAND_CACHE_DIR = path.join(tmp, 'text-demand');
process.env.GIST_QUIZ_CACHE_DIR = path.join(tmp, 'gist-quiz');
process.env.CALIBRATION_PATH = path.join(tmp, 'calibration.jsonl');
process.env.LEARNER_PROFILE_PATH = path.join(tmp, 'learner-profile.json');
process.env.LINGQ_DATA_DIR = path.join(tmp, 'lingq');
delete process.env.STEPFUN_API_KEY;
delete process.env.TYPESAFE_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.ARK_API_KEY;

let comp: typeof import('./comprehension');
let analyze: typeof import('./library/analyze');
let lp: typeof import('./lib/learner-profile');
let irt: typeof import('./lib/irt-comprehension');
let cal: typeof import('./lib/calibration');
let gist: typeof import('./lib/gist-quiz');
let appMod: typeof import('./app');

// §13.2 日经新闻体测试文本（含财经/政策词汇 + N2/N1 语法构式 + 字幕时间戳）
const NIKKEI_SENTENCES = [
  { text: '政府は経済政策の新たな枠組みを提案したにもかかわらず、市場の反応は限定的だった。', start: 0, duration: 5.5 },
  { text: '日銀の金利動向をめぐって、企業は投資方針を見直さざるを得ない状況にある。', start: 5.5, duration: 5.0 },
  { text: 'インフレが直ちに収束するわけではないため、予算配分を慎重に検討する必要がある。', start: 10.5, duration: 5.2 },
];

beforeAll(async () => {
  comp = await import('./comprehension');
  analyze = await import('./library/analyze');
  lp = await import('./lib/learner-profile');
  irt = await import('./lib/irt-comprehension');
  cal = await import('./lib/calibration');
  gist = await import('./lib/gist-quiz');
  appMod = await import('./app');
});

beforeEach(() => {
  comp.resetCooldown();
  fs.rmSync(process.env.TYPESAFE_CONFIG_PATH as string, { force: true });
  fs.rmSync(path.join(tmp, 'text-demand'), { recursive: true, force: true });
  fs.rmSync(path.join(tmp, 'gist-quiz'), { recursive: true, force: true });
  fs.rmSync(path.join(tmp, 'jev-cache'), { recursive: true, force: true });
  fs.rmSync(path.join(tmp, 'calibration.jsonl'), { force: true });
  fs.writeFileSync(process.env.LEARNER_PROFILE_PATH as string, JSON.stringify({ version: '1', profiles: {} }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  require(path.resolve(__dirname, '..', '..', 'dist', 'db', 'database.js')).closeDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('§14.6 四组独立消融控制实验（Exp-1 ~ Exp-4）', () => {
  it('Exp-1（复测 §13.2）：仅变词库 A(空) / B(6基础词) / C(35高级词)，v 显著变化，g/d/w 完全恒定且均为 text_prior', async () => {
    // 配置假 Jev key 以验证：TextDemandProfile 绝不发送 learner_known_words，且永久缓存只调一次
    fs.writeFileSync(process.env.TYPESAFE_CONFIG_PATH as string, JSON.stringify({
      apiKey: 'fake-key', baseUrl: 'https://typesafe.test', model: 'jev-test',
    }));
    const sentStates: Record<string, unknown>[] = [];
    const fetchSpy = vi.fn(async (_u: string, init: any) => {
      const body = JSON.parse(init.body);
      sentStates.push(body.state);
      return new Response(JSON.stringify({
        model: 'jev-test',
        answers: {
          syntax_demand: { type: 'score', score: 'high', legend: [], confidence: 0.8, probabilities: { high: 0.75, very_high: 0.25 } },
          discourse_demand: { type: 'score', score: 'high', legend: [], confidence: 0.7, probabilities: { moderate: 0.3, high: 0.7 } },
          domain_demand: { type: 'score', score: 'high', legend: [], confidence: 0.8, probabilities: { high: 0.8, very_high: 0.2 } },
          primary_domain: { type: 'choice', choice: 'news_econ', confidence: 0.9, probabilities: { news_econ: 0.9 } },
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const baseAnalysis = analyze.analyzeVideo({ sentences: NIKKEI_SENTENCES, lang: 'ja', known: new Set() });
    const demandA = await comp.analyzeTextDemand({
      id: 'nikkei-exp1',
      lang: 'ja',
      sentences: baseAnalysis.sentences,
      grammarPatterns: baseAnalysis.grammarPatterns,
      speechCps: baseAnalysis.speechCps,
    });
    // 第二、三次调用必须命中永久磁盘缓存，不发网络
    const demandB = await comp.analyzeTextDemand({
      id: 'nikkei-exp1',
      lang: 'ja',
      sentences: baseAnalysis.sentences,
      grammarPatterns: baseAnalysis.grammarPatterns,
      speechCps: baseAnalysis.speechCps,
    });
    const demandC = await comp.analyzeTextDemand({
      id: 'nikkei-exp1',
      lang: 'ja',
      sentences: baseAnalysis.sentences,
      grammarPatterns: baseAnalysis.grammarPatterns,
      speechCps: baseAnalysis.speechCps,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(sentStates[0]).not.toHaveProperty('learner_known_words');
    expect(demandA.source).toBe('jev');
    expect(demandA.speechCps).toBeGreaterThan(2);
    expect(demandB).toEqual(demandA);
    expect(demandC).toEqual(demandA);

    // 固定空的 grammar / discourse / domain 学习者状态，只变词库 A / B / C
    const emptyProfile = lp.loadLearnerProfile('ja');
    const profA = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: demandA, vocabCoverage: 0.05, vocabObservations: 0, profile: emptyProfile,
    });
    const profB = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: demandB, vocabCoverage: 0.35, vocabObservations: 6, profile: emptyProfile,
    });
    const profC = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: demandC, vocabCoverage: 0.95, vocabObservations: 35, profile: emptyProfile,
    });

    // v 显著单调下降（A > B > C）
    expect(profA.dimensions.vocab.blocking).toBeGreaterThan(profB.dimensions.vocab.blocking);
    expect(profB.dimensions.vocab.blocking).toBeGreaterThan(profC.dimensions.vocab.blocking);
    expect(profA.dimensions.vocab.blocking - profC.dimensions.vocab.blocking).toBeGreaterThan(0.5);

    // g / d / w 严格恒定（消除 §13.2 B 组伪漂移）且全部诚实标注 text_prior
    expect(profA.dimensions.grammar.blocking).toBe(profB.dimensions.grammar.blocking);
    expect(profB.dimensions.grammar.blocking).toBe(profC.dimensions.grammar.blocking);
    expect(profA.dimensions.discourse.blocking).toBe(profB.dimensions.discourse.blocking);
    expect(profB.dimensions.discourse.blocking).toBe(profC.dimensions.discourse.blocking);
    expect(profA.dimensions.domain.blocking).toBe(profB.dimensions.domain.blocking);
    expect(profB.dimensions.domain.blocking).toBe(profC.dimensions.domain.blocking);

    for (const p of [profA, profB, profC]) {
      expect(p.dimensions.grammar.basis).toBe('text_prior');
      expect(p.dimensions.discourse.basis).toBe('text_prior');
      expect(p.dimensions.domain.basis).toBe('text_prior');
    }
  });

  it('Exp-2（语法消融）：固定词库 C、篇章、领域，仅将 learner_grammar 从 N5 升至 N1 → g 显著下降且 observed，v/d/w 严格不动', async () => {
    const analysis = analyze.analyzeVideo({ sentences: NIKKEI_SENTENCES, lang: 'ja', known: new Set() });
    const demand = await comp.analyzeTextDemand({
      id: 'nikkei-exp2',
      lang: 'ja',
      sentences: analysis.sentences,
      grammarPatterns: analysis.grammarPatterns,
      speechCps: analysis.speechCps,
      noCache: true,
    });

    // 状态 1：仅掌握少量 N5 构式
    const n5Patterns = [
      { id: 'ja-polite-masu', label: '礼貌体 〜ます', level: 1 },
      { id: 'ja-copula-desu', label: '礼貌判断 〜です', level: 1 },
    ];
    for (let i = 0; i < 3; i++) lp.recordGrammarExposure('ja', n5Patterns);
    const before = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: demand, vocabCoverage: 0.94, vocabObservations: 3500, profile: lp.loadLearnerProfile('ja'),
    });

    // 状态 2：升级掌握本篇 N2/N1 构式（各 4 次无卡壳暴露）
    const advancedPatterns = [
      ...demand.grammarPatterns.map((p) => ({ id: p.id, label: p.label, level: p.level })),
      { id: 'ja-ni-mo-kakawarazu', label: '尽管 〜にもかかわらず', level: 5 },
      { id: 'ja-zaru-wo-enai', label: '不得不 〜ざるを得ない', level: 4 },
      { id: 'ja-wake-dewa-nai', label: '未必 〜わけではない', level: 4 },
      { id: 'ja-wo-megutte', label: '围绕争议 〜をめぐって', level: 4 },
    ];
    for (let i = 0; i < 4; i++) lp.recordGrammarExposure('ja', advancedPatterns);
    const after = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: demand, vocabCoverage: 0.94, vocabObservations: 3500, profile: lp.loadLearnerProfile('ja'),
    });

    expect(after.dimensions.grammar.basis).toBe('observed');
    expect(after.dimensions.grammar.blocking).toBeLessThan(before.dimensions.grammar.blocking - 0.2);
    expect(after.overall).toBeGreaterThan(before.overall);

    // v / d / w 严格不动
    expect(after.dimensions.vocab.blocking).toBe(before.dimensions.vocab.blocking);
    expect(after.dimensions.discourse.blocking).toBe(before.dimensions.discourse.blocking);
    expect(after.dimensions.domain.blocking).toBe(before.dimensions.domain.blocking);
  });

  it('Exp-3（语速/篇章消融）：固定词库/语法/领域，改变 speechCps 与更新 comfortCps/θ_d → d 单调变化，v/g/w 严格不动', async () => {
    const analysis = analyze.analyzeVideo({ sentences: NIKKEI_SENTENCES, lang: 'ja', known: new Set() });
    const baseDemand = await comp.analyzeTextDemand({
      id: 'nikkei-exp3',
      lang: 'ja',
      sentences: analysis.sentences,
      grammarPatterns: analysis.grammarPatterns,
      speechCps: 4.5,
      noCache: true,
    });
    const fastDemand = { ...baseDemand, speechCps: 10.5 };

    const slowRes = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: baseDemand, vocabCoverage: 0.95, vocabObservations: 3500, profile: lp.loadLearnerProfile('ja'),
    });
    const fastResBefore = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: fastDemand, vocabCoverage: 0.95, vocabObservations: 3500, profile: lp.loadLearnerProfile('ja'),
    });

    // 语速升高 → d 阻塞单调上升；v / g / w 严格不动
    expect(fastResBefore.dimensions.discourse.blocking).toBeGreaterThan(slowRes.dimensions.discourse.blocking + 0.15);
    expect(fastResBefore.dimensions.vocab.blocking).toBe(slowRes.dimensions.vocab.blocking);
    expect(fastResBefore.dimensions.grammar.blocking).toBe(slowRes.dimensions.grammar.blocking);
    expect(fastResBefore.dimensions.domain.blocking).toBe(slowRes.dimensions.domain.blocking);

    // 连续 6 次高语速听懂观测 → comfortCps 与 θ_d 抬升 → d 阻塞显著下降且转为 observed；v / g / w 严格不动
    for (let i = 0; i < 6; i++) {
      lp.recordDiscourseObservation('ja', { y: 0.95, speechCps: 10.5, understood: true });
    }
    const fastResAfter = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: fastDemand, vocabCoverage: 0.95, vocabObservations: 3500, profile: lp.loadLearnerProfile('ja'),
    });

    expect(fastResAfter.dimensions.discourse.basis).toBe('observed');
    expect(fastResAfter.dimensions.discourse.blocking).toBeLessThan(fastResBefore.dimensions.discourse.blocking - 0.25);
    expect(fastResAfter.dimensions.vocab.blocking).toBe(fastResBefore.dimensions.vocab.blocking);
    expect(fastResAfter.dimensions.grammar.blocking).toBe(fastResBefore.dimensions.grammar.blocking);
    expect(fastResAfter.dimensions.domain.blocking).toBe(fastResBefore.dimensions.domain.blocking);
  });

  it('Exp-4（领域消融）：固定词库/语法/篇章，将 learner_domains["news_econ"] 从 0 增至 10 篇高理解完成 → w 显著下降且 observed，v/g/d 严格不动', async () => {
    const analysis = analyze.analyzeVideo({ sentences: NIKKEI_SENTENCES, lang: 'ja', known: new Set() });
    const demand = await comp.analyzeTextDemand({
      id: 'nikkei-exp4',
      lang: 'ja',
      sentences: analysis.sentences,
      grammarPatterns: analysis.grammarPatterns,
      speechCps: analysis.speechCps,
      noCache: true,
    });
    expect(demand.domains).toContain('news_econ');

    const before = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: demand, vocabCoverage: 0.95, vocabObservations: 3500, profile: lp.loadLearnerProfile('ja'),
    });
    expect(before.dimensions.domain.basis).toBe('text_prior');

    for (let i = 0; i < 10; i++) {
      lp.recordDomainOutcome('ja', ['news_econ'], 0.92);
    }
    const after = irt.computeComprehensionProfile({
      lang: 'ja', textDemand: demand, vocabCoverage: 0.95, vocabObservations: 3500, profile: lp.loadLearnerProfile('ja'),
    });

    expect(after.dimensions.domain.basis).toBe('observed');
    expect(after.dimensions.domain.observations).toBe(10);
    expect(after.dimensions.domain.blocking).toBeLessThan(before.dimensions.domain.blocking - 0.4);
    expect(after.overall).toBeGreaterThan(before.overall);

    // v / g / d 严格不动
    expect(after.dimensions.vocab.blocking).toBe(before.dimensions.vocab.blocking);
    expect(after.dimensions.grammar.blocking).toBe(before.dimensions.grammar.blocking);
    expect(after.dimensions.discourse.blocking).toBe(before.dimensions.discourse.blocking);
  });
});

describe('Phase 1–3 闭环验证：负样本校准、在线 IRT 残差归因、L1 主旨微测与幂等 bootstrap', () => {
  it('calibration.jsonl 支持正负样本并计算分档偏差（高估 bias>0 / 低估 bias<0）', () => {
    cal.recordCalibrationSamples([
      // 模型预测 0.9 但用户标不认识/答错 → 高估（bias > 0）
      { courseId: 'ja', videoId: 'v1', key: 'ja:a', surface: '政策', predicted: 0.9, source: 'jev', actual: false, actualType: 'intro_mark' },
      { courseId: 'ja', videoId: 'v1', key: 'ja:b', surface: '枠組み', predicted: 0.85, source: 'jev', actual: false, actualType: 'cloze', speechCps: 7.4 },
      // 模型预测 0.15 但用户认识 → 低估（bias < 0）
      { courseId: 'ja', videoId: 'v1', key: 'ja:c', surface: '政府', predicted: 0.15, source: 'jev', actual: true, actualType: 'intro_mark' },
      // 1-tap 理解度回执 + 残差归因
      { courseId: 'ja', videoId: 'v1', key: 'video:v1', surface: 'v1', predicted: 0.82, source: 'irt', actual: 0.25, actualType: 'rewatch_rating', attribution: ['speed', 'grammar'] },
      // 主旨微测负样本
      { courseId: 'ja', videoId: 'v1', key: 'gist:v1', surface: 'v1', predicted: 0.82, source: 'irt', actual: 0, actualType: 'gist_quiz' },
    ]);

    const st = cal.calibrationStats();
    expect(st.total).toBe(5);
    expect(st.positiveCount).toBe(1);
    expect(st.negativeCount).toBe(4);
    const highBucket = st.byBucket.find((b) => b.bucket === '80-100%')!;
    expect(highBucket.n).toBe(4);
    expect(highBucket.bias).toBeGreaterThan(0.5); // 明显高估
    const lowBucket = st.byBucket.find((b) => b.bucket === '0-20%')!;
    expect(lowBucket.bias).toBeLessThan(-0.5); // 明显低估
    expect(st.byActualType.intro_mark).toEqual({ n: 2, positive: 1, negative: 1 });
    expect(st.byActualType.rewatch_rating.negative).toBe(1);
    expect(st.byActualType.gist_quiz.negative).toBe(1);
  });

  it('在线 IRT 更新：显式勾选 speed 残差归因时定向下调 comfortCps 与 θ_d，不动 θ_g/θ_w', () => {
    const before = lp.loadLearnerProfile('ja');
    const res = irt.applyComprehensionFeedback({
      lang: 'ja',
      y: 0.25,
      predictedOverall: 0.85,
      speechCps: 9.0,
      attribution: ['speed'],
    });
    expect(res.residual).toBeCloseTo(-0.6, 3);
    expect(res.responsibilities).toEqual({ g: 0, d: 1, w: 0 });
    expect(res.updatedProfile.discourse.mu).toBeLessThan(before.discourse.mu);
    expect(res.updatedProfile.discourse.variance).toBeLessThan(before.discourse.variance);
    expect(res.updatedProfile.theta.g).toBe(before.theta.g);
    expect(res.updatedProfile.theta.w).toBe(before.theta.w);
  });

  it('POST /api/progress/video-session 回收全部 Phase 1-3 信号并写入负样本与画像；主旨微测完整闭环', async () => {
    const app = appMod.createCourseApp();
    // 1) 生成并缓存 L1 中文主旨微测题
    const quiz = await gist.getOrCreateGistQuiz({
      id: 'dQw4w9WgXcQ',
      lang: 'ja',
      title: '日本経済ニュース',
      sentences: NIKKEI_SENTENCES,
    });
    expect(quiz.options).toHaveLength(4);
    expect(quiz.question).toMatch(/[\u4e00-\u9fff]/);

    // 2) GET /api/library/gist-quiz 命中缓存且不泄露 answerIndex
    const qRes = await request(app).get('/api/library/gist-quiz?video=dQw4w9WgXcQ&courseId=ja');
    expect(qRes.status).toBe(200);
    expect(qRes.body.quiz.cached).toBe(true);
    expect(qRes.body.quiz.answerIndex).toBeUndefined();

    // 3) POST /api/library/gist-quiz/answer 提交错答 → 记负样本并下调能力
    const wrongIdx = (quiz.answerIndex + 1) % 4;
    const ansRes = await request(app).post('/api/library/gist-quiz/answer').send({
      videoId: 'dQw4w9WgXcQ',
      courseId: 'ja',
      selectedIndex: wrongIdx,
      predictedOverall: 0.8,
      domains: ['news_econ'],
    });
    expect(ansRes.status).toBe(200);
    expect(ansRes.body.correct).toBe(false);
    expect(ansRes.body.y).toBe(0);
    expect(ansRes.body.answerIndex).toBe(quiz.answerIndex);

    // 4) POST /api/progress/video-session 提交 introMarks / cloze / quiz / rewatchMode / 1-tap / attribution
    const sessRes = await request(app).post('/api/progress/video-session').send({
      videoId: 'dQw4w9WgXcQ',
      courseId: 'ja',
      words: [
        { key: '枠組み', text: '枠組み', vocabCoverage: 0.72, jevSource: 'jev' },
        { key: '収束', text: '収束', vocabCoverage: 0.20, jevSource: 'jev' },
      ],
      initialCoverage: 88,
      targetCoverage: 95,
      rewatchCompleted: true,
      introMarks: { 枠組み: 'unknown', 収束: 'known' },
      clozeResults: [{ key: '枠組み', surface: '枠組み', ok: false, speechCps: 8.2, predicted: 0.72 }],
      quizResults: [{ key: '枠組み', surface: '枠組み', ok: true, predicted: 0.72 }],
      rewatchMode: 'captions',
      rewatchRating: 0.5,
      attribution: ['grammar'],
      grammarPatterns: [{ id: 'ja-ni-mo-kakawarazu', label: '尽管 〜にもかかわらず', level: 5 }],
      domains: ['news_econ'],
      speechCps: 8.2,
      predictedOverall: 0.84,
    });
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.calibrationRecorded).toBeGreaterThanOrEqual(5);
    expect(sessRes.body.comprehensionUpdate).toBeTruthy();

    const samples = cal.readCalibration();
    expect(samples.some((s) => s.actualType === 'intro_mark' && s.actual === false)).toBe(true);
    expect(samples.some((s) => s.actualType === 'cloze' && s.actual === false)).toBe(true);
    expect(samples.some((s) => s.actualType === 'rewatch_rating' && s.attribution?.includes('grammar'))).toBe(true);
    expect(samples.some((s) => s.actualType === 'gist_quiz' && s.actual === 0)).toBe(true);

    // 语法归因触发了构式 friction
    const profileAfter = lp.loadLearnerProfile('ja');
    expect(profileAfter.grammar['ja-ni-mo-kakawarazu'].frictions).toBeGreaterThanOrEqual(1);
  });

  it('bootstrapFromReader 幂等且完整回收 phrases 非词汇卡壳、认知极简版、写作反馈与 enabled 发现源', () => {
    const dataDir = process.env.LINGQ_DATA_DIR as string;
    // 上一个测试的 feedLearnedWords 可能已经打开过单例 DB，重建临时库前先关闭单例句柄
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const dbMod = require(path.resolve(__dirname, '..', '..', 'dist', 'db', 'database.js'));
      if (typeof dbMod.closeDatabase === 'function') dbMod.closeDatabase();
    } catch { /* 尚未打开 */ }
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Database = require('better-sqlite3');
    const db = new Database(path.join(dataDir, 'lingq.db'));
    db.exec(fs.readFileSync(path.resolve(__dirname, '..', 'db', 'schema.sql'), 'utf8'));

    db.prepare('INSERT INTO users (id, username, password_hash) VALUES (?,?,?)').run('u1', 'tester', 'hash');
    db.prepare('INSERT INTO lessons (id, user_id, title, language, content) VALUES (?,?,?,?,?)')
      .run('L1', 'u1', '経済ニュース', 'japanese', '雨にもかかわらず行く。');
    db.prepare('INSERT INTO lessons (id, user_id, title, language, content) VALUES (?,?,?,?,?)')
      .run('L2', 'u1', '経済ニュース（认知极简版）', 'japanese', '雨でも行く。');

    const insTok = db.prepare(
      'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index, part_of_speech, base_form) VALUES (?,?,?,?,?,?)',
    );
    const toks: Array<[string, number, string, string, string]> = [
      ['L1', 0, '雨', '名詞', '雨'],
      ['L1', 1, 'に', '助詞', 'に'],
      ['L1', 2, 'も', '助詞', 'も'],
      ['L1', 3, 'かかわら', '動詞', 'かかわる'],
      ['L1', 4, 'ず', '助動詞', 'ぬ'],
      ['L1', 5, '行く', '動詞', '行く'],
    ];
    for (const [lid, pos, text, p, base] of toks) insTok.run(lid, text, pos, 0, p, base);

    // 内容词（雨 / 行く / かかわる）全部已是 level 4 → 框选短语构成高纯度非词汇卡壳
    const insWord = db.prepare('INSERT INTO words (user_id, text, language, level) VALUES (?,?,?,?)');
    insWord.run('u1', '雨', 'japanese', 4);
    insWord.run('u1', 'かかわる', 'japanese', 4);
    insWord.run('u1', '行く', 'japanese', 4);

    db.prepare('INSERT INTO phrases (id, user_id, text, language, lesson_id, start_position, end_position, level) VALUES (?,?,?,?,?,?,?,?)')
      .run('P1', 'u1', '雨にもかかわらず行く', 'japanese', 'L1', 0, 5, 1);

    db.prepare('INSERT INTO writing_records (id, user_id, mode, language, draft) VALUES (?,?,?,?,?)')
      .run('WR1', 'u1', 'progressive', 'japanese', 'テスト');
    db.prepare('INSERT INTO writing_feedback_items (id, record_id, dimension, source_fragment, suggestion, explanation) VALUES (?,?,?,?,?,?)')
      .run('WF1', 'WR1', 'DIM-MORPHOLOGY', 'テスト', 'テストです', '说明');

    db.prepare('INSERT INTO discovery_sources (id, user_id, type, name, config, language, enabled) VALUES (?,?,?,?,?,?,?)')
      .run('S-on', 'u1', 'keyword', '科技', JSON.stringify({ keyword: 'tech' }), 'japanese', 1);
    db.prepare('INSERT INTO discovery_sources (id, user_id, type, name, config, language, enabled) VALUES (?,?,?,?,?,?,?)')
      .run('S-off', 'u1', 'keyword', '禁用源', JSON.stringify({ keyword: 'disabled_topic' }), 'japanese', 0);
    db.close();

    withCourseOwner('u1', () => {
      const first = lp.bootstrapFromReader('ja');
      expect(first.available).toBe(true);
      expect(first.grammarExposures).toBeGreaterThanOrEqual(1);
      expect(first.grammarFrictions).toBeGreaterThanOrEqual(1);
      expect(first.rewrites).toBe(1);
      expect(first.writingSignals).toBe(1);

      const p1 = lp.loadLearnerProfile('ja');
      expect(p1.grammar['ja-ni-mo-kakawarazu'].exposures).toBe(1);
      expect(p1.grammar['ja-ni-mo-kakawarazu'].frictions).toBe(1);
      expect(p1.domains.tech?.selfReported).toBe(0.15);
      expect(p1.domains.disabled_topic).toBeUndefined();

      // 第二次调用严格幂等：不会翻倍 exposures / frictions
      const second = lp.bootstrapFromReader('ja');
      expect(second.available).toBe(true);
      expect(second.grammarExposures).toBe(0);
      expect(second.grammarFrictions).toBe(0);
      expect(second.rewrites).toBe(0);
      expect(second.writingSignals).toBe(0);
      const p2 = lp.loadLearnerProfile('ja');
      expect(p2.grammar['ja-ni-mo-kakawarazu'].exposures).toBe(1);
      expect(p2.grammar['ja-ni-mo-kakawarazu'].frictions).toBe(1);
    });
  });
});
