// 学习者状态侧持久化测试（设计文档 §14.3 C / §14.4）：默认值、落盘 roundtrip、
// 损坏容错、按 lang 隔离、构式 level 演化、patternCoverage 偏序向下闭合、
// 篇章观测单调性、领域 EMA 与中性值、θ clamp，以及 bootstrapFromReader 的
// 「无库 / 有库」两条分支。
//
// 测什么/为什么：
//   这份状态文件是四维理解度里「人」的那一侧的事实源。它的写入口径一旦错了
//   （level 门槛松紧、comfortCps 被失败样本推高、把自报兴趣当成真实观测），
//   下游合取阻塞模型会系统性高估学习者，而且界面上没有任何迹象——所以这里
//   逐条锁定数值口径，而不是只测「不抛」。
//
// 隔离手段：顶层把各存储路径 env 指到 fs.mkdtempSync 临时目录、删除密钥 env，
//   beforeAll 里 await import() 动态加载被测模块（import 期会快照路径，必须先设 env）。
//   bootstrap 的「有库」分支用 better-sqlite3 在临时 LINGQ_DATA_DIR 下按
//   src/db/schema.sql 自建最小库并只插三张表的行，不碰真实 reader 数据；
//   本模块零网络，无需 stub fetch。
import { withCourseOwner } from './account-context';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'learner-profile-'));
process.env.PROGRESS_STORE_PATH = path.join(tmp, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmp, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmp, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmp, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmp, 'runtime');
process.env.TYPESAFE_CONFIG_PATH = path.join(tmp, 'typesafe.json');
process.env.JEV_CACHE_DIR = path.join(tmp, 'jev-cache');
process.env.CALIBRATION_PATH = path.join(tmp, 'calibration.jsonl');
process.env.LEARNER_PROFILE_PATH = path.join(tmp, 'learner-profile.json');
process.env.TEXT_DEMAND_CACHE_DIR = path.join(tmp, 'text-demand');
process.env.LINGQ_DATA_DIR = path.join(tmp, 'lingq');
delete process.env.STEPFUN_API_KEY;
delete process.env.TYPESAFE_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

const profilePath = process.env.LEARNER_PROFILE_PATH as string;
const dataDir = process.env.LINGQ_DATA_DIR as string;

type LearnerProfile = import('./learner-profile').LearnerProfile;
type LearnerProfileModule = typeof import('./learner-profile');

let lp: LearnerProfileModule;

beforeAll(async () => {
  // 动态 import：保证上面的 env 先于任何 import 期路径快照生效。
  lp = await import('./learner-profile');
});

beforeEach(() => {
  // 每个用例都从「无任何历史状态」开始：账本的写入口径才是测试对象，
  // 用例间共享一份文件会把上一条的 exposures/frictions 带进来。
  fs.writeFileSync(profilePath, JSON.stringify({ version: '1', profiles: {} }));
});

afterAll(() => {
  require(path.resolve(__dirname, '..', '..', '..', 'dist', 'db', 'database.js')).closeDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** 默认 discourse/theta 的字面值，多处断言复用。 */
function defaultDiscourse() {
  return { mu: 0.5, variance: 0.25, observations: 0, comfortCps: 6, cpsObservations: 0 };
}

describe('learner-profile：默认值与读取容错', () => {
  it('空文件 → 全部默认值，不抛', () => {
    const p: LearnerProfile = lp.loadLearnerProfile('ja');
    expect(p.version).toBe('1');
    expect(p.lang).toBe('ja');
    expect(p.grammar).toEqual({});
    expect(p.discourse).toEqual(defaultDiscourse());
    expect(p.domains).toEqual({});
    expect(p.theta).toEqual({ g: 0.3, w: 0.2 });
  });

  it('文件不存在 → 默认值（首次启动）', () => {
    fs.rmSync(profilePath, { force: true });
    expect(lp.loadLearnerProfile('ja').theta).toEqual({ g: 0.3, w: 0.2 });
  });

  it('不可解析的损坏文件 → 回落默认值，不抛', () => {
    fs.writeFileSync(profilePath, '{ 这不是 JSON，也不是一个对象');
    const p = lp.loadLearnerProfile('ja');
    expect(p.grammar).toEqual({});
    expect(p.discourse).toEqual(defaultDiscourse());
    expect(p.domains).toEqual({});
    expect(p.theta).toEqual({ g: 0.3, w: 0.2 });
  });

  it('字段类型损坏 / 越界 → 逐字段回落或收进值域，且仍可继续写', () => {
    fs.writeFileSync(profilePath, JSON.stringify({
      version: '1',
      profiles: { ja: { grammar: 'nope', discourse: { mu: 'x', comfortCps: 999 }, domains: [], theta: { g: 9, w: -3 } } },
    }));
    const p = lp.loadLearnerProfile('ja');
    expect(p.grammar).toEqual({});
    expect(p.domains).toEqual({});
    expect(p.discourse.mu).toBe(0.5);          // 坏类型回落默认
    expect(p.discourse.comfortCps).toBe(20);   // 越界值收进 [2,20]
    expect(p.theta.g).toBe(1);                 // 越界值收进 [0,1]
    expect(p.theta.w).toBe(0);
    // 容错读取之后写入照常工作（坏文件被完整重写）
    lp.recordGrammarExposure('ja', [{ id: 'ja-polite-past', label: '礼貌过去 〜ました', level: 1 }]);
    expect(lp.loadLearnerProfile('ja').grammar['ja-polite-past'].exposures).toBe(1);
  });

  it('grammar/domains 条目级损坏：坏条目丢弃，好条目保留', () => {
    fs.writeFileSync(profilePath, JSON.stringify({
      version: '1',
      profiles: { ja: { grammar: { good: { patternId: 'good', label: 'G', level: 3, exposures: 4, frictions: 0, updatedAt: 'x' }, bad: 'nope' } } },
    }));
    const p = lp.loadLearnerProfile('ja');
    expect(Object.keys(p.grammar)).toEqual(['good']);
    expect(p.grammar.good.level).toBe(3);
    expect(p.grammar.good.exposures).toBe(4);
  });
});

describe('learner-profile：落盘与按 lang 隔离', () => {
  it('roundtrip：{version, profiles} 结构、按 lang 隔离、原子替换不留 .tmp', () => {
    lp.recordGrammarExposure('ja', [{ id: 'ja-polite-past', label: '礼貌过去 〜ました', level: 1 }]);
    lp.recordGrammarExposure('de', [{ id: 'de-sub-weil', label: 'weil 从句', level: 2 }]);

    const raw = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as {
      version: string;
      profiles: Record<string, LearnerProfile>;
    };
    expect(raw.version).toBe('1');
    expect(Object.keys(raw.profiles).sort()).toEqual(['de', 'ja']);
    expect(raw.profiles.ja.grammar['ja-polite-past'].exposures).toBe(1);
    expect(raw.profiles.de.grammar['de-sub-weil'].exposures).toBe(1);
    // 先写 .tmp 再 rename：正常路径末尾不该留下临时文件
    expect(fs.existsSync(`${profilePath}.tmp`)).toBe(false);

    // ja 的写入不影响 de（按 lang 隔离）
    expect(lp.loadLearnerProfile('de').grammar['ja-polite-past']).toBeUndefined();
    expect(lp.loadLearnerProfile('fr').grammar).toEqual({});

    // 显式 save/load roundtrip
    const p = lp.loadLearnerProfile('ja');
    lp.saveLearnerProfile(p);
    expect(lp.loadLearnerProfile('ja').grammar['ja-polite-past'].exposures).toBe(1);
    expect(lp.loadLearnerProfile('ja').updatedAt).not.toBe('');
  });

  it('IO 失败静默：父路径是文件时读写都不抛', () => {
    const blocker = path.join(tmp, 'blocker');
    fs.writeFileSync(blocker, 'not a directory');
    const broken = path.join(blocker, 'learner-profile.json');
    const original = process.env.LEARNER_PROFILE_PATH;
    process.env.LEARNER_PROFILE_PATH = broken;
    try {
      // 旁路观测不能拖垮主链路：写失败静默、读回落默认值
      expect(() => lp.recordGrammarExposure('ja', [{ id: 'x', label: 'X', level: 1 }])).not.toThrow();
      expect(lp.loadLearnerProfile('ja').grammar).toEqual({});
    } finally {
      process.env.LEARNER_PROFILE_PATH = original;
    }
  });
});

describe('learner-profile：语法构式账本', () => {
  const pat = { id: 'ja-te-shimau', label: '完成/遗憾 〜てしまう', level: 2 };

  it('level 演化：3 次 exposure 无 friction → level 3', () => {
    for (let i = 0; i < 3; i++) lp.recordGrammarExposure('ja', [pat]);
    const st = lp.loadLearnerProfile('ja').grammar[pat.id];
    expect(st.exposures).toBe(3);
    expect(st.frictions).toBe(0);
    expect(st.level).toBe(3);
  });

  it('level 演化：6 次 exposure + 1 friction → level 4，且 friction 单独挡住 level 3', () => {
    for (let i = 0; i < 5; i++) lp.recordGrammarExposure('ja', [pat]);
    lp.recordGrammarExposure('ja', [pat], { friction: true });
    // exposures=5、frictions=1：还不够 4，也因 frictions!==0 拿不到 3 → 1
    expect(lp.loadLearnerProfile('ja').grammar[pat.id].level).toBe(1);
    lp.recordGrammarExposure('ja', [pat]);
    const st = lp.loadLearnerProfile('ja').grammar[pat.id];
    expect(st.exposures).toBe(6);
    expect(st.frictions).toBe(1);
    expect(st.level).toBe(4);
  });

  it('level 演化：friction 只累加 frictions，2 次卡壳封顶 2（再暴露也不升级）', () => {
    for (let i = 0; i < 3; i++) lp.recordGrammarExposure('ja', [pat]);
    lp.recordGrammarExposure('ja', [pat], { friction: true });
    expect(lp.loadLearnerProfile('ja').grammar[pat.id].level).toBe(1);
    lp.recordGrammarExposure('ja', [pat], { friction: true });
    const st = lp.loadLearnerProfile('ja').grammar[pat.id];
    expect(st.frictions).toBe(2);
    expect(st.exposures).toBe(3);   // 卡壳不冒充暴露
    expect(st.level).toBeLessThanOrEqual(2);
    // 反复卡壳的构式，之后大量无卡壳暴露也仍封顶 2
    for (let i = 0; i < 8; i++) lp.recordGrammarExposure('ja', [pat]);
    expect(lp.loadLearnerProfile('ja').grammar[pat.id].level).toBe(2);
  });

  it('patternCoverage 向下闭合：ledger 空、θ_g=0.3 时 level1 缺失构式 → 0.79', () => {
    expect(lp.patternCoverage('ja', [pat])).toBeCloseTo(0.79, 6);       // 0.7 + 0.3*0.3
    expect(lp.patternCoverage('ja', [{ id: 'y', label: 'Y', level: 3 }])).toBeCloseTo(0.15, 6); // 0.5*0.3
    expect(lp.patternCoverage('ja', [])).toBe(0.7);                     // 空输入中性
  });

  it('patternCoverage：账本里的构式按 level 映射（level 3 → 0.8）', () => {
    for (let i = 0; i < 3; i++) lp.recordGrammarExposure('ja', [pat]);
    expect(lp.loadLearnerProfile('ja').grammar[pat.id].level).toBe(3);
    expect(lp.patternCoverage('ja', [pat])).toBeCloseTo(0.8, 6);
    // 混合：一个已掌握 + 一个缺失的高级构式 → (0.8 + 0.15)/2
    expect(lp.patternCoverage('ja', [pat, { id: 'z', label: 'Z', level: 3 }])).toBeCloseTo(0.475, 6);
  });

  it('unseenPatterns：账本没有或 level<3 的入参构式，count 置 0 不编数', () => {
    lp.recordGrammarExposure('ja', [pat]);                                   // level 1
    for (let i = 0; i < 3; i++) {
      lp.recordGrammarExposure('ja', [{ id: 'ja-youni-suru', label: '目标设定 〜ようにする', level: 3 }]);
    }
    const unseen = lp.unseenPatterns('ja', [
      pat,
      { id: 'ja-youni-suru', label: '目标设定 〜ようにする', level: 3 },
      { id: 'ja-zaru-wo-enai', label: '不得不 〜ざるを得ない', level: 3 },
    ]);
    expect(unseen.map((p) => p.id)).toEqual(['ja-te-shimau', 'ja-zaru-wo-enai']);
    expect(unseen.every((p) => p.count === 0)).toBe(true);
    expect(unseen[0].label).toBe(pat.label);
  });

  it('grammarTheta 直接返回 θ_g', () => {
    expect(lp.grammarTheta('ja')).toBe(0.3);
    lp.updateThetas('ja', { g: 0.2 });
    expect(lp.grammarTheta('ja')).toBeCloseTo(0.5, 6);
  });
});

describe('learner-profile：篇章维度', () => {
  it('单调性：y 高 → mu 升、variance 降；cps 高且 understood → comfortCps 升', () => {
    const before = lp.loadLearnerProfile('ja').discourse;
    expect(before.mu).toBe(0.5);
    lp.recordDiscourseObservation('ja', { y: 1, speechCps: 10, understood: true });
    const after = lp.loadLearnerProfile('ja').discourse;
    expect(after.mu).toBeGreaterThan(before.mu);
    expect(after.variance).toBeLessThan(before.variance);
    expect(after.comfortCps).toBeGreaterThan(before.comfortCps);
    expect(after.observations).toBe(1);
    expect(after.cpsObservations).toBe(1);
    // 精确口径：mu = 0.5 + 0.2*(1-0.5) = 0.6；variance = 0.25*0.9；cps = 6 + 0.15*(10-6)
    expect(after.mu).toBeCloseTo(0.6, 6);
    expect(after.variance).toBeCloseTo(0.225, 6);
    expect(after.comfortCps).toBeCloseTo(6.6, 6);
  });

  it('y 低 → mu 降；步长限幅让 mu 单调逼近而不越界', () => {
    lp.recordDiscourseObservation('ja', { y: 0 });
    expect(lp.discourseMu('ja')).toBeCloseTo(0.4, 6);   // 0.5 + 0.2*(0-0.5)
    for (let i = 0; i < 10; i++) lp.recordDiscourseObservation('ja', { y: 0 });
    // 每步只走 20%：0.4*0.8^10 ≈ 0.043，是逼近而不是一次归零
    expect(lp.discourseMu('ja')).toBeCloseTo(0.043, 3);
    expect(lp.discourseMu('ja')).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) lp.recordDiscourseObservation('ja', { y: 1 });
    expect(lp.discourseMu('ja')).toBeLessThan(1);
    expect(lp.discourseMu('ja')).toBeGreaterThan(0.9);
  });

  it('没听懂的语速样本不推进 comfortCps（卡壳证据 ≠ 舒适区证据）', () => {
    lp.recordDiscourseObservation('ja', { y: 0.25, speechCps: 12, understood: false });
    const d = lp.loadLearnerProfile('ja').discourse;
    expect(d.comfortCps).toBe(6);
    expect(d.cpsObservations).toBe(0);
    expect(d.observations).toBe(1);
    expect(d.mu).toBeLessThan(0.5);
    // speechCps 为 null/缺省同样不推进
    lp.recordDiscourseObservation('ja', { y: 0.9, speechCps: null });
    expect(lp.loadLearnerProfile('ja').discourse.cpsObservations).toBe(0);
  });

  it('comfortCps clamp [2,20]、variance 下限 0.01', () => {
    for (let i = 0; i < 60; i++) lp.recordDiscourseObservation('ja', { y: 1, speechCps: 30, understood: true });
    expect(lp.comfortCps('ja')).toBe(20);
    for (let i = 0; i < 200; i++) lp.recordDiscourseObservation('ja', { y: 1, speechCps: 0.1, understood: true });
    expect(lp.comfortCps('ja')).toBe(2);
    expect(lp.discourseVariance('ja')).toBe(0.01);
  });
});

describe('learner-profile：领域维度与 θ', () => {
  it('recordDomainOutcome：两次 0.9 → familiarity≈0.9 且 completed=2', () => {
    lp.recordDomainOutcome('ja', ['daily'], 0.9);
    lp.recordDomainOutcome('ja', ['daily'], 0.9);
    const st = lp.loadLearnerProfile('ja').domains.daily;
    expect(st.observations).toBe(2);
    expect(st.completed).toBe(2);
    expect(st.avgOutcome).toBeCloseTo(0.9, 6);
    expect(st.familiarity).toBeCloseTo(0.9, 6);
    expect(lp.domainFamiliarity('ja', ['daily'])).toBeCloseTo(0.9, 6);
  });

  it('avgOutcome 走 EMA（新样本权重 0.3），completed 只计 >=0.7', () => {
    lp.recordDomainOutcome('ja', ['daily'], 1);
    lp.recordDomainOutcome('ja', ['daily'], 0.5);
    const st = lp.loadLearnerProfile('ja').domains.daily;
    expect(st.avgOutcome).toBeCloseTo(0.85, 6);   // 1 + 0.3*(0.5-1)
    expect(st.completed).toBe(1);                 // 只有第一次过 0.7 线
    expect(st.observations).toBe(2);
  });

  it('domainFamiliarity：空 domains 中性 0.5，未消费过的领域 0', () => {
    expect(lp.domainFamiliarity('ja', [])).toBe(0.5);
    expect(lp.domainFamiliarity('ja', ['news_econ'])).toBe(0);
    // 多个领域取最大值
    lp.recordDomainOutcome('ja', ['daily'], 0.4);
    lp.recordDomainOutcome('ja', ['tech'], 0.95);
    expect(lp.domainFamiliarity('ja', ['daily', 'tech'])).toBeCloseTo(0.95, 6);
  });

  it('setDomainSelfReport 弱先验：observations 保持 0，真实消费后让位给 EMA', () => {
    lp.setDomainSelfReport('ja', 'news_econ', 0.15);
    const st = lp.loadLearnerProfile('ja').domains.news_econ;
    expect(st.selfReported).toBe(0.15);
    expect(st.observations).toBe(0);
    expect(st.familiarity).toBe(0.15);
    lp.recordDomainOutcome('ja', ['news_econ'], 0.8);
    const after = lp.loadLearnerProfile('ja').domains.news_econ;
    expect(after.observations).toBe(1);
    expect(after.familiarity).toBeCloseTo(0.8, 6);
    expect(after.selfReported).toBe(0.15);   // 自报值本身保留，不抹
    // 自报值越界时收进 [0,1]
    lp.setDomainSelfReport('ja', 'culture', 5);
    expect(lp.loadLearnerProfile('ja').domains.culture.selfReported).toBe(1);
  });

  it('updateThetas clamp 到 [0,1]', () => {
    expect(lp.grammarTheta('ja')).toBe(0.3);
    expect(lp.domainTheta('ja')).toBe(0.2);
    lp.updateThetas('ja', { g: 0.1, w: 0.05 });
    expect(lp.grammarTheta('ja')).toBeCloseTo(0.4, 6);
    expect(lp.domainTheta('ja')).toBeCloseTo(0.25, 6);
    lp.updateThetas('ja', { g: 5 });
    expect(lp.grammarTheta('ja')).toBe(1);
    lp.updateThetas('ja', { g: -5 });
    expect(lp.grammarTheta('ja')).toBe(0);
    lp.updateThetas('ja', { w: -1 });
    expect(lp.domainTheta('ja')).toBe(0);
    // 只传一个维度时另一个不动
    lp.updateThetas('ja', { g: 0.5 });
    expect(lp.domainTheta('ja')).toBe(0);
  });
});

describe('learner-profile：bootstrapFromReader 存量信号回收', () => {
  it('临时 LINGQ_DATA_DIR 下无库 → available:false 不抛，且不留下任何状态', () => {
    let result!: ReturnType<typeof lp.bootstrapFromReader>;
    expect(() => { result = lp.bootstrapFromReader('ja'); }).not.toThrow();
    expect(result.available).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.grammarExposures).toBe(0);
    expect(result.domains).toBe(0);
    const p = lp.loadLearnerProfile('ja');
    expect(p.grammar).toEqual({});
    expect(p.domains).toEqual({});
  });

  it('有库时：回收 lesson_tokens 构式暴露与 keyword 订阅源领域先验', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Database = require('better-sqlite3');
    const db = new Database(path.join(dataDir, 'lingq.db'));
    // 与生产同一份 schema：dist 的 getDatabase() 打开时还要跑一遍迁移，
    // 表结构不全会让索引迁移失败
    db.exec(fs.readFileSync(path.resolve(__dirname, '..', '..', 'db', 'schema.sql'), 'utf8'));
    db.prepare('INSERT INTO lessons (id, user_id, title, language, content) VALUES (?,?,?,?,?)')
      .run('L-ja', 'u1', '日语课文', 'japanese', '食べました。行かなければならない。');
    // 语种不符的课文必须被跳过，否则会把德语句式记到日语账本上
    db.prepare('INSERT INTO lessons (id, user_id, title, language, content) VALUES (?,?,?,?,?)')
      .run('L-de', 'u1', 'Deutsch', 'german', 'Ich bleibe zuhause, weil ich krank bin.');
    const insTok = db.prepare(
      'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index, part_of_speech, base_form) VALUES (?,?,?,?,?,?)',
    );
    const tokens: Array<[number, string, string, string]> = [
      [0, '食べ', '動詞', '食べる'],
      [1, 'まし', '助動詞', 'ます'],
      [2, 'た', '助動詞', 'た'],
      [0, '行か', '動詞', '行く'],
      [1, 'なけれ', '助動詞', 'ない'],
      [2, 'ば', '助動詞', 'ば'],
      [3, 'なら', '助動詞', 'なる'],
      [4, 'ない', '助動詞', 'ない'],
    ];
    tokens.forEach(([si, text, pos, base], i) => insTok.run('L-ja', text, i, si, pos, base));
    const insSrc = db.prepare(
      'INSERT INTO discovery_sources (id, user_id, type, name, config, language) VALUES (?,?,?,?,?,?)',
    );
    insSrc.run('S1', 'u1', 'keyword', '经济新闻', JSON.stringify({ keyword: 'news_econ' }), 'japanese');
    insSrc.run('S2', 'u1', 'rss', '某站', JSON.stringify({ url: 'https://example.com' }), 'japanese'); // 非 keyword
    insSrc.run('S3', 'u1', 'keyword', '德语新闻', JSON.stringify({ keyword: 'de_news' }), 'german');   // 语种不符
    db.close();

    withCourseOwner('u1', () => {
      const result = lp.bootstrapFromReader('ja');
      expect(result.available).toBe(true);
      expect(result.error).toBeNull();
      expect(result.grammarExposures).toBeGreaterThanOrEqual(1);
      expect(result.domains).toBe(1);

      const p = lp.loadLearnerProfile('ja');
      // 每课一次曝光事件：本篇命中的构式以 exposures=1、level=1 落在账本上
      expect(p.grammar['ja-polite-past'].exposures).toBe(1);
      expect(p.grammar['ja-polite-past'].level).toBe(1);
      expect(p.grammar['ja-polite-past'].label).toBe('礼貌过去 〜ました');
      expect(result.grammarExposures).toBe(Object.keys(p.grammar).length);
      // 领域只收 keyword 源、且只收本语种；弱先验 observations 保持 0
      expect(Object.keys(p.domains)).toEqual(['news_econ']);
      expect(p.domains.news_econ.selfReported).toBe(0.15);
      expect(p.domains.news_econ.observations).toBe(0);
      expect(p.domains.news_econ.familiarity).toBe(0.15);
    });
  });
});
