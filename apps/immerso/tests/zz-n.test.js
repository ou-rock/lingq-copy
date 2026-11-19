// 前端组件与语音评分测试（jsdom 模拟浏览器环境）。
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

let dom;

before(async () => {
  dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div><div id="toast-host"></div></body></html>', {
    url: 'http://localhost:3210/#/',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  if (!('HTMLElement' in global)) global.HTMLElement = dom.window.HTMLElement;
  if (!('Node' in global)) global.Node = dom.window.Node;
  if (!('FormData' in global)) global.FormData = dom.window.FormData;
  if (!('Blob' in global)) global.Blob = dom.window.Blob;
  if (!('FileReader' in global)) global.FileReader = dom.window.FileReader;
  if (!('Audio' in global)) global.Audio = dom.window.Audio;
  if (!('Event' in global)) global.Event = dom.window.Event;
  if (!('CustomEvent' in global)) global.CustomEvent = dom.window.CustomEvent;
  if (!('MutationObserver' in global)) global.MutationObserver = dom.window.MutationObserver;
});
test('el() 创建带属性的事件节点', async () => {
  const { el } = await import('../public/js/components.js');
  let clicked = 0;
  const btn = el('button', { class: 'x', onclick: () => { clicked += 1; } }, '点我');
  assert.equal(btn.className, 'x');
  assert.equal(btn.textContent, '点我');
  btn.click();
  assert.equal(clicked, 1);
});
