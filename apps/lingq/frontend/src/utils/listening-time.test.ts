import { describe, expect, it } from 'vitest';
import { formatListeningDuration } from './listening-time';

describe('formatListeningDuration', () => {
  it('formats seconds, minutes and hours without zero units', () => {
    expect(formatListeningDuration(0)).toBe('0 秒');
    expect(formatListeningDuration(59)).toBe('59 秒');
    expect(formatListeningDuration(60)).toBe('1 分');
    expect(formatListeningDuration(65)).toBe('1 分 5 秒');
    expect(formatListeningDuration(3600)).toBe('1 小时');
    expect(formatListeningDuration(3725)).toBe('1 小时 2 分 5 秒');
  });

  it('clamps invalid values to zero', () => {
    expect(formatListeningDuration(-1)).toBe('0 秒');
    expect(formatListeningDuration(Number.NaN)).toBe('0 秒');
  });
});
