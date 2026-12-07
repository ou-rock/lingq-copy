// 共享内核回归测试（Round 26 引入）：
//   1. theme.js 双模式导出——浏览器 <script> 直载不能抛 ReferenceError（BUG-FA-01），
//      node require 必须仍拿得到 theme/applyTheme；
//   2. course 侧门面（lib/srs.ts / shared/difficulty.ts）与共享内核实现保持同步——
//      融合后算法/预设只有一份，门面漂移即此处红。
// 迁移前在 apps/immerso/tests/shared-kernel.test.js（node:test → vitest）。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(__filename);

// src/course → src → backend → apps/lingq → apps → repo（与原测试同级算法）。
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..');
const SHARED = path.join(REPO, 'packages', 'shared');

describe('packages/shared/theme.js', () => {
  it('theme.js：浏览器 <script> 直载不抛错且挂载全局（BUG-FA-01 回归）', () => {
    const src = fs.readFileSync(path.join(SHARED, 'theme.js'), 'utf8');
    const windowStub: Record<string, unknown> = {};
    const sandbox = { window: windowStub, console };
    vm.createContext(sandbox);
    // 旧实现裸 exports.* 在这里会 ReferenceError: exports is not defined
    expect(() => vm.runInContext(src, sandbox)).not.toThrow();
    expect(windowStub.langRockTheme).toBeTruthy();
    expect(typeof (windowStub.langRockTheme as any).applyTheme).toBe('function');
    expect((windowStub.langRockTheme as any).theme.brand).toBe('langRock');
  });

  it('theme.js：node require 双模式导出仍可用', () => {
    const mod = require(path.join(SHARED, 'theme.js'));
    expect(typeof mod.applyTheme).toBe('function');
    expect(mod.theme.colors.primary).toBe('#5B5BD6');
    // applyTheme 在无 DOM 环境下静默降级，不抛错
    expect(() => mod.applyTheme(undefined)).not.toThrow();
  });

  it('theme.js：applyTheme 把令牌写成 --lr-* CSS 变量', () => {
    const mod = require(path.join(SHARED, 'theme.js'));
    const props: Record<string, string> = {};
    const el = { style: { setProperty: (k: string, v: string) => { props[k] = v; } } };
    mod.applyTheme(el);
    expect(props['--lr-color-primary']).toBe('#5B5BD6');
    expect(props['--lr-course-bg']).toBe('#2A2440');
    expect(props['--lr-course-lilac-bg']).toBe('#F4F2FA');
    expect(props['--lr-course-lilac-accent']).toBe('#6B6BE0');
    expect(props['--lr-radius-sm']).toBe('6px');
  });
});

describe('共享内核门面同步', () => {
  it('门面同步：lib/srs.ts 与 shared/difficulty.ts 和 packages/shared 一致', async () => {
    const shared = require(path.join(SHARED, 'index.js'));
    const srs = await import('./lib/srs');
    const difficulty = await import('../shared/difficulty');

    expect(srs.BOX_INTERVALS_DAYS).toEqual(shared.srs.BOX_INTERVALS_DAYS);
    expect(srs.intervalForBox(3)).toBe(shared.srs.intervalForBox(3));
    const graded = srs.grade({ box: 2, due: 0, seen: 1, lapsed: 0 }, true, 1000);
    expect(graded).toEqual(shared.srs.grade({ box: 2, due: 0, seen: 1, lapsed: 0 }, true, 1000));

    expect(difficulty.DIFFICULTIES).toEqual(shared.curriculum.DIFFICULTIES);
    // 预设函数不在 backend 门面导出面上（门面只导出三份预设表），直接对内核断言；
    // 表值的一致性由上一条 deepEqual 锁定。
    expect(shared.curriculum.difficultyPreset('hard').speed).toBe(1.2);
    expect(shared.curriculum.difficultyOptions().length).toBe(3);
  });

  it('门面同步：languages 注册表三侧口径一致', () => {
    const shared = require(path.join(SHARED, 'index.js'));
    expect(shared.languages.toTargetLanguage('ja')).toBe('japanese');
    expect(shared.languages.toTargetLanguage('de')).toBe('german');
    expect(shared.languages.toTargetLanguage('zh')).toBe('cantonese');
    expect(shared.languages.toTargetLanguage('en')).toBe(null);
    expect(shared.languages.toCourseCode('japanese')).toBe('ja');
    expect(shared.languages.langLabel('de')).toBe('德语');
    expect(shared.languages.speechLang('ja')).toBe('ja-JP');
  });

  it('门面同步：KANA_MODES 书写三档（F-40）', () => {
    const shared = require(path.join(SHARED, 'index.js'));
    expect(Object.keys(shared.curriculum.KANA_MODES)).toEqual(['standard', 'furigana', 'kana-only']);
    expect(shared.curriculum.kanaModePreset('kana-only').kanaOnly).toBe(true);
    expect(shared.curriculum.kanaModePreset('furigana').forceFurigana).toBe(true);
    expect(shared.curriculum.kanaModePreset('romaji').label).toBe('标准');
    expect(shared.curriculum.kanaModeOptions().length).toBe(3);
  });

  it('门面同步：TONES 语调变体（F-03）', () => {
    const shared = require(path.join(SHARED, 'index.js'));
    expect(Object.keys(shared.curriculum.TONES)).toEqual(['neutral', 'polite']);
    expect(shared.curriculum.tonePreset('polite').instruction.length > 0).toBe(true);
    expect(shared.curriculum.tonePreset('neutral').instruction).toBe('');
    expect(shared.curriculum.tonePreset('robotic').label).toBe('自然');
    expect(shared.curriculum.toneOptions().length).toBe(2);
  });
});
