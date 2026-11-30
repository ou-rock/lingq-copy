// 预测校准：把「模型预测的词汇覆盖/综合理解概率」与「用户实际表现（含正负样本）」对照落盘。
//
// Phase 1 演进（设计文档 §14.3 / §14.4 / §14.7）：
//   旧版只记「完成二刷」一种事件（actual 恒 true），算不出高估还是低估。
//   现在支持全部正负样本事件类型：
//     · intro_mark     图音初识逐词点击「认识/不认识」（true / false）
//     · cloze          切片听辨逐题对错（true / false）
//     · quiz           快速复测逐题对错（true / false）
//     · rewatch_rating 二刷 1-tap 理解度回执（0.95 / 0.70 / 0.50 / 0.25）+ 可选残差归因
//     · gist_quiz      可选 L1 中文主旨微测（1 / 0）
//     · simplify       阅读器触发「认知极简版」降级改写（明确的负样本）
//     · rewatch_complete 兼容旧客户端仅传二刷完成事件（actual: true）
//
// 存储：var/course/calibration.jsonl，一行一条（append-only，便于事后分析）。
import fs from 'node:fs';
import path from 'node:path';
import { accountFile } from './account-context';
import { RUNTIME_DIR } from '../paths';

export type CalibrationActualType =
  | 'rewatch_complete'
  | 'intro_mark'
  | 'cloze'
  | 'quiz'
  | 'rewatch_rating'
  | 'gist_quiz'
  | 'closure'
  | 'simplify'
  | 'reader_mastered_direct'
  | 'reader_lookup_save';

export interface CalibrationSample {
  /** ISO 时间戳。 */
  at: string;
  courseId: string;
  videoId: string;
  key: string;
  surface: string;
  /** 模型预测的概率 0-1；null 表示当时没有模型判定（降级路径）。 */
  predicted: number | null;
  /** 判定来源：jev / stepfun / cache / heuristic / irt。 */
  source: string;
  /** 实际结果：boolean（兼容旧格式，false 为负样本）或连续观测 y ∈ [0, 1]。 */
  actual: boolean | number;
  /** 观测事件类型（§14.4 校准扩展字段）。 */
  actualType?: CalibrationActualType;
  /** 高词汇覆盖但低实感理解时的残差归因标签（grammar / speed / discourse / domain）。 */
  attribution?: string[];
  /** 可选：该样本对应的真实语速（字/秒），供听辨校准复盘。 */
  speechCps?: number | null;
}

export interface CalibrationSampleInput {
  courseId: string;
  videoId: string;
  key: string;
  surface: string;
  predicted: number | null;
  source?: string;
  actual: boolean | number;
  actualType: CalibrationActualType;
  attribution?: string[];
  speechCps?: number | null;
}

function runtimeDir(): string {
  const dataDir = process.env.IMMERSO_DATA_DIR?.trim();
  return dataDir ? path.resolve(dataDir) : RUNTIME_DIR;
}

function filePath(): string {
  const override = process.env.CALIBRATION_PATH?.trim();
  return accountFile(override ? path.resolve(override) : path.join(runtimeDir(), 'calibration.jsonl'));
}

function shouldPersistCalibration(): boolean {
  return !process.env.VITEST || Boolean(process.env.CALIBRATION_PATH?.trim() || process.env.IMMERSO_DATA_DIR?.trim());
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function normalizeActual(actual: boolean | number): boolean | number {
  if (typeof actual === 'boolean') return actual;
  const n = Number(actual);
  if (!Number.isFinite(n)) return false;
  return Math.round(clamp01(n) * 1000) / 1000;
}

function actualScore(actual: boolean | number): number {
  if (typeof actual === 'boolean') return actual ? 1 : 0;
  const n = Number(actual);
  return Number.isFinite(n) ? clamp01(n) : 0;
}

function isPositiveSample(actual: boolean | number): boolean {
  if (typeof actual === 'boolean') return actual;
  return actualScore(actual) >= 0.6;
}

/**
 * 写入一批带事件类型的正/负校准样本。静默失败——旁路观测绝不影响学习主链路。
 */
export function recordCalibrationSamples(samples: CalibrationSampleInput[]): number {
  if (!samples.length || !shouldPersistCalibration()) return 0;
  try {
    const dir = path.dirname(filePath());
    fs.mkdirSync(dir, { recursive: true });
    const at = new Date().toISOString();
    const lines: string[] = [];
    for (const s of samples) {
      const pred = s.predicted != null && Number.isFinite(Number(s.predicted))
        ? Math.round(clamp01(Number(s.predicted)) * 1000) / 1000
        : null;
      const entry: CalibrationSample = {
        at,
        courseId: String(s.courseId || ''),
        videoId: String(s.videoId || ''),
        key: String(s.key || ''),
        surface: String(s.surface || ''),
        predicted: pred,
        source: String(s.source || ''),
        actual: normalizeActual(s.actual),
        actualType: s.actualType,
      };
      if (Array.isArray(s.attribution) && s.attribution.length > 0) {
        entry.attribution = [...new Set(s.attribution.map((a) => String(a).trim()).filter(Boolean))];
      }
      if (s.speechCps != null && Number.isFinite(Number(s.speechCps))) {
        entry.speechCps = Math.round(Number(s.speechCps) * 100) / 100;
      }
      lines.push(JSON.stringify(entry));
    }
    if (!lines.length) return 0;
    fs.appendFileSync(filePath(), `${lines.join('\n')}\n`);
    return lines.length;
  } catch {
    /* 旁路观测，失败不影响主链路 */
    return 0;
  }
}

/**
 * 记录一批校准样本（兼容旧签名：默认记作 rewatch_complete，也支持单条传入 actual/actualType）。
 */
export function recordCalibration(
  courseId: string,
  words: Array<{
    id?: string;
    key?: string;
    text: string;
    understands: number | null;
    jevSource?: string;
    actual?: boolean | number;
    actualType?: CalibrationActualType;
    attribution?: string[];
  }>,
  videoId: string,
): void {
  if (!words.length) return;
  recordCalibrationSamples(
    words.map((w) => ({
      courseId,
      videoId,
      key: w.key || w.id || '',
      surface: w.text,
      predicted: w.understands,
      source: w.jevSource || '',
      actual: w.actual !== undefined ? w.actual : true,
      actualType: w.actualType || 'rewatch_complete',
      attribution: w.attribution,
    })),
  );
}

/** 读取全部校准样本（供统计与测试）。 */
export function readCalibration(): CalibrationSample[] {
  try {
    return fs.readFileSync(filePath(), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => { try { return JSON.parse(l) as CalibrationSample; } catch { return null; } })
      .filter((x): x is CalibrationSample => x !== null);
  } catch {
    return [];
  }
}

export interface CalibrationBucketStat {
  bucket: string;
  n: number;
  /** 该档实际均值（0..1，兼容旧 rate 命名）。 */
  rate: number;
  /** 该档预测均值（0..1）。 */
  meanPredicted: number;
  /** 该档实际均值（0..1）。 */
  meanActual: number;
  /** 偏差 = meanPredicted - meanActual（>0 高估，<0 低估）。 */
  bias: number;
  positive: number;
  negative: number;
}

export interface CalibrationStats {
  /** 有模型预测的样本数。 */
  n: number;
  /** 总样本数（含无预测的降级记录）。 */
  total: number;
  positiveCount: number;
  negativeCount: number;
  /** 预测概率的均值。 */
  meanPredicted: number;
  /** 实际理解均值（0..1）。 */
  meanActual: number;
  /** 全局偏差 = meanPredicted - meanActual（>0 表示模型高估，<0 表示模型低估）。 */
  bias: number;
  /** 实际正样本占比（兼容旧字段）。 */
  actualRate: number;
  /** 分档命中率与偏差统计。 */
  byBucket: CalibrationBucketStat[];
  /** 按事件类型的样本计数。 */
  byActualType: Record<string, { n: number; positive: number; negative: number }>;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * 汇总校准样本：包含正负样本计数、分档实际命中均值与高估/低估偏差（bias = pred - actual）。
 */
export function calibrationStats(): CalibrationStats {
  const all = readCalibration();
  const withPred = all.filter((s) => typeof s.predicted === 'number');
  const positiveCount = all.filter((s) => isPositiveSample(s.actual)).length;
  const negativeCount = all.length - positiveCount;
  const meanPredicted = withPred.length
    ? Math.round((withPred.reduce((s, x) => s + (x.predicted as number), 0) / withPred.length) * 100) / 100
    : 0;
  const meanActual = withPred.length
    ? round3(withPred.reduce((s, x) => s + actualScore(x.actual), 0) / withPred.length)
    : 0;
  const bias = withPred.length ? round3(meanPredicted - meanActual) : 0;

  const buckets = [
    { label: '0-20%', lo: 0, hi: 0.2 },
    { label: '20-40%', lo: 0.2, hi: 0.4 },
    { label: '40-60%', lo: 0.4, hi: 0.6 },
    { label: '60-80%', lo: 0.6, hi: 0.8 },
    { label: '80-100%', lo: 0.8, hi: 1.01 },
  ];

  const byActualType: Record<string, { n: number; positive: number; negative: number }> = {};
  for (const s of all) {
    const type = s.actualType || 'rewatch_complete';
    const cur = byActualType[type] ?? { n: 0, positive: 0, negative: 0 };
    cur.n += 1;
    if (isPositiveSample(s.actual)) cur.positive += 1;
    else cur.negative += 1;
    byActualType[type] = cur;
  }

  return {
    n: withPred.length,
    total: all.length,
    positiveCount,
    negativeCount,
    meanPredicted,
    meanActual,
    bias,
    actualRate: all.length ? round3(all.reduce((s, x) => s + actualScore(x.actual), 0) / all.length) : 0,
    byBucket: buckets.map((b) => {
      const hit = withPred.filter((s) => (s.predicted as number) >= b.lo && (s.predicted as number) < b.hi);
      const bPred = hit.length ? round3(hit.reduce((s, x) => s + (x.predicted as number), 0) / hit.length) : 0;
      const bAct = hit.length ? round3(hit.reduce((s, x) => s + actualScore(x.actual), 0) / hit.length) : 0;
      const pos = hit.filter((s) => isPositiveSample(s.actual)).length;
      return {
        bucket: b.label,
        n: hit.length,
        rate: bAct,
        meanPredicted: bPred,
        meanActual: bAct,
        bias: hit.length ? round3(bPred - bAct) : 0,
        positive: pos,
        negative: hit.length - pos,
      };
    }),
    byActualType,
  };
}
