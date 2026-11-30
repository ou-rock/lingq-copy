#!/usr/bin/env node
/* GIF 8：词卡 b=1 单问精判 + 概率色条 + 来源徽章 + 重点学习横幅 + 状态灯 */
import { launch, sleep, Recorder, shot, BASE, LESSONS, webNextPage, webPrevPage } from './recorder.mjs';

async function tapWebToken(page, word) {
  const box = await page.evaluate((w) => {
    const els = [...document.querySelectorAll('.reader-token')];
    const el = els.find(e => (e.textContent || '').trim() === w);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, word);
  if (!box) throw new Error(`未找到词元: ${word}`);
  await page.mouse.click(box.x, box.y);
  return box;
}

const { browser, page } = await launch({ width: 1280, height: 800 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/reader/lessons/${LESSONS.A}`, { waitUntil: 'networkidle2' });
  await sleep(3000);
  await shot(page, 'g8-reader');
  rec.start();

  // 顶栏后端状态灯特写
  await page.evaluate(() => document.querySelector('[data-testid="backend-status-light"]')?.scrollIntoView({ block: 'center' }));
  await sleep(900);

  // 第 2 页：重点阻塞词「吊り革」→ b=1 精判卡（低概率蓝条 + intensive + 🎯 重点学习横幅）
  await webNextPage(page);
  await sleep(1500);
  await tapWebToken(page, '吊り革').catch(e => console.log('  tap 吊り革:', e.message));
  await sleep(2800);
  await shot(page, 'g8-card-blocker');

  // 第 3 页：种子词「コーヒー」（recognizable，P≈75%）
  await webNextPage(page);
  await sleep(1400);
  await tapWebToken(page, 'コーヒー').catch(() => {});
  await sleep(2400);
  await shot(page, 'g8-card-seed');

  // 回到第 1 页：已掌握词「毎朝」→ 绿色高概率条 + skip 档
  await webPrevPage(page); await sleep(900);
  await webPrevPage(page); await sleep(1400);
  await tapWebToken(page, '毎朝').catch(() => {});
  await sleep(2400);
  await shot(page, 'g8-card-known');

  await rec.encode('/tmp/demo/gifs/08-词卡单问精判与概率色条.gif');
} finally {
  await browser.close();
}
