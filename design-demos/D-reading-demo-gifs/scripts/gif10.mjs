#!/usr/bin/env node
/* GIF 10：后端状态灯 + Jev 不可用时的本地估算降级（熔断冷却 + 非阻塞横幅） */
import { launch, sleep, Recorder, shot, BASE, LESSONS, webNextPage } from './recorder.mjs';
import { execSync } from 'node:child_process';

function killMockJev() {
  try {
    const pid = execSync("pgrep -f 'node mock-jev' | head -1").toString().trim();
    if (pid) { execSync(`kill ${pid}`); return pid; }
  } catch { /* 未运行 */ }
  return null;
}

async function tapWebToken(page, word) {
  const box = await page.evaluate((w) => {
    const els = [...document.querySelectorAll('.reader-token')];
    const el = els.find(e => (e.textContent || '').trim() === w);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, word);
  if (!box) return false;
  await page.mouse.click(box.x, box.y);
  return true;
}

const { browser, page } = await launch({ width: 1280, height: 800 });
const rec = new Recorder(page, { fps: 10 });
try {
  await page.goto(`${BASE}/reader/lessons/${LESSONS.A}`, { waitUntil: 'networkidle2' });
  await sleep(3000);
  await shot(page, 'g10-light');
  rec.start();

  // 1) 正常态：Jev 判定（来源徽章 Jev）
  await webNextPage(page);
  await sleep(1400);
  await tapWebToken(page, '吊り革');
  await sleep(2600);
  await shot(page, 'g10-jev-ok');

  // 2) 停掉 mock Jev → 触发一次失败 → 60s 熔断冷却
  const pid = killMockJev();
  console.log('  killed mock Jev pid:', pid);
  await sleep(400);

  // 3) 再点一个词 → 冷却期内直接本地启发式（来源徽章变「估算」）
  await tapWebToken(page, '復習').catch(() => {});
  await sleep(2600);
  await shot(page, 'g10-degraded');

  // 4) 批量筛查 → 琥珀色非阻塞降级横幅
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Jev 筛高把握新词'));
    btn?.click();
  });
  await sleep(4200);
  await shot(page, 'g10-banner');

  await rec.encode('/tmp/demo/gifs/10-状态灯与降级容错.gif');
} finally {
  await browser.close();
  // 恢复 mock Jev，避免影响后续
  execSync('cd /tmp/demo && (nohup node mock-jev.mjs > /tmp/demo/mock-jev.log 2>&1 &)');
  console.log('  mock Jev restarted');
}
