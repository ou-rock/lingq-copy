#!/usr/bin/env node
/* langRock 演示数据种子：3 门课程 + 词汇状态 + Stage 1 结案 + 重访成长 */
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:4310/reader/api';
const jar = fs.readFileSync('/tmp/demo/cookies.txt', 'utf8');
const cookie = jar.split('\n').filter(l => l.includes('langrock') || /session/i.test(l)).map(l => l.split('\t').slice(-2).join('=')).join('; ');
if (!cookie) { console.error('no cookie'); process.exit(1); }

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

const lessonA = `毎朝七時に起きる。カーテンを開けると、雨が降っていた。仕方なく傘を持って家を出た。
駅までの道はいつもの匂いがする。パン屋の前を通ると、焼きたての匂いに足が止まった。
ホームはすでに人の波でいっぱいだった。電車が入ってくると、みんな一斉に前に詰める。
私はいつも最後尾の車両に乗る。そこなら多少ゆったりできるからだ。
吊り革につかまりながら、スマートフォンで単語を復習する。新しい語彙を少しずつ覚えていく。
隣の人は大きなかばんを膝の上に置いている。二人とも無言で、ただ揺られていた。
三駅過ぎたあたりで、子供を連れた母親が乗ってきた。若者の一人がすぐ席を譲った。
その若者はスマートフォンの画面をのぞき込みながら、楽しそうに何か話している。
やがて電車は大きなターミナルに滑り込む。ドアが開く音とともに、人が一気に流れ出した。
私もその流れに乗って改札を抜ける。コーヒーを買う時間は、いつもぎりぎりだ。
オフィスに着くと、同僚が朝の挨拶を交わす。今日も会議が三つも入っている。
机に座って深呼吸する。満員電車の疲れも、コーヒーの香りで少し和らいだ。`;

const lessonB = `週末の午後、私はよく近所のカフェへ行く。窓際の席がお気に入りだ。
そのカフェは小さくて、いつも静かな音楽が流れている。
私はコーヒーを頼んで、持参した本を開く。ページをめくる音だけが響く。
隣のテーブルでは、友達同士が楽しそうに話していた。
駅から歩いて五分の場所にあるので、少し散歩がてら出かけることもある。
スマートフォンはかばんの中にしまった。今日だけは通知から解放されたかった。
窓の外では、犬を連れた老人がゆっくり歩いている。時間の流れが違って見えた。
コーヒーを飲み干す頃、夕日が壁に届き始める。店内は橙色に染まった。
レジで笑う店主に「また来ます」と言う。小さな幸せを抱えて家路につく。`;

const lessonC = `Jeden Morgen um sieben Uhr klingelt der Wecker. Ich stehe langsam auf und mache das Licht an.
In der Küche riecht es nach frischem Kaffee. Meine Frau hat schon die Zeitung aufgeschlagen.
Ich frühstücke schnell und lese dabei die Nachrichten. Die Straße draußen ist noch still.
Auf dem Weg zur Arbeit begegne ich dem Nachbarn. Wir reden kurz über das Wetter.
Im Büro beginnt der Tag mit einer Besprechung. Der Chef stellt die neuen Pläne vor.
Am Schreibtisch warten schon viele E-Mails. Die Universität hatte mir eine Absage geschickt.
In der Mittagspause gehe ich in die Kantine. Dort treffe ich meine Kollegin aus Berlin.
Nachmittags schreibe ich an einem Bericht. Die Straße vor dem Fenster wird lauter.
Um sechs Uhr verlasse ich das Büro. Der Himmel ist rot, und ich denke an den Abend.`;

const created = {};
for (const [key, title, language, text] of [
  ['A', '朝の満員電車', 'japanese', lessonA],
  ['B', '週末のカフェ', 'japanese', lessonB],
  ['C', 'Morgen im Büro', 'german', lessonC],
]) {
  const r = await api('POST', '/lessons', { format: 'txt', language, title, level: 'B1', text });
  created[key] = r.lesson ?? r;
  console.log(`lesson ${key}: ${title} ->`, created[key].id);
}

const idA = created.A.id;
const idB = created.B.id;

// ---- 词汇状态：按词频分层定级 ----
async function wordsOf(lessonId) {
  const r = await api('GET', `/words/japanese?lessonId=${lessonId}`);
  return r.words || r;
}
const wordsA = await wordsOf(idA);
const freq = new Map();
for (const w of wordsA) freq.set(w.text, (freq.get(w.text) || 0) + (w.count || 1));
const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
console.log('lesson A words:', ranked.length, '| top:', ranked.slice(0, 14).join(' '));

const known = ranked.slice(0, 14);
const fluent = ranked.slice(14, 22);
const recognizable = ranked.slice(22, 30);
const ignored = ranked.slice(30, 31);
for (const [level, list] of [[4, known], [3, fluent], [2, recognizable], [5, ignored]]) {
  if (!list.length) continue;
  await api('PUT', '/words/batch-status', { language: 'japanese', level, words: list });
}
console.log('word levels set: known(4)=', known.length, 'fluent(3)=', fluent.length, 'recognizable(2)=', recognizable.length, 'ignored(5)=', ignored.length);

// ---- Stage 1 结案（course A）：三路分流 + 带走种子词 ----
const carryOver = ['コーヒー', '駅', 'スマートフォン', '音楽'].filter(w => ranked.includes(w));
const lookedUp = [
  { word: '吊り革', count: 2 },
  { word: '改札', count: 1 },
  { word: '同僚', count: 1, expandedDetail: true },
];
const preview = await api('POST', `/lessons/${idA}/closure/preview`, {
  trajectory: {
    visitedPages: [0, 1, 2],
    dwellMsPerPage: { 0: 9000, 1: 8500, 2: 7000 },
    lookedUpWords: lookedUp,
    translatedSentences: [3, 7],
  },
});
console.log('preview: stage', preview.recommendedStage, '| carryOver candidates:', (preview.carryOver || []).map(c => c.word).join(','));

const commit = await api('POST', `/lessons/${idA}/closure/commit`, {
  stage: 1,
  trajectory: {
    visitedPages: [0, 1, 2],
    dwellMsPerPage: { 0: 9000, 1: 8500, 2: 7000 },
    lookedUpWords: lookedUp,
    translatedSentences: [3, 7],
  },
  selfRating: 'gist',
  carryOverWords: carryOver,
});
console.log('commit: stage', commit.closure?.stage, '| seeds:', (commit.closure?.carryOverWords || []).map(c => c.word).join(','), '| demoted:', (commit.demotedWords || []).join(','));

// ---- 模拟成长：把 A 的大部分词标记为已知/流畅，触发重访升级 ----
const grown = ranked.slice(0, 26).filter(w => !known.includes(w));
for (const [level, list] of [[4, grown.slice(0, 8)], [3, grown.slice(8)]]) {
  if (list.length) await api('PUT', '/words/batch-status', { language: 'japanese', level, words: list });
}
console.log('growth applied:', grown.length, 'words upgraded');

// ---- 汇总状态 ----
const summary = await api('GET', '/lessons/summary');
const state = {
  lessons: { A: idA, B: idB, C: created.C.id },
  words: { known, fluent, recognizable, ignored, grown },
  carryOver,
  summaryCounts: summary.counts || null,
};
fs.writeFileSync('/tmp/demo/state.json', JSON.stringify(state, null, 2));
console.log('state.json written | summary counts:', JSON.stringify(summary.counts || {}));
