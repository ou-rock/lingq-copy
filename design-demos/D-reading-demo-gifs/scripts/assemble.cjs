#!/usr/bin/env node
/* 组装交付目录：复制 GIF + 抽取代表性预览帧 */
const fs = require('fs');
const path = require('path');
const GifReader = require('omggif').GifReader;
const { PNG } = require('pngjs');

const SRC = '/tmp/demo/gifs';
const DST = '/mnt/e/langrock/design-demos/D-reading-demo-gifs';
fs.mkdirSync(DST, { recursive: true });

// 每个 GIF 抽取预览帧的比例
const previews = {
  '01-书架七档阶段筛选.gif': 0.55,
  '02-聚焦卡点与轻气泡.gif': 0.62,
  '03-秒懂去噪与完整词卡.gif': 0.85,
  '04-最小集预加载三段式.gif': 0.72,
  '05-AI结案抽屉三路分流.gif': 0.42,
  '06-跨篇种子语境秒懂.gif': 0.72,
  '07-重访成长对比条.gif': 0.55,
  '08-词卡单问精判与概率色条.gif': 0.5,
  '09-熟词清理与重点学.gif': 0.45,
  '10-状态灯与降级容错.gif': 0.85,
};

for (const f of Object.keys(previews)) {
  const buf = fs.readFileSync(path.join(SRC, f));
  fs.copyFileSync(path.join(SRC, f), path.join(DST, f));
  const r = new GifReader(buf);
  const w = r.width, h = r.height;
  const px = new Uint8Array(w * h * 4);
  const idx = Math.min(r.numFrames() - 1, Math.floor(r.numFrames() * previews[f]));
  r.decodeAndBlitFrameRGBA(idx, px);
  const png = PNG.sync.write({ data: Buffer.from(px), width: w, height: h });
  const previewName = f.replace('.gif', '-预览.png');
  fs.writeFileSync(path.join(DST, previewName), png);
  console.log(`${f} -> ${previewName} (frame ${idx}/${r.numFrames()})`);
}
console.log('done');
