// 前端页面点检 harness（langRock 融合态 · Round 26 引入，后续轮次复用；
// course React 化后随 W17 切变更新 URL 面与点检边界）。
//
// 点检轨道：
//   A. HTTP 全扫：门户 / reader 路由 / course 入口与资产 / 两端 API / v1 统一 API——
//      状态码、内容类型、关键接线（title/资源引用）。
//   B1. jsdom 实跑：门户四视图（经典脚本可执行）。
//   B2. course 视图：React 化后 course 与 reader 同为 ES module SPA，jsdom 不执行
//      module script——交互级点检的既有降级路径如实记录；视图级渲染由
//      apps/lingq/frontend/src/course/__tests__/views-smoke.test.tsx（vitest + jsdom
//      + act，11 视图真实渲染）在 test-all 内守门。
//   B3. 挂载适配器（course.html 内联垫片）单测——fetch/锚点前缀改写、SW 作用域、
//      L1 的 replaceState 规范化与 claim。
//   C. 用户流（API 级，隔离数据）：临时 course 实例（IMMERSO_DATA_DIR 指向临时目录）
//      走 课程完成 → 复习提交 → 生词簿 全链路，不污染在线数据。
//
// 环境无 playwright/puppeteer 时的既定降级路径（cron 点检规约）；
// reader React SPA 是 ES module，jsdom 不执行 module script——reader 只做 HTTP 级
// 点检，交互级点检需装 playwright（报告如实记录该边界）。
//
// 用法：node apps/immerso/scripts/frontend-audit.mjs \
//         [--shell http://127.0.0.1:4310] [--standalone http://127.0.0.1:3210]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { once } from 'node:events';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const IMMERSO = path.join(REPO, 'apps', 'immerso');

// 原生 fetch 在模块加载时捕获：后续 harness 会把 globalThis.fetch 换成带 base 的包装器，
// hfetch 必须走原生实现，否则自我递归。
const nativeFetch = globalThis.fetch;

const argOf = (name, def) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const SHELL = argOf('--shell', 'http://127.0.0.1:4310');
const STANDALONE = argOf('--standalone', 'http://127.0.0.1:3210'); // 3210 独立入口已废弃，仅作历史对照默认值

const findings = []; // {id, severity, area, page, title, detail}
const envNotes = []; // jsdom 环境限制导致的噪音（非产品缺陷）

// keep-alive 竞态兜底：Node 服务端 5s keepAliveTimeout 与 undici 连接复用存在经典竞态
// （"other side closed"），对点检工具重试即可，不计产品缺陷。
async function hfetch(url, init, retries = 2) {
  for (let i = 0; ; i++) {
    try {
      return await nativeFetch(url, init);
    } catch (err) {
      // 连接竞态家族：Node 服务端 5s keepAliveTimeout 与 undici 连接复用的经典竞态，
      // 以及代理链上服务端提前关连接的 EPIPE/ECONNRESET——点检工具重试即可，非产品缺陷。
      const code = err?.cause?.code || err?.code;
      const retryable = code === 'UND_ERR_SOCKET' || code === 'EPIPE' || code === 'ECONNRESET';
      if (i >= retries || !retryable) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

const add = (severity, area, page, title, detail) => {
  findings.push({ id: `FA-${String(findings.length + 1).padStart(2, '0')}`, severity, area, page, title, detail });
  const mark = severity === 'P0' ? '⛔' : severity === 'P1' ? '🔴' : severity === 'P2' ? '🟡' : 'ℹ️';
  console.log(`${mark} [${severity}] ${area} · ${page} · ${title}`);
  if (detail) console.log(`     详情: ${String(detail).replace(/\s+/g, ' ').slice(0, 300)}`);
};
const ok = (msg) => console.log(`✓ ${msg}`);

const EXTERNAL = /TranscriptAPI|transcriptapi|SEARCH_UPSTREAM|尚未填写|无法连接到/i;
const isExternal = (msg) => EXTERNAL.test(String(msg || ''));

/* ---------------- A. HTTP 全扫 ---------------- */

async function httpSweep() {
  console.log('\n── A. HTTP 全扫 ──');
  const targets = [
    // 门户
    [SHELL, '/', 200, '门户首页'],
    [SHELL, '/shared/theme.js', 200, '共享主题令牌'],
    [SHELL, '/health', 200, '网关健康'],
    // course 入口与资产（挂载态）。React 化后 /css/style.css 与 /js/*.js 源码面
    // 移除（design U1：显式登记的 URL 面净移除），资产变为构建产物：
    //   /index.html（4806B 反应外壳）/ /js/<hash>.js|css / /icons / manifest / sw.js
    [SHELL, '/course/', 200, 'course SPA 入口'],
    [SHELL, '/course/index.html', 200, 'course index'],
    [SHELL, '/manifest.webmanifest', 200, 'PWA manifest'],
    [SHELL, '/sw.js', 200, 'Service Worker'],
    [SHELL, '/icons/icon-192.png', 200, 'PWA 图标 192'],
    [SHELL, '/data/courses.json', 200, '课程数据'],
    [SHELL, '/data/dialogues.json', 200, '对话数据'],
    [SHELL, '/data/vocab-bank.json', 200, '词汇库'],
    [SHELL, '/shared/difficulty.js', 200, '难度模块'],
    [SHELL, '/index.html', 200, 'SW 断网回退目标'],
    // course API
    [SHELL, '/course/api/courses', 200, 'API 课程列表'],
    [SHELL, '/course/api/courses/ja', 200, 'API 课程详情'],
    [SHELL, '/course/api/courses/ja/vocab', 200, 'API 课程词汇'],
    [SHELL, '/course/api/progress', 200, 'API 进度'],
    [SHELL, '/course/api/review/due', 200, 'API 到期复习'],
    [SHELL, '/course/api/speech/status', 200, 'API 语音状态'],
    [SHELL, '/course/api/speech/config', 200, 'API 语音配置'],
    [SHELL, '/course/api/progress/export', 200, 'API 进度导出'],
    [SHELL, '/course/api/export.jsonl', 200, 'API JSONL 导出'],
    // reader 路由（dev 代理态）
    [SHELL, '/reader/', 200, 'reader SPA 入口'],
    [SHELL, '/reader/login', 200, 'reader 登录页'],
    [SHELL, '/reader/lessons', 200, 'reader 课程列表'],
    [SHELL, '/reader/stats', 200, 'reader 统计'],
    [SHELL, '/reader/vocabulary', 200, 'reader 词汇'],
    [SHELL, '/reader/writing', 200, 'reader 写作'],
    [SHELL, '/reader/discovery', 200, 'reader 发现'],
    [SHELL, '/reader/settings', 200, 'reader 设置'],
    [SHELL, '/reader/account', 200, 'reader 账户'],
    [SHELL, '/reader/api/auth/setup-status', 200, 'reader API 初始化状态'],
    // 统一 API
    [SHELL, '/api/v1/meta', 200, 'v1 元信息'],
    [SHELL, '/api/v1/status', 200, 'v1 状态'],
    [SHELL, '/api/v1/dashboard', 200, 'v1 仪表盘'],
    [SHELL, '/api/v1/review/today?courseId=ja', 200, 'v1 今日复习'],
  ];

  let bad = 0;
  for (const [base, p, expect, label] of targets) {
    try {
      const res = await hfetch(`${base}${p}`, { signal: AbortSignal.timeout(15000) });
      const ct = res.headers.get('content-type') || '';
      if (res.status !== expect) {
        bad += 1;
        add(res.status >= 500 ? 'P1' : 'P2', 'HTTP', label, `期望 ${expect} 实得 ${res.status}`, `${base}${p}`);
      } else if (p.endsWith('.js') && !/javascript/.test(ct)) {
        bad += 1;
        add('P2', 'HTTP', label, 'JS 资产 MIME 异常', `content-type=${ct}`);
      } else if (p.endsWith('.css') && !/text\/css/.test(ct)) {
        bad += 1;
        add('P2', 'HTTP', label, 'CSS 资产 MIME 异常', `content-type=${ct}`);
      }
    } catch (err) {
      bad += 1;
      add('P1', 'HTTP', label, '请求失败', String(err.message || err));
    }
  }
  if (!bad) ok(`HTTP 全扫 ${targets.length} 项目标全部符合预期`);

  // 关键接线：门户与 course 入口的标题/引用
  const portalHtml = await (await fetch(`${SHELL}/`)).text();
  if (!portalHtml.includes('langRock')) add('P1', 'HTTP', '门户', '标题/品牌未包含 langRock', '门户 HTML 缺少品牌标识');
  if (!portalHtml.includes('/shared/theme.js')) add('P1', 'HTTP', '门户', '未加载共享主题令牌', '门户缺少 /shared/theme.js 引用');
  const courseHtml = await (await fetch(`${SHELL}/course/`)).text();
  // React 化后入口是 module script（构建产物 /js/<hash>.js），不再是 /js/app.js
  if (!/src="\/js\/[\w-]+\.js"/.test(courseHtml)) add('P1', 'HTTP', 'course 入口', '构建产物脚本引用缺失', courseHtml.slice(0, 200));
  if (!courseHtml.includes("scope: '/course/'")) add('P1', 'HTTP', 'course 入口', 'SW 作用域未限制在 /course/', '挂载态下 SW 会拦截门户与 reader');
  if (!courseHtml.includes("register('/sw.js'")) add('P1', 'HTTP', 'course 入口', 'SW 注册缺失', courseHtml.slice(0, 200));
  // L1 修正两处（react-migration-design.md §2）
  if (!courseHtml.includes("history.replaceState(null, '', '/course/' + location.search + location.hash)")) {
    add('P1', 'HTTP', 'course 入口', 'L1 修正 1 缺失（/course 无尾斜杠不规范化）', 'SW 挂载态从未受控');
  }
  if (!courseHtml.includes("reg.active.postMessage({ type: 'claim' })")) {
    add('P1', 'HTTP', 'course 入口', 'L1 修正 2 缺失（注册后不 claim）', '首屏整轮无 SW 护航');
  }
  // 外壳字节预算：course-url-check.mjs 的 ['/', 4806] 硬断言
  {
    const shellRes = await hfetch(`${SHELL}/course/`);
    const bytes = Buffer.byteLength(await shellRes.text(), 'utf8');
    if (bytes !== 4806) add('P1', 'HTTP', 'course 入口', `外壳 HTML ${bytes}B（预期 4806B）`, 'course-shell-plugin 垫字节漂移');
    else ok('course 外壳 HTML 恰好 4806B（守门常量一致）');
  }
  // 入口引用的构建产物必须真的可达（url-shape 允许清单的运行期验证）
  for (const m of courseHtml.matchAll(/(?:src|href)="(\/js\/[\w.-]+)"/g)) {
    const res = await hfetch(`${SHELL}${m[1]}`);
    if (res.status !== 200) add('P1', 'HTTP', 'course 资产', `构建产物不可达 ${m[1]}`, `status=${res.status}`);
  }
  ok('关键接线检查完成');
}

/* ---------------- B1. 门户 jsdom 实跑 ---------------- */

async function portalCheck() {
  console.log('\n── B1. 门户 jsdom 实跑（四视图 + 交互）──');
  const { JSDOM, VirtualConsole } = await import('jsdom');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(`jsdomError: ${e.message}`));
  vc.on('error', (...a) => errors.push(`console.error: ${a.join(' ')}`));

  // 剥掉外链（Google Fonts 等），避免 jsdom 子资源加载拖慢/挂起点检；本地资源保留。
  let html = await (await hfetch(`${SHELL}/`)).text();
  html = html.replace(/<link[^>]+href="https?:\/\/[^"]+"[^>]*>/g, '');

  const dom = new JSDOM(html, {
    url: `${SHELL}/`,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    resources: 'usable',
  });
  const { window } = dom;
  // 门户脚本用 window.fetch 打 /api/v1/*——注入指向活体网关的 fetch
  window.fetch = (url, init) => hfetch(new URL(url, SHELL).href, init);

  await new Promise((r) => setTimeout(r, 2500)); // 等 loadDashboard / applyTheme

  const doc = window.document;
  const cs = window.getComputedStyle(doc.documentElement);
  const themed = cs.getPropertyValue('--lr-color-primary').trim();
  if (themed) ok(`共享主题令牌已注入（--lr-color-primary=${themed}）`);
  else add('P1', '门户', '主题', '共享主题令牌未注入', 'applyTheme 未生效或 theme.js 未加载');

  // 四个视图切换
  for (const view of ['today', 'review', 'corpus', 'status']) {
    const btn = doc.querySelector(`nav button[data-view="${view}"]`);
    if (!btn) { add('P1', '门户', `视图 ${view}`, '导航按钮缺失', 'DOM 结构不完整'); continue; }
    btn.click();
    await new Promise((r) => setTimeout(r, 900)); // 等该视图的数据加载
    const section = doc.getElementById(`view-${view}`);
    if (!section?.classList.contains('on')) add('P1', '门户', `视图 ${view}`, '视图切换后未激活', 'class on 缺失');
    const text = (section?.textContent || '').replace(/\s+/g, ' ').trim();
    if (/❌|加载失败|不可达/.test(text)) add('P2', '门户', `视图 ${view}`, '视图内出现错误提示', text.slice(0, 160));
  }

  // 交互：刷新今日复习
  const rGo = doc.getElementById('r-go');
  rGo?.click();
  await new Promise((r) => setTimeout(r, 1200));
  const summary = doc.getElementById('r-summary')?.textContent || '';
  if (/共 \d+ 项/.test(summary)) ok(`今日复习视图交互正常（${summary.trim()}）`);
  else add('P2', '门户', '今日复习', '刷新交互无有效输出', `summary="${summary}"`);

  // 交互：YouTube 转课表单参数校验（空输入应无动作；非法视频应走 400/502 而非白屏）
  const vGo = doc.getElementById('v-go');
  vGo?.click();
  await new Promise((r) => setTimeout(r, 400));
  const vOut = doc.getElementById('v-out')?.textContent || '';
  if (!vOut.trim()) add('P2', '门户', 'YouTube 转课', '空输入点击无反馈', 'out 为空');

  if (errors.length) {
    for (const e of errors) add(/error/i.test(e) ? 'P1' : 'P2', '门户', '控制台', '门户运行期报错', e);
  } else ok('门户四视图 + 交互点检完成，无控制台错误');
  window.close();
}

/* ---------------- B2. course 视图点检（React 化后的边界） ---------------- */

async function courseViewCheck() {
  console.log('\n── B2. course 视图点检（React SPA：HTTP 级 + vitest 守门）──');
  // React 化后 course 与 reader 同为 ES module SPA：jsdom 不执行 module script，
  // 「逐个 import 视图函数渲染」的旧点检路径已不存在。交互/渲染级点检的降级路径
  // 如实记录在此；等价覆盖由 test-all 内的
  // apps/lingq/frontend/src/course/__tests__/views-smoke.test.tsx 提供
  // （vitest + jsdom + act，11 视图真实渲染、无 console.error、全题型走查）。
  envNotes.push('course React 化：视图渲染点检移交 vitest views-smoke（jsdom 不执行 module script）');

  // HTTP 级仍在实数：入口外壳 + 构建产物 + SW + manifest 的挂载态可达性。
  const checks = [
    [`${SHELL}/course/`, 'course 外壳'],
    [`${SHELL}/course/index.html`, 'SW 回退目标'],
    [`${SHELL}/sw.js`, 'Service Worker'],
    [`${SHELL}/manifest.webmanifest`, 'PWA manifest'],
  ];
  let bad = 0;
  for (const [url, label] of checks) {
    try {
      const res = await hfetch(url, { signal: AbortSignal.timeout(15000) });
      if (res.status !== 200) { bad += 1; add('P1', 'course 视图', label, `期望 200 实得 ${res.status}`, url); }
    } catch (err) {
      bad += 1; add('P1', 'course 视图', label, '请求失败', String(err.message || err));
    }
  }
  if (!bad) ok(`course 入口面 ${checks.length} 项目标全部可达（渲染级点检见 vitest views-smoke）`);
}

/* ---------------- B3. 挂载适配器单测 ---------------- */

async function mountAdapterCheck() {
  console.log('\n── B3. 挂载适配器单测（fetch/锚点前缀 + SW 作用域）──');
  const { JSDOM, VirtualConsole } = await import('jsdom');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(String(e.message || e)));

  const html = await (await hfetch(`${SHELL}/course/`)).text();
  const calls = [];
  const dom = new JSDOM(html, {
    url: `${SHELL}/course/#/`,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    // 先装记录桩，垫片脚本（内联）随后包装它——这样记录到的是垫片改写后的 URL。
    // （若在构造后覆盖 window.fetch，垫片会被旁路，测的就不是产品代码了。）
    beforeParse(window) {
      window.fetch = (url, init) => {
        calls.push(String(url));
        return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
      };
    },
  });
  const { window } = dom;

  // 垫片：fetch('/api/x') 与 fetch('/data/y') 应改写为 /course 前缀；其他不动
  window.fetch('/api/courses');
  window.fetch('/data/courses.json');
  window.fetch('/course/api/courses');
  window.fetch('https://example.com/x');
  const expect = ['/course/api/courses', '/course/data/courses.json', '/course/api/courses', 'https://example.com/x'];
  const pass = JSON.stringify(calls) === JSON.stringify(expect);
  if (pass) ok('fetch 前缀改写符合预期（/api、/data → /course/*，幂等，外链不动）');
  else add('P0', '挂载适配器', 'fetch 垫片', '前缀改写不符合预期', `实际 ${JSON.stringify(calls)}`);

  // 锚点改写：/api 与 /data 开头的导出链接点击后应带 /course 前缀
  const a = window.document.createElement('a');
  a.href = '/api/progress/export';
  window.document.body.append(a);
  a.click();
  if (a.getAttribute('href') === '/course/api/progress/export') ok('锚点前缀改写符合预期');
  else add('P1', '挂载适配器', '锚点垫片', '导出链接未加 /course 前缀', `href=${a.getAttribute('href')}`);

  // 根路径部署（独立模式）垫片不应改写
  const calls2 = [];
  const dom2 = new JSDOM(html, {
    url: `${STANDALONE}/`,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(window) {
      window.fetch = (url) => { calls2.push(String(url)); return Promise.resolve(new Response('{}')); };
    },
  });
  dom2.window.fetch('/api/courses');
  if (calls2[0] === '/api/courses') ok('独立部署（根路径）垫片不改写，向后兼容');
  else add('P1', '挂载适配器', 'fetch 垫片', '根路径下被错误改写', `实际 ${calls2[0]}`);

  if (errors.length) for (const e of errors) add('P1', '挂载适配器', '控制台', '适配器脚本报错', e.slice(0, 300));
  window.close();
  dom2.window.close();
}

/* ---------------- C. 用户流（隔离数据） ---------------- */

async function flowCheck() {
  console.log('\n── C. 用户流点检（进程内临时实例，隔离数据）──');
  // course 服务端已并入 reader 后端（apps/lingq/backend/src/course → dist/course/app.js）；
  // 隔离运行期目录到临时位置，不碰在线 var/course 数据。
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-audit-course-'));
  process.env.IMMERSO_DATA_DIR = tmpDir;
  const { createCourseApp } = await import(pathToFileURL(path.join(REPO, 'apps', 'lingq', 'backend', 'dist', 'course', 'app.js')).href);
  const server = createCourseApp().listen(3211);
  await once(server, 'listening');
  const base = 'http://127.0.0.1:3211';

  const post = (p, body) => hfetch(`${base}${p}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const get = (p) => hfetch(`${base}${p}`);

  try {
    const courses = await (await get('/api/courses')).json();
    const course = courses.courses[0];
    const lesson = course.units[0].lessons[0];

    // 流 1：课程完成（写成绩）→ 进度可见
    let res = await post('/api/progress/lesson', { lessonId: lesson.id, courseId: course.id, score: 80 });
    if (res.status !== 200) add('P1', '用户流', '课程完成', `progress/lesson 返回 ${res.status}`, await res.text());
    else ok('课程完成写入成功（score 80）');

    // 流 2：复习提交（Leitner grade）→ 进度可见
    const due = await (await get('/api/review/due')).json();
    const item = due.items?.[0];
    if (!item) add('P2', '用户流', '复习提交', '无到期复习词可提交', 'due 为空');
    else {
      res = await post('/api/progress/review', { item: { id: item.id }, correct: true });
      if (res.status !== 200) add('P1', '用户流', '复习提交', `progress/review 返回 ${res.status}`, await res.text());
      else ok('复习提交成功（ Leitner 进盒）');
    }

    // 流 3：生词簿新增 → 列表可见
    res = await post('/api/progress/phrase', { phrase: { text: '点检生词', courseId: course.id, translation: 'audit' } });
    if (res.status !== 200) add('P1', '用户流', '生词簿', `progress/phrase 返回 ${res.status}`, await res.text());
    else ok('生词簿新增成功');

    // 流 4：设置写入 → 读回一致
    res = await post('/api/progress/settings', { difficulty: 'hard', dailyGoal: 7 });
    if (res.status !== 200) add('P1', '用户流', '设置', `progress/settings 返回 ${res.status}`, await res.text());
    else {
      const after = await (await get('/api/progress')).json();
      const d = after.progress?.settings?.difficulty;
      if (d === 'hard') ok('设置写入读回一致（difficulty=hard）');
      else add('P1', '用户流', '设置', '设置读回不一致', `difficulty=${d}`);
    }

    // 流 5：非法输入护栏（lesson 不存在应 404 而非 500）
    res = await post('/api/progress/lesson', { lessonId: 'no-such-lesson', courseId: course.id, score: 10 });
    if (res.status === 500) add('P1', '用户流', '护栏', '不存在的 lesson 触发 500', await res.text());
    else ok(`非法 lesson 正确被拒（${res.status}）`);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

await httpSweep();
await portalCheck();
await courseViewCheck();
await mountAdapterCheck();
await flowCheck();

console.log('\n── 汇总 ──');
const counts = findings.reduce((acc, f) => ({ ...acc, [f.severity]: (acc[f.severity] || 0) + 1 }), {});
console.log(`发现 ${findings.length} 项：`, JSON.stringify(counts));
if (envNotes.length) console.log(`环境噪音（jsdom 未实现，非缺陷）${envNotes.length} 条：`, [...new Set(envNotes)].join(' | ').slice(0, 200));
for (const f of findings) console.log(`  ${f.id} [${f.severity}] ${f.area} · ${f.page} · ${f.title}`);
fs.writeFileSync(path.join(os.tmpdir(), 'frontend-audit-findings.json'), JSON.stringify(findings, null, 2));
console.log('明细已写入 /tmp/frontend-audit-findings.json');
process.exit(findings.some((f) => f.severity === 'P0' || f.severity === 'P1') ? 1 : 0);
