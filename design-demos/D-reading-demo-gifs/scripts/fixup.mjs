#!/usr/bin/env node
/* 修正演示数据：清理重复课 → 重设带走种子词 → 施加成长量触发重访升级 */
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:4310/reader/api';
const jar = fs.readFileSync('/tmp/demo/cookies.txt', 'utf8');
const cookie = jar.split('\n').filter(l => l.includes('langrock_session')).map(l => l.split('\t').slice(-2).join('=')).join('; ');

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${typeof json === 'string' ? json : JSON.stringify(json).slice(0, 300)}`);
  return json;
}

// 1) 清理首轮重复导入的 3 门课
for (const id of ['3c5749b6-573e-46cd-b510-79751e8584f3', '20dc9e05-8e58-49f2-a627-cf4c66404040', '4fe2dd6e-5ed3-458a-ac68-e64cf6314a9f']) {
  try { await api('DELETE', '/lessons/' + id); console.log('deleted dup', id.slice(0, 8)); } catch (e) { console.log('delete skip', id.slice(0, 8), e.message.slice(0, 60)); }
}

const A = 'f652fcee-501b-4831-ad31-9a21f2f2de15';
const B = '8bf2afb7-af22-49b4-8bc9-b56c130cc900';

const wordsA = await api('GET', `/words/japanese?lessonId=${A}`);
const wordsB = await api('GET', `/words/japanese?lessonId=${B}`);
const textsA = [...new Set(wordsA.map(w => w.text))];
const setB = new Set(wordsB.map(w => w.text));
const shared = textsA.filter(w => w.length > 1 && setB.has(w));
console.log('A∩B shared words:', shared.join(' '));

// 2) 重设带走种子词（取交集中有代表性的 3-4 个，先于成长）
const seeds = ['コーヒー', '駅', 'スマートフォン'].filter(w => setB.has(w) && textsA.includes(w));
const extra = shared.filter(w => !seeds.includes(w) && w.length >= 2).slice(0, 2);
const carryOver = [...seeds, ...extra].slice(0, 4);
console.log('carryOver seeds:', carryOver.join(' '));

const trajectory = {
  visitedPages: [0, 1, 2],
  dwellMsPerPage: { 0: 9000, 1: 8500, 2: 7000 },
  lookedUpWords: [
    { word: '吊り革', count: 2 },
    { word: '改札', count: 1 },
    { word: '同僚', count: 1, expandedDetail: true },
  ],
  translatedSentences: [3, 7],
};
const commit = await api('POST', `/lessons/${A}/closure/commit`, {
  stage: 1, trajectory, selfRating: 'gist', carryOverWords: carryOver,
});
console.log('re-commit seeds:', (commit.closure?.carryOverWords || []).map(c => c.word).join(','), '| estUnderstanding:', commit.closure?.estimatedUnderstanding);

// 3) 施加成长：把 A 的多数实词升到 known/fluent（Δ ≥ 15%）
const byFreq = new Map();
for (const w of wordsA) byFreq.set(w.text, (byFreq.get(w.text) || 0) + 1);
const contentWords = [...byFreq.entries()]
  .sort((a, b) => b[1] - a[1])
  .map(e => e[0])
  .filter(w => w.length >= 2);
const growKnown = contentWords.slice(0, 55);
const growFluent = contentWords.slice(55, 75);
await api('PUT', '/words/batch-status', { language: 'japanese', level: 4, words: growKnown });
await api('PUT', '/words/batch-status', { language: 'japanese', level: 3, words: growFluent });
console.log('growth: known+', growKnown.length, 'fluent+', growFluent.length);

// 4) 验证重访状态
const summary = await api('GET', '/lessons/summary');
const arr = Array.isArray(summary) ? summary : (summary.lessons || summary.items || []);
const entry = arr.find(l => l.title === '朝の満員電車');
console.log('revisitReady:', entry?.closure?.revisitReady, '| delta:', entry?.closure?.deltaUnderstanding,
  '| blockers:', entry?.closure?.previousBlockerCount, '->', entry?.closure?.currentBlockerCount,
  '| nextStage:', entry?.closure?.suggestedNextStage,
  '| understanding:', entry?.closure?.estimatedUnderstanding, '->', entry?.closure?.currentUnderstanding);

const state = JSON.parse(fs.readFileSync('/tmp/demo/state.json', 'utf8'));
state.lessons = { A, B, C: '158cc407-9134-43ee-8fca-c3bd1ea2311d' };
state.carryOver = carryOver;
state.sharedWords = shared;
fs.writeFileSync('/tmp/demo/state.json', JSON.stringify(state, null, 2));
console.log('state.json updated');
