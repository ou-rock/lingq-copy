// StepFun 守卫拆分测试：synthesize/transcribe 先判 key（NO_KEY，文案明说缺凭据），
// 再判语言（保留 UNSUPPORTED）；capabilities()/ttsSupported() 的 key+语言合并语义不变。
// 两份同源实现（ai/adapters/stepfun 与 course/stepfun）都覆盖。
// config 全部 mock：不读真实 var/ai.json / var/course/stepfun.json，测试用假 key。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const m = vi.hoisted(() => ({
  ai: { apiKey: '' } as Record<string, unknown>,
  course: { apiKey: '' },
}));

vi.mock('../config', () => ({
  getProviderConfig: () => ({ ...m.ai }),
}));
vi.mock('../../course/config', () => ({
  getApiKey: () => m.course.apiKey,
  getBaseUrl: () => 'https://api.stepfun.com',
  getTtsModel: () => 'stepaudio-3-tts',
  getTtsVoice: () => 'linjiajiejie',
  getAsrModel: () => 'stepaudio-2.5-asr',
}));

import {
  synthesize, transcribe, ttsSupported, asrSupported, capabilities, keyPresent,
} from './stepfun';
import {
  synthesize as courseSynthesize, transcribe as courseTranscribe,
  ttsSupported as courseTtsSupported, capabilities as courseCapabilities,
} from '../../course/stepfun';

const FAKE_KEY = 'sk-test-fake-key';

function setKey(key: string) {
  m.ai.apiKey = key;
  m.course.apiKey = key;
}

function stubFetchOk() {
  vi.stubGlobal('fetch', vi.fn(async (url: any) =>
    String(url).includes('/transcriptions')
      ? new Response(JSON.stringify({ text: '你好' }), { status: 200 })
      : new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), { status: 200 })));
}

beforeEach(() => {
  setKey('');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// 两份实现逐条对跑：同一守卫口径，防止再次漂移。
const impls = [
  { name: 'ai/adapters/stepfun', synthesize, transcribe },
  { name: 'course/stepfun', synthesize: courseSynthesize, transcribe: courseTranscribe },
];

for (const impl of impls) {
  describe(`${impl.name} 守卫拆分`, () => {
    it('没配 key + ja-JP：报 NO_KEY「未配置 API Key」，不再误报「不支持语言」', async () => {
      const err: any = await impl.synthesize('こんにちは', 'ja-JP').catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.code).toBe('NO_KEY');
      expect(err.message).toContain('未配置 StepFun API Key');
      expect(err.message).not.toContain('不支持语言');
    });

    it('没配 key + 不支持的语言（de-DE）：仍先报 NO_KEY（key 守卫在语言之前）', async () => {
      const err: any = await impl.synthesize('Hallo', 'de-DE').catch((e) => e);
      expect(err.code).toBe('NO_KEY');
    });

    it('没配 key + zh transcribe：报 NO_KEY', async () => {
      const err: any = await impl.transcribe(Buffer.from([0x1a, 0x45]), 'audio/webm', 'zh').catch((e) => e);
      expect(err.code).toBe('NO_KEY');
      expect(err.message).toContain('未配置 StepFun API Key');
    });

    it('有 key + 不支持的语言：保留原 UNSUPPORTED code 与文案', async () => {
      setKey(FAKE_KEY);
      const err: any = await impl.synthesize('Hallo', 'de-DE').catch((e) => e);
      expect(err.code).toBe('UNSUPPORTED');
      expect(err.message).toContain('StepFun TTS 不支持语言: de-DE');
    });

    it('有 key + ja-JP transcribe：ASR 仅中/英，保留 UNSUPPORTED', async () => {
      setKey(FAKE_KEY);
      const err: any = await impl.transcribe(Buffer.from([0x1a, 0x45]), 'audio/webm', 'ja-JP').catch((e) => e);
      expect(err.code).toBe('UNSUPPORTED');
      expect(err.message).toContain('StepFun ASR 不支持语言: ja-JP');
    });

    it('有 key + ja-JP synthesize：守卫放行，正常合成', async () => {
      setKey(FAKE_KEY);
      stubFetchOk();
      const r = await impl.synthesize('こんにちは', 'ja-JP');
      expect(r.buffer.length).toBeGreaterThan(0);
      expect(r.contentType).toBe('audio/mpeg');
    });

    it('有 key + zh transcribe：守卫放行，正常识别', async () => {
      setKey(FAKE_KEY);
      stubFetchOk();
      const r = await impl.transcribe(Buffer.from([0x1a, 0x45]), 'audio/webm', 'zh');
      expect(r.text).toBe('你好');
    });
  });
}

describe('capabilities()/ttsSupported() 合并语义保持不变', () => {
  it('没 key：keyPresent=false，ja-JP 的 ttsSupported=false，能力矩阵全 false', () => {
    expect(keyPresent()).toBe(false);
    expect(ttsSupported('ja-JP')).toBe(false);
    expect(asrSupported('zh')).toBe(false);
    const caps = capabilities();
    expect(caps.keyPresent).toBe(false);
    expect(caps.tts.ja).toBe(false);
    expect(caps.asr.zh).toBe(false);

    expect(courseTtsSupported('ja-JP')).toBe(false);
    expect(courseCapabilities().tts.ja).toBe(false);
  });

  it('有 key：ja-JP ttsSupported=true，de 仍 false；ASR ja 仍 false', () => {
    setKey(FAKE_KEY);
    expect(ttsSupported('ja-JP')).toBe(true);
    expect(ttsSupported('de-DE')).toBe(false);
    expect(asrSupported('ja-JP')).toBe(false);
    const caps = capabilities();
    expect(caps.tts.ja).toBe(true);
    expect(caps.tts.de).toBe(false);
    expect(caps.asr.ja).toBe(false);
    expect(caps.asr.zh).toBe(true);

    expect(courseTtsSupported('ja-JP')).toBe(true);
    expect(courseTtsSupported('de-DE')).toBe(false);
    expect(courseCapabilities().asr.ja).toBe(false);
  });
});