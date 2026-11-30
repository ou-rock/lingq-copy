#!/usr/bin/env node
/**
 * langRock 通用功能演示 GIF 录制引擎
 * - 自动探测浏览器（CHROME_PATH / WSL chrome-headless-shell / 本机 Chrome / Edge）
 * - 支持 Live App（可选 cookie 文件或账号自动登录）与 file:// 静态 HTML 原型双模式
 * - 串行定时抓帧（避免 setInterval 慢帧乱序）
 * - 自动注入「虚拟光标 + 点击波纹」提升演示可读性
 * - 编码 GIF 并自动导出同名 `-预览.png`
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);

function resolveDep(name) {
  const extraPaths = [
    process.env.DEMO_NODE_MODULES,
    '/tmp/demo/node_modules',
    path.resolve(process.cwd(), 'node_modules'),
  ].filter(Boolean);
  try {
    return require(name);
  } catch {
    for (const base of extraPaths) {
      const candidate = path.join(base, name);
      if (fs.existsSync(candidate)) return require(candidate);
    }
    throw new Error(
      `未找到依赖 "${name}"。请在 WSL 使用 NODE_PATH=/tmp/demo/node_modules 运行，或设置 DEMO_NODE_MODULES 指向含 puppeteer/gifenc/pngjs 的 node_modules 目录。`
    );
  }
}

const puppeteer = resolveDep('puppeteer');
const gifencPkg = resolveDep('gifenc');
const { GIFEncoder, quantize, applyPalette } = gifencPkg;
const { PNG } = resolveDep('pngjs');

export const VIEWPORTS = {
  ipad: { width: 768, height: 1024, deviceScaleFactor: 1 },
  web: { width: 1280, height: 800, deviceScaleFactor: 1 },
  mobile: { width: 390, height: 844, deviceScaleFactor: 1 },
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function detectBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    '/tmp/demo/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined; // 回退到 Puppeteer 内置浏览器
}

export function readCookieJar(jarPath, cookieName = 'langrock_session') {
  if (!jarPath || !fs.existsSync(jarPath)) return null;
  const line = fs.readFileSync(jarPath, 'utf8').split('\n').find((l) => l.includes(cookieName));
  if (!line) return null;
  const parts = line.trim().split('\t');
  return parts.length >= 2 ? { name: parts[parts.length - 2], value: parts[parts.length - 1] } : null;
}

const CURSOR_OVERLAY_SCRIPT = `(() => {
  if (window.__demoCursorInstalled) return;
  window.__demoCursorInstalled = true;
  const style = document.createElement('style');
  style.textContent = \`
    .__demo-cursor {
      position: fixed; z-index: 2147483647; pointer-events: none;
      width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%;
      background: rgba(124, 58, 237, 0.28); border: 2px solid #7c3aed;
      transform: translate(-100px, -100px) scale(1); opacity: 0;
      transition: transform 80ms ease-out, opacity 220ms ease;
    }
    .__demo-ripple {
      position: fixed; z-index: 2147483646; pointer-events: none;
      width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%;
      border: 2px solid #7c3aed; opacity: 0.85;
      animation: __demo-ripple-anim 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes __demo-ripple-anim {
      0% { transform: scale(0.8); opacity: 0.85; }
      100% { transform: scale(3.2); opacity: 0; }
    }
  \`;
  document.addEventListener('DOMContentLoaded', () => {
    document.head.appendChild(style);
    const cur = document.createElement('div');
    cur.className = '__demo-cursor';
    document.body.appendChild(cur);
    let hideTimer = null;
    const scheduleHide = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { cur.style.opacity = '0'; }, 420);
    };
    document.addEventListener('mousemove', (e) => {
      cur.style.opacity = '1';
      cur.style.transform = \`translate(\${e.clientX}px, \${e.clientY}px) scale(1)\`;
      scheduleHide();
    }, { passive: true });
    document.addEventListener('mousedown', (e) => {
      clearTimeout(hideTimer);
      cur.style.opacity = '1';
      cur.style.transform = \`translate(\${e.clientX}px, \${e.clientY}px) scale(0.82)\`;
      const r = document.createElement('div');
      r.className = '__demo-ripple';
      r.style.left = e.clientX + 'px';
      r.style.top = e.clientY + 'px';
      document.body.appendChild(r);
      setTimeout(() => r.remove(), 450);
    }, { passive: true });
    document.addEventListener('mouseup', (e) => {
      cur.style.transform = \`translate(\${e.clientX}px, \${e.clientY}px) scale(1)\`;
      scheduleHide();
    }, { passive: true });
  });
})();`;

export async function launchDemo({
  viewport = 'ipad',
  baseUrl = process.env.BASE_URL || 'http://127.0.0.1:4310',
  cookieJar = process.env.COOKIE_JAR || null,
  showCursor = true,
} = {}) {
  const vp = typeof viewport === 'string' ? VIEWPORTS[viewport] || VIEWPORTS.ipad : viewport;
  const executablePath = detectBrowser();
  const isShell = executablePath && executablePath.includes('chrome-headless-shell');
  const env = { ...process.env };
  const wslSysroot = process.env.CHROME_SYSROOT || '/tmp/demo/sysroot/usr/lib/x86_64-linux-gnu';
  if (isShell && fs.existsSync(wslSysroot)) {
    env.LD_LIBRARY_PATH = wslSysroot + (env.LD_LIBRARY_PATH ? `:${env.LD_LIBRARY_PATH}` : '');
  }

  const browser = await puppeteer.launch({
    executablePath,
    headless: isShell ? 'shell' : true,
    args: [
      '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
      '--force-device-scale-factor=1', '--disable-dev-shm-usage',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--font-render-hinting=none', '--lang=zh-CN',
    ],
    env,
    defaultViewport: vp,
  });

  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  if (showCursor) await page.evaluateOnNewDocument(CURSOR_OVERLAY_SCRIPT);

  if (cookieJar) {
    const ck = readCookieJar(cookieJar);
    if (ck) {
      const host = new URL(baseUrl).hostname;
      await page.setCookie({ name: ck.name, value: ck.value, domain: host, path: '/' });
    }
  }

  page.on('pageerror', (e) => console.warn('  [pageerror]', e.message.slice(0, 140)));

  // 可选：DEBUG=1 时在 page 上挂载轻量事件采集器（仅驻留内存，save 时才写入临时目录）
  const debugEnabled = process.env.DEBUG === '1' || process.env.DEBUG === 'true';
  const debugLog = { enabled: debugEnabled, t0: Date.now(), events: [] };
  page.__demoDebug = debugLog;
  if (debugEnabled) {
    const pushEvt = (type, detail) => debugLog.events.push({ tMs: Date.now() - debugLog.t0, type, ...detail });
    page.on('pageerror', (e) => pushEvt('pageerror', { message: e.message }));
    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        pushEvt(`console.${msg.type()}`, { text: msg.text().slice(0, 240) });
      }
    });
    page.on('requestfailed', (req) => pushEvt('requestfailed', { url: req.url(), reason: req.failure()?.errorText || 'failed' }));
    page.on('response', (res) => {
      if (res.status() >= 400) pushEvt('http_error', { status: res.status(), url: res.url() });
    });
  }

  return { browser, page, baseUrl };
}

export function fileUrl(localPath) {
  return pathToFileURL(path.resolve(localPath)).href;
}

function buildFilmstripPng(pngFrames, { cols = 3, scale = 0.45, gap = 8 } = {}) {
  if (!pngFrames.length) return null;
  const decoded = pngFrames.map((buf) => PNG.sync.read(buf));
  const sw = Math.max(1, Math.round(decoded[0].width * scale));
  const sh = Math.max(1, Math.round(decoded[0].height * scale));
  const rows = Math.ceil(decoded.length / cols);
  const outW = cols * sw + (cols + 1) * gap;
  const outH = rows * sh + (rows + 1) * gap;
  const out = new PNG({ width: outW, height: outH });
  // 浅灰底色
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 232; out.data[i + 1] = 228; out.data[i + 2] = 220; out.data[i + 3] = 255;
  }
  decoded.forEach((src, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = gap + col * (sw + gap);
    const oy = gap + row * (sh + gap);
    for (let y = 0; y < sh; y++) {
      const sy = Math.min(src.height - 1, Math.floor(y / scale));
      for (let x = 0; x < sw; x++) {
        const sx = Math.min(src.width - 1, Math.floor(x / scale));
        const si = (sy * src.width + sx) * 4;
        const di = ((oy + y) * outW + (ox + x)) * 4;
        out.data[di] = src.data[si];
        out.data[di + 1] = src.data[si + 1];
        out.data[di + 2] = src.data[si + 2];
        out.data[di + 3] = 255;
      }
    }
  });
  return PNG.sync.write(out);
}

/** 串行抓帧录制器（避免 setInterval 并发乱序），支持自定义预览帧与 DEBUG=1 临时调试包 */
export class DemoRecorder {
  constructor(page, { fps = 12, maxFrames = 140 } = {}) {
    this.page = page;
    this.fps = fps;
    this.maxFrames = maxFrames;
    this.frames = [];
    this.frameTimes = [];
    this.marks = [];
    this.running = false;
    this.loopPromise = null;
    this.previewIndex = -1;
    this.startTime = 0;
  }

  markPreview(label = 'preview') {
    this.previewIndex = Math.max(0, this.frames.length - 1);
    this.mark(label);
  }

  mark(label) {
    const frameIndex = Math.max(0, this.frames.length - 1);
    const tMs = this.startTime ? Date.now() - this.startTime : 0;
    this.marks.push({ frameIndex, tMs, label });
    if (this.page.__demoDebug?.enabled) {
      this.page.__demoDebug.events.push({ tMs, type: 'mark', frameIndex, label });
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.startTime = Date.now();
    if (this.page.__demoDebug) this.page.__demoDebug.t0 = this.startTime;
    const period = Math.round(1000 / this.fps);
    this.loopPromise = (async () => {
      while (this.running && this.frames.length < this.maxFrames) {
        const t0 = Date.now();
        try {
          const buf = await this.page.screenshot({ type: 'png', optimizeForSpeed: true });
          if (this.running) {
            this.frames.push(buf);
            this.frameTimes.push(t0 - this.startTime);
          }
        } catch {
          /* 导航瞬间截图失败忽略 */
        }
        const wait = period - (Date.now() - t0);
        if (wait > 4) await sleep(wait);
      }
    })();
  }

  async stop() {
    this.running = false;
    if (this.loopPromise) await this.loopPromise;
    this.loopPromise = null;
  }

  async save(outGifPath, { delay = Math.round(1000 / this.fps), previewPath = null, maxColors = 128 } = {}) {
    await this.stop();
    if (!this.frames.length) throw new Error('未捕获到任何帧，请确认已调用 rec.start()');
    fs.mkdirSync(path.dirname(outGifPath), { recursive: true });

    const gif = GIFEncoder();
    let w = 0, h = 0;
    for (const buf of this.frames) {
      const png = PNG.sync.read(buf);
      w = png.width;
      h = png.height;
      const palette = quantize(png.data, maxColors);
      const index = applyPalette(png.data, palette);
      gif.writeFrame(index, w, h, { palette, delay });
    }
    gif.finish();
    fs.writeFileSync(outGifPath, Buffer.from(gif.bytes()));

    const pIdx = this.previewIndex >= 0 && this.previewIndex < this.frames.length
      ? this.previewIndex
      : Math.floor(this.frames.length * 0.65);
    const outPng = previewPath || outGifPath.replace(/\.gif$/i, '-预览.png');
    fs.writeFileSync(outPng, this.frames[pIdx]);

    const kb = (fs.statSync(outGifPath).size / 1024).toFixed(0);
    console.log(`✓ GIF: ${outGifPath} (${w}x${h}, ${this.frames.length} 帧, ${kb}KB)`);
    console.log(`✓ 预览: ${outPng} (frame #${pIdx})`);

    let debugArtifacts = null;
    if (this.page.__demoDebug?.enabled) {
      const debugDir = process.env.DEBUG_DIR || path.resolve(process.cwd(), 'tmp', 'demo-debug');
      fs.mkdirSync(debugDir, { recursive: true });
      const stem = path.basename(outGifPath, path.extname(outGifPath));
      const timecodePath = path.join(debugDir, `${stem}-timecode.gif`);
      const stripPath = path.join(debugDir, `${stem}-filmstrip.png`);
      const jsonPath = path.join(debugDir, `${stem}-debug.json`);
      const inspector = path.join(SCRIPT_DIR, 'gif-inspect.mjs');

      if (fs.existsSync(inspector)) {
        execFileSync(process.execPath, [inspector, 'timecode', outGifPath, '--out', timecodePath], { stdio: 'pipe' });
        execFileSync(process.execPath, [inspector, 'filmstrip', outGifPath, '--out', stripPath], { stdio: 'pipe' });
        console.log(`✓ [DEBUG] 烧录版 GIF: ${timecodePath}`);
        console.log(`✓ [DEBUG] 全帧胶片串: ${stripPath}`);
      } else {
        const picked = new Set();
        for (const m of this.marks) picked.add(Math.min(this.frames.length - 1, m.frameIndex));
        const targetCount = Math.min(9, this.frames.length);
        for (let i = 0; i < targetCount; i++) {
          picked.add(Math.round((i * (this.frames.length - 1)) / Math.max(1, targetCount - 1)));
        }
        const indices = [...picked].sort((a, b) => a - b).slice(0, 9);
        const stripBuf = buildFilmstripPng(indices.map((i) => this.frames[i]));
        if (stripBuf) fs.writeFileSync(stripPath, stripBuf);
        console.log(`✓ [DEBUG] 关键帧拼图: ${stripPath} (${indices.length} 格)`);
      }

      fs.writeFileSync(jsonPath, JSON.stringify({
        gif: outGifPath,
        timecodeGif: fs.existsSync(timecodePath) ? timecodePath : null,
        filmstrip: fs.existsSync(stripPath) ? stripPath : null,
        viewport: { width: w, height: h },
        totalFrames: this.frames.length,
        marks: this.marks,
        events: this.page.__demoDebug.events,
      }, null, 2));
      console.log(`✓ [DEBUG] 场记日志:   ${jsonPath} (${this.page.__demoDebug.events.length} 条事件)`);
      debugArtifacts = { timecodeGif: timecodePath, filmstrip: stripPath, log: jsonPath };
    }

    return { gif: outGifPath, preview: outPng, frames: this.frames.length, bytes: fs.statSync(outGifPath).size, debug: debugArtifacts };
  }
}

export async function clickCenter(page, selector, { holdMs = 0, moveSteps = 8 } = {}) {
  const box = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
  }, selector);
  if (!box) throw new Error(`未找到元素: ${selector}`);
  if (page.__demoDebug?.enabled) {
    page.__demoDebug.events.push({
      tMs: Date.now() - page.__demoDebug.t0,
      type: holdMs > 0 ? 'longPress' : 'click',
      selector,
      holdMs,
      box: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) },
    });
  }
  await page.mouse.move(box.x, box.y, { steps: moveSteps });
  await page.mouse.down();
  if (holdMs > 0) await sleep(holdMs);
  await page.mouse.up();
  return box;
}
