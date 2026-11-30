#!/usr/bin/env node
/* GIF 质检：解码全部帧，检查尺寸/帧数/非空/帧间有变化/时长 */
const fs = require('fs');
const path = require('path');
const GifReader = require('omggif').GifReader;

const dir = '/mnt/e/langrock/design-demos/D-reading-demo-gifs';
const files = fs.readdirSync(dir).filter(f => f.endsWith('.gif')).sort();
let allOk = true;

for (const f of files) {
  const buf = fs.readFileSync(path.join(dir, f));
  const reader = new GifReader(buf);
  const w = reader.width, h = reader.height;
  const n = reader.numFrames();
  const info = reader.frameInfo(0);
  const delays = [];
  let blank = 0, dup = 0, changed = 0, first = null;
  let prev = null;
  const pixels = new Uint8Array(w * h * 4);
  for (let i = 0; i < n; i++) {
    const fi = reader.frameInfo(i);
    delays.push(fi.delay);
    reader.decodeAndBlitFrameRGBA(i, pixels);
    // 统计非透明像素比例（空白检测）
    let nonEmpty = 0;
    for (let p = 3; p < pixels.length; p += 4) if (pixels[p] > 0) nonEmpty++;
    const ratio = nonEmpty / (w * h);
    if (ratio < 0.02) blank++;
    // 与上一帧的差异率（动画检测）
    if (prev) {
      let diff = 0;
      for (let p = 0; p < pixels.length; p += 16) if (pixels[p] !== prev[p]) diff++;
      if (diff < 8) dup++;
    }
    if (first) {
      let d2 = 0;
      for (let p = 0; p < pixels.length; p += 16) if (pixels[p] !== first[p]) d2++;
      if (d2 > 40) changed++;
    } else { first = Uint8Array.from(pixels); }
    prev = Uint8Array.from(pixels);
  }
  const totalMs = delays.reduce((a, b) => a + b * 10, 0);
  const duration = (totalMs / 1000).toFixed(1);
  const ok = n >= 20 && blank === 0 && changed >= Math.min(8, n) && w > 0;
  if (!ok) allOk = false;
  console.log(`${ok ? '✅' : '❌'} ${f} | ${w}x${h} | ${n} 帧 | ${duration}s | 空白帧 ${blank} | 变化帧 ${changed}/${n} | ${(buf.length / 1024 / 1024).toFixed(2)}MB`);
}
console.log(allOk ? '\nALL_GIFS_OK' : '\nSOME_GIFS_NEED_ATTENTION');
