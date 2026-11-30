import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

// Run against a built Reader and the real HTTP routes. All model requests must
// reach this process's local OpenAI-compatible fixture, including dictionaries.
const { values } = parseArgs({ options: {
  frontend: { type: 'string' }, samples: { type: 'string', default: '30' },
  delay: { type: 'string', default: '160' }, report: { type: 'string' },
  variant: { type: 'string', default: 'optimized' },
} });
const samples = Number(values.samples);
const delayMs = Number(values.delay);
assert(Number.isInteger(samples) && samples >= 1 && samples <= 1000);
assert(Number.isInteger(delayMs) && delayMs > 0 && delayMs <= 2000);
const optimized = values.variant === 'optimized';
assert(optimized || values.variant === 'baseline');
const root = fileURLToPath(new URL('../apps/lingq/', import.meta.url));
const require = createRequire(path.join(root, 'backend/dist/server.js'));
const frontend = path.resolve(values.frontend || path.join(root, 'frontend/dist'));
const express = require('express');
const report = { variant: values.variant, delayMs, samples, warmups: 1, node: process.version,
  frontendIndexSha256: createHash('sha256').update(readFileSync(path.join(frontend, 'index.html'))).digest('hex'),
  rows: [], failures: [] };
const providerCounts = { translate: 0, immersion: 0, dictionary: 0 };
const appCounts = { ...providerCounts };
const blocked = [];
const provider = express();
const servers = [];
let browser, closeDatabase, forcedTranslation;
let active = 0;
const native = word => '词义 ' + word;
const gloss = word => 'Ein Baum ' + word.replace(/^[A-Za-z]+/, '');
const translation = text => '译文 ' + text;

function parsePrompt(prompt) {
  for (const [tag, kind, makeAnswer] of [
    ['sentence', 'translate', translation], ['word', 'immersion', gloss], ['term', 'dictionary', native],
  ]) {
    const match = prompt.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>'));
    if (match) return { kind, answer: makeAnswer(match[1]) };
  }
  throw new Error('Unexpected fixture prompt');
}

provider.post('/v1/chat/completions', express.json(), async (req, res) => {
  const { kind, answer } = parsePrompt(req.body.messages.at(-1).content);
  providerCounts[kind]++;
  const injected = kind === 'translate' ? forcedTranslation : null;
  if (injected) forcedTranslation = null;
  if (injected?.gate) await injected.gate;
  await delay(delayMs);
  if (injected?.fail) return res.sendStatus(503);
  res.json({ model: 'fixture', choices: [{ message: { content: answer }, finish_reason: 'stop' }] });
});

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

function snapshot() {
  return { app: { ...appCounts }, provider: { ...providerCounts } };
}
function delta(before) {
  const after = snapshot();
  for (const layer of Object.keys(after)) {
    for (const kind of Object.keys(after[layer])) after[layer][kind] -= before[layer][kind];
  }
  return after;
}

// Use the trusted input timestamp. Find the actual result text (never a spinner)
// at a visible DOM position; two animation frames approximate display.
async function measureClick(button, expected, page) {
  await button.evaluate((node, expected) => {
    node.addEventListener('click', event => {
      if (!event.isTrusted) throw new Error('Expected a browser input event');
      window.measuredClick = new Promise((resolve, reject) => {
        const observer = new MutationObserver(check);
        const timeout = setTimeout(() => { observer.disconnect(); reject(new Error('Missing visible result: ' + expected)); }, 5000);
        function check() {
          const node = [...document.querySelectorAll('.reader-sentence-view div, .reader-card-area span')]
            .find(el => el.textContent === expected && el.getBoundingClientRect().height > 0);
          if (!node) return;
          clearTimeout(timeout);
          observer.disconnect();
          const domMs = performance.now() - event.timeStamp;
          requestAnimationFrame(() => requestAnimationFrame(() => resolve({ domMs, visibleMs: performance.now() - event.timeStamp })));
        }
        observer.observe(document.body, { childList: true, characterData: true, subtree: true });
      });
    }, { capture: true, once: true });
  }, expected);
  const before = snapshot();
  await button.click();
  const timing = await page.evaluate(() => window.measuredClick);
  // Count both parallel branches of opening a card, even when one was hidden.
  while (active) await delay(2);
  return { ...timing, ...delta(before) };
}

function verifyCounts(row, expected) {
  for (const layer of ['app', 'provider']) {
    assert.deepEqual(row[layer], { translate: 0, immersion: 0, dictionary: 0, ...expected });
  }
}

try {
  const providerOrigin = await listen(provider);
  Object.assign(process.env, {
    LINGQ_DATA_DIR: path.join(tmpdir(), 'unused-reader-ai-fixture'),
    STEPFUN_CONFIG_PATH: path.join(tmpdir(), 'unused-reader-ai-fixture', 'settings.json'),
    DEEPSEEK_API_KEY: '', ARK_API_KEY: '', STEPFUN_API_KEY: 'local-fixture',
    STEPFUN_BASE_URL: providerOrigin, OBS_ENABLED: 'false', LOG_LEVEL: 'error',
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    if (new URL(url instanceof Request ? url.url : url).origin !== providerOrigin) {
      blocked.push('server');
      throw new Error('Non-fixture fetch');
    }
    return realFetch(url, options);
  };
  const database = require('./db/database.js');
  closeDatabase = database.closeDatabase;
  const db = database.getDatabase(':memory:');
  const { createSession } = require('./services/auth-service.js');
  const web = express();
  const api = require('./server.js').default;
  web.use('/reader/api', (req, res, next) => {
    const kind = req.path.startsWith('/translate/') ? 'translate' : req.path.startsWith('/dictionary/') ? 'dictionary'
      : req.path.endsWith('/definition') ? 'immersion' : null;
    if (kind) {
      appCounts[kind]++;
      active++;
      res.once('close', () => active--);
    }
    next();
  });
  web.use('/reader', (req, res, next) => req.path.startsWith('/api/') ? api(req, res, next) : next());
  web.use('/reader', express.static(frontend));
  web.get('/reader/*', (_req, res) => res.sendFile(path.join(frontend, 'index.html')));
  const origin = await listen(web);
  let playwright;
  try { playwright = require('playwright-core'); } catch {
    playwright = require(process.env.PLAYWRIGHT_CORE || path.join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'));
  }
  browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) });
  report.browser = browser.version();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blocked.push('browser');
    return route.abort();
  });
  await context.addInitScript(() => localStorage.setItem('auto-speak-on-click', 'false'));
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  const button = name => page.getByRole('button', { name, exact: true });
  const token = word => page.locator('.reader-token').filter({ hasText: new RegExp('^' + word + '$') }).first();
  const makeFixture = db.transaction((id, immersion) => {
    const words = ['Wald', 'Bach', 'Stadt'].map(prefix => prefix + id);
    db.prepare("INSERT INTO users(id,username,password_hash) VALUES(?,?,'unused')").run(id, id);
    db.prepare("INSERT INTO settings(user_id,key,value) VALUES(?,'immersion_enabled_german',?)").run(id, String(immersion));
    db.prepare("INSERT INTO lessons(id,user_id,title,language,content,imported_at) VALUES(?,?,?,'german',?,datetime('now'))")
      .run(id, id, id, words.join(' '));
    words.forEach((word, i) => {
      db.prepare('INSERT INTO lesson_tokens(lesson_id,text,position,sentence_index) VALUES(?,?,?,?)').run(id, word, i, i);
      db.prepare("INSERT INTO words(user_id,text,language,level) VALUES(?,?,'german',4)").run(id, word);
      if (i === 1) db.prepare("INSERT INTO word_definitions(user_id,word_text,language,definition) VALUES(?,?,'german',?)")
        .run(id, word, '已存 ' + word);
    });
    return { session: createSession(id), words };
  });
  async function openFixture(id, immersion) {
    const { session, words } = makeFixture(id, immersion);
    await context.addCookies([{ name: 'langrock_session', value: session, url: origin, httpOnly: true }]);
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/settings/immersion/german')),
      page.goto(origin + '/reader/lessons/' + id),
    ]);
    await token(words[0]).waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return words;
  }
  async function move(name, word) {
    await button(name).click();
    await token(word).waitFor();
  }
  for (let i = 0; i <= samples; i++) {
    try {
      const [a, b] = await openFixture(String(2 * i + 10), true);
      await button('句子').click();
      const first = await measureClick(button('🌐 翻译'), translation(a), page);
      await move('下一句', b);
      await move('上一句', a);
      const revisit = await measureClick(button('🌐 翻译'), translation(a), page);
      await button('文章').click();
      const collapsed = await measureClick(token(a), gloss(a), page);
      assert.equal(await page.getByText(native(a), { exact: true }).count(), 0);
      const openedCard = await measureClick(token(b), gloss(b), page);
      const expanded = await measureClick(button('查看母语释义'), native(b), page);
      assert(await page.getByText('已存 ' + b, { exact: true }).isVisible());
      const [c] = await openFixture(String(2 * i + 11), false);
      const ordinary = await measureClick(token(c), native(c), page);
      verifyCounts(first, { translate: 1 });
      verifyCounts(revisit, { translate: optimized ? 0 : 1 });
      verifyCounts(collapsed, { immersion: 1, dictionary: optimized ? 0 : 1 });
      verifyCounts(openedCard, { immersion: 1, dictionary: optimized ? 0 : 1 });
      verifyCounts(expanded, { dictionary: optimized ? 1 : 0 });
      verifyCounts(ordinary, { dictionary: 1 });
      if (i > 0) report.rows.push({ first, revisit, collapsed, openedCard, expanded, ordinary });
    } catch (error) {
      report.failures.push({ sample: i, message: String(error) });
      throw error;
    }
  }
  if (optimized) {
    const [a, b, c] = await openFixture('88888', true);
    await button('句子').click();
    let release;
    const before = snapshot();
    forcedTranslation = { gate: new Promise(resolve => { release = resolve; }) };
    await button('🌐 翻译').click();
    await move('下一句', b);
    await measureClickWithoutDrain(b);
    await move('上一句', a);
    await button('🌐 翻译').click();
    release();
    await page.getByText(translation(a), { exact: true }).waitFor();
    verifyCounts(delta(before), { translate: 2 });
    await move('下一句', b);
    await move('下一句', c);
    forcedTranslation = { fail: true };
    await button('🌐 翻译').click();
    await page.getByText('(翻译失败)', { exact: true }).waitFor();
    await measureClickWithoutDrain(c);
    await button('文章').click();
    await token(a).click();
    await button('查看母语释义').click(); // Previously unavailable without a saved definition.
    await page.getByText(native(a), { exact: true }).waitFor();
    const previouslyOpened = snapshot();
    await button('隐藏母语释义').click();
    await button('查看母语释义').click();
    await page.getByText(native(a), { exact: true }).waitFor();
    verifyCounts(delta(previouslyOpened), {});
    report.checks = { concurrentSentenceSwitchAndReturn: true, retryAfterFailure: true,
      noSavedNativeDefinition: true, reopenWithoutRequest: true };
    async function measureClickWithoutDrain(word) {
      await button('🌐 翻译').click();
      await page.getByText(translation(word), { exact: true }).waitFor();
    }
  }
  assert.equal(blocked.length, 0);
  report.summary = {};
  for (const group of Object.keys(report.rows[0])) {
    const rows = report.rows.map(row => row[group]);
    const timings = {};
    for (const metric of ['domMs', 'visibleMs']) {
      const sorted = rows.map(row => row[metric]).sort((a, b) => a - b);
      timings[metric] = { p50: sorted[Math.ceil(samples * .5) - 1], p95: sorted[Math.ceil(samples * .95) - 1] };
    }
    report.summary[group] = { ...timings, callsPerSample: { app: rows[0].app, provider: rows[0].provider } };
  }
  console.log(JSON.stringify(report.summary));
} catch (error) {
  if (report.failures.length === 0) report.failures.push({ message: String(error) });
  throw error;
} finally {
  report.blockedExternal = blocked.length;
  if (values.report) writeFileSync(values.report, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  await browser?.close();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  closeDatabase?.();
}
