#!/usr/bin/env node
/* Mock Jev（TypeSafe System One）服务：确定性伪贝叶斯判定，供演示录制使用。
   契约：POST /v1/systemone { model, state, questions } -> { model, answers, usage } */
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';

function hash01(s) {
  const h = crypto.createHash('sha1').update(s).digest();
  return h.readUInt32BE(0) / 4294967295;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;

// 日语「基础词」宽限：纯假名功能词 + 显式高频基础表（汉字词仍要求真在词库中）
const BASIC_JA = new Set(['に', 'は', 'を', 'が', 'と', 'の', 'も', 'で', 'から', 'まで', 'です', 'いる', 'ある', 'する', 'こと', 'もの', 'この', 'その', 'て', 'た', 'ない', 'れる', 'ます']);
// 学习者「 certainly acquired 」的常见词（世界知识）：level 1 也应给高 P —— 这正是贝叶斯口径的要点
const COMMON_JA = new Set([
  '時間', '場所', '人', '今日', '音楽', 'コーヒー', '友達', '店主', '老人', '子供', '母親', '若者',
  '雨', '傘', '家', '会社', '会議', '挨拶', '机', '香り', '音', 'ドア', 'ターミナル', 'ホーム',
  '車両', '席', '画面', '波', '流れ', '幸せ', '夕日', '壁', '店内', 'テーブル', 'ページ', '本', '通知',
  'かばん', '犬', '週末', '午後', '近所', 'カフェ', '窓', '静か', '持参', '同士', '散歩', '解放', '外',
  '橙色', '染ま', 'レジ', '笑う', '家路', '小さな', '歩く', '駅', 'スマートフォン', '単語',
  '復習', '新しい', '語彙', '覚える', '隣', '膝', '無言', '揺れる', '譲る', 'のぞき込む',
  '滑り込む', '一斉', '流れ出る', '深呼吸', '疲れ', '和らぐ', 'カーテン', '開ける', '降る', '仕方',
  '匂い', 'パン屋', '焼きたて', 'いっぱい', '最後尾', 'ゆったり', '三駅', '過ぎる', '切符',
]);
function isBasicToken(w) {
  if (!w) return false;
  if (BASIC_JA.has(w) || COMMON_JA.has(w)) return true;
  // 纯假名（含长音）且 ≤ 3 字符 → 功能词，不承载信息
  return w.length <= 3 && /^[\u3040-\u309f\u30a0-\u30ff]+$/.test(w);
}

function wordVerdict(surface, phrase, knownSet) {
  const content = Array.isArray(phrase?.content_words) && phrase.content_words.length
    ? phrase.content_words : [surface];
  const knownCount = content.filter(w => knownSet.has(w) || isBasicToken(w)).length;
  const coverage = knownCount / content.length;
  // 0.12..0.93 的覆盖度映射 + 表面哈希抖动 ±0.05
  let p = 0.12 + 0.81 * Math.pow(coverage, 0.85) + (hash01('w:' + surface) - 0.5) * 0.1;
  const status = phrase?.learner_status || '';
  if (/learning/i.test(status)) p -= 0.22;
  else if (/near mastery/i.test(status)) p += 0.12;
  else if (/ignored/i.test(status)) p += 0.3;
  if (phrase?.meaning_hint) p += 0.02;
  return clamp(p, 0.03, 0.98);
}

function impactVerdict(surface, wordState) {
  const occ = Number(wordState?.occurrences_in_article) || 1;
  // 候选已由路由预过滤为实词：按文中权重给影响度（Jev 依据的是文章语境，不是词性标签）
  let v;
  if (wordState?.appears_in_title) v = 0.9;
  else if (occ >= 4) v = 0.82;
  else if (occ >= 2) v = 0.74;
  else v = 0.66;
  v += (hash01('i:' + surface) - 0.5) * 0.08;
  return clamp(v, 0.05, 0.95);
}

function effortFor(p) {
  if (p < 0.3) return 'intensive';
  if (p < 0.55) return 'normal';
  if (p < 0.75) return 'light';
  return 'skip';
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || !req.url.endsWith('/v1/systemone')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    return;
  }
  let body = '';
  req.on('data', c => { body += c; if (body.length > 4e6) req.destroy(); });
  req.on('end', () => {
    try {
      fs.appendFileSync('/tmp/demo/mock-requests.log', body + '\n');
      const payload = JSON.parse(body);
      const state = payload.state || {};
      const questions = payload.questions || {};
      const knownSet = new Set(Array.isArray(state.learner_known_words) ? state.learner_known_words : []);
      const phrases = state.phrases || {};
      const words = state.words || {};
      const answers = {};
      let noulCount = 0;
      for (const [qid, q] of Object.entries(questions)) {
        const instr = String(q?.instructions || '');
        const mUnderstand = instr.match(/Can this learner understand "(.+?)"\?/);
        const mImpact = instr.match(/Is "(.+?)" a key topic or core concept word/);
        if (qid.startsWith('effort:')) {
          const m = instr.match(/How much study effort does "(.+?)" deserve/);
          const surface = m ? m[1] : '';
          const p = wordVerdict(surface, phrases[qid.replace(/^effort:/, '')] || { surface }, knownSet);
          const effort = effortFor(p);
          const probs = { skip: 0.08, light: 0.17, normal: 0.3, intensive: 0.45 };
          probs[effort] = 0.62;
          answers[qid] = { type: 'choice', choice: effort, confidence: 0.72, probabilities: probs };
        } else if (mUnderstand) {
          const surface = mUnderstand[1];
          answers[qid] = { type: 'noul', noul: r2(wordVerdict(surface, phrases[qid] || { surface }, knownSet)) };
          noulCount++;
        } else if (mImpact) {
          const surface = mImpact[1];
          answers[qid] = { type: 'noul', noul: r2(impactVerdict(surface, words[qid] || {})) };
          noulCount++;
        } else {
          answers[qid] = { type: 'noul', noul: 0.5 };
          noulCount++;
        }
      }
      const usage = {
        input_tokens: 900 + (state.learner_known_words?.length || 0) * 2 + noulCount * 12,
        output_tokens: noulCount * 4 + Object.keys(answers).length,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'jev-latest', answers, usage }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'BAD_REQUEST', message: String(e?.message || e) }));
    }
  });
});
server.listen(4399, '127.0.0.1', () => console.log('mock Jev listening on 127.0.0.1:4399'));
