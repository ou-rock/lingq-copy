import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, getDatabase } from '../db/database';
import { getListeningSeconds, recordListeningTime } from './listening-service';

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-listening-'));
  dbPath = path.join(dir, 'test.db');
  getDatabase(dbPath);
});

afterEach(() => {
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('listening time service', () => {
  it('accumulates listening seconds for one user and language', () => {
    expect(recordListeningTime('user-a', {
      eventId: 'event-1', language: 'japanese', deltaSec: 15,
    })).toBe(15);
    expect(recordListeningTime('user-a', {
      eventId: 'event-2', language: 'japanese', deltaSec: 30,
    })).toBe(45);
    expect(getListeningSeconds('japanese', 'user-a')).toBe(45);
  });

  it('ignores a retried event with the same eventId', () => {
    recordListeningTime('user-a', {
      eventId: 'event-1', language: 'japanese', deltaSec: 15,
    });
    expect(recordListeningTime('user-a', {
      eventId: 'event-1', language: 'japanese', deltaSec: 15,
    })).toBe(15);
    expect(getListeningSeconds('japanese', 'user-a')).toBe(15);
  });

  it('isolates totals by user and language', () => {
    recordListeningTime('user-a', {
      eventId: 'a-ja', language: 'japanese', deltaSec: 15,
    });
    recordListeningTime('user-a', {
      eventId: 'a-de', language: 'german', deltaSec: 7,
    });
    recordListeningTime('user-b', {
      eventId: 'b-ja', language: 'japanese', deltaSec: 99,
    });

    expect(getListeningSeconds('japanese', 'user-a')).toBe(15);
    expect(getListeningSeconds('german', 'user-a')).toBe(7);
    expect(getListeningSeconds('japanese', 'user-b')).toBe(99);
  });
});
