/* GIF 场景运行器：帧渲染 + gifenc 编码 */
import gifencPkg from 'gifenc';
const { GIFEncoder, quantize, applyPalette } = gifencPkg;
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { canvas, toPNG, W, H } from './ipad-kit.mjs';

export function encoder(out) {
  const gif = GIFEncoder();
  return {
    push(pngBuf, delay = 100) {
      const png = PNG.sync.read(pngBuf);
      const palette = quantize(png.data, 256);
      const index = applyPalette(png.data, palette);
      gif.writeFrame(index, png.width, png.height, { palette, delay });
    },
    finish() {
      gif.finish();
      const buf = Buffer.from(gif.bytes());
      fs.writeFileSync(out, buf);
      return { bytes: buf.length };
    },
  };
}
/** 章节字幕卡 */
export function chapterCard(title, sub) {
  const { c, ctx } = canvas();
  ctx.fillStyle = '#241f18'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(232,163,61,0.9)';
  ctx.beginPath(); ctx.roundRect(W / 2 - 34, H / 2 - 130, 68, 5, 2); ctx.fill();
  ctx.font = 'bold 44px "Noto SC"'; ctx.fillStyle = '#f7f2e8'; ctx.textAlign = 'center';
  ctx.fillText(title, W / 2, H / 2 - 60);
  ctx.font = '22px "Noto SC"'; ctx.fillStyle = 'rgba(247,242,232,0.75)';
  ctx.fillText(sub, W / 2, H / 2 - 10);
  ctx.beginPath(); ctx.roundRect(W / 2 - 34, H / 2 + 40, 68, 5, 2); ctx.fill();
  return toPNG(c);
}

export function render(drawFn) {
  const { c, ctx } = canvas();
  drawFn(ctx);
  return toPNG(c);
}
