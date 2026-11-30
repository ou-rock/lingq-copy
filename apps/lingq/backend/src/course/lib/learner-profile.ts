// 学习者状态侧持久化（设计文档 §14.3 C / §14.4）：四维可测理解度里「人」的那一侧。
//
// 为什么需要它：理解度闭环此前只有文本侧输入（词库 + 词组），而学习行为本身
// 几乎全部丢弃在组件 state 里——学了多少、卡在哪，都不反馈到之后的学习。
// 这里把三类零人工标注信号落到同一份按 lang 隔离的状态文件：
//   · learner_grammar   构式账本（exposures / frictions / level / patternLevel）与全局 θ_g
//   · learner_discourse 篇章理解 mu / 后验方差 / 听力舒适语速 comfortCps
//   · learner_domains   题材熟悉度（真实消费驱动 + 自报弱先验冷启动）
// 数据落点覆盖 §14.3 的全部三条来源：
//   1. 存量信号回收（幂等 bootstrapFromReader：lessons+lesson_tokens / phrases /
//      认知极简版 rewrite / writing_feedback_items / discovery_sources）
//   2. 日常学习旁路观测（record* 系列 + reader 服务实时 hook）
//   3. 低摩擦探针回执与在线 IRT 更新（applyOnlineIrtUpdate / recordDiscourseObservation）
//
// 三条刚性原则：
//   1. 双侧解耦：本模块只写「人」的状态，绝不触碰文本需求 β(s)。
//   2. 粒度分层：构式按掌握等级 level 1..4 记账（level>=3 才算「已掌握」），
//      同时保留构式客观难度 patternLevel 1..5 以驱动偏序向下闭合与 θ_g 推算。
//   3. 诚实不确定度：observations / variances 原样保留，调用方据此标注
//      basis: "observed" | "text_prior"（n<3 不得伪装成已诊断能力）。
import fs from 'node:fs';
import path from 'node:path';
import * as sharedNs from '@langrock/shared';
import { accountFile, courseOwner } from './account-context';
import { RUNTIME_DIR, REPO_ROOT } from '../paths';
import { extractGrammarPatterns, type GrammarPattern, type GrammarToken } from './grammar-patterns';
import { inferDomainsFromText } from '../comprehension';

const languagesNs = sharedNs as unknown as {
  languages: { toTargetLanguage(code: string): string | null };
};

// ─── 导出契约（设计 §14.3 C） ───

/** 单条语法构式的账本条目（与 words 表的 level 4 同构：学到 + 不卡壳才算掌握）。 */
export interface GrammarPatternState {
  patternId: string;
  label: string;
  /** 学习者掌握等级 1..4（level>=3 计为已掌握）。 */
  level: number;
  /** 构式本身的客观难度等级 1..5（JLPT N5..N1 / CEFR A1..C1），供偏序闭合推算 θ_g。 */
  patternLevel?: number;
  exposures: number;
  frictions: number;
  updatedAt: string;
}

/** 篇章维度状态：mu 为理解能力估计，variance 决定置信度，comfortCps 为舒适语速。 */
export interface DiscourseState {
  mu: number;
  variance: number;
  observations: number;
  comfortCps: number;
  cpsObservations: number;
}

/** 单题材状态：completed 为完成数，avgOutcome 为真实回执 EMA，selfReported 为冷启动弱先验。 */
export interface DomainState {
  completed: number;
  avgOutcome: number;
  selfReported: number;
  familiarity: number;
  observations: number;
}

/** 非词汇三维的后验方差（供 §14.4 无显式归因时按 r_k ∝ variance_k · b_k 分配更新梯度）。 */
export interface DimensionVariances {
  g: number;
  d: number;
  w: number;
}

/** 语法与领域的显式观测次数（与 discourse.observations 并列，驱动 observations < 3 标 text_prior）。 */
export interface DimensionObservations {
  g: number;
  w: number;
}

/** 幂等 bootstrap 已回收的 ID 记录，防止重复调用翻倍 exposures。 */
export interface BootstrapCursor {
  lessons: string[];
  phrases: string[];
  rewrites: string[];
  writings: string[];
}

export interface LearnerProfile {
  version: string;
  lang: string;
  grammar: Record<string, GrammarPatternState>;
  discourse: DiscourseState;
  domains: Record<string, DomainState>;
  theta: { g: number; w: number };
  variances?: DimensionVariances;
  observations?: DimensionObservations;
  bootstrapped?: BootstrapCursor;
  updatedAt: string;
}

/** bootstrapFromReader 的回收结果（失败时 available:false + error，绝不抛）。 */
export interface BootstrapResult {
  available: boolean;
  grammarExposures: number;
  grammarFrictions: number;
  domains: number;
  rewrites: number;
  writingSignals: number;
  error: string | null;
}

// ─── 持久化 ───

const VERSION = '1';

interface ProfileFile {
  version: string;
  profiles: Record<string, LearnerProfile>;
}

function runtimeDir(): string {
  const dataDir = process.env.IMMERSO_DATA_DIR?.trim();
  return dataDir ? path.resolve(dataDir) : RUNTIME_DIR;
}

function filePath(): string {
  const override = process.env.LEARNER_PROFILE_PATH?.trim();
  return accountFile(override ? path.resolve(override) : path.join(runtimeDir(), 'learner-profile.json'));
}

function defaultDiscourse(): DiscourseState {
  return { mu: 0.5, variance: 0.25, observations: 0, comfortCps: 6.0, cpsObservations: 0 };
}

function defaultVariances(): DimensionVariances {
  return { g: 0.25, d: 0.25, w: 0.25 };
}

function defaultObservations(): DimensionObservations {
  return { g: 0, w: 0 };
}

function defaultBootstrapped(): BootstrapCursor {
  return { lessons: [], phrases: [], rewrites: [], writings: [] };
}

function defaultProfile(lang: string): LearnerProfile {
  return {
    version: VERSION,
    lang,
    grammar: {},
    discourse: defaultDiscourse(),
    domains: {},
    theta: { g: 0.3, w: 0.2 },
    variances: defaultVariances(),
    observations: defaultObservations(),
    bootstrapped: defaultBootstrapped(),
    updatedAt: new Date().toISOString(),
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function normalizeGrammarEntry(raw: unknown): GrammarPatternState | null {
  if (!isPlainObject(raw)) return null;
  const entry: GrammarPatternState = {
    patternId: String(raw.patternId ?? ''),
    label: String(raw.label ?? ''),
    level: num(raw.level, 1),
    exposures: num(raw.exposures, 0),
    frictions: num(raw.frictions, 0),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
  if (typeof raw.patternLevel === 'number' && Number.isFinite(raw.patternLevel)) {
    entry.patternLevel = clamp(raw.patternLevel, 1, 5);
  }
  return entry;
}

function normalizeDomainEntry(raw: unknown): DomainState | null {
  if (!isPlainObject(raw)) return null;
  return {
    completed: num(raw.completed, 0),
    avgOutcome: num(raw.avgOutcome, 0),
    selfReported: num(raw.selfReported, 0),
    familiarity: num(raw.familiarity, 0),
    observations: num(raw.observations, 0),
  };
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
}

function normalizeProfile(lang: string, raw: unknown): LearnerProfile {
  const base = defaultProfile(lang);
  if (!isPlainObject(raw)) return base;
  const grammar: Record<string, GrammarPatternState> = {};
  if (isPlainObject(raw.grammar)) {
    for (const [id, entry] of Object.entries(raw.grammar)) {
      const st = normalizeGrammarEntry(entry);
      if (st && id) grammar[id] = st;
    }
  }
  const domains: Record<string, DomainState> = {};
  if (isPlainObject(raw.domains)) {
    for (const [name, entry] of Object.entries(raw.domains)) {
      const st = normalizeDomainEntry(entry);
      if (st && name) domains[name] = st;
    }
  }
  const discourse = isPlainObject(raw.discourse) ? raw.discourse : {};
  const theta = isPlainObject(raw.theta) ? raw.theta : {};
  const variances = isPlainObject(raw.variances) ? raw.variances : {};
  const observations = isPlainObject(raw.observations) ? raw.observations : {};
  const boot = isPlainObject(raw.bootstrapped) ? raw.bootstrapped : {};
  const discVar = Math.max(0.01, num(discourse.variance, base.discourse.variance));
  return {
    version: VERSION,
    lang,
    grammar,
    domains,
    discourse: {
      mu: clamp01(num(discourse.mu, base.discourse.mu)),
      variance: discVar,
      observations: Math.max(0, num(discourse.observations, 0)),
      comfortCps: clamp(num(discourse.comfortCps, base.discourse.comfortCps), 2, 20),
      cpsObservations: Math.max(0, num(discourse.cpsObservations, 0)),
    },
    theta: {
      g: clamp01(num(theta.g, base.theta.g)),
      w: clamp01(num(theta.w, base.theta.w)),
    },
    variances: {
      g: Math.max(0.01, num(variances.g, 0.25)),
      d: Math.max(0.01, num(variances.d, discVar)),
      w: Math.max(0.01, num(variances.w, 0.25)),
    },
    observations: {
      g: Math.max(0, num(observations.g, 0)),
      w: Math.max(0, num(observations.w, 0)),
    },
    bootstrapped: {
      lessons: strList(boot.lessons),
      phrases: strList(boot.phrases),
      rewrites: strList(boot.rewrites),
      writings: strList(boot.writings),
    },
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
  };
}

function loadFile(): ProfileFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), 'utf8')) as unknown;
    if (!isPlainObject(parsed) || !isPlainObject(parsed.profiles)) {
      return { version: VERSION, profiles: {} };
    }
    return {
      version: String(parsed.version ?? VERSION),
      profiles: parsed.profiles as Record<string, LearnerProfile>,
    };
  } catch {
    return { version: VERSION, profiles: {} };
  }
}

function saveFile(file: ProfileFile): void {
  if (process.env.VITEST && !process.env.LEARNER_PROFILE_PATH?.trim() && !process.env.IMMERSO_DATA_DIR?.trim()) {
    return;
  }
  const target = filePath();
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(file, null, 2));
    fs.renameSync(tmp, target);
  } catch { /* 旁路观测，失败不影响主链路 */ }
}

export function loadLearnerProfile(lang: string): LearnerProfile {
  return normalizeProfile(lang, loadFile().profiles[lang]);
}

export function saveLearnerProfile(p: LearnerProfile): void {
  const file = loadFile();
  file.version = VERSION;
  file.profiles[p.lang] = p;
  saveFile(file);
}

function mutateProfile<T>(lang: string, fn: (p: LearnerProfile) => T): T {
  const file = loadFile();
  const profile = normalizeProfile(lang, file.profiles[lang]);
  const result = fn(profile);
  profile.updatedAt = new Date().toISOString();
  file.profiles[lang] = profile;
  saveFile(file);
  return result;
}

// ─── 语法构式账本 ───

function evolveLevel(exposures: number, frictions: number): number {
  if (exposures >= 6 && frictions <= 1) return 4;
  if (exposures >= 3 && frictions === 0) return 3;
  if (frictions >= 2) return 2;
  return 1;
}

const LEDGER_LEVEL_VALUE: Record<number, number> = { 1: 0.25, 2: 0.5, 3: 0.8, 4: 0.97 };

function ledgerCoverage(level: number): number {
  return LEDGER_LEVEL_VALUE[level] ?? (level >= 4 ? 0.97 : 0.25);
}

/**
 * 由已掌握构式（level >= 3）的客观难度分布推算全局语法能力 θ_g（§14.3 C 偏序向下闭合）：
 *   - 仅当账本中出现多条高阶已掌握构式（patternLevel >= 3 且 >= 2 条，或任意 N2/N1 level>=4 已掌握）
 *     时才抬升 θ_g，避免单条 N5/N4 基础构式误把初学者高估成高级水平；
 *   - 反复卡壳（frictions > exposures）则对 θ_g 施加温和下调。
 */
export function deriveGrammarThetaFromLedger(profile: LearnerProfile): number {
  const entries = Object.values(profile.grammar);
  const mastered = entries.filter((st) => st.level >= 3);
  const highMastered = mastered.filter((st) => (st.patternLevel ?? 1) >= 3);
  const advancedMastered = mastered.filter((st) => (st.patternLevel ?? 1) >= 4);

  if (advancedMastered.length >= 1 || highMastered.length >= 3) {
    // 难度加权平均（1..5 → 0.2..0.95）+ 广度置信系数（随已掌握条数趋近 1）
    let weightSum = 0;
    let levelSum = 0;
    for (const st of mastered) {
      const pLv = clamp(st.patternLevel ?? 1, 1, 5);
      const w = pLv * (st.level >= 4 ? 1.2 : 1.0);
      weightSum += w;
      levelSum += pLv * w;
    }
    const weightedLv = weightSum > 0 ? levelSum / weightSum : 1;
    const rawAbility = clamp01(0.15 + ((weightedLv - 1) / 4) * 0.8);
    const breadth = Math.min(1, mastered.length / 5);
    return clamp01(0.3 + (rawAbility - 0.3) * (0.55 + 0.45 * breadth));
  }
  return profile.theta.g;
}

/** 统计语法账本的总真实观测次数（显式观测 + 账本累计曝光/卡壳）。 */
export function grammarObservationCount(profile: LearnerProfile): number {
  let ledgerObs = 0;
  for (const st of Object.values(profile.grammar)) {
    ledgerObs += st.exposures + st.frictions;
  }
  return Math.max(profile.observations?.g ?? 0, ledgerObs);
}

/**
 * 记录一次语法构式暴露（或卡壳），并联动更新构式客观难度 patternLevel、方差与 θ_g。
 */
export function recordGrammarExposure(
  lang: string,
  patterns: Array<{ id: string; label: string; level: number }>,
  opts?: { friction?: boolean },
): void {
  if (!patterns.length) return;
  mutateProfile(lang, (p) => {
    const vars = p.variances ?? defaultVariances();
    const obs = p.observations ?? defaultObservations();
    let changed = false;
    for (const pat of patterns) {
      const id = String(pat.id || '').trim();
      if (!id) continue;
      changed = true;
      const pLevel = clamp(num(pat.level, 1), 1, 5);
      const st = p.grammar[id] ?? {
        patternId: id,
        label: pat.label,
        level: 1,
        patternLevel: pLevel,
        exposures: 0,
        frictions: 0,
        updatedAt: '',
      };
      st.label = pat.label || st.label;
      st.patternLevel = pLevel;
      if (opts?.friction) st.frictions += 1;
      else st.exposures += 1;
      st.level = evolveLevel(st.exposures, st.frictions);
      st.updatedAt = new Date().toISOString();
      p.grammar[id] = st;
    }
    if (changed) {
      obs.g += 1;
      vars.g = Math.max(0.01, vars.g * 0.94);
      p.observations = obs;
      p.variances = vars;
      const derived = deriveGrammarThetaFromLedger(p);
      if (opts?.friction) {
        p.theta.g = clamp01(Math.min(p.theta.g, derived));
      } else if (derived > p.theta.g) {
        p.theta.g = clamp01(derived);
      }
    }
  });
}

/**
 * 一组构式的平均掌握度（带偏序向下闭合）。
 */
export function patternCoverage(
  lang: string,
  patterns: Array<{ id: string; label: string; level: number }>,
  profileOverride?: LearnerProfile,
): number {
  if (!patterns.length) return 0.7;
  const profile = profileOverride ?? loadLearnerProfile(lang);
  const thetaG = clamp01(profile.theta.g);
  let sum = 0;
  for (const pat of patterns) {
    const st = profile.grammar[pat.id];
    if (st) {
      sum += ledgerCoverage(st.level);
      continue;
    }
    sum += pat.level <= 2 ? 0.7 + 0.3 * thetaG : 0.5 * thetaG;
  }
  return sum / patterns.length;
}

/**
 * 本篇未掌握构式：账本没有、或 level<3（供 /library/plan 提示）。
 * 偏序向下闭合豁免：当全局语法能力 θ_g >= 0.7 且构式为 N5/N4 基础档（level<=2）
 * 且账本里无卡壳记录时，视为已被向下闭合覆盖，不再当作未掌握缺口。
 */
export function unseenPatterns(
  lang: string,
  patterns: Array<{ id: string; label: string; level: number }>,
  profileOverride?: LearnerProfile,
): GrammarPattern[] {
  const profile = profileOverride ?? loadLearnerProfile(lang);
  const thetaG = clamp01(profile.theta.g);
  const out: GrammarPattern[] = [];
  for (const pat of patterns) {
    const st = profile.grammar[pat.id];
    if (st && st.level >= 3) continue;
    if (!st && pat.level <= 2 && thetaG >= 0.7) continue;
    out.push({ id: pat.id, label: pat.label, level: pat.level, count: 0 });
  }
  return out;
}

// ─── 篇章维度 ───

export function recordDiscourseObservation(
  lang: string,
  obs: { y: number; speechCps?: number | null; understood?: boolean },
): void {
  mutateProfile(lang, (p) => {
    const d = p.discourse;
    const vars = p.variances ?? defaultVariances();
    const y = clamp01(num(obs.y, d.mu));
    d.mu = clamp01(d.mu + clamp(0.2 * (y - d.mu), -0.2, 0.2));
    d.variance = Math.max(0.01, d.variance * (1 - 0.1));
    vars.d = d.variance;
    p.variances = vars;
    d.observations += 1;
    if (obs.speechCps != null && obs.understood !== false) {
      const cps = num(obs.speechCps, d.comfortCps);
      d.comfortCps = clamp(d.comfortCps + 0.15 * (cps - d.comfortCps), 2, 20);
      d.cpsObservations += 1;
    }
  });
}

export function discourseMu(lang: string): number {
  return clamp01(loadLearnerProfile(lang).discourse.mu);
}

export function comfortCps(lang: string): number {
  return clamp(loadLearnerProfile(lang).discourse.comfortCps, 2, 20);
}

export function discourseVariance(lang: string): number {
  return Math.max(0.01, loadLearnerProfile(lang).discourse.variance);
}

// ─── 领域维度 ───

function refreshFamiliarity(st: DomainState): void {
  st.familiarity = st.observations > 0 ? clamp01(st.avgOutcome) : st.selfReported;
}

function emptyDomain(): DomainState {
  return { completed: 0, avgOutcome: 0, selfReported: 0, familiarity: 0, observations: 0 };
}

export function recordDomainOutcome(lang: string, domains: string[], outcome: number): void {
  if (!domains.length) return;
  const clampedOutcome = clamp01(num(outcome, 0.5));
  mutateProfile(lang, (p) => {
    const vars = p.variances ?? defaultVariances();
    const obs = p.observations ?? defaultObservations();
    let updated = false;
    for (const raw of domains) {
      const name = String(raw || '').trim();
      if (!name) continue;
      updated = true;
      const st = p.domains[name] ?? emptyDomain();
      st.avgOutcome = st.observations === 0 ? clampedOutcome : st.avgOutcome + 0.3 * (clampedOutcome - st.avgOutcome);
      st.observations += 1;
      if (clampedOutcome >= 0.7) st.completed += 1;
      refreshFamiliarity(st);
      p.domains[name] = st;
    }
    if (updated) {
      obs.w += 1;
      vars.w = Math.max(0.01, vars.w * 0.9);
      p.observations = obs;
      p.variances = vars;
      const observedDomains = Object.values(p.domains).filter((d) => d.observations > 0);
      if (observedDomains.length) {
        p.theta.w = clamp01(
          observedDomains.reduce((sum, d) => sum + d.familiarity, 0) / observedDomains.length,
        );
      }
    }
  });
}

export function setDomainSelfReport(lang: string, domain: string, familiarity: number): void {
  const name = String(domain || '').trim();
  if (!name) return;
  mutateProfile(lang, (p) => {
    const st = p.domains[name] ?? emptyDomain();
    st.selfReported = clamp01(num(familiarity, st.selfReported));
    refreshFamiliarity(st);
    p.domains[name] = st;
  });
}

/** 一组题材里的最高熟悉度；无题材信息时返回 0.5 中性（保持既有契约）。 */
export function domainFamiliarity(lang: string, domains: string[]): number {
  if (!domains.length) return 0.5;
  const profile = loadLearnerProfile(lang);
  let best = 0;
  for (const raw of domains) {
    const st = profile.domains[String(raw || '').trim()];
    if (st) best = Math.max(best, clamp01(st.familiarity));
  }
  return best;
}

/**
 * 加权领域熟悉度（§14.4 IRT 领域侧输入 θ_{u,w}）：
 * 按 s.domains 依次降权（主领域 1.0，次领域 0.5），无题材时返回 0.5 中性。
 */
export function weightedDomainFamiliarity(
  profile: LearnerProfile,
  domains: string[],
): { familiarity: number; observations: number; hasPrior: boolean } {
  if (!domains.length) {
    return { familiarity: 0.5, observations: profile.observations?.w ?? 0, hasPrior: false };
  }
  let wSum = 0;
  let valSum = 0;
  let obsSum = 0;
  let hasPrior = false;
  domains.forEach((raw, idx) => {
    const name = String(raw || '').trim();
    if (!name) return;
    const weight = idx === 0 ? 1.0 : 0.5;
    const st = profile.domains[name];
    wSum += weight;
    if (st) {
      valSum += weight * clamp01(st.familiarity);
      obsSum += st.observations;
      if (st.selfReported > 0 || st.observations > 0) hasPrior = true;
    }
  });
  return {
    familiarity: wSum > 0 ? clamp01(valSum / wSum) : 0.5,
    observations: obsSum,
    hasPrior,
  };
}

// ─── 全局 θ 与原子在线 IRT 状态更新 ───

export function grammarTheta(lang: string): number {
  return clamp01(loadLearnerProfile(lang).theta.g);
}

export function domainTheta(lang: string): number {
  return clamp01(loadLearnerProfile(lang).theta.w);
}

export function updateThetas(lang: string, delta: { g?: number; w?: number }): void {
  mutateProfile(lang, (p) => {
    if (delta.g != null) p.theta.g = clamp01(p.theta.g + num(delta.g, 0));
    if (delta.w != null) p.theta.w = clamp01(p.theta.w + num(delta.w, 0));
  });
}

export interface OnlineIrtStatePatch {
  deltaG?: number;
  deltaD?: number;
  deltaW?: number;
  gammaG?: number;
  gammaD?: number;
  gammaW?: number;
  incObsG?: number;
  incObsD?: number;
  incObsW?: number;
  comfortCpsTarget?: number | null;
  comfortCpsStep?: number;
}

/** 供 irt-comprehension.ts 原子提交在线贝叶斯/Elo 更新（一次读改写，避免并发覆盖）。 */
export function applyOnlineIrtStatePatch(lang: string, patch: OnlineIrtStatePatch): LearnerProfile {
  return mutateProfile(lang, (p) => {
    const vars = p.variances ?? defaultVariances();
    const obs = p.observations ?? defaultObservations();

    if (patch.deltaG) p.theta.g = clamp01(p.theta.g + patch.deltaG);
    if (patch.deltaD) p.discourse.mu = clamp01(p.discourse.mu + patch.deltaD);
    if (patch.deltaW) p.theta.w = clamp01(p.theta.w + patch.deltaW);

    if (patch.gammaG) vars.g = Math.max(0.01, vars.g * (1 - clamp(patch.gammaG, 0, 0.5)));
    if (patch.gammaD) {
      p.discourse.variance = Math.max(0.01, p.discourse.variance * (1 - clamp(patch.gammaD, 0, 0.5)));
      vars.d = p.discourse.variance;
    }
    if (patch.gammaW) vars.w = Math.max(0.01, vars.w * (1 - clamp(patch.gammaW, 0, 0.5)));

    if (patch.incObsG) obs.g += patch.incObsG;
    if (patch.incObsD) p.discourse.observations += patch.incObsD;
    if (patch.incObsW) obs.w += patch.incObsW;

    if (patch.comfortCpsTarget != null && Number.isFinite(patch.comfortCpsTarget)) {
      const step = clamp(num(patch.comfortCpsStep, 0.15), 0.05, 0.4);
      p.discourse.comfortCps = clamp(
        p.discourse.comfortCps + step * (patch.comfortCpsTarget - p.discourse.comfortCps),
        2,
        20,
      );
      p.discourse.cpsObservations += 1;
    }

    p.variances = vars;
    p.observations = obs;
    return p;
  });
}

/** 实时写作反馈信号（DIM-MORPHOLOGY / DIM-ORDER → 语法弱项，DIM-REGISTER → 篇章语体弱项）。 */
export function recordWritingFeedbackSignals(
  lang: string,
  dimensions: string[],
): void {
  const courseLang = toCourseLang(lang);
  if (!courseLang || !dimensions.length) return;
  let grammarHits = 0;
  let discourseHits = 0;
  for (const dim of dimensions) {
    if (dim === 'DIM-MORPHOLOGY' || dim === 'DIM-ORDER') grammarHits += 1;
    else if (dim === 'DIM-REGISTER') discourseHits += 1;
  }
  if (!grammarHits && !discourseHits) return;
  applyOnlineIrtStatePatch(courseLang, {
    deltaG: grammarHits ? -0.02 * Math.min(3, grammarHits) : 0,
    gammaG: grammarHits ? 0.05 : 0,
    incObsG: grammarHits ? 1 : 0,
    deltaD: discourseHits ? -0.02 * Math.min(3, discourseHits) : 0,
    gammaD: discourseHits ? 0.05 : 0,
    incObsD: discourseHits ? 1 : 0,
  });
}

/** 实时认知极简降级信号（rewrite-service.ts 触发）：明确的非词汇/句法篇章负样本。 */
export function recordSimplifySignal(
  lang: string,
  tokens: GrammarToken[],
): void {
  const courseLang = toCourseLang(lang);
  if (!courseLang) return;
  if (tokens.length) {
    const patterns = extractGrammarPatterns([tokens], courseLang);
    if (patterns.length) {
      recordGrammarExposure(
        courseLang,
        patterns.map((p) => ({ id: p.id, label: p.label, level: p.level })),
        { friction: true },
      );
    }
  }
  applyOnlineIrtStatePatch(courseLang, {
    deltaG: -0.03,
    deltaD: -0.04,
    gammaG: 0.06,
    gammaD: 0.08,
    incObsG: 1,
    incObsD: 1,
  });
}

function toCourseLang(lang: string): 'ja' | 'de' | null {
  const l = String(lang || '').trim().toLowerCase();
  if (l === 'ja' || l.startsWith('ja-') || l === 'japanese') return 'ja';
  if (l === 'de' || l.startsWith('de-') || l === 'german') return 'de';
  return null;
}

// ─── 存量信号回收（幂等 bootstrapFromReader） ───

const READER_DIST = path.join(REPO_ROOT, 'apps', 'lingq', 'backend', 'dist');

function requireDist(...segments: string[]): any {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require(path.join(READER_DIST, ...segments));
}

interface TokenRow {
  text: string;
  position?: number;
  sentence_index: number;
  part_of_speech: string | null;
  base_form: string | null;
}

function toGrammarToken(row: TokenRow): GrammarToken {
  const text = String(row.text ?? '');
  const base = row.base_form ? String(row.base_form) : text;
  return {
    surface: text,
    key: base.toLowerCase(),
    pos: row.part_of_speech ? String(row.part_of_speech) : '',
    posDetail: '',
    base,
  };
}

function acceptedLanguages(lang: string): Set<string> {
  const target = languagesNs.languages.toTargetLanguage(lang);
  return new Set([lang, target || ''].filter(Boolean));
}

function lessonTokens(db: any, lessonService: any, lessonId: string): TokenRow[] {
  if (typeof lessonService.getLessonWithTokens === 'function') {
    const withTokens = lessonService.getLessonWithTokens(lessonId, courseOwner());
    const tokens: any[] = Array.isArray(withTokens?.tokens) ? withTokens.tokens : [];
    return tokens.map((t, idx) => ({
      text: String(t?.text ?? ''),
      position: Number(t?.position ?? idx),
      sentence_index: Number(t?.sentenceIndex ?? t?.sentence_index ?? 0) || 0,
      part_of_speech: t?.partOfSpeech ?? t?.part_of_speech ?? null,
      base_form: t?.baseForm ?? t?.base_form ?? null,
    }));
  }
  return db.prepare(
    'SELECT text, position, part_of_speech, base_form, sentence_index FROM lesson_tokens WHERE lesson_id = ? ORDER BY position',
  ).all(lessonId) as TokenRow[];
}

function keywordFromConfig(config: unknown): string | null {
  try {
    const parsed = typeof config === 'string' ? JSON.parse(config) : config;
    const name = String((parsed as { keyword?: unknown } | null)?.keyword ?? '').trim();
    return name || null;
  } catch {
    return null;
  }
}

function isContentWordRow(row: TokenRow, lang: string): boolean {
  const txt = String(row.text || '').trim();
  if (!txt || /^[\s\p{P}\p{S}]+$/u.test(txt)) return false;
  if (lang === 'ja') {
    const pos = String(row.part_of_speech || '');
    if (pos) return pos === '名詞' || pos === '動詞' || pos === '形容詞' || pos === '形状詞';
    return /[\u4e00-\u9fff\u30a0-\u30ff]/.test(txt);
  }
  return txt.length >= 3 && /[a-zA-ZäöüÄÖÜß]/.test(txt);
}

/**
 * 幂等回收仓库里已有的全部 5 类行为信号（§14.3 A）：
 *   1. `lessons` + `lesson_tokens` → 隐式语法构式暴露 + 专业领域消费记录（按 lessonId 去重）
 *   2. 标题含 `（认知极简版）` 的课文 → 认知降级负样本（按 lessonId 去重）
 *   3. `phrases` 关联 `words.level >= 4` → 内容词全会仍框选的高纯度非词汇语法卡壳（按 phraseId 去重）
 *   4. `writing_feedback_items`（DIM-MORPHOLOGY / DIM-ORDER / DIM-REGISTER）→ 产出侧语法/语体弱项（按 itemId 去重）
 *   5. `discovery_sources`（enabled != 0，keyword 弱先验 0.15，observations 保持 0）
 */
export function bootstrapFromReader(lang: string): BootstrapResult {
  const out: BootstrapResult = {
    available: false,
    grammarExposures: 0,
    grammarFrictions: 0,
    domains: 0,
    rewrites: 0,
    writingSignals: 0,
    error: null,
  };
  try {
    const userId = courseOwner();
    if (!userId) return { ...out, error: '未登录阅读器' };
    const dataDir = String(requireDist('runtime-paths.js').getDataDirectory());
    const dbFile = path.join(dataDir, 'lingq.db');
    if (!fs.existsSync(dbFile)) {
      out.error = `reader 库不存在：${dbFile}`;
      return out;
    }
    const db = requireDist('db', 'database.js').getDatabase();
    const lessonService = requireDist('services', 'lesson-service.js');
    const accepted = acceptedLanguages(lang);

    const existingProfile = loadLearnerProfile(lang);
    const doneLessons = new Set(existingProfile.bootstrapped?.lessons ?? []);
    const donePhrases = new Set(existingProfile.bootstrapped?.phrases ?? []);
    const doneRewrites = new Set(existingProfile.bootstrapped?.rewrites ?? []);
    const doneWritings = new Set(existingProfile.bootstrapped?.writings ?? []);
    const newLessonIds: string[] = [];
    const newPhraseIds: string[] = [];
    const newRewriteIds: string[] = [];
    const newWritingIds: string[] = [];

    // 1) lessons + lesson_tokens（语法构式暴露 + 专业领域历史 + 认知极简版检测）
    const lessons: any[] = typeof lessonService.listLessons === 'function' ? lessonService.listLessons(undefined, undefined, userId) : [];
    const written = new Set<string>();
    const domainHits = new Set<string>();
    for (const lesson of lessons) {
      if (!lesson?.id || !accepted.has(String(lesson.language ?? ''))) continue;
      const lid = String(lesson.id);
      const title = String(lesson.title ?? '');
      const content = String(lesson.content ?? '');

      // 检测认知极简版触发记录
      if (title.includes('（认知极简版）') && !doneRewrites.has(lid)) {
        doneRewrites.add(lid);
        newRewriteIds.push(lid);
        const rows = lessonTokens(db, lessonService, lid);
        recordSimplifySignal(lang, rows.map(toGrammarToken));
        out.rewrites += 1;
        continue;
      }

      if (doneLessons.has(lid)) continue;
      const rows = lessonTokens(db, lessonService, lid);
      if (!rows.length) continue;

      const bySentence = new Map<number, GrammarToken[]>();
      for (const row of rows) {
        const si = Number(row.sentence_index) || 0;
        const list = bySentence.get(si) ?? [];
        list.push(toGrammarToken(row));
        bySentence.set(si, list);
      }
      const streams = [...bySentence.keys()].sort((a, b) => a - b).map((k) => bySentence.get(k) as GrammarToken[]);
      const patterns = extractGrammarPatterns(streams, lang);
      if (patterns.length) {
        recordGrammarExposure(lang, patterns.map((p) => ({ id: p.id, label: p.label, level: p.level })));
        for (const p of patterns) written.add(p.id);
      }

      // 若课文显式命中专业领域（news_econ / tech / academic / culture），补充领域消费历史
      const inferred = inferDomainsFromText(`${title} ${content}`).filter((d) => d !== 'daily');
      if (inferred.length) {
        recordDomainOutcome(lang, inferred, 0.75);
        for (const d of inferred) domainHits.add(d);
      }

      doneLessons.add(lid);
      newLessonIds.push(lid);
    }
    out.grammarExposures = written.size;

    // 2) phrases：句内内容词全为 level>=4 仍框选 ⇒ 高纯度非词汇语法卡壳
    try {
      const knownRows: Array<{ text: string; language: string }> = db
        .prepare('SELECT text, language FROM words WHERE level >= 4 AND user_id = ?')
        .all(userId);
      const knownSet = new Set<string>();
      for (const r of knownRows) {
        if (!accepted.has(String(r.language ?? ''))) continue;
        knownSet.add(String(r.text ?? '').toLowerCase());
      }
      if (knownSet.size > 0) {
        const phraseRows: Array<{
          id: string;
          language: string;
          lesson_id: string;
          start_position: number;
          end_position: number;
        }> = db.prepare('SELECT id, language, lesson_id, start_position, end_position FROM phrases WHERE user_id = ? AND lesson_id IN (SELECT id FROM lessons WHERE user_id = ?)').all(userId, userId);
        const frictionIds = new Set<string>();
        for (const pr of phraseRows) {
          if (!pr?.id || donePhrases.has(pr.id) || !accepted.has(String(pr.language ?? ''))) continue;
          const spanTokens = db.prepare(
            `SELECT text, position, part_of_speech, base_form, sentence_index
             FROM lesson_tokens
             WHERE lesson_id = ? AND position >= ? AND position <= ?
             ORDER BY position`,
          ).all(pr.lesson_id, pr.start_position, pr.end_position) as TokenRow[];
          const contentRows = spanTokens.filter((r) => isContentWordRow(r, lang));
          if (contentRows.length > 0 && contentRows.every((r) => {
            const surf = String(r.text || '').toLowerCase();
            const base = String(r.base_form || '').toLowerCase();
            return knownSet.has(surf) || (!!base && knownSet.has(base));
          })) {
            const pats = extractGrammarPatterns([spanTokens.map(toGrammarToken)], lang);
            if (pats.length) {
              recordGrammarExposure(
                lang,
                pats.map((p) => ({ id: p.id, label: p.label, level: p.level })),
                { friction: true },
              );
              for (const p of pats) frictionIds.add(p.id);
            }
          }
          donePhrases.add(pr.id);
          newPhraseIds.push(pr.id);
        }
        out.grammarFrictions = frictionIds.size;
      }
    } catch { /* 老库可能缺表，不影响主回收 */ }

    // 3) writing_feedback_items：DIM-MORPHOLOGY / DIM-ORDER / DIM-REGISTER
    try {
      const wfRows: Array<{ id: string; dimension: string; language: string }> = db.prepare(
        `SELECT i.id, i.dimension, r.language
         FROM writing_feedback_items i
         JOIN writing_records r ON r.id = i.record_id WHERE r.user_id = ?`,
      ).all(userId);
      const dimsToApply: string[] = [];
      for (const row of wfRows) {
        if (!row?.id || doneWritings.has(row.id) || !accepted.has(String(row.language ?? ''))) continue;
        if (row.dimension === 'DIM-MORPHOLOGY' || row.dimension === 'DIM-ORDER' || row.dimension === 'DIM-REGISTER') {
          dimsToApply.push(row.dimension);
          out.writingSignals += 1;
        }
        doneWritings.add(row.id);
        newWritingIds.push(row.id);
      }
      if (dimsToApply.length) {
        recordWritingFeedbackSignals(lang, dimsToApply);
      }
    } catch { /* 老库可能无写作反馈表 */ }

    // 4) discovery_sources：过滤 enabled=0，keyword 源写领域弱先验（+0.15，observations=0）
    const sources: any[] = db.prepare('SELECT * FROM discovery_sources WHERE user_id = ?').all(userId);
    for (const src of sources) {
      if (src?.enabled === 0) continue;
      const srcLang = String(src?.language ?? '').trim();
      if (srcLang && !accepted.has(srcLang)) continue;
      if (String(src?.type ?? '') !== 'keyword') continue;
      const keyword = keywordFromConfig(src?.config);
      if (!keyword || domainHits.has(keyword)) continue;
      domainHits.add(keyword);
      setDomainSelfReport(lang, keyword, 0.15);
    }
    out.domains = domainHits.size;

    // 持久化幂等游标
    if (newLessonIds.length || newPhraseIds.length || newRewriteIds.length || newWritingIds.length) {
      mutateProfile(lang, (p) => {
        const b = p.bootstrapped ?? defaultBootstrapped();
        b.lessons = [...new Set([...b.lessons, ...newLessonIds])];
        b.phrases = [...new Set([...b.phrases, ...newPhraseIds])];
        b.rewrites = [...new Set([...b.rewrites, ...newRewriteIds])];
        b.writings = [...new Set([...b.writings, ...newWritingIds])];
        p.bootstrapped = b;
      });
    }

    out.available = true;
  } catch (err) {
    out.error = String((err as Error)?.message || err);
  }
  return out;
}
