#!/usr/bin/env node
/* GIF 00：完整闭环旅程（设计验收主片） */
import fs from 'node:fs';
import { encoder, chapterCard, render } from './runner.mjs';
import * as K from './ipad-kit.mjs';
const { W, H } = K;

const OUT = '/tmp/demo/gifs/00-完整闭环旅程.gif';
const FPS = 10;
const frames = [];
const push = (png, hold = 1) => { for (let i = 0; i < hold; i++) frames.push(png); };
const scene = (draw, hold = 1) => { for (let i = 0; i < hold; i++) frames.push(render(draw)); };

const ART_B = [
  [['週末', 'plain'], ['の', 'plain'], ['午後', 'plain'], ['、', 'plain'], ['私', 'plain'], ['は', 'plain'], ['よく', 'plain'], ['近所', 'plain'], ['の', 'plain'], ['カフェ', 'seed'], ['へ', 'plain'], ['行く', 'plain'], ['。', 'plain']],
  [['窓際', 'new'], ['の', 'plain'], ['席', 'new'], ['が', 'plain'], ['お気に入り', 'blocker'], ['だ', 'plain'], ['。', 'plain']],
];
const ART_H = [
  [['ホーム', 'plain'], ['で', 'plain'], ['電車', 'plain'], ['を', 'plain'], ['待つ', 'plain'], ['間', 'plain'], ['、', 'plain'], ['さっき', 'plain'], ['の', 'plain'], ['香り', 'plain'], ['を', 'plain'], ['まだ', 'plain'], ['覚えて', 'plain'], ['いた', 'plain'], ['。', 'plain']],
  [['その', 'plain'], ['カフェ', 'seed'], ['は', 'plain'], ['小さくて', 'plain'], ['、', 'plain'], ['いつも', 'plain'], ['静か', 'new'], ['な', 'plain'], ['音楽', 'new'], ['が', 'plain'], ['流れて', 'plain'], ['いる', 'plain'], ['。', 'plain']],
];
const reader = (o = {}) => ctx => {
  K.device(ctx);
  K.readerTopBar(ctx, { preload: o.preload });
  K.article(ctx, { title: o.title, paragraphs: o.paragraphs });
  if (o.bubble) K.quickBubble(ctx, o.bubble);
  if (o.toast) K.toast(ctx, { msg: o.toast, opacity: o.toastOpacity ?? 1 });
  if (o.modal) K.closureModal(ctx, o.modal);
};
const SEEDS = [
  { word: 'カフェ', sentence: 'そのカフェは小さくて、いつも静かな音楽が流れている。' },
  { word: 'いつも', sentence: 'いつも静かな音楽が流れている。' },
];

// ── 序幕 ──
push(chapterCard('词友的旅程', '从结案带走，到重逢秒懂'), 14);
push(chapterCard('你啃不动的词', '我会挑三五个陪你走'), 12);

// ── ① 阅读：种子词已被认出（点头） ──
push(chapterCard('① 阅读', '种子词在纸面上等你认出它'), 12);
for (let i = 0; i < 30; i++) {
  const t = i / 29;
  scene(reader({
    title: 'よく行く店',
    preload: { mode: t < 0.4 ? 'loading' : 'ready', label: t < 0.4 ? '备课中…' : '本页就绪' },
    paragraphs: [ART_H[0], ART_H[1].map(([w, s]) => [w, s === 'seed' && t > 0.55
      ? { seedNod: 1 + 0.06 * Math.sin(Math.min(1, (t - 0.55) / 0.25 * Math.PI)) } : s])],
  }));
}
// 悬停气泡（老熟人溯源）
for (let i = 0; i < 16; i++) {
  scene(reader({
    title: 'よく行く店', preload: { mode: 'ready', label: '本页就绪' }, paragraphs: ART_H,
    bubble: { x: 190, y: 560, word: 'カフェ', reading: 'かふぇ', gloss: 'café, cafe, coffeehouse', badge: '🌱 老熟人', origin: '11/29 在《週末のカフェ》结识', opacity: Math.min(1, i / 6) },
  }));
}

// ── ② 啊哈时刻 ──
push(chapterCard('② 啊哈时刻', '无摩擦扫过 = 一次成功的提取'), 12);
for (let i = 0; i < 34; i++) {
  const k = i / 33;
  scene(reader({
    title: 'よく行く店', preload: { mode: 'ready', label: '本页就绪' },
    paragraphs: [ART_H[0], ART_H[1].map(([w, s]) => [w, s === 'seed' ? { capture: k } : s])],
    toast: k > 0.55 ? '✨ 秒懂「カフェ」！这是你和它的第 2 篇' : null,
    toastOpacity: k > 0.55 ? Math.min(1, (k - 0.55) / 0.15) : 0,
  }));
}
for (let i = 0; i < 14; i++) {
  scene(reader({
    title: 'よく行く店', preload: { mode: 'ready', label: '本页就绪' },
    paragraphs: [ART_H[0], ART_H[1].map(([w, s]) => [w, s === 'seed' ? { capture: 1 } : s])],
    toast: '✨ 秒懂「カフェ」！这是你和它的第 2 篇',
  }));
}

// ── ③ 结案带走（时间的另一头） ──
push(chapterCard('③ 结案 · 带走', '存档：挑 3 个词带往下一篇文章'), 12);
for (let i = 0; i < 26; i++) {
  const t = i / 25;
  scene(reader({
    title: '週末のカフェ', preload: { mode: 'ready', label: '全篇就绪' }, paragraphs: ART_B,
    modal: {
      opacity: Math.min(1, t / 0.25), slide: (1 - Math.min(1, t / 0.25)) * 420,
      seeds: SEEDS, rating: t > 0.7 ? '懂大意' : null,
    },
  }));
}
for (let i = 0; i < 12; i++) {
  scene(reader({
    title: '週末のカフェ', preload: { mode: 'ready', label: '全篇就绪' }, paragraphs: ART_B,
    modal: { opacity: 1, slide: 0, rating: '懂大意', seeds: SEEDS },
  }));
}

// ── ④ 书架等待 ──
push(chapterCard('④ 等待', '词友在下一篇文章里等你'), 12);
for (let i = 0; i < 24; i++) {
  const t = i / 23;
  scene(ctx => K.library(ctx, {
    banner: t > 0.35 ? '2 个词友正在下一篇文章里等你' : null,
    lessons: [
      { title: 'よく行く店', progress: '34%' },
      { title: '海辺の町', progress: '34%' },
      { title: '日本の記憶', progress: '23%' },
      { title: '朝の満員電車', progress: '理解 86%', stage: 'Stage 1 · 懂大意', revisit: '✨ 可升级 Stage 2' },
    ],
  }));
}

// ── ⑤ 词友记 ──
push(chapterCard('⑤ 词友记', '每一个收服的词，都带它的故事'), 12);
const entries = [
  { word: 'カフェ', captured: true, originDate: '11/29', origin: '週末のカフェ', sentence: 'そのカフェは小さくて、いつも静かな音楽が流れている。', reunionDate: '12/03', reunion: 'よく行く店', n: 2 },
  { word: 'いつも', captured: false, originDate: '11/29', origin: '週末のカフェ', sentence: 'いつも静かな音楽が流れている。' },
];
for (let i = 0; i < 26; i++) scene(ctx => K.journal(ctx, { entries }));

// ── 尾声 ──
push(chapterCard('内啡肽闭环', '阅读 → 带走 → 重逢 → 秒懂 → 更想读'), 16);

// ── 编码 ──
const enc = encoder(OUT);
for (const f of frames) enc.push(f, Math.round(1000 / FPS));
const { bytes } = enc.finish();
console.log(`00-完整闭环旅程.gif | ${W}x${H} | ${frames.length} 帧 | ${(bytes / 1024 / 1024).toFixed(2)}MB`);
