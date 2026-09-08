import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { closeDatabase, getDatabase, type Database } from '../../db/database';
import { inspectMp3 } from './mp3-inspector';
import {
  MAX_TTS_CACHE_METADATA_BYTES,
  TtsCacheStore,
  deriveCacheIdentity,
  type CacheIdentityInput,
  type TtsCacheMetadataValidationPolicy,
  type TtsCacheRoute,
} from './tts-cache';

const ROUTE: TtsCacheRoute = Object.freeze({
  provider: 'siliconflow',
  routingVersion: 'grant-route-v2',
  model: 'fixture/model-japanese',
  voice: 'fixture-voice-japanese',
  language: 'japanese',
});

const POLICY: TtsCacheMetadataValidationPolicy = Object.freeze({
  allowedRoutes: Object.freeze([ROUTE]),
  maxAudioBytes: 2 * 1024 * 1024,
  maxDurationMs: 60_000,
  maxTimings: 100,
  maxTimingTextBytes: 16 * 1024,
  maxMetadataBytes: MAX_TTS_CACHE_METADATA_BYTES,
});

/** Both users POST the same text/route, so they share one cache identity. */
const SHARED_IDENTITY: CacheIdentityInput = Object.freeze({
  ...ROUTE,
  rate: 1,
  normalizedText: '共有される非機密テキスト',
});

function makeSyntheticMp3(payloadByte = 0): Buffer {
  const frameLength = Math.floor((144 * 128 * 1000) / 44_100);
  const makeFrame = (): Buffer => {
    const frame = Buffer.alloc(frameLength, payloadByte);
    frame[0] = 0xff;
    frame[1] = 0xfb;
    frame[2] = 0x90;
    frame[3] = 0;
    return frame;
  };
  return Buffer.concat([makeFrame(), makeFrame()]);
}

const AUDIO = makeSyntheticMp3();
const DURATION_MS = inspectMp3(AUDIO).durationMs;
const TIMINGS = Object.freeze([
  Object.freeze({ text: '共有', startMs: 0, durationMs: DURATION_MS / 2 }),
  Object.freeze({ text: 'テキスト', startMs: DURATION_MS / 2, durationMs: DURATION_MS / 2 }),
]);

const temporaryDirectories: string[] = [];

function makeTemporaryDirectory(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function createUserDatabase(userIds: readonly string[]): Database {
  const database = getDatabase(path.join(makeTemporaryDirectory('lingq-tts-grant-db-'), 'test.db'));
  for (const userId of userIds) {
    database
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, status)
         VALUES (?, ?, ?, 'member', 'active')`,
      )
      .run(userId, `user-${userId}`, 'not-a-real-hash');
  }
  return database;
}

function createStore(cacheDirectory: string, database?: Database): TtsCacheStore {
  return new TtsCacheStore({
    cacheDirectory,
    policy: POLICY,
    database,
    clock: () => new Date('2026-08-20T06:00:00.000Z'),
    lockRetryCount: 1,
    lockRetryDelayMs: 0,
  });
}

function publish(store: TtsCacheStore, identity: CacheIdentityInput = SHARED_IDENTITY) {
  return store.publish({ identity, audio: AUDIO, durationMs: DURATION_MS, timings: TIMINGS });
}

function grantCount(database: Database, cacheId: string): number {
  const row = database
    .prepare('SELECT COUNT(*) AS total FROM tts_cache_grants WHERE cache_id = ?')
    .get(cacheId) as { total: number };
  return row.total;
}

afterEach(() => {
  closeDatabase();
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('TTS cache grants for two users sharing one cache identity', () => {
  it('authorizes each user only after that user completes a synthesis', () => {
    const database = createUserDatabase(['user-a', 'user-b']);
    const store = createStore(makeTemporaryDirectory('lingq-tts-grant-cache-'), database);
    const cacheId = deriveCacheIdentity(SHARED_IDENTITY).cacheId;

    // First user: cache miss, commit, then grant.
    const committed = publish(store);
    expect(store.hasGrant('user-a', cacheId)).toBe(false);
    expect(store.grantAfterValidCommit('user-a', committed)).toBe(true);
    expect(store.hasGrant('user-a', cacheId)).toBe(true);
    expect(store.readAuthorizedEntry('user-a', cacheId)?.metadata.cacheId).toBe(cacheId);

    // Second user has not synthesized anything yet: same identity, no access.
    expect(store.hasGrant('user-b', cacheId)).toBe(false);
    expect(store.readAuthorizedEntry('user-b', cacheId)).toBeNull();

    // Second user POSTs the same text: valid hit, then its own grant.
    const hit = store.lookup(SHARED_IDENTITY);
    expect(hit?.metadata.cacheId).toBe(cacheId);
    expect(store.grantAfterValidHit('user-b', hit!)).toBe(true);
    expect(store.hasGrant('user-b', cacheId)).toBe(true);
    expect(store.readAuthorizedEntry('user-b', cacheId)?.audioPath).toBe(hit!.audioPath);
    expect(grantCount(database, cacheId)).toBe(2);
  });

  it('is idempotent for repeated grants by the same user', () => {
    const database = createUserDatabase(['user-a']);
    const store = createStore(makeTemporaryDirectory('lingq-tts-grant-cache-'), database);
    const entry = publish(store);

    expect(store.grantAfterValidCommit('user-a', entry)).toBe(true);
    expect(store.grantAfterValidHit('user-a', entry)).toBe(true);
    expect(store.grantAfterValidHit('user-a', entry.metadata.cacheId)).toBe(true);
    expect(grantCount(database, entry.metadata.cacheId)).toBe(1);
    expect(
      database
        .prepare('SELECT granted_at FROM tts_cache_grants WHERE user_id = ? AND cache_id = ?')
        .get('user-a', entry.metadata.cacheId),
    ).toEqual({ granted_at: '2026-08-20T06:00:00.000Z' });
  });

  it('never grants without a complete valid entry and fails closed on database errors', () => {
    const database = createUserDatabase(['user-a']);
    const cacheDirectory = makeTemporaryDirectory('lingq-tts-grant-cache-');
    const store = createStore(cacheDirectory, database);
    const entry = publish(store);
    const cacheId = entry.metadata.cacheId;

    // Malformed identifiers and unknown users are never authorized.
    expect(store.hasGrant('user-a', 'not-a-cache-id')).toBe(false);
    expect(store.hasGrant('user-a', `${cacheId}/../secret`)).toBe(false);
    expect(store.hasGrant('   ', cacheId)).toBe(false);
    expect(store.grantAfterValidHit('unknown-user', entry)).toBe(false);
    expect(store.grantAfterValidHit('user-a', 'not-a-cache-id')).toBe(false);
    expect(store.grantAfterValidHit('user-a', 'f'.repeat(32))).toBe(false);

    // A store without a database cannot authorize anything.
    const storeWithoutDatabase = createStore(cacheDirectory);
    expect(storeWithoutDatabase.grantAfterValidCommit('user-a', entry)).toBe(false);
    expect(storeWithoutDatabase.hasGrant('user-a', cacheId)).toBe(false);

    // Tampered audio invalidates the artifact, so no new grant is created.
    const corrupted = Buffer.from(AUDIO);
    corrupted[10] ^= 0x01;
    fs.writeFileSync(entry.audioPath, corrupted);
    expect(store.grantAfterValidCommit('user-a', entry)).toBe(false);
    expect(grantCount(database, cacheId)).toBe(0);

    // A missing manifest is also unauthorized, even for a previously valid ID.
    fs.rmSync(path.join(cacheDirectory, `${cacheId}.json`));
    expect(store.grantAfterValidHit('user-a', cacheId)).toBe(false);

    // An indeterminate database error denies instead of authorizing.
    database.close();
    expect(store.hasGrant('user-a', cacheId)).toBe(false);
    expect(store.grantAfterValidCommit('user-a', entry)).toBe(false);
  });

  it('rejects an in-memory entry that disagrees with the committed manifest', () => {
    const database = createUserDatabase(['user-a']);
    const store = createStore(makeTemporaryDirectory('lingq-tts-grant-cache-'), database);
    const entry = publish(store);
    const forged = {
      metadata: { ...entry.metadata, durationMs: entry.metadata.durationMs + 1 },
      audioPath: entry.audioPath,
      migratedFromLegacy: false,
    };

    expect(store.grantAfterValidHit('user-a', forged)).toBe(false);
    expect(store.hasGrant('user-a', entry.metadata.cacheId)).toBe(false);
  });
});
