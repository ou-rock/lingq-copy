import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'course-plan-perf-'));
const videoId = 'Example1234';
const fixture = [
  { text: 'Heute kaufe ich Gemüse auf dem Wochenmarkt.', start: 0, duration: 3 },
  { text: 'Der Verkäufer erklärt den Unterschied zwischen den Sorten.', start: 3, duration: 4 },
  { text: 'Wir vergleichen die Preise und bezahlen zusammen.', start: 7, duration: 3 },
];
const planPath = '/api/library/plan?courseId=de&video=' + videoId;
const transcriptPath = '/api/library/transcript?courseId=de&video=' + videoId;
const privateMarker = 'private-upstream-fixture-do-not-display';
const upstreamDelay = { info: 45, transcript: 45, vocabulary: 100, text: 45 };
type Stage = keyof typeof upstreamDelay;
let calls: Record<Stage, number>;
let app: Express;
let firstVocabulary: (() => void) | undefined;
let failTranscript = false;
let failMetadata = false;

function coldCache(label: string) {
  for (const name of ['JEV_CACHE_DIR', 'TEXT_DEMAND_CACHE_DIR', 'LIBRARY_CACHE_DIR']) {
    vi.stubEnv(name, path.join(temp, label, name));
  }
  calls = { info: 0, transcript: 0, vocabulary: 0, text: 0 };
}

function mockUpstream(input: URL | RequestInfo, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  if (url.pathname.endsWith('/v1/systemone')) {
    const body = JSON.parse(String(init?.body));
    const stage = body.questions.primary_domain ? 'text' : 'vocabulary';
    calls[stage]++;
    if (stage === 'vocabulary') firstVocabulary?.();
    const answers = Object.fromEntries(Object.entries(body.questions).map(([id, question]) => {
      const { type } = question as { type: string };
      if (type === 'noul') return [id, { type, noul: 0.3 }];
      if (type === 'score') return [id, { type, score: 'medium', legend: [], confidence: 1, probabilities: {} }];
      return [id, { type, choice: id === 'primary_domain' ? 'daily' : 'normal', confidence: 1, probabilities: {} }];
    }));
    return delay(upstreamDelay[stage]).then(() => Response.json({ model: 'fixture', answers }));
  }
  if (url.pathname.endsWith('/youtube/info')) {
    calls.info++;
    return delay(upstreamDelay.info).then(() => failMetadata ? new Response('synthetic failure', { status: 503 })
      : Response.json({ metadata: { title: 'Am Markt' }, available_languages: ['de'] }));
  }
  if (url.pathname.endsWith('/youtube/transcript')) {
    calls.transcript++;
    return delay(upstreamDelay.transcript).then(() => failTranscript ? Response.json({ error: { message: privateMarker } }, { status: 429 })
      : Response.json({ video_id: videoId, language: 'de', title: 'Am Markt', transcript: fixture }));
  }
  throw new Error('Unexpected upstream');
}

beforeAll(async () => {
  const targets = {
    IMMERSO_DATA_DIR: 'course', LINGQ_DATA_DIR: 'reader', STEPFUN_CONFIG_PATH: 'speech.json',
    TYPESAFE_CONFIG_PATH: 'typesafe.json', PROGRESS_STORE_PATH: 'progress.json',
    CALIBRATION_PATH: 'calibration.jsonl', LEARNER_PROFILE_PATH: 'profile.json',
  };
  for (const [name, relative] of Object.entries(targets)) vi.stubEnv(name, path.join(temp, relative));
  vi.stubEnv('TYPESAFE_BASE_URL', 'https://fixture.invalid');
  vi.stubEnv('TYPESAFE_API_KEY', 'local-fixture');
  vi.stubEnv('TRANSCRIPT_API_KEY', 'local-fixture');
  vi.stubGlobal('fetch', mockUpstream);
  coldCache('warmup');
  const { createCourseApp } = await import('./app');
  app = createCourseApp(async req => req.header('x-test-owner') || 'fixture-learner');
  const warmup = await request(app).get(planPath);
  expect(warmup.status).toBe(200);
  expect(warmup.body.jev.available).toBe(true);
  expect(warmup.body.textDemand.source).toBe('jev');
});

afterAll(() => {
  require('../../dist/db/database.js').closeDatabase();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(temp, { recursive: true, force: true });
});

describe('video lesson plan through the course HTTP entry point', () => {
  it('records cold plan readiness and the overlapping detail-to-practice transition', async () => {
    const rounds = process.env.COURSE_PLAN_PERF_OUTPUT ? 30 : 1;
    const samples = [];
    const snapshot = process.env.COURSE_PLAN_BASELINE_DIR;
    const comparison = snapshot ? require('../../scripts/course-plan-comparison.cjs').prepareVariants(snapshot) : null;
    const sample = async (app: Express, round: number, variant: string) => {
      coldCache('cold-' + variant + round);
      const coldStart = performance.now();
      const cold = await request(app).get(planPath);
      const ready = performance.now() - coldStart;
      expect(cold.status).toBe(200);
      expect(cold.body.textDemand.source).toBe('jev');
      expect(cold.body.analysis.keyWords.length).toBeGreaterThan(0);
      const coldCalls = { ...calls };
      expect(coldCalls).toEqual({ info: 1, transcript: 1, vocabulary: 1, text: 1 });
      coldCache('overlap-' + variant + round);
      // The details page fetches subtitles first. The practice link is already visible while
      // the details plan waits for the vocabulary model. Both views then request the same plan.
      expect((await request(app).get(transcriptPath)).status).toBe(200);
      const submitted = new Promise<void>(resolve => { firstVocabulary = resolve; });
      const detail = request(app).get(planPath).then(res => res);
      await submitted;
      firstVocabulary = undefined;
      const click = performance.now();
      const [practice, detailResult] = await Promise.all([
        request(app).get(planPath).then(response => ({ response, ready: performance.now() - click })), detail,
      ]);
      const practiceReady = practice.ready;
      expect(detailResult.status).toBe(200);
      expect(practice.response.status).toBe(200);
      // A faster first plan may fill the existing disk cache before a later vocabulary lookup.
      // The provenance marker then differs, although every score, word and example must match.
      const analysisContent = (analysis: unknown) => JSON.stringify(analysis, (key, value) =>
        key === 'jevSource' && value === 'cache' ? 'jev' : value);
      expect(analysisContent(practice.response.body.analysis)).toBe(analysisContent(detailResult.body.analysis));
      expect(practice.response.body.comprehensionProfile).toEqual(detailResult.body.comprehensionProfile);
      expect(practice.response.body.textDemand.source).toBe('jev');
      const overlapCalls = { ...calls };
      if (variant !== 'before') expect(overlapCalls).toEqual(coldCalls);
      expect((await request(app).get(planPath)).status).toBe(200);
      expect(calls).toEqual(overlapCalls);
      return { round: round + 1, variant, coldReadyMs: ready, coldCalls, practiceReadyMs: practiceReady, overlapCalls };
    };
    try {
      if (comparison) {
        const firstResponse = [];
        for (const variant of ['before', 'after']) {
          coldCache('semantic-' + variant);
          firstResponse.push((await request(comparison.apps[variant]).get(planPath)).body);
          await sample(comparison.apps[variant], -1, variant);
        }
        expect(firstResponse[1]).toEqual(firstResponse[0]);
      }
      for (let round = 0; round < rounds; round++) {
        const order = comparison ? (round % 2 === 0 ? ['before', 'after'] : ['after', 'before']) : ['working'];
        for (const variant of order) samples.push(await sample(comparison?.apps[variant] || app, round, variant));
      }
    } finally {
      comparison?.dispose();
    }
    const output = process.env.COURSE_PLAN_PERF_OUTPUT;
    if (output) {
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, JSON.stringify({ fixture: 'German market, 3 sentences', rounds, upstreamDelay,
        hashes: comparison?.hashes, samples }, null, 2));
    }
  }, 150_000);

  it('keeps subtitle error handling and retries after an overlapping failure', async () => {
    coldCache('failure');
    failTranscript = true;
    try {
      const both = await Promise.all([request(app).get(planPath), request(app).get(planPath), request(app).get(transcriptPath)]);
      for (const res of both) {
        expect(res.status).toBe(429);
        expect(res.body.code).toBe('HTTP_429');
        expect(res.body.error).toContain('429');
        expect(res.text).not.toContain(privateMarker);
      }
    } finally {
      failTranscript = false;
    }
    expect((await request(app).get(planPath)).status).toBe(200);
    coldCache('no-metadata');
    failMetadata = true;
    try {
      const res = await request(app).get(planPath);
      expect(res.status).toBe(200);
      expect(res.body.video.title).toBe('Am Markt');
    } finally {
      failMetadata = false;
    }
    coldCache('no-subtitle-service');
    vi.stubEnv('TRANSCRIPT_API_KEY', '');
    try {
      const res = await request(app).get(planPath);
      expect(res.status).toBe(502);
      expect(res.body.code).toBe('NO_KEY');
    } finally {
      vi.stubEnv('TRANSCRIPT_API_KEY', 'local-fixture');
    }
  });

  it('keeps network diagnostics private on the subtitle route', async () => {
    coldCache('subtitle-network-error');
    vi.stubGlobal('fetch', () => Promise.reject(Object.assign(new Error(privateMarker), { cause: { code: privateMarker } })));
    try {
      const res = await request(app).get(transcriptPath);
      expect(res.status).toBe(502);
      expect(res.body.code).toBe('NETWORK');
      expect(res.body.error).toContain('无法连接');
      expect(res.text).not.toContain(privateMarker);
    } finally {
      vi.stubGlobal('fetch', mockUpstream);
    }
  });

  it.each([
    ['http', 'TypeSafe HTTP 503'],
    ['network', '无法连接'],
    ['timeout', '请求超时'],
    ['invalid-answer', '答案类型无法识别'],
  ])('keeps TypeSafe %s diagnostics private in the public plan fallback', async (failure, expected) => {
    coldCache('typesafe-' + failure);
    const { resetCooldown } = await import('./comprehension');
    const timeout = process.env.TYPESAFE_TIMEOUT_MS;
    if (failure === 'timeout') vi.stubEnv('TYPESAFE_TIMEOUT_MS', '10');
    vi.stubGlobal('fetch', (input: URL | RequestInfo, init?: RequestInit) => {
      if (String(input).endsWith('/v1/systemone')) {
        if (failure === 'http') return Promise.resolve(new Response(privateMarker, { status: 503 }));
        if (failure === 'network') return Promise.reject(new Error(privateMarker));
        if (failure === 'timeout') return new Promise<Response>((_, reject) => {
          init!.signal!.addEventListener('abort', () => reject(new Error(privateMarker)), { once: true });
        });
        const { questions } = JSON.parse(String(init?.body));
        return Promise.resolve(Response.json({ answers: Object.fromEntries(
          Object.keys(questions).map(id => [id, { type: privateMarker }]),
        ) }));
      }
      return mockUpstream(input, init);
    });
    try {
      const res = await request(app).get(planPath);
      expect(res.status).toBe(200);
      expect(res.body.jev.available).toBe(false);
      expect(res.body.jev.error).toContain(expected);
      expect(res.body.analysis.keyWords.length).toBeGreaterThan(0);
      expect(res.text).not.toContain(privateMarker);
    } finally {
      resetCooldown();
      if (failure === 'timeout') vi.stubEnv('TYPESAFE_TIMEOUT_MS', timeout ?? '');
      vi.stubGlobal('fetch', mockUpstream);
    }
    expect((await request(app).get(planPath)).body.jev.available).toBe(true);
  });

  it('shares only identical outstanding model requests for the same verified owner and releases failures', async () => {
    const { judge } = await import('./typesafe');
    const { withCourseOwner } = await import('./lib/account-context');
    const pending: Array<(res: Response) => void> = [];
    vi.stubGlobal('fetch', () => new Promise<Response>(resolve => pending.push(resolve)));
    const ask = (owner: string | null, word = 'Markt') => withCourseOwner(owner, () =>
      judge({ word }, { q: { type: 'noul', instructions: 'Is this word known?' } }));
    const ok = () => Response.json({ answers: { q: { type: 'noul', noul: 0.7 } } });
    try {
      const first = ask('fixture-a');
      const same = ask('fixture-a');
      expect(pending.length).toBe(1);
      const separate = [ask('fixture-b'), ask('fixture-a', 'Haus'), ask(null), ask(null)];
      vi.stubEnv('TYPESAFE_API_KEY', 'fixture-rotated');
      separate.push(ask('fixture-a'));
      vi.stubEnv('TYPESAFE_MODEL', 'fixture-alternate');
      separate.push(ask('fixture-a'));
      vi.stubEnv('TYPESAFE_BASE_URL', 'https://other.invalid');
      separate.push(ask('fixture-a'));
      vi.stubEnv('TYPESAFE_TIMEOUT_MS', '5000');
      separate.push(ask('fixture-a'));
      expect(pending.length).toBe(9);
      const rejected = Promise.allSettled([first, same]);
      pending.shift()!(new Response('synthetic failure', { status: 429 }));
      pending.splice(0).forEach(resolve => resolve(ok()));
      expect((await rejected).map(r => r.status)).toEqual(['rejected', 'rejected']);
      expect(await Promise.all(separate)).toHaveLength(8);
      vi.stubEnv('TYPESAFE_API_KEY', 'local-fixture');
      vi.stubEnv('TYPESAFE_MODEL', '');
      vi.stubEnv('TYPESAFE_BASE_URL', 'https://fixture.invalid');
      vi.stubEnv('TYPESAFE_TIMEOUT_MS', '');
      const retried = ask('fixture-a');
      expect(pending.length).toBe(1);
      pending[0](ok());
      expect((await retried).answers.q).toEqual({ type: 'noul', noul: 0.7 });
    } finally {
      vi.stubGlobal('fetch', mockUpstream);
    }
  });

  it('shares identical video reads, but isolates languages, accounts and credential changes', async () => {
    const { getTranscript } = await import('./transcriptapi');
    const { withCourseOwner } = await import('./lib/account-context');
    coldCache('video-read-scope');
    const pending: Array<(res: Response) => void> = [];
    vi.stubGlobal('fetch', () => new Promise<Response>(resolve => pending.push(resolve)));
    const read = (owner: string, lang = 'de') => withCourseOwner(owner, () => getTranscript(videoId, { language: lang }));
    try {
      const reads = [read('fixture-a'), read('fixture-a'), read('fixture-b'), read('fixture-a', 'ja')];
      vi.stubEnv('TRANSCRIPT_API_KEY', 'fixture-rotated');
      reads.push(read('fixture-a'));
      expect(pending.length).toBe(4);
      for (const done of pending) done(Response.json({ video_id: videoId, transcript: fixture }));
      expect(await Promise.all(reads)).toHaveLength(5);
    } finally {
      vi.stubEnv('TRANSCRIPT_API_KEY', 'local-fixture');
      vi.stubGlobal('fetch', mockUpstream);
    }
  });
});
