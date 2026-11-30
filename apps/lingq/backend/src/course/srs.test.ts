// SRS 测试（F-33：Leitner → FSRS，Round 33）。
// 引擎行为 + 存量 Leitner 惰性迁移 + 双形态兼容 + 词汇提取。
// 迁移前在 apps/immerso/tests/srs.test.js（node:test → vitest）。
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// store.ts 在 import 期快照 PROGRESS_STORE_PATH：env 必须先于动态 import 设好。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-srs-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');

type SrsModule = typeof import('./lib/srs');
type StoreModule = typeof import('./lib/store');

let srs: SrsModule;
let store: StoreModule;

beforeAll(async () => {
  srs = await import('./lib/srs');
  store = await import('./lib/store');
});

const DAY = 86400000;
const NOW = 1_000_000_000_000;

describe('course lib/srs', () => {
  it('Leitner 历史盒间隔（仅用于存量迁移播种与 mastery 换算）', () => {
    expect(srs.intervalForBox(1)).toBe(0);
    expect(srs.intervalForBox(2)).toBe(1);
    expect(srs.intervalForBox(5)).toBe(21);
    expect(srs.intervalForBox(99)).toBe(21);
    expect(srs.BOX_INTERVALS_DAYS).toEqual([0, 1, 3, 7, 21]);
  });

  it('F-33：新词首答即按 FSRS 排程（stability/due/reps/state 落位）', () => {
    const card = srs.grade(null, true, NOW);
    expect(card.stability > 0).toBe(true);
    expect(card.due > NOW).toBe(true);
    expect(card.reps).toBe(1);
    expect(card.lapses).toBe(0);
    expect(card.state).toBe(1);
    expect(Number.isFinite(card.last_review)).toBe(true);
  });

  it('F-33：连续答对间隔按 FSRS 曲线拉长（学习态 → 毕业 → 稳定度递增）', () => {
    const DAY_MS = 86400000;
    let card = srs.grade(null, true, NOW);
    const i1 = card.due - NOW;
    expect(card.state).toBe(1);
    card = srs.grade(card, true, card.due); // 第 2 次：毕业到复习态，间隔升到天级
    const i2 = card.due - card.last_review;
    expect(card.state).toBe(2);
    expect(i2 > i1).toBe(true);
    expect(i2 >= DAY_MS).toBe(true);
    card = srs.grade(card, true, card.due); // 第 3 次：稳定度与间隔继续增长
    const i3 = card.due - card.last_review;
    expect(i3 > i2).toBe(true);
    expect(card.reps).toBe(3);
  });

  it('F-33：答错稳定度下降、很快再次到期、滑落计数', () => {
    let card = srs.grade(null, true, NOW);
    card = srs.grade(card, true, card.due);
    card = srs.grade(card, true, card.due); // 推进到 review 态（天级间隔）
    const sBefore = card.stability;
    const failed = srs.grade(card, false, card.due);
    expect(failed.stability < sBefore).toBe(true);
    expect(failed.due - card.due < DAY).toBe(true);
    expect(failed.lapses).toBe(card.lapses + 1);
  });

  it('F-33：存量 Leitner 条目惰性迁移（播种 stability/difficulty，继承 reps/lapses）', () => {
    const legacy = { box: 3, due: NOW - 2 * DAY, seen: 4, lapsed: 2 };
    const card = srs.grade(legacy, true, NOW);
    expect(card.stability > 0).toBe(true);
    expect(card.difficulty >= 1 && card.difficulty <= 10).toBe(true);
    expect(card.reps).toBe(5);
    expect(card.lapses).toBe(2);
    expect(card.state).toBe(2);
    // 迁移不出脏值：盒位 1（间隔 0 天）也要能播种（stability 地板）
    const low = srs.grade({ box: 1, due: NOW, seen: 1, lapsed: 0 }, false, NOW);
    expect(low.stability > 0).toBe(true);
  });

  it('F-33：到期判断兼容 FSRS 卡与存量 Leitner', () => {
    const card = srs.grade(null, true, NOW);
    expect(srs.isDue(card, NOW)).toBe(false);
    expect(srs.isDue(card, card.due + 1)).toBe(true);
    expect(srs.isDue({ box: 2, due: NOW - 1000 }, NOW)).toBe(true);
    expect(srs.isDue(null, NOW)).toBe(true);
  });

  it('F-33：masteryOf 统一熟练度口径（FSRS stability ↔ Leitner 盒位间隔）', () => {
    expect(srs.masteryOf({ box: 2 })).toBe(1);
    expect(srs.masteryOf({ box: 5 })).toBe(21);
    expect(srs.masteryOf({ stability: 7.5 })).toBe(7.5);
    expect(srs.masteryOf(null)).toBe(0);
    expect(srs.MASTERY_KNOWN_DAYS).toBe(1);
    expect(srs.MASTERY_MASTERED_DAYS).toBe(7);
  });

  it('词汇提取覆盖全部课程且无重复', () => {
    for (const course of store.loadCourses().courses) {
      const vocab = srs.extractVocab(course);
      expect(vocab.length >= 10).toBe(true);
      const ids = new Set(vocab.map((v) => v.id));
      expect(ids.size).toBe(vocab.length);
      for (const v of vocab) {
        expect(!!(v.text && v.scene && v.lang)).toBe(true);
        expect(v.id).toBe(`${course.id}:${v.text.toLowerCase()}`);
      }
    }
  });

  it('F-33 完善：三档评分直通 FSRS（good/hard/again），boolean 旧调用方向兼容', () => {
    const NOW_T = 1_000_000_000_000;
    // 先毕业到复习态，让三档差异可测
    let card = srs.grade(null, true, NOW_T);
    card = srs.grade(card, true, card.due);
    const base = card;

    const good = srs.grade(base, 'good', base.due);
    const hard = srs.grade(base, 'hard', base.due);
    const again = srs.grade(base, 'again', base.due);

    // Hard 的间隔应介于 Good 与 Again 之间（模糊记忆不被浪费、也不被高估）
    const iGood = good.due - base.due;
    const iHard = hard.due - base.due;
    const iAgain = again.due - base.due;
    expect(iAgain < iHard && iHard < iGood).toBe(true);

    // boolean 兼容：true→good，false→again
    expect(srs.grade(base, true, base.due)).toEqual(good);
    expect(srs.grade(base, false, base.due)).toEqual(again);
    // 未传/非法值回落 Again（不炸）
    expect(srs.grade(base, undefined, base.due)).toEqual(again);
  });
});
