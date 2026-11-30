#!/usr/bin/env node
/* GIF 9：Jev 批量筛查（b=4）→ 熟词清理 L1 一键标已知 + 🎯 重点学排序 */
import { launch, sleep, Recorder, shot, BASE, LESSONS } from './recorder.mjs';

const { browser, page } = await launch({ width: 1280, height: 800 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/reader/lessons/${LESSONS.A}`, { waitUntil: 'networkidle2' });
  await sleep(3000);
  await shot(page, 'g9-reader');
  rec.start();

  // 触发批量筛查（b=4 / conc=6）
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Jev 筛高把握新词'));
    btn?.click();
  });
  await sleep(4500); // 批量评估 + 影响度
  await shot(page, 'g9-triage-high');

  // 「✓ 熟词清理」：L1 且 P≥75% 已默认勾选 → 一键标已知
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(b => /✓ 标为已知/.test(b.textContent || ''));
    btn?.click();
  });
  await sleep(2600);
  await shot(page, 'g9-cleanup-done');

  // 切到「🎯 重点学」：按 (1−P)×I 排序，正文橙红高亮同步点亮
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('重点学 ('));
    btn?.click();
  });
  await sleep(2200);
  await shot(page, 'g9-key-mode');

  await rec.encode('/tmp/demo/gifs/09-熟词清理与重点学.gif');
} finally {
  await browser.close();
}
