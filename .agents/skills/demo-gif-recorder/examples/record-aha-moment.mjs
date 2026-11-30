#!/usr/bin/env node
/**
 * 练手场景：Aha Moment（按 OOUI 修改规格录制）
 * 流程：开场 → 400ms 点头 → 点击词元弹出锚定轻气泡 → 点「我已秒懂」→ 600ms 亮起淡出 + 近场金色微标签 + 底部 toast
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchDemo, DemoRecorder, clickCenter, fileUrl, sleep } from '../scripts/demo-recorder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HTML = path.join(HERE, 'aha-moment-demo.html');
const OUT = process.env.OUT_GIF || path.resolve(HERE, '../../../../design-demos/E-seed-companion-aha-prototype/03-啊哈时刻-OOUI新版.gif');

const { browser, page } = await launchDemo({ viewport: 'ipad', showCursor: true });
const rec = new DemoRecorder(page, { fps: 20, maxFrames: 160 });

try {
  await page.goto(fileUrl(HTML), { waitUntil: 'load' });
  await sleep(250);
  rec.start();

  // 1) 静默展示 + 400ms 点头
  await sleep(450);
  await page.evaluate(() => window.triggerNod());
  await sleep(650);

  // 2) 轻点「カフェ」弹出贴近词元的轻气泡（含老熟人徽章与双向穿透链）
  await clickCenter(page, '#seed-cafe');
  await sleep(1100);

  // 3) 点「✓ 我已秒懂」→ 600ms 亮起淡出 + 近场金色微标签 + 底部 toast
  await clickCenter(page, '#btn-ok');
  await sleep(500);
  rec.markPreview(); // 光标已自动淡出，近场微标签 + 底部 toast 干净同框
  await sleep(1400);

  await rec.save(OUT, { delay: 50, maxColors: 128 });
} finally {
  await browser.close();
}
