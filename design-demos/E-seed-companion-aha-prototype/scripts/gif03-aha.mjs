#!/usr/bin/env node
/* GIF 03：啊哈时刻特写（money shot · 慢镜头 + 分镜注释） */
import { encoder, render } from './runner.mjs';
import * as K from './ipad-kit.mjs';
const { W, H } = K;

const OUT = '/tmp/demo/gifs/03-啊哈时刻特写.gif';
const frames = [];
const scene = (draw, hold = 1) => { for (let i = 0; i < hold; i++) frames.push(render(draw)); };

const ART = [
  [['ホーム', 'plain'], ['で', 'plain'], ['電車', 'plain'], ['を', 'plain'], ['待つ', 'plain'], ['間', 'plain'], ['、', 'plain'], ['さっき', 'plain'], ['の', 'plain'], ['香り', 'plain'], ['を', 'plain'], ['まだ', 'plain'], ['覚えて', 'plain'], ['いた', 'plain'], ['。', 'plain']],
  [['その', 'plain'], ['カフェ', 'seed'], ['は', 'plain'], ['小さくて', 'plain'], ['、', 'plain'], ['いつも', 'plain'], ['静か', 'new'], ['な', 'plain'], ['音楽', 'new'], ['が', 'plain'], ['流れて', 'plain'], ['いる', 'plain'], ['。', 'plain']],
];

// 分镜注释（第四帧起淡入）
const shots = [
  { at: 0.00, label: '① 纸面认出', sub: '老熟人标记：只有留心的人会注意到' },
  { at: 0.30, label: '② 无摩擦扫过', sub: '没查词 · 没译句 · 驻留 ≥ 3 秒' },
  { at: 0.58, label: '③ 亮起', sub: '提取成功——大脑自己完成了检索' },
  { at: 0.80, label: '④ 淡出入册', sub: '晋升流畅态 · 写进词友记' },
];
function shotAt(k) { let cur = shots[0]; for (const s of shots) if (k >= s.at) cur = s; return cur; }

const draw = (k, toastOp) => ctx => {
  K.device(ctx);
  K.readerTopBar(ctx, { preload: { mode: 'ready', label: '本页就绪' } });
  K.article(ctx, {
    title: 'よく行く店',
    paragraphs: [ART[0], ART[1].map(([w, s]) => [w, s === 'seed' ? { capture: k } : s])],
  });
  // 分镜注释（左下角）
  const sh = shotAt(k);
  const op = Math.min(1, Math.max(0, (k - sh.at) / 0.08)) * (k > 0.9 ? 1 - (k - 0.9) / 0.1 : 1);
  ctx.save(); ctx.globalAlpha = Math.max(0, op);
  ctx.fillStyle = 'rgba(36,31,24,0.86)';
  K.rr(ctx, 40, H - 236, 420, 92, 14); ctx.fill();
  K.text(ctx, sh.label, 62, H - 206, { size: 17, bold: true, color: '#f7f2e8' });
  K.text(ctx, sh.sub, 62, H - 180, { size: 13, color: 'rgba(247,242,232,0.72)' });
  ctx.restore();
  if (k > 0.62) K.toast(ctx, { msg: '✨ 秒懂「カフェ」！这是你和它的第 2 篇', opacity: Math.min(1, (k - 0.62) / 0.12) });
};

// 慢镜头：60 帧走完 capture 0→1
for (let i = 0; i < 60; i++) scene(draw(i / 59, 0));
// toast 停留
for (let i = 0; i < 18; i++) scene(draw(1, 1));
// 尾帧：词的轨迹卡（收服证明）
for (let i = 0; i < 22; i++) {
  const t = i / 21;
  scene(ctx => {
    K.device(ctx);
    K.readerTopBar(ctx, { preload: { mode: 'ready', label: '本页就绪' } });
    K.article(ctx, { title: 'よく行く店', paragraphs: [ART[0], ART[1].map(([w, s]) => [w, s === 'seed' ? { capture: 1 } : s])] });
    ctx.save(); ctx.globalAlpha = Math.min(1, t / 0.3);
    ctx.fillStyle = 'rgba(36,31,24,0.5)'; ctx.fillRect(0, 0, W, H);
    const mx = 60, mw = W - 120, my = 300;
    ctx.fillStyle = '#fff'; K.rr(ctx, mx, my, mw, 380, 22); ctx.fill();
    K.text(ctx, 'カフェ', mx + 28, my + 56, { size: 26, bold: true });
    ctx.fillStyle = 'rgba(30,122,79,0.12)'; K.rr(ctx, mx + 28 + 92, my + 32, 84, 26, 13); ctx.fill();
    K.text(ctx, '✓ 已收服', mx + 28 + 134, my + 50, { size: 13, color: K.C.green, align: 'center' });
    K.text(ctx, '结识  11/29 《週末のカフェ》', mx + 28, my + 108, { size: 14, color: K.C.inkSoft });
    K.text(ctx, '「そのカフェは小さくて、いつも静かな音楽が流れている。」', mx + 28, my + 134, { size: 13, color: '#8a8375' });
    K.text(ctx, '重逢  12/03 《よく行く店》  第 2 篇 · 无摩擦扫过', mx + 28, my + 172, { size: 14, color: K.C.inkSoft });
    K.text(ctx, '收服  12/03 · 啊哈时刻', mx + 28, my + 210, { size: 14, bold: true, color: K.C.green });
    ctx.strokeStyle = 'rgba(44,42,38,0.12)'; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(mx + 28, my + 240); ctx.lineTo(mx + mw - 28, my + 240); ctx.stroke();
    ctx.setLineDash([]);
    K.text(ctx, '它已进入你的词友记', mx + 28, my + 282, { size: 15, bold: true, color: K.C.accentDeep });
    K.text(ctx, '下一次，换一篇文章再见', mx + 28, my + 316, { size: 13, color: K.C.inkSoft });
    ctx.fillStyle = K.C.accentDeep; K.rr(ctx, mx + 28, my + 330, 220, 34, 8); ctx.fill();
    K.text(ctx, '查看词友记 →', mx + 138, my + 352, { size: 14, bold: true, color: '#fff', align: 'center' });
    ctx.restore();
  });
}

const enc = encoder(OUT);
for (const f of frames) enc.push(f, 100);
const { bytes } = enc.finish();
console.log(`03-啊哈时刻特写.gif | ${W}x${H} | ${frames.length} 帧 | ${(bytes / 1024 / 1024).toFixed(2)}MB`);
