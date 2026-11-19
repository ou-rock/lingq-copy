// 高频词汇库（主题音频闪卡）测试：数据校验 + 视图渲染与交互。
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bank = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shared', 'vocab-bank.json'), 'utf8'));

let dom;

before(() => {
  dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div><div id="toast-host"></div></body></html>', {
    url: 'http://localhost:3210/#/vocab/ja',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  // 仅补全 Node 没有的全局，避免覆盖内置 Event/CustomEvent 等破坏 node:test 事件机制
  for (const k of ['HTMLElement', 'Node', 'FormData', 'Blob', 'FileReader', 'Audio', 'Event', 'CustomEvent']) {
    if (!(k in global)) global[k] = dom.window[k];
  }
});

test('词汇库数据：结构完整、无重复、领域标签有效', () => {
  assert.ok(bank.domains && Object.keys(bank.domains).length >= 5, '应有多个知识域');
  for (const [lang, pack] of Object.entries(bank.languages)) {
    assert.ok(['ja', 'de'].includes(lang));
    assert.ok(pack.words.length >= 80, `${lang} 词条过少: ${pack.words.length}`);
    assert.equal(pack.count, pack.words.length);
    const ids = new Set();
    const texts = new Set();
    for (const w of pack.words) {
      assert.ok(w.id && w.text && w.scene, `${lang} 词条缺少 id/text/scene`);
      assert.equal(w.lang, lang);
      assert.equal(w.cefr_level, 'A1');
      assert.ok(Object.keys(bank.domains).includes(w.domain), `未知领域: ${w.domain}`);
      assert.ok(!ids.has(w.id), `重复 id: ${w.id}`);
      assert.ok(!texts.has(w.text), `重复词条: ${w.text}`);
      ids.add(w.id);
      texts.add(w.text);
      if (lang === 'ja' && /[\u4e00-\u9fff]/.test(w.text)) {
        assert.ok(w.kana, `含汉字的日语词条应带振假名: ${w.text}`);
      }
      if (lang === 'de' && w.gender) {
        assert.ok(['m', 'f', 'n'].includes(w.gender), `gender 非法: ${w.text}`);
      }
    }
  }
  // 服务端可访问
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'shared', 'vocab-bank.json')));
});

test('词汇库视图：渲染闪卡、领域筛选与翻面', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/data/vocab-bank.json')) {
      return new Response(JSON.stringify(bank), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/api/progress/phrase') || u.includes('/api/progress/review')) {
      return json({ progress: { lessons: {}, phrases: [], review: {}, stats: { xp: 2 } } });
    }
    return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } });
  };

  const { renderVocabBank } = await import('../public/js/views/vocab.js');
  const root = await renderVocabBank('ja');
  await new Promise((r) => setTimeout(r, 30));

  assert.ok(root.textContent.includes('词汇库'));
  assert.ok(root.textContent.includes('86'), '应展示词条总数');
  assert.ok(root.querySelector('.flashcard'), '应渲染闪卡');
  assert.ok(root.textContent.includes('1 / 86'), '应展示闪卡进度');

  // 翻面显示词形与振假名
  const card = root.querySelector('.flashcard');
  assert.ok(!root.querySelector('.flashcard .word'), '未翻面时不应显示词形');
  card.click();
  assert.ok(root.querySelector('.flashcard.flipped'), '点击后应翻面');
  assert.ok(root.querySelector('.flashcard .word'), '翻面后应显示词形');
  assert.ok(root.querySelector('.flashcard .phonetic'), '翻面后应显示振假名');

  // 领域筛选
  const chips = [...root.querySelectorAll('.word-chips .word-chip')];
  assert.ok(chips.length > 0, '应列出词条');
  const natureChip = [...root.querySelectorAll('button')].find((b) => /自然 \d+/.test(b.textContent));
  assert.ok(natureChip, '应有「自然」领域筛选');
  natureChip.click();
  const natureCount = bank.languages.ja.words.filter((w) => w.domain === 'nature').length;
  assert.ok(root.textContent.includes(`1 / ${natureCount}`), '筛选后队列应只含该领域');

  // 下一个 / 上一个
  const nextBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('下一个'));
  nextBtn.click();
  assert.ok(root.textContent.includes(`2 / ${natureCount}`), '下一个应推进闪卡');

  // 加入复习队列
  const reviewBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('加入复习'));
  reviewBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(document.getElementById('toast-host').textContent.includes('已加入复习队列'));

  global.fetch = originalFetch;
});

test('词汇库视图：搜索按文本与振假名过滤', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/data/vocab-bank.json')) {
      return new Response(JSON.stringify(bank), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ progress: { lessons: {}, phrases: [], review: {}, stats: {} } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const { renderVocabBank } = await import('../public/js/views/vocab.js');
  const root = await renderVocabBank('ja');
  await new Promise((r) => setTimeout(r, 30));

  const input = root.querySelector('input[type="text"]');
  input.value = 'そら';
  input.dispatchEvent(new dom.window.Event('input'));
  await new Promise((r) => setTimeout(r, 20));
  const chips = [...root.querySelectorAll('.word-chips .word-chip')];
  assert.equal(chips.length, 1, '按振假名搜索应只命中一个词');
  assert.equal(chips[0].textContent, '空');

  input.value = 'zzz不存在';
  input.dispatchEvent(new dom.window.Event('input'));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(root.textContent.includes('没有匹配的词条'));
  global.fetch = originalFetch;
});
