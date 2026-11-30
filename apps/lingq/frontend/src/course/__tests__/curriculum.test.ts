// @vitest-environment node
// shared curriculum 接线单测（design W10）：门面与共享内核一致、
// require.resolve 从 frontend 可达、深导入不碰 ts-fsrs。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(__dirname, '..', '..', '..', '..');

describe('curriculum 门面', () => {
  it('导出与共享内核逐项一致（三档难度 / 语速 / 书写三档 / 语调）', async () => {
    const facade = await import('../shared/curriculum');
    expect(facade.SPEED_OPTIONS).toEqual([0.75, 1.0, 1.2]);
    expect(facade.difficultyPreset('easy')).toMatchObject({ label: '简单', speed: 0.75, hints: true });
    expect(facade.difficultyPreset('medium')).toMatchObject({ label: '中等', speed: 1.0, hints: false });
    expect(facade.difficultyPreset('hard')).toMatchObject({ label: '困难', speed: 1.2, hints: false });
    expect(facade.difficultyPreset('bogus')).toMatchObject({ label: '简单' }); // 非法值回落 easy
    expect(facade.kanaModePreset('kana-only').kanaOnly).toBe(true);
    expect(facade.kanaModePreset('furigana').forceFurigana).toBe(true);
    expect(facade.kanaModePreset('standard')).toMatchObject({ kanaOnly: false, forceFurigana: false });
    expect(facade.kanaModePreset('bogus').kanaOnly).toBe(false); // 回落 standard
    expect(facade.toneOptions().map((t) => t.key)).toEqual(['neutral', 'polite']);
    expect(facade.difficultyOptions()).toHaveLength(3);
    expect(facade.kanaModeOptions()).toHaveLength(3);
    expect(facade.TONES.neutral.instruction).toBe('');
    expect(facade.DIFFICULTIES.medium.speed).toBe(1);
    expect(Object.keys(facade.KANA_MODES)).toEqual(['standard', 'furigana', 'kana-only']);
  });

  it('require.resolve 从 frontend 可达（workspace hoist，无新增依赖声明）', () => {
    const require_ = createRequire(path.join(FRONTEND, 'package.json'));
    const resolved = require_.resolve('@langrock/shared/curriculum.js');
    expect(resolved.replace(/\\/g, '/')).toContain('packages/shared/curriculum.js');
    // 深导入的模块本身零 require——不进 ts-fsrs
    const src = require('node:fs').readFileSync(resolved, 'utf8');
    expect(src).not.toContain('ts-fsrs');
    expect(src).not.toMatch(/require\(/);
  });
});
