// Run after building the Reader backend and frontend: node scripts/test-mobile-gateway-ai.mjs
// Requires playwright-core and a Chromium browser. WEBKIT_BIN can select a Playwright WebKit build.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(new URL('../apps/lingq/backend/dist/server.js', import.meta.url));
const express = createRequire(new URL('../shell/package.json', import.meta.url))('express');
const directory = await mkdtemp(path.join(tmpdir(), 'langrock-mobile-gateway-'));
const apiKey = randomUUID();
const model = 'mobile-test-model';
const password = randomUUID();
const servers = [];
const browsers = [];
const forbidden = [];
const upstreamCalls = [];
const realFetch = globalThis.fetch;
let closeDatabase;

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

function playwrightCore() {
  if (process.env.PLAYWRIGHT_CORE) return require(process.env.PLAYWRIGHT_CORE);
  try { return require('playwright-core'); } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    return require(path.join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'));
  }
}

async function browserRequest(page, url, body) {
  return page.evaluate(async ({ url, body }) => {
    const response = await fetch(url, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {});
    return { status: response.status, body: await response.json() };
  }, { url, body });
}

try {
  let failModel = false;
  const fixture = express();
  fixture.post('/v1/chat/completions', express.json(), (req, res) => {
    const sentence = /<sentence>([^<]+)<\/sentence>/.exec(req.body.messages.at(-1).content)?.[1];
    upstreamCalls.push({ sentence, model: req.body.model, authenticated: req.headers.authorization === 'Bearer ' + apiKey });
    if (failModel) return res.status(503).json({ error: { message: 'Fixture unavailable' } });
    res.json({ model, choices: [{ message: { role: 'assistant', content: '译文 ' + sentence }, finish_reason: 'stop' }] });
  });
  const modelOrigin = await listen(fixture);
  Object.assign(process.env, {
    LANGROCK_DEV: '0', LANGROCK_CHAT_MODE: 'local', LANGROCK_LOCAL_CHAT_BASE_URL: modelOrigin + '/v1',
    LANGROCK_LOCAL_CHAT_MODEL: model, LANGROCK_LOCAL_CHAT_API_KEY: apiKey,
    LINGQ_DATA_DIR: directory, IMMERSO_DATA_DIR: directory, PROGRESS_STORE_PATH: path.join(directory, 'progress.json'),
    AI_CONFIG_PATH: path.join(directory, 'ai.json'),
    STEPFUN_CONFIG_PATH: path.join(directory, 'stepfun.json'), SESSION_COOKIE_SECURE: 'false',
    DEEPSEEK_API_KEY: 'fixture-cloud', ARK_API_KEY: 'fixture-cloud', STEPFUN_API_KEY: '',
    OBS_ENABLED: 'false', LOG_LEVEL: 'fail',
  });
  const database = require('./db/database.js');
  closeDatabase = database.closeDatabase;
  const db = database.getDatabase(':memory:');
  const { createUser } = require('./services/auth-service.js');
  const accounts = ['android', 'iphone'].map(name => {
    const user = createUser('mobile-' + name, password, 'member');
    const lesson = randomUUID();
    const word = name === 'android' ? 'Wald' : 'Bach';
    db.prepare("INSERT INTO lessons(id,user_id,title,language,content,imported_at) VALUES(?,?,?,'german',?,datetime('now'))")
      .run(lesson, user.id, word, word);
    db.prepare('INSERT INTO lesson_tokens(lesson_id,text,position,sentence_index) VALUES(?,?,0,0)').run(lesson, word);
    return { user, lesson, word };
  });
  const allowed = new Set([modelOrigin]);
  globalThis.fetch = (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (allowed.has(url.origin)) return realFetch(input, options);
    forbidden.push('server: ' + url.origin);
    throw new Error('Outbound test request blocked');
  };
  const { createApp, setShellBase } = await import('../shell/server.mjs');
  const gateway = await listen(createApp());
  setShellBase(gateway);
  allowed.add(gateway);

  const pw = playwrightCore();
  const chrome = process.env.CHROME_BIN || [
    pw.chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(existsSync);
  const chromium = await pw.chromium.launch({ headless: true, executablePath: chrome });
  browsers.push(chromium);
  const webkitBin = process.env.WEBKIT_BIN || pw.webkit.executablePath();
  const hasWebKit = Boolean(process.env.WEBKIT_BIN) || existsSync(webkitBin);
  const iphoneBrowser = hasWebKit ? await pw.webkit.launch({ headless: true, executablePath: webkitBin }) : chromium;
  if (iphoneBrowser !== chromium) browsers.push(iphoneBrowser);
  for (const [i, device, browser, engine] of [
    [0, 'Pixel 7', chromium, 'Chromium'],
    [1, 'iPhone 13', iphoneBrowser, hasWebKit ? 'WebKit' : 'Chromium (WebKit unavailable)'],
  ]) {
    const { user, lesson, word } = accounts[i];
    const context = await browser.newContext({ ...pw.devices[device], serviceWorkers: 'block' });
    try {
      await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === gateway) return route.continue();
        forbidden.push('browser: ' + new URL(route.request().url()).origin);
        return route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(gateway);
      await page.getByRole('link', { name: '互动课程', exact: true }).first().click();
      const manifestLink = await page.locator('link[rel="manifest"]').getAttribute('href');
      const { body: manifest } = await browserRequest(page, manifestLink);
      assert.equal(manifest.start_url, '/course/');
      assert.equal(manifest.scope, '/course/');
      assert.equal(manifest.id, '/');
      assert(manifest.shortcuts.some(s => s.url === '/course/#/review'));
      assert(manifest.shortcuts.every(s => new URL(s.url, gateway).href.startsWith(gateway + '/course/')));
      await page.goto(new URL(manifest.shortcuts.find(s => s.url.endsWith('#/review')).url, gateway).href);
      await page.getByRole('heading', { name: '今日复习', exact: true }).waitFor();

      const translationUrl = '/reader/api/translate/german?text=' + word;
      assert.equal((await browserRequest(page, translationUrl)).status, 401);
      const login = await browserRequest(page, '/reader/api/auth/login', { username: user.username, password });
      assert.equal(login.status, 200);
      assert.equal(login.body.user.id, user.id);
      assert((await context.cookies()).some(cookie => cookie.name === 'langrock_session' && cookie.httpOnly && cookie.path === '/'));
      assert.equal((await browserRequest(page, '/reader/api/lessons/' + accounts[1 - i].lesson)).status, 404);
      const config = await browserRequest(page, '/reader/api/settings/ai');
      assert.equal(config.status, 200);
      assert(!JSON.stringify(config.body).includes(apiKey));
      assert(!JSON.stringify(config.body).includes(modelOrigin));

      await page.goto(gateway + '/reader/lessons/' + lesson);
      await page.getByRole('button', { name: '句子', exact: true }).click();
      const response = page.waitForResponse(gateway + translationUrl);
      await page.getByRole('button', { name: '🌐 翻译', exact: true }).click();
      assert.deepEqual(await (await response).json(), { translation: '译文 ' + word });
      await page.getByText('译文 ' + word, { exact: true }).waitFor({ state: 'visible' });
      failModel = true;
      const failure = await browserRequest(page, translationUrl + 'X');
      failModel = false;
      assert.equal(failure.status, 500);
      assert.deepEqual(failure.body, { error: '翻译暂时不可用，请重试' });
      assert.deepEqual(forbidden, []);
      console.log(device + ' / ' + engine + ' emulation: login, isolation, PWA launch metadata, visible translation and upstream failure passed.');
    } finally { await context.close(); }
  }
  assert.deepEqual(upstreamCalls.map(call => call.sentence), ['Wald', 'WaldX', 'Bach', 'BachX']);
  assert(upstreamCalls.every(call => call.authenticated && call.model === model));
} finally {
  for (const browser of browsers) await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  closeDatabase?.();
  globalThis.fetch = realFetch;
  await rm(directory, { recursive: true, force: true });
}
