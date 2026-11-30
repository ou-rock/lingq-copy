#!/usr/bin/env node
/* GIF 04：词友记（收集册） */
import { encoder, render } from './runner.mjs';
import * as K from './ipad-kit.mjs';
const { W, H } = K;

const OUT = '/tmp/demo/gifs/04-词友记.gif';
const frames = [];
const scene = (draw, hold = 1) => { for (let i = 0; i < hold; i++) frames.push(render(draw)); };

// 从空态 → 逐条填入（收集的进程感）
const CAPTURED = { word: 'カフェ', captured: true, originDate: '11/29', origin: '週末のカフェ', sentence: 'そのカフェは小さくて、いつも静かな音楽が流れている。', reunionDate: '12/03', reunion: 'よく行く店', n: 2 };
const CARRYING = [
  { word: 'いつも', captured: false, originDate: '11/29', origin: '週末のカフェ', sentence: 'いつも静かな音楽が流れている。' },
  { word: '吊り革', captured: false, originDate: '11/29', origin: '朝の満員電車', sentence: '吊り革につかまりながら、スマートフォンで単語を復習する。' },
];
const CAP2 = { word: '吊り革', captured: true, originDate: '11/29', origin: '朝の満員電車', sentence: '吊り革につかまりながら、スマートフォンで単語を復習する。', reunionDate: '12/10', reunion: '海辺の町', n: 4 };

const journal = entries => ctx => K.journal(ctx, { entries });

// 空态
for (let i = 0; i < 12; i++) scene(journal([]));
// 第一条收服出现
for (let i = 0; i < 20; i++) {
  const t = i / 19;
  scene(ctx => {
    K.device(ctx);
    K.text(ctx, '←', 44, 70, { size: 24, color: K.C.inkSoft });
    K.text(ctx, '词友记', 82, 70, { size: 24, bold: true });
    if (t < 0.25) {
      K.text(ctx, '读完第一篇并结案，', W / 2, 500, { size: 16, color: '#a39c8c', align: 'center' });
      K.text(ctx, '就会收到第一批词友。', W / 2, 530, { size: 16, color: '#a39c8c', align: 'center' });
    } else {
      K.journal(ctx, { entries: [CAPTURED] });
    }
  });
}
// 陪伴中的词友
for (let i = 0; i < 16; i++) scene(journal([CAPTURED, ...CARRYING.slice(0, 1)]));
for (let i = 0; i < 16; i++) scene(journal([CAPTURED, ...CARRYING]));
// 第二条收服（进化完成）
for (let i = 0; i < 18; i++) scene(journal([CAP2, CAPTURED, ...CARRYING]));

const enc = encoder(OUT);
for (const f of frames) enc.push(f, 100);
const { bytes } = enc.finish();
console.log(`04-词友记.gif | ${W}x${H} | ${frames.length} 帧 | ${(bytes / 1024 / 1024).toFixed(2)}MB`);
