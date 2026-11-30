import assert from 'node:assert/strict';

// Measure the real input event through the DOM mutation, then two animation frames.
async function clickVisible(page, control, selector, previousState = null) {
  await control.evaluate((el, args) => {
    window.readerClick = null;
    el.addEventListener('click', event => {
      if (!event.isTrusted) throw new Error('Expected trusted input');
      const observer = new MutationObserver(() => {
        const node = document.querySelector(args.selector);
        if (!node?.getBoundingClientRect().height) return;
        if (args.previousState !== null && node.getAttribute('aria-checked') === args.previousState) return;
        observer.disconnect();
        const dom = performance.now() - event.timeStamp;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          window.readerClick = { dom, frames: performance.now() - event.timeStamp };
        }));
      });
      observer.observe(document.documentElement, { subtree:true, childList:true, attributes:true });
    }, { capture:true, once:true });
  }, { selector, previousState });
  await control.click();
  await page.waitForFunction(() => window.readerClick, undefined, { timeout:12000 });
  return page.evaluate(() => window.readerClick);
}

export async function measureReaderActions({ db, addLesson, addToken, owner, language, corpus, page, origin, group }) {
  const id = 'long-fixture';
  const tokens = [];
  let characters = 0;
  while (true) {
    const word = corpus[tokens.length % corpus.length];
    const nextLength = characters + (tokens.length ? 1 : 0) + word.length;
    if (nextLength > 5000) break;
    characters = nextLength;
    tokens.push(word);
  }
  assert.equal(characters, 4994);
  assert.equal(tokens.length, 974);
  db.transaction(() => {
    addLesson.run(id, owner, 'Lesetext ' + id, language, tokens.join(' '));
    tokens.forEach((word,index) => addToken.run(id, word, index, Math.floor(index / 12)));
  })();
  await page.addInitScript(() => {
    window.readerFrames = null;
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.reader-token[role=button]')?.getBoundingClientRect().height) return;
      observer.disconnect();
      const dom = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => { window.readerFrames = { dom, frames:performance.now() }; }));
    });
    observer.observe(document, { childList:true, subtree:true });
  });
  await group('long-reader', 1000, async () => {
    await page.goto(origin + '/reader/lessons/' + id, { waitUntil:'domcontentloaded' });
    await page.waitForFunction(() => window.readerFrames);
    const first = await page.evaluate(() => ({ ...window.readerFrames, nodes:document.querySelectorAll('.reader-token').length }));
    const card = await clickVisible(page, page.locator('.reader-token[role=button]').first(),
      '.reader-sheet-surface[role=complementary],.reader-sheet-surface[role=dialog]');
    return { firstDom:first.dom, firstFrames:first.frames, tokensOnPage:first.nodes, cardDom:card.dom, cardFrames:card.frames };
  });
  await page.locator('.reader-card-close').filter({ visible:true }).first().click();
  await page.getByRole('button', { name:'沉浸', exact:true }).click();
  const collapsed = page.getByRole('button', { name:'展开阅读辅助面板' });
  if (await collapsed.isVisible()) await collapsed.click();
  const aid = page.getByRole('switch', { name:'仿生加粗' });
  await group('reading-aids', 1000, async () =>
    clickVisible(page, aid, '[role=switch][aria-label="仿生加粗"]', await aid.getAttribute('aria-checked')));
}
