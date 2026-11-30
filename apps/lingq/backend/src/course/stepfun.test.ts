import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { synthesize as courseSynthesize, DEFAULT_TTS_VOLUME as COURSE_DEFAULT_VOLUME } from './stepfun';
import { synthesize as aiSynthesize, DEFAULT_TTS_VOLUME as AI_DEFAULT_VOLUME } from '../ai/adapters/stepfun';

describe('StepFun TTS volume amplification', () => {
  const originalKey = process.env.STEPFUN_API_KEY;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.STEPFUN_API_KEY = 'test-stepfun-key';
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.STEPFUN_API_KEY;
    } else {
      process.env.STEPFUN_API_KEY = originalKey;
    }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('defaults volume to 2.0 (2x) in both course/stepfun and ai/adapters/stepfun', async () => {
    expect(COURSE_DEFAULT_VOLUME).toBe(2.0);
    expect(AI_DEFAULT_VOLUME).toBe(2.0);

    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), { status: 200 });
    }) as typeof fetch;

    await courseSynthesize('こんにちは', 'ja-JP');
    await aiSynthesize('こんにちは', 'ja-JP');

    expect(bodies).toHaveLength(2);
    expect(bodies[0].volume).toBe(2);
    expect(bodies[1].volume).toBe(2);
  });

  it('clamps explicit volume into StepFun supported range [0.1, 2.0]', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), { status: 200 });
    }) as typeof fetch;

    await courseSynthesize('テスト', 'ja-JP', { volume: 5 });
    await courseSynthesize('テスト', 'ja-JP', { volume: 0.01 });
    await aiSynthesize('テスト', 'ja-JP', { volume: 1.5 });

    expect(bodies.map((b) => b.volume)).toEqual([2, 0.1, 1.5]);
  });
});
