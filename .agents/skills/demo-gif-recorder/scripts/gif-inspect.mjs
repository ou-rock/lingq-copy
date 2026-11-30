#!/usr/bin/env node
/**
 * GIF 检查器：给演示 GIF 加上「可寻址性」，让缺陷可以被精确指认。
 *
 * 三个子命令：
 *   filmstrip <gif> [--cols 10] [--scale 0.22] [--out x.png]
 *       → 全帧胶片串（contact sheet）：每帧缩略 + 烧录帧号/时间码，一张图看完整支 GIF。
 *         缺陷报告时说「第 47 帧」或「3.2s 左右」即可精确定位。
 *   timecode <gif> [--out debug.gif]
 *       → 烧录版 GIF：每帧右上角叠加 `F047 · 04.7s`，直接播放也能报帧号。
 *   diff <gif> [--threshold 0.004]
 *       → 变化检测：输出每帧相对首帧的变化率，标出「动效发生的帧区间」，
 *         用于把「大概气泡弹出那一刻」换算成帧号区间。
 *
 * 用法：
 *   node gif-inspect.mjs filmstrip ../design-demos/E-seed-companion-aha-prototype/01-结案带走特写.gif
 *   node gif-inspect.mjs timecode  path/to.gif --out path/debug.gif
 *   node gif-inspect.mjs diff      path/to.gif
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
function resolveDep(name) {
  const extra = [process.env.DEMO_NODE_MODULES, '/tmp/demo/node_modules', path.resolve(process.cwd(), 'node_modules')].filter(Boolean);
  try { return require(name); } catch {
    for (const base of extra) {
      const c = path.join(base, name);
      if (fs.existsSync(c)) return require(c);
    }
    throw new Error(`未找到依赖 "${name}"（需要 omggif/gifenc/pngjs/@napi-rs/canvas）`);
  }
}
const GifReader = resolveDep('omggif').GifReader;
const gifencPkg = resolveDep('gifenc');
const { GIFEncoder, quantize, applyPalette } = gifencPkg;
const { PNG } = resolveDep('pngjs');
const canvasPkg = resolveDep('@napi-rs/canvas');
const { createCanvas, GlobalFonts } = canvasPkg;

GlobalFonts.registerFromPath('/tmp/pdfgen/fonts/NotoSansSC-Regular.otf', 'Noto SC');
GlobalFonts.registerFromPath('/tmp/pdfgen/fonts/NotoSansSC-Bold.otf', 'Noto SC Bold');

const args = process.argv.slice(2);
const [cmd, gifPath] = args;
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};

function loadGif(p) {
  const buf = fs.readFileSync(p);
  const r = new GifReader(buf);
  const n = r.numFrames();
  const px = new Uint8Array(r.width * r.height * 4);
  const frames = [];
  for (let i = 0; i < n; i++) {
    r.decodeAndBlitFrameRGBA(i, px);
    frames.push({ index: i, data: Buffer.from(px), delay: r.frameInfo(i).delay });
  }
  return { w: r.width, h: r.height, frames };
}

/** 帧标签：F帧号 · 该帧的累计时间（秒） */
const stampAt = (i, delayUnits) => {
  const ms = i * delayUnits * 10;
  return `F${String(i).padStart(3, '0')} · ${(ms / 1000).toFixed(1)}s`;
};

/* ── filmstrip：全帧胶片串 ─────────────────────────────────── */
function filmstrip(p, opts) {
  const { w, h, frames } = loadGif(p);
  const cols = Number(flag('--cols', 10));
  const scale = Number(flag('--scale', 0.22));
  const tw = Math.round(w * scale), th = Math.round(h * scale);
  const labelH = 18;
  const rows = Math.ceil(frames.length / cols);
  const c = createCanvas(cols * tw + 8, rows * (th + labelH) + 8);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#181c24'; ctx.fillRect(0, 0, c.width, c.height);
  frames.forEach((f, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = 4 + col * tw, y = 4 + row * (th + labelH);
    const tile = createCanvas(tw, th);
    const tctx = tile.getContext('2d');
    const img = tctx.createImageData(w, h);
    img.data.set(f.data);
    tctx.putImageData(img, 0, 0);
    ctx.drawImage(tile, x, y, tw, th);    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1);
    ctx.font = 'bold 11px "Noto SC"';
    ctx.fillStyle = '#ffd166';
    ctx.textAlign = 'center';
    ctx.fillText(stampAt(f.index, f.delay), x + tw / 2, y + th + 13);
  });
  const out = flag('--out', p.replace(/\.gif$/i, '') + '-胶片串.png');
  fs.writeFileSync(out, c.toBuffer('image/png'));
  console.log(`胶片串 -> ${out}（${frames.length} 帧 / ${cols} 列 / 缩略 ${tw}x${th}）`);
  console.log('用法：看着胶片串说「第 N 帧」或「约 X.Xs」，我即可精确定位问题。');
}

/* ── timecode：烧录帧号+时间码的 debug 版 GIF ─────────────── */
function timecode(p) {
  const { w, h, frames } = loadGif(p);
  const gif = GIFEncoder();
  for (const f of frames) {
    const c = createCanvas(w, h);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    img.data.set(f.data);
    ctx.putImageData(img, 0, 0);
    // 右上角半透明底 + 帧号/时间码
    const label = stampAt(f.index, f.delay);
    ctx.font = 'bold 15px "Noto SC"';
    const lw = ctx.measureText(label).width + 16;
    ctx.fillStyle = 'rgba(20,22,28,0.72)';
    ctx.beginPath(); ctx.roundRect(w - lw - 10, 10, lw, 26, 6); ctx.fill();
    ctx.fillStyle = '#ffd166'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(label, w - lw - 2, 24);
    const png = PNG.sync.read(c.toBuffer('image/png'));
    const palette = quantize(png.data, 256);
    const index = applyPalette(png.data, palette);
    gif.writeFrame(index, w, h, { palette, delay: f.delay });
  }
  gif.finish();
  const out = flag('--out', p.replace(/\.gif$/i, '') + '-debug时间码.gif');
  fs.writeFileSync(out, Buffer.from(gif.bytes()));
  console.log(`烧录版 -> ${out}（每帧右上角 F帧号 · 秒数）`);
}

/* ── diff：变化检测，定位动效帧区间 ───────────────────────── */
function diffReport(p) {
  const { frames } = loadGif(p);
  const threshold = Number(flag('--threshold', 0.004));
  const first = frames[0].data;
  const rows = [];
  let prev = first;
  frames.forEach((f) => {
    let d = 0;
    for (let i = 0; i < f.data.length; i += 40) if (f.data[i] !== prev[i]) d++;
    const ratio = d / (f.data.length / 40);
    rows.push({ i: f.i ?? f.index, ratio, t: (f.delay * 10 * f.index) / 1000 });
    prev = f.data;
  });
  const changed = rows.filter(r => r.ratio > threshold);
  console.log(`共 ${frames.length} 帧；变化帧 ${changed.length} 个（阈值 ${threshold}）`);
  if (changed.length) {
    // 合并连续区间
    const spans = [];
    let s = changed[0], e = changed[0];
    for (const r of changed.slice(1)) {
      if (r.i === e.i + 1) e = r; else { spans.push([s, e]); s = r; e = r; }
    }
    spans.push([s, e]);
    for (const [a, b] of spans) {
      console.log(`  动效区间：F${String(a.i).padStart(3, '0')}–F${String(b.i).padStart(3, '0')}（约 ${a.t.toFixed(1)}s–${b.t.toFixed(1)}s）`);
    }
    console.log('→ 把「大概在某某动作之后」映射为上面的帧区间，再抽帧目检。');
  } else {
    console.log('  全片无显著变化（疑似静帧或渲染失败）。');
  }
}

if (!cmd || !gifPath || !fs.existsSync(gifPath)) {
  console.log('用法：node gif-inspect.mjs <filmstrip|timecode|diff> <gif路径> [--out x] [--cols 10] [--scale 0.22] [--threshold 0.004]');
  process.exit(1);
}
if (cmd === 'filmstrip') filmstrip(gifPath);
else if (cmd === 'timecode') timecode(gifPath);
else if (cmd === 'diff') diffReport(gifPath);
else { console.log('未知子命令：', cmd); process.exit(1); }
