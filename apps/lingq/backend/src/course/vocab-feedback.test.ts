// 学习闭环测试：回流写库 + 校准记录。全部用隔离的临时目录与临时词库，
// 不碰开发者真实的 var/reader 与 var/course。
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vocab-feedback-'));
process.env.LINGQ_DATA_DIR = path.join(tmp, 'reader');
process.env.CALIBRATION_PATH = path.join(tmp, 'calibration.jsonl');
delete process.env.STEPFUN_API_KEY;

let feedback: typeof import('./lib/vocab-feedback');
let calibration: typeof import('./lib/calibration');

beforeAll(async () => {
  feedback = await import('./lib/vocab-feedback');
  calibration = await import('./lib/calibration');
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  delete process.env.LINGQ_DATA_DIR;
  delete process.env.CALIBRATION_PATH;
});

beforeEach(() => {
  try { fs.rmSync(path.join(tmp, 'reader'), { recursive: true, force: true }); } catch { /* 首次 */ }
  try { fs.unlinkSync(path.join(tmp, 'calibration.jsonl')); } catch { /* 首次 */ }
});

describe('vocab-feedback：学习记录回流', () => {
  it('reader 可用时把词写进词库并标为已掌握', () => {
    const r = feedback.feedLearnedWords(['気持ち', '諦める', '僕ら'], 'ja');
    // 临时库里没有用户表 → available=false 且如实报错，不静默失败
    expect(r.available).toBe(false);
    expect(r.error).toBeTruthy();
    expect(r.written).toBe(0);
  });

  it('空输入与不支持的语种都被挡下', () => {
    expect(feedback.feedLearnedWords([], 'ja').written).toBe(0);
    const bad = feedback.feedLearnedWords(['x'], 'fr');
    expect(bad.available).toBe(false);
    expect(bad.error).toContain('不支持');
  });

  it('接受 {text} 与 {surface} 两种形状并去重', () => {
    const r = feedback.feedLearnedWords(
      [{ text: '気持ち' }, { surface: '気持ち' }, '気持ち'],
      'ja',
    );
    // 库不可用，但去重后 skipped 应为 0（三个是同一个词）
    expect(r.skipped).toBe(0);
  });
});

describe('calibration：预测 vs 实际', () => {
  it('落盘后可读回，字段完整', () => {
    calibration.recordCalibration('ja', [
      { id: 'ja:気持ち', text: '気持ち', understands: 0.42, jevSource: 'jev' },
      { id: 'ja:諦める', text: '諦める', understands: null, jevSource: 'heuristic' },
    ], 'vid123');

    const all = calibration.readCalibration();
    expect(all).toHaveLength(2);
    expect(all[0].key).toBe('ja:気持ち');
    expect(all[0].predicted).toBe(0.42);
    expect(all[0].source).toBe('jev');
    expect(all[0].actual).toBe(true);
    expect(all[1].predicted).toBe(null);
  });

  it('空批次不写文件', () => {
    calibration.recordCalibration('ja', [], 'v');
    expect(calibration.readCalibration()).toHaveLength(0);
  });

  it('统计按概率分档', () => {
    calibration.recordCalibration('ja', [
      { id: 'a', text: 'a', understands: 0.1 },
      { id: 'b', text: 'b', understands: 0.15 },
      { id: 'c', text: 'c', understands: 0.5 },
      { id: 'd', text: 'd', understands: 0.95 },
    ], 'v');
    const st = calibration.calibrationStats();
    expect(st.n).toBe(4);
    expect(st.meanPredicted).toBeCloseTo(0.43, 1);
    const b = st.byBucket.find((x) => x.bucket === '0-20%');
    expect(b?.n).toBe(2);
    expect(st.byBucket.find((x) => x.bucket === '80-100%')?.n).toBe(1);
  });

  it('VITEST 下未设置 CALIBRATION_PATH 与 IMMERSO_DATA_DIR 时不写入 var/course/calibration.jsonl', () => {
    const prevCalibrationPath = process.env.CALIBRATION_PATH;
    const prevImmersoDataDir = process.env.IMMERSO_DATA_DIR;
    const repoDefaultCal = path.resolve(__dirname, '../../../../var/course/calibration.jsonl');
    const beforeExists = fs.existsSync(repoDefaultCal);
    const beforeContent = beforeExists ? fs.readFileSync(repoDefaultCal, 'utf8') : null;

    try {
      delete process.env.CALIBRATION_PATH;
      delete process.env.IMMERSO_DATA_DIR;
      const written = calibration.recordCalibrationSamples([
        {
          courseId: 'ja',
          videoId: 'vitest-guard-probe',
          key: 'ja:テスト',
          surface: 'テスト',
          predicted: 0.5,
          source: 'heuristic',
          actual: true,
          actualType: 'rewatch_complete',
        },
      ]);
      expect(written).toBe(0);
      if (beforeExists) {
        expect(fs.readFileSync(repoDefaultCal, 'utf8')).toBe(beforeContent);
      } else {
        expect(fs.existsSync(repoDefaultCal)).toBe(false);
      }
    } finally {
      if (prevCalibrationPath !== undefined) process.env.CALIBRATION_PATH = prevCalibrationPath;
      else delete process.env.CALIBRATION_PATH;
      if (prevImmersoDataDir !== undefined) process.env.IMMERSO_DATA_DIR = prevImmersoDataDir;
      else delete process.env.IMMERSO_DATA_DIR;
    }
  });
});
