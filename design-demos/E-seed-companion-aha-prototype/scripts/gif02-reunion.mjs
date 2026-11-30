#!/usr/bin/env node
/* GIF 02：重逢「老熟人」 */
import { encoder, render } from './runner.mjs';
import * as K from './ipad-kit.mjs';
const { W, H } = K;

const OUT = '/tmp/demo/gifs/02-重逢老熟人.gif';
const frames = [];
const scene = (draw, hold = 1) => { for (let i = 0; i < hold; i++) frames.push(render(draw)); };

const ART = [
  [['ホーム', 'plain'], ['で', 'plain'], ['電車', 'plain'], ['を', 'plain'], ['待つ', 'plain'], ['間', 'plain'], ['、', 'plain'], ['さっき', 'plain'], ['の', 'plain'], ['香り', 'plain'], ['を', 'plain'], ['まだ', 'plain'], ['覚えて', 'plain'], ['いた', 'plain'], ['。', 'plain']],
  [['その', 'plain'], ['カフェ', 'seed'], ['は', 'plain'], ['小さくて', 'plain'], ['、', 'plain'], ['いつも', 'plain'], ['静か', 'new'], ['な', 'plain'], ['音楽', 'new'], ['が', 'plain'], ['流れて', 'plain'], ['いる', 'plain'], ['。', 'plain']],
];
const para2 = nod => ART[1].map(([w, s]) => [w, s === 'seed' && nod ? { seedNod: nod } : s]);
const reader = (o = {}) => ctx => {
  K.device(ctx);
  K.readerTopBar(ctx, { preload: { mode: 'ready', label: '本页就绪' } });
  K.article(ctx, { title: 'よく行く店', paragraphs: [ART[0], o.para2] });
  if (o.bubble) K.quickBubble(ctx, o.bubble);
};

// 1) 陌生文章开场（词还未被注意）
for (let i = 0; i < 14; i++) scene(reader({ para2: ART[1] }));
// 2) 种子词「点头」（400ms，仅一次）
for (let i = 0; i < 12; i++) {
  const t = i / 11;
  const nod = t < 0.85 ? 1 + 0.06 * Math.sin(Math.min(1, t / 0.85 * Math.PI)) : 1;
  scene(reader({ para2: para2(nod) }));
}
// 3) 认出它 → 悬停气泡（老熟人溯源）
for (let i = 0; i < 26; i++) {
  const op = Math.min(1, i / 7);
  scene(reader({
    para2: ART[1],
    bubble: { x: 190, y: 560, word: 'カフェ', reading: 'かふぇ', gloss: 'café, cafe, coffeehouse', badge: '🌱 老熟人', origin: '11/29 在《週末のカフェ》结识', opacity: op },
  }));
}
// 4) 记住这次相遇（ subtle 提示后收回 ）
for (let i = 0; i < 16; i++) {
  const t = i / 15;
  scene(reader({ para2: ART[1], bubble: { x: 190, y: 560, word: 'カフェ', reading: 'かふぇ', gloss: 'café, cafe, coffeehouse', badge: '🌱 老熟人', origin: '11/29 在《週末のカフェ》结识', opacity: 1 - K.clamp01((t - 0.6) / 0.4) } }));
}

const enc = encoder(OUT);
for (const f of frames) enc.push(f, 100);
const { bytes } = enc.finish();
console.log(`02-重逢老熟人.gif | ${W}x${H} | ${frames.length} 帧 | ${(bytes / 1024 / 1024).toFixed(2)}MB`);
