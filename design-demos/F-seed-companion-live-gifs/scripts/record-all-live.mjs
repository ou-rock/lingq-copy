#!/usr/bin/env node
/**
 * 6 支实机 GIF 批量录制器（复用 demo-gif-recorder 通用引擎）
 * 运行方式：DEBUG=1 node design-demos/F-seed-companion-live-gifs/scripts/record-all-live.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchDemo, DemoRecorder, clickCenter, sleep } from '../../../.agents/skills/demo-gif-recorder/scripts/demo-recorder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, '..');
const STATE = JSON.parse(fs.readFileSync('/tmp/demo-aha/state.json', 'utf8'));
const BASE = STATE.origin;
const COOKIE_JAR = STATE.cookieFile;

async function clickCardByTitle(page, title) {
  for (let i = 0; i < 30; i++) {
    const box = await page.evaluate((t) => {
      const cards = [...document.querySelectorAll('.lesson-card, [data-lesson-id], [class*="card"]')];
      const card = cards.find((c) => (c.textContent || '').includes(t) && c.getBoundingClientRect().height > 20);
      if (!card) return null;
      card.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = card.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, title);
    if (box) {
      await page.mouse.move(box.x, box.y, { steps: 6 });
      await page.mouse.click(box.x, box.y);
      return box;
    }
    await sleep(300);
  }
  throw new Error(`未找到课程卡: ${title}`);
}

async function waitForToken(page, selector, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const found = await page.evaluate((sel) => !!document.querySelector(sel), selector);
    if (found) return true;
    await sleep(250);
  }
  return false;
}

// ─── GIF 01：书架词友在等你横幅 + 可升级新文案 + 词友记二级页（REQ-04/13/19/20） ───
async function gif01() {
  console.log('\n[01/06] 书架横幅与词友记');
  const { browser, page } = await launchDemo({ viewport: 'ipad', baseUrl: BASE, cookieJar: COOKIE_JAR });
  const rec = new DemoRecorder(page, { fps: 10, maxFrames: 110 });
  try {
    await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
    await sleep(1000);
    rec.start();
    rec.mark('library-with-banner');
    await sleep(1100);
    // 点打开词友记
    const hasBtn = await page.evaluate(() => {
      const b = document.querySelector('#btn-open-journal');
      return b && !b.closest('[hidden]');
    });
    if (hasBtn) {
      await clickCenter(page, '#btn-open-journal');
      await sleep(1200);
      rec.markPreview('journal-carrying');
      // 切到已收服 tab（此时展示空态或已收服）
      await clickCenter(page, '[data-journal-tab="captured"]').catch(() => {});
      await sleep(1100);
      rec.mark('journal-captured');
      await clickCenter(page, '#btn-back-library-from-journal').catch(() => {});
      await sleep(700);
    } else {
      rec.markPreview('library-no-banner');
      await sleep(1000);
    }
    await rec.save(path.join(OUT_DIR, '01-实机-书架横幅与词友记.gif'), { delay: 100 });
  } finally {
    await browser.close();
  }
}

// ─── GIF 02：跨篇重逢老熟人标记 + 点头 + 气泡溯源（REQ-08/15） ───
async function gif02() {
  console.log('\n[02/06] 跨篇重逢老熟人与点头');
  const { browser, page } = await launchDemo({ viewport: 'ipad', baseUrl: BASE, cookieJar: COOKIE_JAR });
  const rec = new DemoRecorder(page, { fps: 12, maxFrames: 110 });
  try {
    await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
    await sleep(800);
    rec.start();
    await clickCardByTitle(page, STATE.lessons.C.title);
    await waitForToken(page, '#article-body .r-tok[data-seed="1"]', 8000);
    await sleep(700);
    rec.mark('reunion-seed-visible');
    const seedSel = '#article-body .r-tok[data-seed="1"]';
    if (await page.$(seedSel)) {
      // 选「最窄」的种子词元（真正的词，而非被误配上 data-seed 的宽容器/整行），点其中心，确保命中词元 click
      const box = await page.evaluate((sel) => {
        const els = [...document.querySelectorAll(sel)];
        const real = els
          .map((e) => ({ e, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 4 && r.width < 220 && r.height > 10)
          .sort((a, b) => a.r.width - b.r.width)[0];
        const el = (real || { e: els[0] }).e;
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width };
      }, seedSel);
      if (box) {
        await page.mouse.move(box.x, box.y, { steps: 8 });
        await page.mouse.click(box.x, box.y);
      }
      await sleep(1200);
      rec.markPreview('reunion-bubble');
      // 点页面空白收起气泡
      await page.mouse.click(700, 900);
      await sleep(600);
    }
    await rec.save(path.join(OUT_DIR, '02-实机-重逢老熟人与点头.gif'), { delay: 85 });
  } finally {
    await browser.close();
  }
}

// ─── GIF 03：啊哈即时秒懂 + 亮起淡出 + 稀缺冷却（REQ-17/18） ───
async function gif03() {
  console.log('\n[03/06] 啊哈即时秒懂与冷却');
  const { browser, page } = await launchDemo({ viewport: 'ipad', baseUrl: BASE, cookieJar: COOKIE_JAR });
  const rec = new DemoRecorder(page, { fps: 10, maxFrames: 130 });
  try {
    await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
    await sleep(600);
    await clickCardByTitle(page, STATE.lessons.C.title);
    await waitForToken(page, '#article-body .r-tok[data-seed="1"]', 8000);
    rec.start();
    rec.mark('dwell-start');
    // 真实驻留 >= 3000ms + 轻微滚动触发视线掠过与 600ms 静默确认
    await sleep(2200);
    await page.evaluate(() => window.scrollBy(0, 120));
    await sleep(1100);
    await page.evaluate(() => window.scrollBy(0, -60));
    await sleep(1200);
    rec.markPreview('aha-fired');
    await sleep(1200);
    await rec.save(path.join(OUT_DIR, '03-实机-啊哈秒懂与冷却.gif'), { delay: 100 });
  } finally {
    await browser.close();
  }
}

// ─── GIF 04：结案带走默认 3 颗 + Stage 升级 BOSS 战（REQ-12/14/21） ───
async function gif04() {
  console.log('\n[04/06] 结案带走默认3颗与BOSS战');
  const { browser, page } = await launchDemo({ viewport: 'ipad', baseUrl: BASE, cookieJar: COOKIE_JAR });
  const rec = new DemoRecorder(page, { fps: 10, maxFrames: 120 });
  try {
    await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
    await sleep(700);
    await clickCardByTitle(page, STATE.lessons.A.title);
    await waitForToken(page, '#article-body .r-tok', 8000);
    await sleep(500);
    rec.start();
    await clickCenter(page, '#btn-open-closure');
    await sleep(1000);
    rec.mark('closure-open');
    // 切 Stage 2 查看 BOSS 升级态
    await clickCenter(page, '[data-closure-stage="2"]').catch(() => {});
    await sleep(900);
    rec.markPreview('closure-stage2-boss');
    // 点提交结案
    await clickCenter(page, '#btn-commit-closure').catch(() => {});
    await sleep(1300);
    rec.mark('closure-committed');
    await rec.save(path.join(OUT_DIR, '04-实机-结案带走与BOSS战.gif'), { delay: 100 });
  } finally {
    await browser.close();
  }
}

// ─── GIF 05：离线秒懂入队 + 恢复网络结案补账 + 词友记入册（REQ-11） ───
async function gif05() {
  console.log('\n[05/06] 离线秒懂与结案补账');
  const { browser, page } = await launchDemo({ viewport: 'ipad', baseUrl: BASE, cookieJar: COOKIE_JAR });
  const rec = new DemoRecorder(page, { fps: 10, maxFrames: 120 });
  try {
    await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
    await sleep(600);
    await clickCardByTitle(page, STATE.lessons.D.title);
    await waitForToken(page, '#article-body .r-tok', 8000);
    rec.start();
    // 模拟断网后停留触发离线入队
    await page.setOfflineMode(true);
    rec.mark('offline-on');
    await sleep(3200);
    await page.evaluate(() => window.scrollBy(0, 80));
    await sleep(900);
    // 恢复网络并结案补账
    await page.setOfflineMode(false);
    rec.mark('online-restored');
    await clickCenter(page, '#btn-open-closure').catch(() => {});
    await sleep(800);
    rec.markPreview('offline-replay-commit');
    await clickCenter(page, '#btn-commit-closure').catch(() => {});
    await sleep(1200);
    await rec.save(path.join(OUT_DIR, '05-实机-离线秒懂与补账.gif'), { delay: 100 });
  } finally {
    await browser.close();
  }
}

// ─── GIF 06：Web 端老熟人 tooltip + 悬停即时收服 + 词卡「它的轨迹」（REQ-16/22） ───
async function gif06() {
  console.log('\n[06/06] Web 老熟人即时收服与轨迹');
  const { browser, page } = await launchDemo({ viewport: 'web', baseUrl: BASE, cookieJar: COOKIE_JAR });
  const rec = new DemoRecorder(page, { fps: 10, maxFrames: 110 });
  try {
    await page.goto(`${BASE}/reader/lessons/${STATE.lessons.C.id}`, { waitUntil: 'networkidle2' });
    await sleep(1400);
    rec.start();
    rec.mark('web-reader-loaded');
    // 找页面里含「コーヒー」或 data-seed="1" 的词元，先悬停再点击看词卡「它的轨迹」
    const box = await page.evaluate(() => {
      const el = document.querySelector('[data-seed="1"]')
        || [...document.querySelectorAll('span, button')].find((e) => (e.textContent || '').trim() === 'コーヒー');
      if (!el) return null;
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (box) {
      await page.mouse.move(box.x, box.y, { steps: 8 });
      await sleep(1200);
      rec.mark('web-hover-seed');
      await page.mouse.click(box.x, box.y);
      await sleep(1000);
      // 展开「它的轨迹」折叠按钮（如果存在）
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('它的轨迹'));
        if (b) b.click();
      });
      await sleep(1000);
      rec.markPreview('web-companion-lineage');
    } else {
      rec.markPreview('web-no-seed-token');
      await sleep(1000);
    }
    await rec.save(path.join(OUT_DIR, '06-实机-Web即时收服与轨迹.gif'), { delay: 100 });
  } finally {
    await browser.close();
  }
}

for (const fn of [gif01, gif02, gif03, gif04, gif05, gif06]) {
  try {
    await fn();
  } catch (err) {
    console.error('✗ 录制失败:', err.message);
  }
}
console.log('\n=== 全部 6 支实机录制完成 ===');
