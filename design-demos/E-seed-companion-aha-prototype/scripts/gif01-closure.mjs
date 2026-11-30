#!/usr/bin/env node
/* GIF 01：结案带走特写（存档的三秒） */
import { encoder, render } from './runner.mjs';
import * as K from './ipad-kit.mjs';
const { W, H } = K;

const OUT = '/tmp/demo/gifs/01-结案带走特写.gif';
const frames = [];
const scene = (draw, hold = 1) => { for (let i = 0; i < hold; i++) frames.push(render(draw)); };

const ART = [
  [['週末', 'plain'], ['の', 'plain'], ['午後', 'plain'], ['、', 'plain'], ['私', 'plain'], ['は', 'plain'], ['よく', 'plain'], ['近所', 'plain'], ['の', 'plain'], ['カフェ', 'seed'], ['へ', 'plain'], ['行く', 'plain'], ['。', 'plain']],
  [['窓際', 'new'], ['の', 'plain'], ['席', 'new'], ['が', 'plain'], ['お気に入り', 'blocker'], ['だ', 'plain'], ['。', 'plain']],
];
const SEEDS = [
  { word: 'カフェ', sentence: 'そのカフェは小さくて、いつも静かな音楽が流れている。' },
  { word: 'いつも', sentence: 'いつも静かな音楽が流れている。' },
];
const reader = (o = {}) => ctx => {
  K.device(ctx);
  K.readerTopBar(ctx, { preload: { mode: 'ready', label: '全篇就绪' } });
  K.article(ctx, { title: '週末のカフェ', paragraphs: o.paragraphs });
  if (o.modal) K.closureModal(ctx, o.modal);
  if (o.toast) K.toast(ctx, { msg: o.toast });
};

// 阅读态（无模态）
for (let i = 0; i < 10; i++) scene(reader({ paragraphs: ART }));
// 抽屉上滑 + 种子芯片逐颗点亮
for (let i = 0; i < 30; i++) {
  const t = i / 29;
  const slide = (1 - K.ease(t)) * 460;
  const shown = t < 0.45 ? [] : t < 0.75 ? [SEEDS[0]] : SEEDS;
  scene(reader({ paragraphs: ART, modal: { opacity: Math.min(1, t / 0.2), slide, seeds: shown } }));
}
// 点「懂大意」→ 高亮
for (let i = 0; i < 10; i++) scene(reader({ paragraphs: ART, modal: { opacity: 1, slide: 0, seeds: SEEDS, rating: '懂大意' } }));
// 点「10秒活学卡」→ 微活用卡浮现（模拟）
for (let i = 0; i < 22; i++) {
  const t = i / 21;
  scene(ctx => {
    K.device(ctx);
    K.readerTopBar(ctx, { preload: { mode: 'ready', label: '全篇就绪' } });
    K.article(ctx, { title: '週末のカフェ', paragraphs: ART });
    K.closureModal(ctx, { opacity: 1, slide: 0, seeds: SEEDS, rating: '懂大意' });
    if (t > 0.25) {
      const my = H - 660 - 30, mx = 28, mw = W - 56;
      ctx.save(); ctx.globalAlpha = Math.min(1, (t - 0.25) / 0.2);
      ctx.fillStyle = '#fff'; K.rr(ctx, mx + 20, my + 640, mw - 40, 120, 14); ctx.fill();
      ctx.strokeStyle = 'rgba(139,92,246,0.35)'; ctx.lineWidth = 1; K.rr(ctx, mx + 20, my + 640, mw - 40, 120, 14); ctx.stroke();
      K.text(ctx, '🌱 10 秒活学卡', mx + 36, my + 670, { size: 13, bold: true, color: K.C.accentDeep });
      K.text(ctx, '「そのカフェは小さくて、いつも静かな＿＿＿が流れている。」', mx + 36, my + 696, { size: 14 });
      K.text(ctx, 'A. 音楽    B. 雑音', mx + 36, my + 722, { size: 14, color: K.C.inkSoft });
      K.text(ctx, '→ 换场景回想，不是背诵', mx + 36, my + 748, { size: 12, color: K.C.accentDeep });
      ctx.restore();
    }
  });
}
// 按钮按下 → 提交 → toast
for (let i = 0; i < 8; i++) scene(reader({ paragraphs: ART, modal: { opacity: 1, slide: 0, seeds: SEEDS, rating: '懂大意' } }));
for (let i = 0; i < 24; i++) {
  const t = i / 23;
  scene(reader({
    paragraphs: ART,
    modal: t < 0.35 ? { opacity: 1 - t / 0.35, slide: t * 200, seeds: SEEDS, rating: '懂大意' } : null,
    toast: t > 0.35 ? '✓ 已按 Stage 1 结案：3 词晋升流畅态，带走 2 词' : null,
  }));
}
// 书架徽章结果
for (let i = 0; i < 20; i++) {
  scene(ctx => K.library(ctx, {
    lessons: [
      { title: '週末のカフェ', progress: '理解 58%', stage: 'Stage 1 · 懂大意' },
      { title: 'よく行く店', progress: '34%' },
      { title: '海辺の町', progress: '34%' },
    ],
  }));
}

const enc = encoder(OUT);
for (const f of frames) enc.push(f, 100);
const { bytes } = enc.finish();
console.log(`01-结案带走特写.gif | ${W}x${H} | ${frames.length} 帧 | ${(bytes / 1024 / 1024).toFixed(2)}MB`);
