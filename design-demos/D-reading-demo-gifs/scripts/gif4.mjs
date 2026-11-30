#!/usr/bin/env node
/* GIF 4：最小集预加载三段式（备课中… → 本页就绪 → 全篇就绪） */
import { launch, sleep, Recorder, shot, clickCardByTitle, BASE } from './recorder.mjs';

const { browser, page } = await launch({ width: 768, height: 1024 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
  await sleep(1000);
  await clickCardByTitle(page, '日本の記憶');
  await sleep(600);
  rec.start();

  // 自动预热当前页 + 静默接力下一页：⚡预加载 → 备课中… → ✓本页就绪
  await sleep(4500);
  await shot(page, 'g4-current');

  // 手动整篇预热：预加载 2/3 → ✓全篇就绪
  await page.click('#btn-preload').catch(() => {});
  await sleep(4000);
  await shot(page, 'g4-whole');

  // 已全就绪时再点 → 「全篇生词释义、句译与语音均已就绪」
  await page.click('#btn-preload').catch(() => {});
  await sleep(1800);
  await shot(page, 'g4-allready');

  await rec.encode('/tmp/demo/gifs/04-最小集预加载三段式.gif', { maxFrames: 160 });
} finally {
  await browser.close();
}
