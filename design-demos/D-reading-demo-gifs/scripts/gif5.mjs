#!/usr/bin/env node
/* GIF 5：AI 结案抽屉（三路分流胶囊 + 3 秒体感 + 10 秒活学卡 + 1-tap 结案） */
import { launch, sleep, Recorder, shot, clickCardByTitle, BASE } from './recorder.mjs';

const { browser, page } = await launch({ width: 768, height: 1024 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/ipad/`, { waitUntil: 'networkidle2' });
  await sleep(1000);
  await clickCardByTitle(page, '週末のカフェ');
  await sleep(3600); // 累积驻留（≥3000ms 门控）
  rec.start();

  // 打开结案抽屉
  await page.click('#btn-open-closure').catch(() => {});
  await sleep(2600);
  await shot(page, 'g5-drawer');

  // 3 秒体感校准：点「懂大意」→ 服务端重算对应阶段摘要
  await page.click('[data-self-rating="gist"]').catch(() => {});
  await sleep(1600);

  // 可选 10 秒加餐：🌱 活学卡
  await page.click('#btn-load-micro-act').catch(() => {});
  await sleep(2200);
  await shot(page, 'g5-micro');

  // 可选：🧠 1 题中文主旨
  await page.click('#btn-load-gist-quiz').catch(() => {});
  await sleep(2200);
  await shot(page, 'g5-quiz');

  // 1-tap 确认结案
  await page.click('#btn-commit-closure').catch(() => {});
  await sleep(2600);
  await shot(page, 'g5-committed');

  await rec.encode('/tmp/demo/gifs/05-AI结案抽屉三路分流.gif');
} finally {
  await browser.close();
}
