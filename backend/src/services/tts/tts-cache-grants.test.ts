/**
 * Tests for the user-scoped grant API on TtsCacheStore.
 *
 * Three methods matter for the cache-first orchestration:
 *   - grantAfterValidHit(userId, candidate)   after a hot lookup
 *   - grantAfterValidCommit(userId, candidate) after a fresh publication
 *   - hasGrant(userId, cacheId)                before serving audioPath
 *
 * Both grant methods delegate to a single private entry point that validates
 * the candidate against the committed manifest on disk. hasGrant is the only
 * public read.
 *
 * The verify suite (tts-cache-grant.verify.test.ts) covers the full SQLite +
 * manifest path with synthetic MP3s. This file exercises the grant contract
 * directly with a real `TtsCacheStore` instance and a temp data directory so
 * the cross-user isolation property is testable without the full pipeline.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  type GrantCandidate,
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

function makeSyntheticMp3(): Buffer {
  // Minimal MPEG-1 Layer III frame header (32 kbps, 24 kHz, mono, no padding)
  // + 144 bytes of zero payload. InspectMp3 needs ≥ 2 valid frames to pass.
  const HEADER = Buffer.from([0xff, 0xfb, 0x10, 0x64]);
  const PAYLOAD = Buffer.alloc(144, 0);
  return Buffer.concat([HEADER, PAYLOAD, HEADER, PAYLOAD]);
}

async function setupStore(): Promise<{
  store: TtsCacheStore;
  identity: CacheIdentityInput;
  candidate: GrantCandidate;
  tempDir: string;
}> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-grants-'));
  process.env.LINGQ_DATA_DIR = tempDir;
  // Re-init the cached database handle from db/database.ts.
  closeDatabase();
  const db: Database = getDatabase();

  const store = new TtsCacheStore({
    database: db,
    cacheDirectory: path.join(tempDir, 'cache'),
    policy: POLICY,
  });

  const identity: CacheIdentityInput = Object.freeze({
    ...ROUTE,
    rate: 1,
    normalizedText: '共有される非機密テキスト',
  });

  const cacheId = deriveCacheIdentity(identity).cacheId;
  const audio = makeSyntheticMp3();
  const inspection = inspectMp3(audio);
  if (!inspection.ok) throw new Error(`synthetic mp3 inspection failed: ${inspection.reason}`);

  const publication = await store.publish({
    cacheId,
    audio,
    inspection,
    identity,
    route: ROUTE,
  });
  if (!publication.ok) throw new Error(`synthetic cache publish failed: ${publication.code}`);

  const candidate: GrantCandidate = Object.freeze({
    cacheId,
    identitySha256: publication.entry.identitySha256,
    audioPath: publication.entry.audioPath,
    metadata: publication.entry.metadata,
  });

  return { store, identity, candidate, tempDir };
}

describe('TtsCacheStore grant API', () => {
  let store: TtsCacheStore;
  let candidate: GrantCandidate;
  let tempDir: string;

  beforeEach(async () => {
    const ctx = await setupStore();
    store = ctx.store;
    candidate = ctx.candidate;
    tempDir = ctx.tempDir;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
    delete process.env.LINGQ_DATA_DIR;
  });

  it('hasGrant returns false before any grant is recorded', () => {
    expect(store.hasGrant('user-A', candidate.cacheId)).toBe(false);
    expect(store.hasGrant('', candidate.cacheId)).toBe(false);
  });

  it('grantAfterValidHit grants user-A and not user-B', () => {
    expect(store.grantAfterValidHit('user-A', candidate)).toBe(true);
    expect(store.hasGrant('user-A', candidate.cacheId)).toBe(true);
    expect(store.hasGrant('user-B', candidate.cacheId)).toBe(false);
  });

  it('grantAfterValidCommit also grants and is distinct from grantAfterValidHit', () => {
    expect(store.grantAfterValidCommit('user-A', candidate)).toBe(true);
    expect(store.hasGrant('user-A', candidate.cacheId)).toBe(true);
  });

  it('grant is idempotent — calling twice does not throw and remains true', () => {
    expect(store.grantAfterValidHit('user-A', candidate)).toBe(true);
    expect(store.grantAfterValidHit('user-A', candidate)).toBe(true);
    expect(store.grantAfterValidCommit('user-A', candidate)).toBe(true);
    expect(store.hasGrant('user-A', candidate.cacheId)).toBe(true);
  });

  it('rejects grant for empty userId without leaking the existing row', () => {
    expect(store.grantAfterValidHit('user-A', candidate)).toBe(true);
    expect(store.grantAfterValidHit('', candidate)).toBe(false);
    expect(store.hasGrant('user-A', candidate.cacheId)).toBe(true);
  });

  it('rejects grant whose identitySha256 does not match the committed manifest', () => {
    const tampered: GrantCandidate = Object.freeze({
      ...candidate,
      identitySha256: 'a'.repeat(64),
    });
    expect(store.grantAfterValidHit('user-A', tampered)).toBe(false);
    expect(store.hasGrant('user-A', candidate.cacheId)).toBe(false);
  });

  it('isolates grants per user — user-B cannot see user-A audio', () => {
    expect(store.grantAfterValidHit('user-A', candidate)).toBe(true);
    expect(store.hasGrant('user-B', candidate.cacheId)).toBe(false);
    expect(store.grantAfterValidHit('user-B', candidate)).toBe(true);
    expect(store.hasGrant('user-A', candidate.cacheId)).toBe(true);
    expect(store.hasGrant('user-B', candidate.cacheId)).toBe(true);
  });

  it('hasGrant returns false for a cacheId that was never published', () => {
    expect(store.hasGrant('user-A', '0'.repeat(32))).toBe(false);
  });
});