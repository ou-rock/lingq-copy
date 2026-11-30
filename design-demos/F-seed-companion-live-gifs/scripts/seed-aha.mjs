#!/usr/bin/env node
/**
 * 独立演示库种子脚本（绝不碰真实 var/）
 * 造 5 篇日语课 + 跨篇 ripe 种子词 + 可升级 Stage 2 + ≥3 天未读横幅条件
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Database = require('/mnt/e/Langrock/apps/lingq/node_modules/better-sqlite3');

const ORIGIN = 'http://127.0.0.1:4320';
const API = `${ORIGIN}/reader/api`;
const COOKIE_FILE = '/tmp/demo-aha/cookies.txt';
const STATE_FILE = '/tmp/demo-aha/state.json';
const DB_PATH = '/tmp/demo-aha/data/lingq.db';

// 1) 等待服务就绪
for (let i = 0; i < 30; i++) {
  try {
    const r = await fetch(`${ORIGIN}/api/v1/meta`);
    if (r.ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 400));
}

// 2) 注册或登录管理员并拿到 session cookie
let authRes = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
  body: JSON.stringify({ username: 'demo', password: 'DemoPass123!' }),
});
if (!authRes.ok) {
  authRes = await fetch(`${API}/auth/register-first-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username: 'demo', password: 'DemoPass123!' }),
  });
}
const setCookie = authRes.headers.get('set-cookie') || '';
const match = setCookie.match(/(langrock_session|lingq_session)=([^;]+)/i);
if (!match) throw new Error(`登录/注册未返回 session cookie (status=${authRes.status}): ${await authRes.text()}`);
const [cookieName, cookieVal] = [match[1], match[2]];
const cookieHeader = `${cookieName}=${cookieVal}`;
fs.writeFileSync(COOKIE_FILE, `127.0.0.1\tFALSE\t/\tFALSE\t0\t${cookieName}\t${cookieVal}\n`);

async function api(method, p, body) {
  const res = await fetch(API + p, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, Origin: ORIGIN },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return json;
}

const lessons = [
  ['A', '朝の満員電車', `毎朝七時に起きる。カーテンを開けると、雨が降っていた。仕方なく傘を持って家を出た。
駅までの道はいつもの匂いがする。パン屋の前を通ると、焼きたての匂いに足が止まった。
吊り革につかまりながら、スマートフォンで単語を復習する。新しい語彙を少しずつ覚えていく。
私もその流れに乗って改札を抜ける。コーヒーを買う時間は、いつもぎりぎりだ。
机に座って深呼吸する。満員電車の疲れも、コーヒーの香りで少し和らいだ。`],
  ['B', '駅前のパン屋', `休日の朝、駅前のパン屋までゆっくり歩いた。
焼きたてのパンの香りが店の外まで広がっている。
暖かい紅茶と一緒に食べるパンは格別だった。`],
  ['C', '週末のカフェ', `週末の午後、私はよく近所のカフェへ行く。窓際の席がお気に入りだ。
そのカフェは小さくて、いつも静かな音楽が流れている。
私はコーヒーを頼んで、持参した本を開く。ページをめくる音だけが響く。
駅から歩いて五分の場所にあるので、少し散歩がてら出かけることもある。
スマートフォンはかばんの中にしまった。今日だけは通知から解放されたかった。
コーヒーを飲み干す頃、夕日が壁に届き始める。店内が橙色に染まった。`],
  ['D', '雨の日のカフェ', `雨の日の夕方、駅を出てすぐの小さなカフェに入った。
スマートフォンを机に置き、熱いコーヒーを一口飲む。
窓ガラスを打つ雨音を聞きながら、静かな時間を過ごした。`],
  ['E', '夜の散歩', `夕食のあと、涼しい風を感じながら川沿いを歩いた。
街灯の光が水面に揺れて、とても綺麗だった。
ベンチに座って少し休み、ゆっくり家へ帰った。`],
];

const created = {};
for (const [k, title, text] of lessons) {
  const r = await api('POST', '/lessons', { format: 'txt', language: 'japanese', title, level: 'B1', text });
  created[k] = r.lesson ?? r;
  console.log(`lesson ${k}: ${title} -> ${created[k].id}`);
}

// 查 A 课所有 token，设置种子词为 level=2 以便结案，再为可升级制造词库成长
const detailA = await api('GET', `/lessons/${created.A.id}`);
const tokensA = (detailA.tokens || detailA.lesson?.tokens || []).filter((t) => t && t.pos !== 'PUNCT' && t.text?.trim());
const allA = [...new Set(tokensA.map((t) => t.baseForm || t.text))];
const seedTargets = ['コーヒー', 'スマートフォン', '駅'];
await api('PUT', '/words/batch-status', { language: 'japanese', level: 2, words: seedTargets });

// 结案 A 课（带走 3 颗种子）
const commitA = await api('POST', `/lessons/${created.A.id}/closure/commit`, {
  stage: 1,
  trajectory: {
    visitedPages: [0],
    dwellMsPerPage: { 0: 9000 },
    lookedUpWords: [
      { word: 'コーヒー', count: 2 },
      { word: 'スマートフォン', count: 1 },
      { word: '駅', count: 1 },
      { word: '吊り革', count: 1 },
    ],
    translatedSentences: [],
  },
  selfRating: 'gist',
  carryOverWords: seedTargets,
});
console.log('commitA:', { stage: commitA.closure?.stage, effectiveClosure: commitA.effectiveClosure, seeds: (commitA.closure?.carryOverWords || []).map((x) => x.word) });

// 结案 B 课（推进篇距 >= 1，使 A 的种子进入 awaiting）
await api('POST', `/lessons/${created.B.id}/closure/commit`, {
  stage: 1,
  trajectory: { visitedPages: [0], dwellMsPerPage: { 0: 7000 }, lookedUpWords: [], translatedSentences: [] },
  selfRating: 'gist',
  carryOverWords: [],
});

// 让 A 的大部分非种子词变为已知(level=4)，触发 A 课 revisitReady (Δ >= 0.15)
const boostKnown = allA.filter((w) => !seedTargets.includes(w)).slice(0, Math.floor(allA.length * 0.75));
if (boostKnown.length) {
  await api('PUT', '/words/batch-status', { language: 'japanese', level: 4, words: boostKnown });
}

// 把 A/B 的结案时间 & seed_carried_at 回拨 4 天，确保满足书架「≥3 天未读」横幅条件
const db = new Database(DB_PATH);
const fourDaysAgo = new Date(Date.now() - 4 * 24 * 3600 * 1000).toISOString();
const threeDaysAgo = new Date(Date.now() - 3.5 * 24 * 3600 * 1000).toISOString();
db.prepare(`UPDATE lesson_closures SET closed_at = ? WHERE lesson_id = ?`).run(fourDaysAgo, created.A.id);
db.prepare(`UPDATE lesson_closures SET closed_at = ? WHERE lesson_id = ?`).run(threeDaysAgo, created.B.id);
db.prepare(`UPDATE words SET seed_carried_at = ?, seed_state = 'awaiting' WHERE seed_state IN ('carried','awaiting')`).run(fourDaysAgo);
db.prepare(`UPDATE seed_journal SET carried_at = ?`).run(fourDaysAgo);
db.close();

// 核验 C 课 ripe seeds & summary awaitingSeeds
const seedsC = await api('GET', `/lessons/${created.C.id}/seeds`);
const comps = await api('GET', '/seeds/companions?language=japanese&state=carrying');
const summary = await api('GET', '/lessons/summary?language=japanese');
console.log('seedsC:', (seedsC.seeds || []).map((s) => `${s.word}(${s.seedState})`).join(', '));
console.log('companions carrying:', (comps.items || []).length);
console.log('summary awaitingSeeds:', summary.lessons?.[0]?.awaitingSeeds ?? summary.items?.[0]?.awaitingSeeds);

fs.writeFileSync(STATE_FILE, JSON.stringify({
  origin: ORIGIN,
  cookieFile: COOKIE_FILE,
  cookieName,
  cookieVal,
  lessons: Object.fromEntries(Object.entries(created).map(([k, v]) => [k, { id: v.id, title: v.title }])),
  seedTargets,
}, null, 2));
console.log('✓ seed complete ->', STATE_FILE);
