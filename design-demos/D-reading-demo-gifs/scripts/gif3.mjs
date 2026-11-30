#!/usr/bin/env node
/* GIF 3：「✓ 我已秒懂」轨迹去噪 + 长按展开完整词卡 */
import { launch, sleep, Recorder, shot, clickCardByTitle, tapToken, longPressToken, BASE } from './recorder.mjs';

const { browser, page } = await launch({ width: 768, height: 1024 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
  await sleep(1000);
  await clickCardByTitle(page, '週末のカフェ');
  await sleep(2200);
  rec.start();

  // 1) 轻点「音楽」→ 气泡 → 点「✓ 我已秒懂」→ 乐观置 level=4 并去噪
  await tapToken(page, '音楽').catch(e => console.log('  tap 音楽 失败:', e.message));
  await sleep(1500);
  await shot(page, 'g3-bubble');
  await page.click('#btn-qb-known').catch(() => {});
  await sleep(1400);
  await shot(page, 'g3-known');

  // 2) 长按「カフェ」480ms+ → 展开完整词卡（多词典 + 句译 + 笔记）
  await longPressToken(page, 'カフェ').catch(e => console.log('  长按 カフェ 失败:', e.message));
  await sleep(2500);
  await shot(page, 'g3-inspector');

  await rec.encode('/tmp/demo/gifs/03-秒懂去噪与完整词卡.gif');
} finally {
  await browser.close();
}
