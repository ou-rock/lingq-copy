#!/usr/bin/env node
/* GIF 6：跨篇种子词「语境秒懂」轻提醒 → 无摩擦扫过自动晋升 */
import { launch, sleep, Recorder, shot, clickCardByTitle, BASE } from './recorder.mjs';

const { browser, page } = await launch({ width: 768, height: 1024 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
  await sleep(1000);
  // H 篇含有 A 篇结案带走的种子词（コーヒー / いつも），且为 2 页
  await clickCardByTitle(page, 'よく行く店');
  await sleep(2400);
  await shot(page, 'g6-seeds');
  rec.start();

  // 在第 0 页驻留 ≥3000ms（种子词所在页、未查词、未点句译）
  await sleep(3800);
  // 翻到下一页 → 离开时触发「✨ 语境秒懂」轻提醒
  await page.click('#btn-next-page').catch(() => {});
  await sleep(2600);
  await shot(page, 'g6-toast');

  await rec.encode('/tmp/demo/gifs/06-跨篇种子语境秒懂.gif');
} finally {
  await browser.close();
}
