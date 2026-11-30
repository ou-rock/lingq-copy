#!/usr/bin/env node
/* GIF 2：聚焦模式 Key Blockers + 二层轻气泡 */
import { launch, sleep, Recorder, shot, clickCardByTitle, tapToken, BASE, LESSONS } from './recorder.mjs';

const { browser, page } = await launch({ width: 768, height: 1024 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
  await sleep(1000);
  await clickCardByTitle(page, '週末のカフェ');
  await sleep(2200); // 等待文章与卡点渲染
  await shot(page, 'g2-reader');
  rec.start();

  // 展示聚焦高亮（轻微滚动让正文居中）
  await page.evaluate(() => document.querySelector('#article-body')?.scrollIntoView({ block: 'start' }));
  await sleep(900);

  // 轻点卡点词 → 一层轻气泡（读音 + 核心意象 + 发音）
  await tapToken(page, 'カフェ').catch(e => console.log('  tap カフェ 失败:', e.message));
  await sleep(1800);
  await shot(page, 'g2-bubble');

  // 换一个卡点词再看气泡
  await tapToken(page, 'お気に入り').catch(() => {});
  await sleep(1600);

  // 点击空白处收起气泡
  await page.mouse.click(384, 130).catch(() => {});
  await sleep(800);

  await rec.encode('/tmp/demo/gifs/02-聚焦卡点与轻气泡.gif');
} finally {
  await browser.close();
}
