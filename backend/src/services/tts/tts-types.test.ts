import { describe, expect, it } from 'vitest';
import {
  FALLBACK_REASONS,
  MAX_TTS_CHARS,
  ProviderFailure,
  RetryableTtsUnavailableError,
  TARGET_LANGUAGES,
  TTS_REQUEST_LIMITS,
  TtsValidationError,
  VOICES,
} from './tts-types';

describe('TTS shared contracts', () => {
  it('covers exactly the five application languages with fixed Edge voices', () => {
    expect(TARGET_LANGUAGES).toEqual([
      'japanese',
      'cantonese',
      'german',
      'italian',
      'korean',
    ]);
    expect(Object.keys(VOICES).sort()).toEqual([...TARGET_LANGUAGES].sort());
    expect(Object.values(VOICES).every((voice) => voice.endsWith('Neural'))).toBe(true);
  });

  it('retains the existing request-limit compatibility export', () => {
    expect(TTS_REQUEST_LIMITS).toEqual({
      minCodePoints: 1,
      maxCodePoints: 4_000,
      defaultMaxCodePoints: 4_000,
    });
    expect(MAX_TTS_CHARS).toBe(TTS_REQUEST_LIMITS.defaultMaxCodePoints);
  });

  it('serializes provider failures with bounded fields only', () => {
    const error = new ProviderFailure('siliconflow', 'upstream_status');
    const serialized = JSON.stringify(error);

    expect(FALLBACK_REASONS).toContain(error.reason);
    expect(JSON.parse(serialized)).toEqual({
      name: 'ProviderFailure',
      provider: 'siliconflow',
      reason: 'upstream_status',
      retryable: true,
    });
    expect(serialized).not.toContain('Authorization');
    expect(serialized).not.toContain('input');
    expect(serialized).not.toContain('body');
  });

  it('uses fixed safe messages for route-facing errors', () => {
    expect(new TtsValidationError('invalid_rate').toJSON()).toEqual({
      error: 'invalid_tts_request',
      message: '无效的朗读速率',
      code: 'invalid_rate',
    });
    expect(new RetryableTtsUnavailableError().toJSON()).toEqual({
      error: 'tts_unavailable',
      message: '语音服务暂时不可用，请稍后重试',
    });
  });
});
