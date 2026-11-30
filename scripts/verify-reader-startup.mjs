import assert from 'node:assert/strict';

// Functional checks use the same temporary API, session and production assets
// as the performance harness. Fault injection is confined to these contexts.
export async function verifyReaderStartup({ browser, authenticatedContext, origin, expected }) {
  const result = {};
  const list = origin + '/reader/lessons';
  async function check(authenticated, run) {
    const context = authenticated ? await authenticatedContext() : await browser.newContext();
    try { await run(await context.newPage()); } finally { await context.close(); }
  }
  await check(false, async page => {
    let summaries = 0;
    page.on('request', req => { if (req.url().includes('/lessons/summary')) summaries++; });
    await page.goto(list);
    await page.getByRole('heading', { name:'登录阅读沉浸' }).waitFor();
    assert.equal(summaries, 0);
    assert.equal(await page.locator('.lesson-card').count(), 0);
    result.signedOut = { path: new URL(page.url()).pathname, summaries };
  });
  await check(true, async page => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let authRequests = 0;
    let summaries = 0;
    page.on('request', req => { if (req.url().includes('/lessons/summary')) summaries++; });
    await page.route('**/reader/api/auth/me', async route => {
      authRequests++;
      await gate;
      await route.continue();
    });
    await page.goto(list, { waitUntil:'domcontentloaded' });
    await page.getByRole('status').filter({ hasText:'正在验证登录状态' }).waitFor();
    assert.equal(summaries, 0);
    release();
    const card = page.locator('.lesson-card').first();
    const title = card.getByRole('link', { name:expected.title });
    await title.waitFor();
    assert.equal(authRequests, 1);
    assert.equal(summaries, 1);
    const href = await title.getAttribute('href');
    assert.equal(href, '/reader/lessons/' + expected.id);
    const date = await card.locator('time').getAttribute('datetime');
    const badges = await card.locator('.lesson-card__badge').allTextContents();
    const progress = await card.locator('.lesson-card__ring').evaluate(el => el.style.getPropertyValue('--progress'));
    assert.equal(date, expected.importedAt);
    assert.deepEqual(badges, ['德语','手动输入','A2']);
    assert.equal(progress, expected.progress + '%');
    await title.click();
    await page.locator('.reader-token[role=button]').first().waitFor();
    await page.locator('.reader-topbar-back').click();
    await page.waitForFunction(id => document.activeElement?.id === 'lesson-link-' + id, expected.id);
    await page.keyboard.press('Enter');
    await page.locator('.reader-token[role=button]').first().waitFor();
    result.authenticatedCard = { authRequests, beforeAuthenticationSummaries:0, href, date, badges, progress, pointer:true, keyboard:true, returnFocus:true };
  });
  await check(true, async page => {
    let attempts = 0;
    await page.route('**/reader/api/auth/me', route => ++attempts === 1 ? route.abort('failed') : route.continue());
    await page.goto(list);
    await page.locator('.lesson-card__title').first().waitFor();
    assert.ok(attempts >= 2);
    result.authConnectionRetry = { attempts, cards:await page.locator('.lesson-card').count() };
  });
  await check(true, async page => {
    let cssWithoutNoto = false;
    await page.route('**/reader/assets/*.css', async route => {
      const response = await route.fetch();
      const css = await response.text();
      const fallbackCss = css.replace(/local\(["']?Noto Sans SC["']?\)/gi, 'local("Reader missing font fixture")');
      cssWithoutNoto ||= css !== fallbackCss;
      await route.fulfill({ response, body:fallbackCss });
    });
    await page.goto(list + '?language=german&source=manual&level=A2');
    const tab = page.getByRole('button', { name:'德语', exact:true });
    const card = page.locator('.lesson-card').first();
    await card.waitFor();
    assert.equal(await tab.getAttribute('aria-pressed'), 'true');
    assert.equal(await card.locator('.lesson-card__title').innerText(), expected.title);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const {root} = await cdp.send('DOM.getDocument');
    const {nodeId} = await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:'h1'});
    const {fonts} = await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
    assert.ok(cssWithoutNoto && fonts.length && fonts.every(font => font.familyName !== 'Noto Sans SC'));
    await cdp.detach();
    await page.locator('.app-sidebar').getByRole('link', { name:'设置', exact:true }).click();
    await page.getByLabel('黑夜模式', { exact:true }).click();
    await page.getByLabel('启用极简模式', { exact:true }).click();
    await page.locator('.app-sidebar').getByRole('link', { name:'课程', exact:true }).click();
    await card.waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.equal(await card.locator('.lesson-cover').count(), 0);
    assert.equal(await card.locator('.lesson-card__badge').first().textContent(), '德语');
    result.filteredFallback = { selected:'german', fonts:fonts.map(f => f.familyName), title:expected.title, dark:true, minimalist:true };
  });
  await check(true, async page => {
    await page.addInitScript(() => localStorage.setItem('reader.lessonSummary','0'));
    const gets = [];
    page.on('request', req => { if (req.url().includes('/api/lessons')) gets.push(new URL(req.url()).pathname); });
    await page.goto(list);
    await page.locator('.lesson-card__title').first().waitFor();
    assert.deepEqual(gets, ['/reader/api/lessons']);
    const cards = await page.locator('.lesson-card').count();
    assert.equal(cards, 1000);
    result.legacy = { gets, cards };
  });
  return result;
}
