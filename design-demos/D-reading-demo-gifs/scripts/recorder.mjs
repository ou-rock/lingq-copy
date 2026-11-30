#!/usr/bin/env node
/* langRock 演示 GIF 录制器：puppeteer + chrome-headless-shell + gifenc */
import puppeteer from 'puppeteer';
import gifencPkg from 'gifenc';
const { GIFEncoder, quantize, applyPalette } = gifencPkg;
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';

export const CHROME = '/tmp/demo/chrome-headless-shell-linux64/chrome-headless-shell';
export const LIB = '/tmp/demo/sysroot/usr/lib/x86_64-linux-gnu';
export const BASE = 'http://127.0.0.1:4310';
export const OUT_DIR = '/tmp/demo/gifs';
export const LESSONS = { A: 'f652fcee-501b-4831-ad31-9a21f2f2de15', B: '8bf2afb7-af22-49b4-8bc9-b56c130cc900', C: '158cc407-9134-43ee-8fca-c3bd1ea2311d' };

export function sessionCookie() {
  const jar = fs.readFileSync('/tmp/demo/cookies.txt', 'utf8');
  const line = jar.split('\n').find(l => l.includes('langrock_session'));
  return line.split('\t').slice(-2).join('=');
}

export async function launch(viewport) {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'shell',
    args: [
      '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
      '--force-device-scale-factor=1', '--disable-dev-shm-usage',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--font-render-hinting=none', '--lang=zh-CN',
    ],
    env: { ...process.env, LD_LIBRARY_PATH: LIB },
    defaultViewport: viewport,
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const [name, value] = sessionCookie().split('=');
  await page.setCookie({ name, value, domain: '127.0.0.1', path: '/' });
  page.on('pageerror', e => console.log('  [pageerror]', e.message.slice(0, 120)));
  return { browser, page };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Recorder {
  constructor(page, { fps = 10 } = {}) {
    this.page = page; this.fps = fps; this.frames = []; this.timer = null;
  }
  start() {
    const period = Math.round(1000 / this.fps);
    this.timer = setInterval(async () => {
      try {
        const buf = await this.page.screenshot({ type: 'png', optimizeForSpeed: true });
        this.frames.push(buf);
      } catch { /* 页面切换瞬间的截图失败可忽略 */ }
    }, period);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  async encode(out, { delay = 100, maxFrames = 90 } = {}) {
    this.stop();
    const frames = this.frames.slice(-maxFrames);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const gif = GIFEncoder();
    let w = 0, h = 0;
    for (const buf of frames) {
      const png = PNG.sync.read(buf);
      w = png.width; h = png.height;
      const palette = quantize(png.data, 256);
      const index = applyPalette(png.data, palette);
      gif.writeFrame(index, w, h, { palette, delay });
    }
    gif.finish();
    fs.writeFileSync(out, gif.bytes());
    const kb = (fs.statSync(out).size / 1024).toFixed(0);
    console.log(`  GIF -> ${path.basename(out)} | ${w}x${h} | ${frames.length} 帧 | ${kb}KB`);
    return out;
  }
}

export async function shot(page, name) {
  fs.mkdirSync('/tmp/demo/shots', { recursive: true });
  const p = `/tmp/demo/shots/${name}.png`;
  await page.screenshot({ path: p, type: 'png' });
  console.log('  shot ->', p);
  return p;
}

/** 点击书架中包含指定标题的课程卡 */
export async function clickCardByTitle(page, title) {
  for (let i = 0; i < 40; i++) {
    const ok = await page.evaluate((t) => {
      const cards = [...document.querySelectorAll('.lesson-card, [class*="card"]')];
      const card = cards.find(c => c.textContent.includes(t));
      if (!card) return false;
      card.click();
      return true;
    }, title);
    if (ok) return;
    await sleep(300);
  }
  throw new Error(`未找到课程卡: ${title}`);
}

/** 轻点词元（触发轻气泡） */
export async function tapToken(page, word) {
  const box = await page.evaluate((w) => {
    const el = document.querySelector(`#article-body .r-tok[data-word="${w}"]`);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, word);
  if (!box) throw new Error(`未找到词元: ${word}`);
  await page.mouse.click(box.x, box.y);
  return box;
}

/** Web 阅读器翻页（点击含「下一页 / 上一页」文本的按钮） */
export async function webNextPage(page) {
  return page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('下一页'));
    if (btn && !btn.disabled) { btn.click(); return true; }
    return false;
  });
}
export async function webPrevPage(page) {
  return page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('上一页'));
    if (btn && !btn.disabled) { btn.click(); return true; }
    return false;
  });
}

/** 长按词元 480ms+（展开完整词卡） */export async function longPressToken(page, word) {
  const box = await page.evaluate((w) => {
    const el = document.querySelector(`#article-body .r-tok[data-word="${w}"]`);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, word);
  if (!box) throw new Error(`未找到词元: ${word}`);
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await sleep(700);
  await page.mouse.up();
  return box;
}
