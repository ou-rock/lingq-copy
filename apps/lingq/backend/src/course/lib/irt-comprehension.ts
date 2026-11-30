// 合取 IRT 理解度引擎与在线贝叶斯/Elo 参数更新（设计文档 §14.4 / §14.5 / §14.6）。
//
// 核心公式：
//   1. 合取生存乘积（Noisy-AND / 木桶关系）：
//        P_comprehend(u, s) = P_v(u, s) × (1 − b_g(u, s)) × (1 − b_d(u, s)) × (1 − b_w(u, s))
//   2. 非词汇三维 1PL IRT 阻塞率（k ∈ {g, d, w}）：
//        b_k(u, s) = sigmoid( α_k × (β_k(s) − θ_{u,k}) )
//   3. 刚性解耦与诚实不确定度：
//        · 词汇覆盖只影响 P_v，绝不渗入 b_g / b_d / b_w；
//        · 任一维度 observations < 3 必须标 basis: "text_prior"，绝不伪装成已诊断能力。
//   4. 在线残差更新：
//        δ = y − P_comprehend(u, s)
//        θ_{u,k} ← clamp(θ_{u,k} + η_k × r_k × δ, 0, 1)
//        variance_k ← max(σ_min², variance_k × (1 − γ_k))
//        observations_k ← observations_k + 1
import type { TextDemandProfile } from '../comprehension';
import {
  applyOnlineIrtStatePatch,
  deriveGrammarThetaFromLedger,
  grammarObservationCount,
  loadLearnerProfile,
  patternCoverage,
  recordDomainOutcome,
  recordGrammarExposure,
  unseenPatterns,
  weightedDomainFamiliarity,
  type LearnerProfile,
} from './learner-profile';

export type DimensionBasis = 'observed' | 'text_prior';
export type ComprehensionDimensionKey = 'vocab' | 'grammar' | 'discourse' | 'domain';
export type AttributionTag = 'grammar' | 'speed' | 'discourse' | 'domain';

export interface VocabDimensionView {
  blocking: number;
  basis: DimensionBasis;
  observations: number;
  coverage: number;
}

export interface GrammarDimensionView {
  blocking: number;
  basis: DimensionBasis;
  observations: number;
  unseenPatterns: string[];
  patternCoverage: number;
}

export interface DiscourseDimensionView {
  blocking: number;
  basis: DimensionBasis;
  observations: number;
  speechCps: number | null;
  comfortCps: number;
}

export interface DomainDimensionView {
  blocking: number;
  basis: DimensionBasis;
  observations: number;
  domains: string[];
  familiarity: number;
}

export interface ComprehensionProfile {
  overall: number;
  dimensions: {
    vocab: VocabDimensionView;
    grammar: GrammarDimensionView;
    discourse: DiscourseDimensionView;
    domain: DomainDimensionView;
  };
  primaryBottleneck: ComprehensionDimensionKey;
}

export interface ComputeComprehensionInput {
  lang: string;
  textDemand: TextDemandProfile;
  /** 词级覆盖率 0..1（来自 analyze.ts + Jev 词级判定）。 */
  vocabCoverage: number;
  /** 词汇观测样本数（如 reader words 表条目数 + 课程已学词数）。 */
  vocabObservations: number;
  /** 可选直接注入学习者画像（纯计算/消融测试用）；省略则从磁盘读取。 */
  profile?: LearnerProfile;
}

const MIN_OBSERVED_SAMPLES = 3;
const ALPHA_G = 4.0;
const ALPHA_D = 4.0;
const ALPHA_W = 4.0;
const ETA_G = 0.22;
const ETA_D = 0.22;
const ETA_W = 0.22;
const GAMMA_BASE = 0.12;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

/**
 * 词汇通过率 P_v(u, s)：严格单调，并对 Laufer & Nation 95% / 98% 覆盖率阈限敏感。
 *   · coverage = 0.00 → 0.02
 *   · coverage = 0.80 → 0.62
 *   · coverage = 0.85 → 0.717
 *   · coverage = 0.95 → 0.91
 *   · coverage = 0.98 → 0.964
 *   · coverage = 1.00 → 1.00
 */
export function vocabPassRate(coverage: number): number {
  const c = clamp01(coverage);
  if (c >= 0.95) {
    return round3(0.91 + ((c - 0.95) / 0.05) * 0.09);
  }
  if (c >= 0.80) {
    return round3(0.62 + ((c - 0.80) / 0.15) * 0.29);
  }
  return round3(0.02 + (c / 0.80) * 0.60);
}

/**
 * 综合四维合取理解度画像（纯函数，严格维度隔离）。
 */
export function computeComprehensionProfile(input: ComputeComprehensionInput): ComprehensionProfile {
  const profile = input.profile ?? loadLearnerProfile(input.lang);
  const demand = input.textDemand;

  // 1) 词汇维度 v（仅受 vocabCoverage / vocabObservations 影响）
  const coverage = round3(clamp01(input.vocabCoverage));
  const pVocab = vocabPassRate(coverage);
  const vocabBlocking = round3(clamp01(1 - pVocab));
  const vocabObs = Math.max(0, Math.round(Number(input.vocabObservations) || 0));
  const vocabBasis: DimensionBasis = vocabObs >= MIN_OBSERVED_SAMPLES ? 'observed' : 'text_prior';

  // 2) 语法维度 g（仅受 textDemand.syntaxDemand / grammarPatterns 与 learner_grammar 影响）
  const grammarObs = grammarObservationCount(profile);
  const grammarBasis: DimensionBasis = grammarObs >= MIN_OBSERVED_SAMPLES ? 'observed' : 'text_prior';
  const patCov = round3(patternCoverage(input.lang, demand.grammarPatterns, profile));
  const unseen = unseenPatterns(input.lang, demand.grammarPatterns, profile);
  const thetaG = clamp01(Math.max(profile.theta.g, deriveGrammarThetaFromLedger(profile)));
  const betaG = clamp01(0.55 * clamp01(demand.syntaxDemand) + 0.45 * (1 - patCov));
  const bG = round3(clamp01(sigmoid(ALPHA_G * (betaG - thetaG))));

  // 3) 篇章与语速维度 d（仅受 textDemand.discourseDemand / speechCps 与 learner_discourse 影响）
  const discourseObs = profile.discourse.observations + profile.discourse.cpsObservations;
  const discourseBasis: DimensionBasis = discourseObs >= MIN_OBSERVED_SAMPLES ? 'observed' : 'text_prior';
  const speechCps = demand.speechCps != null && Number.isFinite(demand.speechCps) ? demand.speechCps : null;
  const comfort = clamp(profile.discourse.comfortCps, 2, 20);
  const cpsOverload = speechCps !== null ? Math.max(0, (speechCps - comfort) / 8) : 0;
  const betaD = clamp01(clamp01(demand.discourseDemand) + cpsOverload);
  const thetaD = clamp01(profile.discourse.mu);
  const bD = round3(clamp01(sigmoid(ALPHA_D * (betaD - thetaD))));

  // 4) 领域/世界知识维度 w（仅受 textDemand.domains / domainDemand 与 learner_domains 影响）
  const domInfo = weightedDomainFamiliarity(profile, demand.domains);
  const domainObs = demand.domains.length ? domInfo.observations : (profile.observations?.w ?? 0);
  const domainBasis: DimensionBasis = domainObs >= MIN_OBSERVED_SAMPLES ? 'observed' : 'text_prior';
  const thetaW = domInfo.hasPrior ? domInfo.familiarity : clamp01(profile.theta.w);
  const betaW = clamp01(demand.domainDemand);
  const bW = round3(clamp01(sigmoid(ALPHA_W * (betaW - thetaW))));

  // 5) 合取生存乘积
  const overall = round3(clamp01(pVocab * (1 - bG) * (1 - bD) * (1 - bW)));

  // 6) 主瓶颈判定（§14.5：词汇覆盖 < 85% 优先补词；否则取阻塞率最高的维度）
  let primaryBottleneck: ComprehensionDimensionKey = 'vocab';
  if (coverage >= 0.85) {
    const candidates: Array<{ key: ComprehensionDimensionKey; blocking: number }> = [
      { key: 'grammar', blocking: bG },
      { key: 'discourse', blocking: bD },
      { key: 'domain', blocking: bW },
      { key: 'vocab', blocking: vocabBlocking },
    ];
    candidates.sort((a, b) => b.blocking - a.blocking);
    primaryBottleneck = candidates[0].key;
  }

  return {
    overall,
    dimensions: {
      vocab: {
        blocking: vocabBlocking,
        basis: vocabBasis,
        observations: vocabObs,
        coverage,
      },
      grammar: {
        blocking: bG,
        basis: grammarBasis,
        observations: grammarObs,
        unseenPatterns: unseen.slice(0, 12).map((p) => p.label),
        patternCoverage: patCov,
      },
      discourse: {
        blocking: bD,
        basis: discourseBasis,
        observations: discourseObs,
        speechCps,
        comfortCps: round3(comfort),
      },
      domain: {
        blocking: bW,
        basis: domainBasis,
        observations: domainObs,
        domains: [...demand.domains],
        familiarity: round3(thetaW),
      },
    },
    primaryBottleneck,
  };
}

export interface OnlineUpdateInput {
  lang: string;
  /** 真实理解观测值 y ∈ [0, 1]（1-tap 回执 / 主旨微测 0或1 / 听辨得分）。 */
  y: number;
  /** 预测时的综合理解度或完整画像。 */
  predictedOverall: number;
  predictedProfile?: ComprehensionProfile | null;
  /** 可选文本侧信息，用于同步回流语法构式账本与领域熟悉度。 */
  grammarPatterns?: Array<{ id: string; label: string; level: number }>;
  domains?: string[];
  speechCps?: number | null;
  /** 用户显式勾选的残差归因（grammar / speed / discourse / domain）。 */
  attribution?: string[];
  /** 二刷模式（off / captions / lookup）：无字幕完成且高分时对听辨语速置信度更高。 */
  rewatchMode?: 'off' | 'captions' | 'lookup';
}

export interface OnlineUpdateResult {
  residual: number;
  responsibilities: { g: number; d: number; w: number };
  updatedProfile: LearnerProfile;
}

/**
 * 在线贝叶斯 / Elo 参数更新（设计文档 §14.4 #2）：
 *   · 有显式残差归因时，责任权重 r_k 集中分配到用户勾选的维度（勾 speed 同步下调 comfortCps）；
 *   · 无显式归因时，按 r_k ∝ variance_k × b_k(u, s) 分配更新梯度。
 */
export function applyComprehensionFeedback(input: OnlineUpdateInput): OnlineUpdateResult {
  const lang = input.lang;
  const profileBefore = loadLearnerProfile(lang);
  const y = clamp01(input.y);
  const predicted = clamp01(input.predictedProfile?.overall ?? input.predictedOverall);
  const residual = round3(y - predicted);

  const rawAttr = (input.attribution || []).map((a) => String(a).trim().toLowerCase()).filter(Boolean);
  const attrSet = new Set(rawAttr);
  const hasExplicitAttr = attrSet.has('grammar') || attrSet.has('speed') || attrSet.has('discourse') || attrSet.has('domain');

  let rG = 0;
  let rD = 0;
  let rW = 0;

  if (hasExplicitAttr) {
    const wG = attrSet.has('grammar') ? 1 : 0;
    const wD = (attrSet.has('speed') || attrSet.has('discourse')) ? 1 : 0;
    const wW = attrSet.has('domain') ? 1 : 0;
    const total = wG + wD + wW || 1;
    rG = wG / total;
    rD = wD / total;
    rW = wW / total;
  } else {
    const vars = profileBefore.variances ?? { g: 0.25, d: profileBefore.discourse.variance, w: 0.25 };
    const bG = input.predictedProfile?.dimensions.grammar.blocking ?? 0.35;
    const bD = input.predictedProfile?.dimensions.discourse.blocking ?? 0.35;
    const bW = input.predictedProfile?.dimensions.domain.blocking ?? 0.30;
    const rawG = Math.max(0.01, vars.g * Math.max(0.05, bG));
    const rawD = Math.max(0.01, vars.d * Math.max(0.05, bD));
    const rawW = Math.max(0.01, vars.w * Math.max(0.05, bW));
    const total = rawG + rawD + rawW;
    rG = rawG / total;
    rD = rawD / total;
    rW = rawW / total;
  }

  // 语速更新逻辑：
  //   - 明确勾选「语速太快」且有 speechCps → 将 comfortCps 向 speechCps - 1.2 回调；
  //   - 理解度良好（y >= 0.7）且非纯查词依赖 → 将 comfortCps 向 speechCps 推进（无字幕盲听步长更大）。
  let comfortCpsTarget: number | null = null;
  let comfortCpsStep = 0.15;
  if (input.speechCps != null && Number.isFinite(input.speechCps)) {
    if (attrSet.has('speed')) {
      comfortCpsTarget = Math.max(2, input.speechCps - 1.2);
      comfortCpsStep = 0.25;
    } else if (y >= 0.7) {
      comfortCpsTarget = input.speechCps;
      comfortCpsStep = input.rewatchMode === 'off' ? 0.22 : input.rewatchMode === 'lookup' ? 0.08 : 0.15;
    }
  }

  // 1) 更新连续能力 θ_g / θ_d / θ_w 与后验方差 / 观测次数
  let updated = applyOnlineIrtStatePatch(lang, {
    deltaG: clamp(ETA_G * rG * residual, -0.2, 0.2),
    deltaD: clamp(ETA_D * rD * residual, -0.2, 0.2),
    deltaW: clamp(ETA_W * rW * residual, -0.2, 0.2),
    gammaG: rG > 0 ? GAMMA_BASE * (0.4 + 0.6 * rG) : 0,
    gammaD: rD > 0 ? GAMMA_BASE * (0.4 + 0.6 * rD) : 0,
    gammaW: rW > 0 ? GAMMA_BASE * (0.4 + 0.6 * rW) : 0,
    incObsG: rG > 0.1 ? 1 : 0,
    incObsD: rD > 0.1 ? 1 : 0,
    incObsW: rW > 0.1 ? 1 : 0,
    comfortCpsTarget,
    comfortCpsStep,
  });

  // 2) 同步回流语法构式账本（明确归因到语法或整体很吃力 → friction；否则 → exposure）
  if (input.grammarPatterns?.length) {
    const isGrammarFriction = attrSet.has('grammar') || y < 0.4;
    recordGrammarExposure(lang, input.grammarPatterns, { friction: isGrammarFriction });
    updated = loadLearnerProfile(lang);
  }

  // 3) 同步回流领域消费熟悉度
  if (input.domains?.length) {
    const domainOutcome = attrSet.has('domain') ? Math.min(y, 0.35) : y;
    recordDomainOutcome(lang, input.domains, domainOutcome);
    updated = loadLearnerProfile(lang);
  }

  return {
    residual,
    responsibilities: { g: round3(rG), d: round3(rD), w: round3(rW) },
    updatedProfile: updated,
  };
}
