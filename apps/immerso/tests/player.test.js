// 播放器引擎端到端走查：在 jsdom 中完整跑完课程的全部题型
// （intro / choice / dictation / cloze / speak / build / match → 结算）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const courses = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shared', 'courses.json'), 'utf8')).courses;
const allLessons = courses.flatMap((c) => c.units.flatMap((u) => u.lessons.map((l) => ({ course: c, unit: u, lesson: l }))));

let dom;
let realFetch;

before(async () => {
  dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div><div id="toast-host"></div></body></html>', {
    url: 'http://localhost:3210/#/lesson/ja/ja-u1-l1',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  // 仅补全 Node 没有的全局，避免覆盖内置 Event/CustomEvent 等破坏 node:test 事件机制
  for (const k of ['HTMLElement', 'Node', 'FormData', 'Blob', 'FileReader', 'Audio', 'Event', 'CustomEvent']) {
    if (!(k in global)) global[k] = dom.window[k];
  }
  // fetch 桩：课程数据走真实文件，写操作返回空进度
  realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/api/courses')) {
      const id = u.split('/').pop();
      const course = id && id !== 'courses' ? courses.find((c) => c.id === id) : null;
      return new Response(JSON.stringify(course ? { course } : { courses }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
});

after(() => { global.fetch = realFetch; });

// 通用走查器：按屏幕数据逐一正确作答，返回是否全部到达结算页。
async function walkLesson(root, lesson) {
  const action = () => root.querySelector('.action-btn');
  const enabledButton = (text) => [...root.querySelectorAll('button')].find((b) => b.textContent === text && !b.disabled);

  for (const screen of lesson.screens) {
    if (screen.type === 'intro') {
      action().click(); // 继续
    } else if (screen.type === 'choice') {
      const options = [...root.querySelectorAll('.option')];
      options[screen.answer].click();
      action().click(); // 检查
      action().click(); // 继续
    } else if (screen.type === 'dictation') {
      const input = root.querySelector('input[type="text"]');
      assert.ok(input, '听写页应有输入框');
      input.value = screen.text;
      enabledButton('检查').click();
      action().click(); // 继续
    } else if (screen.type === 'cloze') {
      const input = root.querySelector('input[type="text"]');
      assert.ok(input, '完形填空页应有输入框');
      input.value = screen.answer;
      enabledButton('检查').click();
      action().click(); // 继续
    } else if (screen.type === 'speak') {
      action().click(); // jsdom 无语音能力，直接继续
    } else if (screen.type === 'build') {
      for (const word of screen.words) {
        const tile = [...root.querySelectorAll('.tile-pool .tile')].find((t) => t.textContent === word);
        assert.ok(tile, `排序词块 ${word} 应存在`);
        tile.click();
      }
      action().click(); // 检查
      action().click(); // 继续
    } else if (screen.type === 'match') {
      for (const pair of screen.pairs) {
        const sceneCell = [...root.querySelectorAll('.match-col')][0].querySelectorAll('.match-cell');
        const textCell = [...root.querySelectorAll('.match-col')][1].querySelectorAll('.match-cell');
        const sc = [...sceneCell].find((c) => c.textContent === pair.scene && !c.classList.contains('done'));
        const tc = [...textCell].find((c) => c.textContent === pair.text && !c.classList.contains('done'));
        sc.click();
        tc.click();
      }
      action().click(); // 继续
    } else {
      throw new Error(`未知题型 ${screen.type}`);
    }
  }
  return true;
}

test('完整跑完日语第一课：intro → 四选一 → 听写 → 跟读 → 配对 → 结算', async () => {
  const { renderLesson } = await import('../public/js/views/lesson.js');
  const lesson = allLessons.find((l) => l.lesson.id === 'ja-u1-l1').lesson;
  const root = await renderLesson('ja', 'ja-u1-l1');

  assert.ok(root.classList.contains('player'), '应渲染全屏播放器');
  assert.ok(root.querySelector('.player-top .lesson-name').textContent.includes('挨拶'));
  assert.equal(root.querySelectorAll('.dots i').length, lesson.screens.length, '进度点应等于活动页数');
  assert.ok(root.querySelector('.speed-bar'), '应有倍速切换条');

  const action = () => root.querySelector('.action-btn');
  const screenTypeNow = () => {
    if (root.querySelector('.options')) return 'choice';
    if (root.querySelector('.match-board')) return 'match';
    if (root.querySelector('.sentence-slot')) return 'build';
    if (root.querySelector('.mic-btn')) return 'speak';
    if (root.querySelector('input[type="text"]')) return 'dictation';
    return 'intro';
  };

  // 前 4 屏是 intro
  for (let i = 0; i < 4; i++) {
    assert.equal(screenTypeNow(), 'intro', `第 ${i + 1} 屏应为看图听音`);
    assert.ok(root.querySelector('.phrase').textContent.length > 0);
    action().click(); // 继续
  }

  // 第 5-7 屏：四选一
  for (let i = 0; i < 3; i++) {
    assert.equal(screenTypeNow(), 'choice');
    const opts = [...root.querySelectorAll('.option')];
    opts[i === 0 ? 0 : 1].click();
    action().click();
    action().click();
  }

  // 第 8 屏：听写（答案默认隐藏，判分后揭示）
  assert.equal(screenTypeNow(), 'dictation');
  const hiddenPhrase = root.querySelector('.phrase.target-hidden');
  assert.ok(hiddenPhrase, '听写页应先隐藏答案');
  const input = root.querySelector('input[type="text"]');
  input.value = 'こんにちは';
  const check = [...root.querySelectorAll('button')].find((b) => b.textContent === '检查' && !b.disabled);
  check.click();
  assert.ok(!root.querySelector('.phrase.target-hidden'), '判分后应揭示答案');
  action().click(); // 继续

  // 第 9 屏：跟读（jsdom 无语音能力，应显示说明且可直接继续）
  assert.equal(screenTypeNow(), 'speak');
  assert.ok(root.querySelector('.mic-btn'));
  assert.ok(root.querySelector('.speech-note'));
  action().click();

  // 第 10 屏：配对（4 对）
  assert.equal(screenTypeNow(), 'match');
  const pairs = lesson.screens.at(-1).pairs;
  assert.equal(root.querySelectorAll('.match-cell').length, pairs.length * 2);
  for (const pair of pairs) {
    const sceneCell = [...root.querySelectorAll('.match-col')][0].querySelectorAll('.match-cell');
    const textCell = [...root.querySelectorAll('.match-col')][1].querySelectorAll('.match-cell');
    const sc = [...sceneCell].find((c) => c.textContent === pair.scene && !c.classList.contains('done'));
    const tc = [...textCell].find((c) => c.textContent === pair.text && !c.classList.contains('done'));
    sc.click();
    tc.click();
  }
  assert.equal(action().disabled, false, '配对完成后应允许继续');
  action().click();

  // 结算页（异步提交成绩后渲染）
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(root.querySelector('.summary'), '应进入结算页');
  assert.equal(root.querySelector('.score-num').textContent.trim(), '100 分');
  assert.equal(root.querySelector('.stars').textContent, '★★★');
  assert.ok(root.textContent.includes('课程完成'));
});

test('全部课程全部题型可走通：每课均能满分结算（含听写与完形填空）', async () => {
  const { renderLesson } = await import('../public/js/views/lesson.js');
  for (const { course, lesson } of allLessons) {
    const root = await renderLesson(course.id, lesson.id);
    assert.ok(root.classList.contains('player'), `${lesson.id} 应渲染播放器`);
    assert.equal(root.querySelectorAll('.dots i').length, lesson.screens.length, `${lesson.id} 进度点数量`);
    walkLesson(root, lesson);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('.summary'), `${lesson.id} 应进入结算页`);
    assert.equal(root.querySelector('.score-num').textContent.trim(), '100 分', `${lesson.id} 应满分`);
    // 清理上一课的 DOM（播放器是 fixed 全屏，多课并存不影响断言）
  }
});

test('听写判分：接受等价假名写法，拒绝错误输入', async () => {
  const { renderLesson } = await import('../public/js/views/lesson.js');
  const { sameText } = await import('../public/js/speech.js');
  assert.equal(sameText('こんにちは', 'こんにちは'), true);
  assert.equal(sameText(' こんにちは。 ', 'こんにちは'), true, '应忽略标点与空白');
  assert.equal(sameText('ほんがあります', '本があります', 'ほんがあります'), true, '假名读音应被接受');
  assert.equal(sameText('さようなら', 'こんにちは'), false);
  assert.equal(sameText('ich heiße ana', 'Ich heiße Ana'), true, '德语应忽略大小写');
  assert.equal(sameText('', 'Hallo'), false);

  // 端到端：错误输入应判错并显示正确答案
  const lesson = allLessons.find((l) => l.lesson.id === 'ja-u1-l1').lesson;
  const root = await renderLesson('ja', 'ja-u1-l1');
  const action = () => root.querySelector('.action-btn');
  for (let i = 0; i < 7; i++) { // 4 intro + 3 choice（答对）
    const screen = lesson.screens[i];
    if (screen.type === 'intro') action().click();
    else {
      [...root.querySelectorAll('.option')][screen.answer].click();
      action().click();
      action().click();
    }
  }
  const input = root.querySelector('input[type="text"]');
  input.value = 'さようなら';
  [...root.querySelectorAll('button')].find((b) => b.textContent === '检查' && !b.disabled).click();
  const notes = [...root.querySelectorAll('.speech-note')].map((n) => n.textContent).join(' ');
  assert.ok(notes.includes('さようなら') && notes.includes('こんにちは'), '判错时应展示用户输入与正确答案');
});
