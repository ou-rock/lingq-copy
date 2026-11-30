#!/usr/bin/env node
/* GIF 1：iPad 书架 7 档阶段筛选 + 阶段徽章 + 日夜切换 */
import { launch, sleep, Recorder, shot, BASE, LESSONS } from './recorder.mjs';

const { browser, page } = await launch({ width: 768, height: 1024 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
  await sleep(1200);
  await shot(page, 'g1-bookshelf');
  rec.start();

  // 依次点击 7 档筛选
  for (const stage of ['unread', 'closed', 'stage1', 'stage2', 'stage3', 'revisit', 'all']) {
    await page.click(`[data-stage="${stage}"]`).catch(() => {});
    await sleep(700);
  }
  // 日夜主题切换
  await page.click('#btn-lib-theme').catch(() => {});
  await sleep(900);
  await page.click('#btn-lib-theme').catch(() => {});
  await sleep(700);

  await rec.encode('/tmp/demo/gifs/01-书架七档阶段筛选.gif');
  await shot(page, 'g1-end');
} finally {
  await browser.close();
}
