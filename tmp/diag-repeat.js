// Quantify empty-feedback rate and 502 reproducibility on known-defective anchors.
// Metadata only. Model prose is never persisted.
const path = require('path');
const fs = require('fs');
const repoRoot = path.resolve(__dirname, '..');
const envFile = path.join(repoRoot, 'backend', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
}
const svc = require(path.join(repoRoot, 'backend/dist/services/writing-feedback-service.js'));

const CASES = [
  ['JA-01', 'japanese', '私の心が痛いです。', 'DIM-LITERAL'],
  ['KO-01', 'korean', '저는 밥을 먹고 싶다.', 'DIM-REGISTER'],
  ['YUE-02', 'cantonese', '我要去做我的功課。', 'DIM-COLLOCATION'],
  ['DE-01', 'german', 'Ich helfe meinen Bruder.', 'DIM-MORPHOLOGY'],
];
const RUNS = 3;

(async () => {
  const rows = [];
  for (const [id, language, draft, expected] of CASES) {
    for (let i = 1; i <= RUNS; i++) {
      const input = { draft, language, immersionOn: false, level: { knownWordCount: 0, lessonCount: 0, recommendedDifficulty: 'foundational' } };
      let status = 'ok', count = null, dims = '';
      try {
        const r = await svc.analyzeWriting(input);
        count = r.feedback.length;
        dims = r.feedback.map((f) => f.dimension).join('+');
      } catch (e) {
        status = 'error:' + e.message;
      }
      const accepted = svc.acceptedDimensions(expected);
      const hit = dims ? dims.split('+').some((d) => accepted.includes(d)) : false;
      rows.push({ id, language, run: i, status, count, dims, expected, accepted: accepted.join('|'), hit });
      console.log(`${id} run${i} status=${status} count=${count} dims=${dims} expected=${expected} hit=${hit}`);
      await new Promise((r) => setTimeout(r, 1200));
    }
  }
  const empties = rows.filter((r) => r.count === 0).length;
  const errors = rows.filter((r) => r.status !== 'ok').length;
  const hits = rows.filter((r) => r.hit).length;
  console.log(`\nRUNS=${rows.length} EMPTY=${empties} ERROR=${errors} DIM_HIT=${hits}`);
  fs.writeFileSync('tmp/diag-repeat.json', JSON.stringify(rows, null, 2));
})();
