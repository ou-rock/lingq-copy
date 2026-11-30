// Run from apps/lingq/backend. The two source files execute with the same provider client.
// node -r ts-node/register/transpile-only scripts/bench-dictionary-ab.cjs <evidence-dir> <new-output.json> [candidate-sample.json]
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const ts = require('typescript');

const rounds = 30;
const concurrency = 20;
const upstreamDelayMs = 8;
const evidenceDir = process.argv[2];
const output = process.argv[3];
if (!evidenceDir || !output) throw new Error('Pass the evidence directory and a new JSON output path');

function loadService(sourceFile, referenceFile) {
  const source = readFileSync(sourceFile);
  const sourceHash = createHash('sha256').update(source).digest('hex');
  const reference = JSON.parse(readFileSync(path.join(evidenceDir, referenceFile), 'utf8'));
  if (sourceHash !== reference.serviceSha256) throw new Error('Source differs from ' + referenceFile);
  const filename = require.resolve('../src/services/dictionary-service.ts');
  const isolated = new Module(filename, module);
  isolated.filename = filename;
  isolated.paths = module.paths;
  const { outputText } = ts.transpileModule(source.toString(), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });
  isolated._compile(outputText, filename);
  return { sourceHash, lookup: isolated.exports.lookupWord };
}

function fixture(maxActive) {
  let active = 0;
  const queue = [];
  const counts = { ai: 0, jisho: 0, peak: 0 };
  async function fetch(input, options) {
    const url = new URL(String(input));
    const jisho = url.hostname === 'jisho.org';
    if (!jisho && url.hostname !== 'api.deepseek.com') throw new Error('Unexpected provider in paired benchmark');
    counts[jisho ? 'jisho' : 'ai']++;
    if (active === maxActive) await new Promise(resolve => queue.push(resolve));
    else active++;
    counts.peak = Math.max(counts.peak, active);
    try {
      await delay(upstreamDelayMs);
      if (jisho) {
        const term = url.searchParams.get('keyword');
        return Response.json({ data: [{ senses: [{ english_definitions: [term] }] }] });
      }
      const messages = JSON.parse(options.body).messages;
      const term = messages[1].content.match(/<term>([^<]+)<\/term>/)[1];
      return Response.json({ choices: [{ message: { content: term } }] });
    } finally {
      const waiting = queue.shift();
      if (waiting) waiting();
      else active--;
    }
  }
  return { fetch, counts };
}

async function measure(lookup, capacity, distinct, round) {
  const provider = fixture(capacity);
  globalThis.fetch = provider.fetch;
  const key = `paired-${capacity}-${distinct}-${round}`;
  const terms = Array.from({ length: concurrency }, (_, i) => distinct ? `${key}-${i}` : key);
  const start = performance.now();
  const rows = await Promise.all(terms.map(term => lookup(term, 'japanese')));
  const elapsedMs = performance.now() - start;
  const failures = rows.filter(result => result.some(item => item.error)).length;
  const wrongContent = rows.filter(([jisho, ai, link], i) =>
    jisho?.definitions[0] !== terms[i] || ai?.definitions[0] !== terms[i] || link?.source !== 'Weblio').length;
  return { elapsedMs, ...provider.counts, failures, wrongContent };
}

function summarize(rows) {
  const times = rows.map(row => row.elapsedMs).sort((a, b) => a - b);
  const sum = field => rows.reduce((n, row) => n + row[field], 0);
  return { ai: sum('ai'), jisho: sum('jisho'), failures: sum('failures'), wrongContent: sum('wrongContent'),
    peak: Math.max(...rows.map(row => row.peak)), p50Ms: times[Math.ceil(times.length * .5) - 1],
    p95Ms: times[Math.ceil(times.length * .95) - 1] };
}

async function main() {
  process.env.DEEPSEEK_API_KEY = 'paired-benchmark-fixture';
  process.env.ARK_API_KEY = '';
  process.env.STEPFUN_API_KEY = 'paired-benchmark-fixture';
  process.env.LOG_LEVEL = 'fail';
  const services = {
    before: loadService(path.join(evidenceDir, 'dictionary-service-before.ts'), 'dictionary-quiet-before.json'),
    after: loadService(require.resolve('../src/services/dictionary-service.ts'), process.argv[4] || 'dictionary-quiet-after.json'),
  };
  const samples = {};
  const startedAt = new Date().toISOString();
  for (let round = -1; round < rounds; round++) {
    const order = round % 2 === 0 ? ['before', 'after'] : ['after', 'before'];
    for (const capacity of [Infinity, 4]) {
      for (const distinct of [false, true]) {
        const condition = `${Number.isFinite(capacity) ? 'shared-4' : 'unlimited'}-${distinct ? 'distinct' : 'same'}`;
        const group = samples[condition] ??= { before: [], after: [] };
        for (const side of order) {
          const row = await measure(services[side].lookup, capacity, distinct, round);
          if (round >= 0) group[side].push(row);
        }
      }
    }
  }
  const summary = Object.fromEntries(Object.entries(samples).map(([name, group]) => [name, {
    before: summarize(group.before), after: summarize(group.after),
  }]));
  const report = { startedAt, finishedAt: new Date().toISOString(), node: process.version,
    beforeSha256: services.before.sourceHash, afterSha256: services.after.sourceHash,
    rounds, concurrency, upstreamDelayMs, summary, samples };
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(summary, null, 2));
  if (Object.values(summary).some(group => Object.values(group).some(row => row.failures || row.wrongContent))) {
    process.exitCode = 1;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
