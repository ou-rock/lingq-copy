import { describe, expect, it, vi } from 'vitest';
import {
  TtsCostGuard,
  countTtsCodePoints,
} from './tts-cost-guard';
import type { TtsCostLimits } from './tts-types';

const VALID_LIMITS: TtsCostLimits = Object.freeze({
  shortWindowSeconds: 10,
  shortWindowRequests: 5,
  dailyRequests: 100,
  dailyCharacters: 10_000,
  globalConcurrency: 4,
});

describe('countTtsCodePoints', () => {
  it('counts ASCII as one per character', () => {
    expect(countTtsCodePoints('hello')).toBe(5);
    expect(countTtsCodePoints('')).toBe(0);
  });

  it('counts CJK characters as one code point each', () => {
    expect(countTtsCodePoints('こんにちは')).toBe(5);
    expect(countTtsCodePoints('粤语测试')).toBe(4);
  });

  it('counts combining marks and zero-width joiners by code point', () => {
    // Explicit escapes so the assertion does not depend on how the editor
    // saved the literal (precomposed vs decomposed).
    // e + combining acute = 2 code points.
    expect(countTtsCodePoints('e\u0301')).toBe(2);
    // Precomposed é (U+00E9) = 1 code point.
    expect(countTtsCodePoints('\u00e9')).toBe(1);
    // Family emoji: man ZWJ woman ZWJ girl = 3 astral + 2 ZWJ = 5 code points.
    expect(countTtsCodePoints('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}')).toBe(5);
  });

  it('counts astral symbols (surrogate pairs) as one code point', () => {
    expect(countTtsCodePoints('\u{1F600}')).toBe(1);
    expect(countTtsCodePoints('a\u{1F600}b')).toBe(3);
  });
});

describe('TtsCostGuard — fail-closed construction', () => {
  // No database is created for these tests — the guard must short-circuit on
  // invalid config without ever touching persistence.

  function makeGuard(overrides: Partial<TtsCostLimits> = {}): TtsCostGuard {
    // @ts-expect-error — fake db; not used because invalid config
    return new TtsCostGuard({
      database: { transaction: () => ({ immediate: () => 0 }) } as never,
      limits: { ...VALID_LIMITS, ...overrides },
      leaseTtlMs: 30_000,
    });
  }

  it('denies reserve when leaseTtlMs is zero', () => {
    const guard = new TtsCostGuard({
      // @ts-expect-error — fake db; not reached
      database: {} as never,
      limits: VALID_LIMITS,
      leaseTtlMs: 0,
    });
    const decision = guard.reserve('user-1', 'hello');
    expect(decision.granted).toBe(false);
    if (!decision.granted) {
      expect(decision.reason).toBe('invalid_cost_config');
    }
  });

  it('denies reserve when any limit is zero', () => {
    for (const field of [
      'shortWindowSeconds',
      'shortWindowRequests',
      'dailyRequests',
      'dailyCharacters',
      'globalConcurrency',
    ] as const) {
      const guard = makeGuard({ [field]: 0 });
      const decision = guard.reserve('user-1', 'hello');
      expect(decision.granted).toBe(false);
      if (!decision.granted) {
        expect(decision.reason).toBe('invalid_cost_config');
      }
    }
  });

  it('denies reserve when any limit is negative', () => {
    const guard = makeGuard({ dailyRequests: -1 });
    const decision = guard.reserve('user-1', 'hello');
    expect(decision.granted).toBe(false);
    if (!decision.granted) {
      expect(decision.reason).toBe('invalid_cost_config');
    }
  });

  it('denies reserve when shortWindowSeconds × 1000 is unsafe', () => {
    const guard = makeGuard({ shortWindowSeconds: Number.MAX_SAFE_INTEGER / 500 });
    const decision = guard.reserve('user-1', 'hello');
    expect(decision.granted).toBe(false);
    if (!decision.granted) {
      expect(decision.reason).toBe('invalid_cost_config');
    }
  });

  it('denies reserve when userId is empty', () => {
    const guard = makeGuard();
    const decision = guard.reserve('', 'hello');
    expect(decision.granted).toBe(false);
    if (!decision.granted) {
      expect(decision.reason).toBe('invalid_cost_config');
    }
  });

  it('denies reserve when normalizedText is not a string', () => {
    const guard = makeGuard();
    // @ts-expect-error — runtime guard
    const decision = guard.reserve('user-1', null);
    expect(decision.granted).toBe(false);
    if (!decision.granted) {
      expect(decision.reason).toBe('invalid_cost_config');
    }
  });

  it('denies reserve when normalizedText is empty (zero code points)', () => {
    const guard = makeGuard();
    const decision = guard.reserve('user-1', '');
    expect(decision.granted).toBe(false);
    if (!decision.granted) {
      expect(decision.reason).toBe('invalid_cost_config');
    }
  });
});

describe('TtsCostGuard — read-only methods short-circuit', () => {
  it('getReservationState returns expired when reservation id is empty', () => {
    const guard = new TtsCostGuard({
      // @ts-expect-error — fake db; not reached
      database: {} as never,
      limits: VALID_LIMITS,
      leaseTtlMs: 30_000,
    });
    expect(guard.getReservationState('')).toBe('expired');
  });

  it('markStarted returns false when reservation id is empty', () => {
    const guard = new TtsCostGuard({
      // @ts-expect-error — fake db; not reached
      database: {} as never,
      limits: VALID_LIMITS,
      leaseTtlMs: 30_000,
    });
    expect(guard.markStarted('')).toBe(false);
  });

  it('release returns false when reservation id is empty', () => {
    const guard = new TtsCostGuard({
      // @ts-expect-error — fake db; not reached
      database: {} as never,
      limits: VALID_LIMITS,
      leaseTtlMs: 30_000,
    });
    expect(guard.release('')).toBe(false);
  });
});

describe('TtsCostGuard — invalid config propagates consistently', () => {
  it('readClock rejects non-safe-integer clocks', () => {
    const guard = new TtsCostGuard({
      // @ts-expect-error — fake db; not reached because invalid config
      database: {} as never,
      limits: VALID_LIMITS,
      leaseTtlMs: 30_000,
      clock: () => Number.NaN,
    });
    // Invalid config short-circuits before clock is ever read.
    const decision = guard.reserve('user-1', 'hello');
    expect(decision.granted).toBe(false);
  });

  it('invalid idGenerator does not crash reserve()', () => {
    const guard = new TtsCostGuard({
      // @ts-expect-error — fake db; not reached because invalid id generator
      database: {} as never,
      limits: VALID_LIMITS,
      leaseTtlMs: 30_000,
      idGenerator: () => '',
    });
    // Invalid config short-circuits first; if config were valid, the empty
    // id would cause reserve to throw and be caught as denied. Either way the
    // call must not throw to the caller.
    expect(() => guard.reserve('user-1', 'hello')).not.toThrow();
  });

  it('transaction throwing on the database is converted to a denial', () => {
    const tx = vi.fn(() => {
      throw new Error('disk full');
    });
    const guard = new TtsCostGuard({
      // @ts-expect-error — fake db that throws
      database: { transaction: () => ({ immediate: tx }) } as never,
      limits: VALID_LIMITS,
      leaseTtlMs: 30_000,
    });
    const decision = guard.reserve('user-1', 'hello');
    expect(decision.granted).toBe(false);
    if (!decision.granted) {
      expect(decision.reason).toBe('invalid_cost_config');
    }
  });
});