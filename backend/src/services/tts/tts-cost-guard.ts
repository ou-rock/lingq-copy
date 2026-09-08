import { randomUUID } from 'node:crypto';
import type SqliteDatabase from 'better-sqlite3';
import type {
  CostDenialReason,
  TtsCostLimits,
  TtsLease,
  TtsLeaseDecision,
  TtsLeaseState,
} from './tts-types';

export type TtsCostGuardClock = () => number;
export type TtsReservationIdGenerator = () => string;

export interface TtsCostGuardOptions {
  readonly database: SqliteDatabase.Database;
  readonly limits: TtsCostLimits;
  /**
   * Maximum lifetime of a reserved or started concurrency lease. Callers
   * should set this above the provider's complete request timeout.
   */
  readonly leaseTtlMs: number;
  readonly clock?: TtsCostGuardClock;
  readonly idGenerator?: TtsReservationIdGenerator;
}

interface ScalarRow {
  value: number;
}

interface DailyQuotaRow {
  request_count: number;
  character_count: number;
}

interface PendingQuotaRow {
  request_count: number;
  character_count: number;
}

interface ReservationChargeRow {
  user_id: string;
  character_count: number;
}

interface ReservationStateRow {
  state: TtsLeaseState;
}

const FAIL_CLOSED_REASON: CostDenialReason = 'invalid_cost_config';
const ACTIVE_STATES = "('reserved', 'started')";

/** Count billable text by Unicode code point rather than UTF-16 code unit. */
export function countTtsCodePoints(normalizedText: string): number {
  return Array.from(normalizedText).length;
}

/**
 * SQLite-backed hard cost and concurrency guard for SiliconFlow TTS.
 *
 * Every read-check-write sequence uses a better-sqlite3 immediate transaction,
 * so processes sharing the same database file serialize reservations. Errors
 * are intentionally converted to denials/false results: persistence
 * uncertainty must never authorize an upstream request.
 */
export class TtsCostGuard {
  private readonly database: SqliteDatabase.Database;
  private readonly limits: TtsCostLimits;
  private readonly leaseTtlMs: number;
  private readonly clock: TtsCostGuardClock;
  private readonly idGenerator: TtsReservationIdGenerator;
  private readonly shortWindowMs: number;
  private readonly configurationValid: boolean;

  constructor(options: TtsCostGuardOptions) {
    this.database = options.database;
    this.limits = Object.freeze({ ...options.limits });
    this.leaseTtlMs = options.leaseTtlMs;
    this.clock = options.clock ?? Date.now;
    this.idGenerator = options.idGenerator ?? randomUUID;
    this.configurationValid =
      isValidLimits(this.limits) && isPositiveSafeInteger(this.leaseTtlMs);
    this.shortWindowMs = this.configurationValid
      ? this.limits.shortWindowSeconds * 1_000
      : 0;
  }

  /**
   * Atomically reserve short-window, daily, and global concurrency capacity.
   * No daily usage is charged until markStarted succeeds.
   */
  reserve(userId: string, normalizedText: string): TtsLeaseDecision {
    if (
      !this.configurationValid ||
      !isNonEmptyString(userId) ||
      typeof normalizedText !== 'string'
    ) {
      return denied(FAIL_CLOSED_REASON);
    }

    try {
      const characterCount = countTtsCodePoints(normalizedText);
      if (!isPositiveSafeInteger(characterCount)) {
        return denied(FAIL_CLOSED_REASON);
      }

      const nowMs = this.readClock();
      const usageDate = toUtcDate(nowMs);
      const reservationId = this.readReservationId();
      const expiresAtMs = safeAdd(nowMs, this.leaseTtlMs);
      const shortWindowStartMs = safeSubtract(nowMs, this.shortWindowMs);

      const reserveTransaction = this.database.transaction((): CostDenialReason | null => {
        this.expireStaleLeases(nowMs, usageDate);

        const shortWindowCount = this.readShortWindowCount(
          userId,
          shortWindowStartMs,
          nowMs
        );
        if (shortWindowCount >= this.limits.shortWindowRequests) {
          return 'short_window';
        }

        const prospectiveDaily = this.readProspectiveDailyUsage(userId, usageDate, nowMs);
        if (
          safeAdd(prospectiveDaily.requestCount, 1) > this.limits.dailyRequests
        ) {
          return 'daily_requests';
        }
        if (
          safeAdd(prospectiveDaily.characterCount, characterCount) >
          this.limits.dailyCharacters
        ) {
          return 'daily_characters';
        }

        const activeLeaseCount = this.readActiveLeaseCount(nowMs);
        if (activeLeaseCount >= this.limits.globalConcurrency) {
          return 'concurrency';
        }

        this.database
          .prepare(
            `INSERT INTO tts_cost_reservations (
               id,
               user_id,
               usage_date,
               character_count,
               reserved_at_ms,
               started_at_ms,
               expires_at_ms,
               released_at_ms,
               state
             ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 'reserved')`
          )
          .run(
            reservationId,
            userId,
            usageDate,
            characterCount,
            nowMs,
            expiresAtMs
          );

        return null;
      });

      const denialReason = reserveTransaction.immediate();
      if (denialReason !== null) {
        return denied(denialReason);
      }

      return {
        granted: true,
        lease: new SqliteTtsLease(this, reservationId),
      };
    } catch {
      return denied(FAIL_CLOSED_REASON);
    }
  }

  /**
   * Transition exactly one reservation from reserved to started and charge its
   * persisted daily request/character usage in the same transaction.
   */
  markStarted(reservationId: string): boolean {
    if (!this.configurationValid || !isNonEmptyString(reservationId)) {
      return false;
    }

    try {
      const nowMs = this.readClock();
      const usageDate = toUtcDate(nowMs);
      const updatedAt = new Date(nowMs).toISOString();
      const shortWindowStartMs = safeSubtract(nowMs, this.shortWindowMs);

      const markStartedTransaction = this.database.transaction((): boolean => {
        this.expireStaleLeases(nowMs, usageDate);

        const reservation = this.database
          .prepare(
            `SELECT user_id, character_count
               FROM tts_cost_reservations
              WHERE id = ?
                AND state = 'reserved'
                AND usage_date = ?
                AND expires_at_ms > ?`
          )
          .get(reservationId, usageDate, nowMs) as ReservationChargeRow | undefined;

        if (!reservation || !isPositiveSafeInteger(reservation.character_count)) {
          return false;
        }

        // Recheck the persisted reservation set before charging. This preserves
        // fail-closed behavior after restart or a runtime limit reduction.
        const shortWindowCount = this.readShortWindowCount(
          reservation.user_id,
          shortWindowStartMs,
          nowMs
        );
        const prospectiveDaily = this.readProspectiveDailyUsage(
          reservation.user_id,
          usageDate,
          nowMs
        );
        const activeLeaseCount = this.readActiveLeaseCount(nowMs);
        if (
          shortWindowCount > this.limits.shortWindowRequests ||
          prospectiveDaily.requestCount > this.limits.dailyRequests ||
          prospectiveDaily.characterCount > this.limits.dailyCharacters ||
          activeLeaseCount > this.limits.globalConcurrency
        ) {
          return false;
        }

        const transition = this.database
          .prepare(
            `UPDATE tts_cost_reservations
                SET state = 'started', started_at_ms = ?
              WHERE id = ?
                AND state = 'reserved'
                AND usage_date = ?
                AND expires_at_ms > ?`
          )
          .run(nowMs, reservationId, usageDate, nowMs);

        if (transition.changes !== 1) {
          return false;
        }

        this.database
          .prepare(
            `INSERT INTO tts_daily_quota (
               user_id,
               usage_date,
               request_count,
               character_count,
               updated_at
             ) VALUES (?, ?, 1, ?, ?)
             ON CONFLICT(user_id, usage_date) DO UPDATE SET
               request_count = request_count + 1,
               character_count = character_count + excluded.character_count,
               updated_at = excluded.updated_at`
          )
          .run(
            reservation.user_id,
            usageDate,
            reservation.character_count,
            updatedAt
          );

        return true;
      });

      return markStartedTransaction.immediate();
    } catch {
      return false;
    }
  }

  /**
   * Release an active concurrency lease. Repeated calls and terminal leases
   * make no further change; started leases keep their persisted daily charge.
   */
  release(reservationId: string): boolean {
    if (!this.configurationValid || !isNonEmptyString(reservationId)) {
      return false;
    }

    try {
      const nowMs = this.readClock();
      const usageDate = toUtcDate(nowMs);
      const releaseTransaction = this.database.transaction((): boolean => {
        this.expireStaleLeases(nowMs, usageDate);
        const result = this.database
          .prepare(
            `UPDATE tts_cost_reservations
                SET state = 'released', released_at_ms = ?
              WHERE id = ?
                AND state IN ${ACTIVE_STATES}`
          )
          .run(nowMs, reservationId);
        return result.changes === 1;
      });

      return releaseTransaction.immediate();
    } catch {
      return false;
    }
  }

  /** Read persisted state for diagnostics/restart tests without failing open. */
  getReservationState(reservationId: string): TtsLeaseState {
    if (!this.configurationValid || !isNonEmptyString(reservationId)) {
      return 'expired';
    }

    try {
      const nowMs = this.readClock();
      const usageDate = toUtcDate(nowMs);
      const readTransaction = this.database.transaction((): TtsLeaseState => {
        this.expireStaleLeases(nowMs, usageDate);
        const row = this.database
          .prepare('SELECT state FROM tts_cost_reservations WHERE id = ?')
          .get(reservationId) as ReservationStateRow | undefined;
        return row?.state ?? 'expired';
      });
      return readTransaction.immediate();
    } catch {
      return 'expired';
    }
  }

  private expireStaleLeases(nowMs: number, usageDate: string): void {
    this.database
      .prepare(
        `UPDATE tts_cost_reservations
            SET state = 'expired', released_at_ms = COALESCE(released_at_ms, ?)
          WHERE state IN ${ACTIVE_STATES}
            AND expires_at_ms <= ?`
      )
      .run(nowMs, nowMs);

    // A request reserved before midnight was evaluated against the prior UTC
    // budget. It must reserve again rather than charge or alter that prior day.
    this.database
      .prepare(
        `UPDATE tts_cost_reservations
            SET state = 'expired', released_at_ms = COALESCE(released_at_ms, ?)
          WHERE state = 'reserved'
            AND usage_date <> ?`
      )
      .run(nowMs, usageDate);
  }

  private readShortWindowCount(
    userId: string,
    shortWindowStartMs: number,
    nowMs: number
  ): number {
    const row = this.database
      .prepare(
        `SELECT COALESCE(SUM(
           CASE
             WHEN started_at_ms IS NOT NULL AND started_at_ms >= @windowStart THEN 1
             WHEN state = 'reserved' AND expires_at_ms > @now THEN 1
             ELSE 0
           END
         ), 0) AS value
           FROM tts_cost_reservations
          WHERE user_id = @userId`
      )
      .get({ userId, windowStart: shortWindowStartMs, now: nowMs }) as ScalarRow;
    return requireNonNegativeSafeInteger(row.value);
  }

  private readProspectiveDailyUsage(
    userId: string,
    usageDate: string,
    nowMs: number
  ): { requestCount: number; characterCount: number } {
    const charged = this.database
      .prepare(
        `SELECT request_count, character_count
           FROM tts_daily_quota
          WHERE user_id = ? AND usage_date = ?`
      )
      .get(userId, usageDate) as DailyQuotaRow | undefined;

    const pending = this.database
      .prepare(
        `SELECT COUNT(*) AS request_count,
                COALESCE(SUM(character_count), 0) AS character_count
           FROM tts_cost_reservations
          WHERE user_id = ?
            AND usage_date = ?
            AND state = 'reserved'
            AND expires_at_ms > ?`
      )
      .get(userId, usageDate, nowMs) as PendingQuotaRow;

    const chargedRequests = requireNonNegativeSafeInteger(charged?.request_count ?? 0);
    const chargedCharacters = requireNonNegativeSafeInteger(charged?.character_count ?? 0);
    const pendingRequests = requireNonNegativeSafeInteger(pending.request_count);
    const pendingCharacters = requireNonNegativeSafeInteger(pending.character_count);

    return {
      requestCount: safeAdd(chargedRequests, pendingRequests),
      characterCount: safeAdd(chargedCharacters, pendingCharacters),
    };
  }

  private readActiveLeaseCount(nowMs: number): number {
    const row = this.database
      .prepare(
        `SELECT COUNT(*) AS value
           FROM tts_cost_reservations
          WHERE state IN ${ACTIVE_STATES}
            AND expires_at_ms > ?`
      )
      .get(nowMs) as ScalarRow;
    return requireNonNegativeSafeInteger(row.value);
  }

  private readClock(): number {
    const nowMs = this.clock();
    if (
      !Number.isSafeInteger(nowMs) ||
      nowMs < 0 ||
      !Number.isFinite(new Date(nowMs).getTime())
    ) {
      throw new Error('Invalid Cost Guard clock');
    }
    return nowMs;
  }

  private readReservationId(): string {
    const reservationId = this.idGenerator();
    if (!isNonEmptyString(reservationId)) {
      throw new Error('Invalid Cost Guard reservation ID');
    }
    return reservationId;
  }
}

class SqliteTtsLease implements TtsLease {
  constructor(
    private readonly guard: TtsCostGuard,
    readonly id: string
  ) {}

  get state(): TtsLeaseState {
    return this.guard.getReservationState(this.id);
  }

  markStarted(): boolean {
    return this.guard.markStarted(this.id);
  }

  release(): boolean {
    return this.guard.release(this.id);
  }
}

function denied(reason: CostDenialReason): TtsLeaseDecision {
  return { granted: false, reason };
}

function isValidLimits(limits: TtsCostLimits): boolean {
  return (
    isPositiveSafeInteger(limits.shortWindowSeconds) &&
    isPositiveSafeInteger(limits.shortWindowRequests) &&
    isPositiveSafeInteger(limits.dailyRequests) &&
    isPositiveSafeInteger(limits.dailyCharacters) &&
    isPositiveSafeInteger(limits.globalConcurrency) &&
    Number.isSafeInteger(limits.shortWindowSeconds * 1_000)
  );
}

function isPositiveSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function isNonEmptyString(value: string): boolean {
  return typeof value === 'string' && value.length > 0;
}

function requireNonNegativeSafeInteger(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid persisted Cost Guard counter');
  }
  return value;
}

function safeAdd(left: number, right: number): number {
  const result = left + right;
  if (!Number.isSafeInteger(result)) {
    throw new Error('Cost Guard integer overflow');
  }
  return result;
}

function safeSubtract(left: number, right: number): number {
  const result = left - right;
  if (!Number.isSafeInteger(result)) {
    throw new Error('Cost Guard integer overflow');
  }
  return result;
}

function toUtcDate(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}
