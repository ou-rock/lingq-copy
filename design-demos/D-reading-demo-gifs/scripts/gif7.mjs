#!/usr/bin/env node
/* GIF 7：重访成长对比条（Δ≥15% → ✨ 可升级 Stage 2） */
import { launch, sleep, Recorder, shot, clickCardByTitle, BASE, LESSONS } from './recorder.mjs';

const { browser, page } = await launch({ width: 768, height: 1024 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
  await sleep(1000);
  // A 篇：Stage 1 结案 + 后续成长（revisitReady）
  await clickCardByTitle(page, '朝の満員電車');
  await sleep(2800);
  await shot(page, 'g7-banner');
  rec.start();
  // 点击「升级 Stage 2」按钮（若存在）→ 直接以 Stage 2 打开结案抽屉
  const clicked = await page.evaluate(() => {
    const btn = document.querySelector('#revisit-banner button');
    if (btn) { btn.click(); return true; }
    return false;
  });
  console.log('  升级按钮点击:', clicked);
  await sleep(2600);
  await shot(page, 'g7-upgrade');

  await rec.encode('/tmp/demo/gifs/07-重访成长对比条.gif');
} finally {
  await browser.close();
}
