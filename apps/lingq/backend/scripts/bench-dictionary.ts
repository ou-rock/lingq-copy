// From apps/lingq/backend: node -r ts-node/register/transpile-only scripts/bench-dictionary.ts <new-output.json>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { lookupWord } from '../src/services/dictionary-service';

const rounds = 30;
const concurrency = 20;
const upstreamDelayMs = 8;
const scenarios = ['single-cold', 'same-cold', 'distinct-cold', 'warm', 'retry-after-error'] as const;
type Scenario = typeof scenarios[number];
type Counts = { ai: number; jisho: number; upstreamFailures: number };
type Sample = Counts & { requests: number; elapsedMs: number; failedLookups: number; wrongContent: number };
const counters: Counts = { ai: 0, jisho: 0, upstreamFailures: 0 };
let rejectJisho = false;

function installFixtures() {
  // Every configured provider has a synthetic credential. No user configuration or live fetch is needed.
  process.env.DEEPSEEK_API_KEY = 'dictionary-benchmark-fixture';
  process.env.ARK_API_KEY = '';
  process.env.STEPFUN_API_KEY = 'dictionary-benchmark-fixture';
  process.env.LOG_LEVEL = 'fail';
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.hostname === 'jisho.org') {
      counters.jisho++;
      await delay(upstreamDelayMs);
      if (rejectJisho) {
        counters.upstreamFailures++;
        return new Response(null, { status: 503 });
      }
      const word = url.searchParams.get('keyword');
      return Response.json({ data: [{ senses: [{ english_definitions: [`Jisho ${word}`] }] }] });
    }
    if (url.hostname !== 'api.deepseek.com') throw new Error('Unexpected provider in dictionary benchmark');
    counters.ai++;
    const body = JSON.parse(String(options?.body));
    const term = String(body.messages[1].content).match(/<term>([^<]+)<\/term>/)?.[1];
    await delay(upstreamDelayMs);
    return Response.json({ choices: [{ message: { content: `AI ${term}` } }] });
  };
}

async function sample(scenario: Scenario, round: number): Promise<Sample> {
  const word = `fixture-${scenario}-${round}`;
  if (scenario === 'warm' || scenario === 'retry-after-error') {
    rejectJisho = scenario === 'retry-after-error';
    const primed = await lookupWord(word, 'japanese');
    if (primed.some(row => row.error) !== rejectJisho) throw new Error('Unexpected priming result');
    rejectJisho = false;
  }
  const before = { ...counters };
  const words = Array.from({ length: scenario === 'single-cold' ? 1 : concurrency }, (_, i) =>
    scenario === 'distinct-cold' ? `${word}-${i}` : word);
  const start = performance.now();
  const results = await Promise.all(words.map(term => lookupWord(term, 'japanese', scenario === 'retry-after-error')));
  const elapsedMs = performance.now() - start;
  let failedLookups = 0;
  let wrongContent = 0;
  results.forEach((rows, index) => {
    if (rows.some(row => row.error)) failedLookups++;
    if (rows[0]?.definitions[0] !== `Jisho ${words[index]}` || rows[1]?.definitions[0] !== `AI ${words[index]}` ||
        rows[2]?.source !== 'Weblio') wrongContent++;
  });
  return { requests: words.length, elapsedMs, ai: counters.ai - before.ai, jisho: counters.jisho - before.jisho,
    upstreamFailures: counters.upstreamFailures - before.upstreamFailures, failedLookups, wrongContent };
}

function summarize(rows: Sample[]) {
  const times = rows.map(row => row.elapsedMs).sort((a, b) => a - b);
  const total = (field: keyof Sample) => rows.reduce((n, row) => n + row[field], 0);
  return { rounds: rows.length, requests: total('requests'), ai: total('ai'), jisho: total('jisho'),
    upstreamFailures: total('upstreamFailures'), failedLookups: total('failedLookups'), wrongContent: total('wrongContent'),
    p50Ms: times[Math.ceil(times.length * 0.5) - 1], p95Ms: times[Math.ceil(times.length * 0.95) - 1] };
}

async function main() {
  const output = process.argv[2];
  if (!output) throw new Error('Pass a new JSON output path');
  installFixtures();
  const samples = Object.fromEntries(scenarios.map(scenario => [scenario, []])) as Record<Scenario, Sample[]>;
  // Warm the JS imports, response parser, and timer path before collecting samples.
  for (const scenario of scenarios) await sample(scenario, -1);
  const startedAt = new Date().toISOString();
  for (let round = 0; round < rounds; round++) {
    for (const scenario of scenarios) samples[scenario].push(await sample(scenario, round));
  }
  const summary = Object.fromEntries(scenarios.map(scenario => [scenario, summarize(samples[scenario])]));
  const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
  const report = { startedAt, finishedAt: new Date().toISOString(), node: process.version, rounds, concurrency,
    upstreamDelayMs, priming: { successfulWarmLookups: rounds, lookupsWithInjectedJisho503: rounds },
    serviceSha256: sha256(require.resolve('../src/services/dictionary-service')), scriptSha256: sha256(__filename),
    summary, samples };
  mkdirSync(dirname(resolve(output)), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(summary, null, 2));
  if (Object.values(summary).some(row => row.wrongContent || row.failedLookups)) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
