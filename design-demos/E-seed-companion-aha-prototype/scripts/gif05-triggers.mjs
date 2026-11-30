#!/usr/bin/env node
/* GIF 05：书架触发体系（词友在等你 + 可升级徽章） */
import { encoder, render } from './runner.mjs';
import * as K from './ipad-kit.mjs';
const { W, H } = K;

const OUT = '/tmp/demo/gifs/05-书架触发体系.gif';
const frames = [];
const scene = (draw, hold = 1) => { for (let i = 0; i < hold; i++) frames.push(render(draw)); };

const LESSONS = [
  { title: 'よく行く店', progress: '34%' },
  { title: '海辺の町', progress: '34%' },
  { title: '日本の記憶', progress: '23%' },
  { title: '朝の満員電車', progress: '理解 86%', stage: 'Stage 1 · 懂大意', revisit: '✨ 可升级 Stage 2' },
];

const library = (o = {}) => ctx => K.library(ctx, { ...o, lessons: LESSONS });

// 1) 平静的书架
for (let i = 0; i < 12; i++) scene(library({}));
// 2) 横幅淡入「2 个词友正在下一篇文章里等你」
for (let i = 0; i < 18; i++) {
  const t = i / 17;
  scene(ctx => {
    K.device(ctx);
    // 头部（复用 library 的前半绘制由 library 完成，这里直接整体重绘+横幅渐入）
    K.library(ctx, { lessons: LESSONS, banner: t > 0.4 ? '2 个词友正在下一篇文章里等你' : null });
    if (t > 0.4 && t < 0.9) {
      ctx.save(); ctx.globalAlpha = Math.sin((t - 0.4) / 0.5 * Math.PI) * 0.35;
      ctx.fillStyle = K.C.accent; K.rr(ctx, 44, 238, W - 88, 52, 12); ctx.fill();
      ctx.restore();
    }
  });
}
// 3) 横幅停留 + 可升级徽章脉冲
for (let i = 0; i < 30; i++) {
  const t = i / 29;
  const pulse = 1 + 0.04 * Math.sin(t * Math.PI * 4);
  scene(ctx => {
    K.device(ctx);
    K.library(ctx, { lessons: LESSONS, banner: '2 个词友正在下一篇文章里等你' });
    // 徽章脉冲圈（朝の満員電車 卡片位置：第 4 张 = 行 2 列 2）
    const cx = 44 + (W - 88 - 20) / 2 + 20, cy = 238 + 66 + 132 + 18 + 50;
    ctx.save();
    ctx.globalAlpha = 0.5 * (1 - (t % 0.25) / 0.25);
    ctx.strokeStyle = K.C.accent; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx + 60, cy, 46 * pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  });
}
// 4) 切到「✨ 可升级」筛选（只剩一篇）
for (let i = 0; i < 20; i++) {
  const t = i / 19;
  scene(ctx => {
    K.device(ctx);
    K.library(ctx, {
      banner: '2 个词友正在下一篇文章里等你',
      lessons: t < 0.5 ? LESSONS : [LESSONS[3]],
    });
    // 高亮「✨ 可升级」tab（模拟点击态）
    if (t >= 0.5) {
      ctx.save(); ctx.globalAlpha = Math.min(1, (t - 0.5) / 0.2);
      const label = '✨ 可升级'; const w = 100;
      const x = W - 40 - w;
      ctx.strokeStyle = K.C.accent; ctx.lineWidth = 2; K.rr(ctx, x - 3, 181, w + 6, 40, 11); ctx.stroke();
      ctx.restore();
    }
  });
}

const enc = encoder(OUT);
for (const f of frames) enc.push(f, 100);
const { bytes } = enc.finish();
console.log(`05-书架触发体系.gif | ${W}x${H} | ${frames.length} 帧 | ${(bytes / 1024 / 1024).toFixed(2)}MB`);
