// 课程完整性测试：固化「沉浸式 + 严格递进」教学原则。
// 规则：任何活动页（选择/跟读/排序/配对/听写/完形填空/故事）只能使用先前课程中已引入的词汇或句子；
//       新词汇必须先进 intro（看图听音）页，再被使用。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCourses } from '../server/data/store.js';

const SCREEN_TYPES = new Set(['intro', 'choice', 'speak', 'build', 'match', 'dictation', 'cloze']);
const PUNCT = /[!?。、！？「」『』（）()\[\].,;:'"¿¡]/g;

const norm = (s) => String(s || '').replace(PUNCT, '').replace(/\s+/g, ' ').trim();
const words = (s) => norm(s).split(' ').filter(Boolean);

function checkCourse(course) {
  const knownPhrases = new Set();
  const knownWords = new Set();
  const lessons = (course.units || []).flatMap((u) => u.lessons || []);

  for (const [li, lesson] of lessons.entries()) {
    assert.ok((lesson.screens || []).length >= 5, `${lesson.id} 活动页过少`);
    let introsInLesson = 0;

    for (const [si, screen] of (lesson.screens || []).entries()) {
      const at = `${lesson.id}#${si}`;
      assert.ok(SCREEN_TYPES.has(screen.type), `${at} 未知题型 ${screen.type}`);

      if (screen.type === 'intro') {
        introsInLesson += 1;
        assert.ok(screen.text && screen.scene, `${at} intro 缺少文本或场景`);
        assert.ok(!knownPhrases.has(norm(screen.text)), `${at} 重复教授 "${screen.text}"`);
        knownPhrases.add(norm(screen.text));
        for (const w of words(screen.text)) knownWords.add(w);
        continue;
      }

      // 其余题型只允许使用已引入内容
      if (screen.type === 'choice') {
        assert.ok(Array.isArray(screen.options) && screen.options.length >= 2, `${at} 选项不足`);
        assert.ok(Number.isInteger(screen.answer) && screen.answer >= 0 && screen.answer < screen.options.length, `${at} answer 非法`);
        assert.ok(screen.prompt?.text, `${at} 缺少提示文本`);
        const p = norm(screen.prompt.text);
        assert.ok(knownPhrases.has(p), `${at} 四选一使用了未教授的词汇/句子: "${screen.prompt.text}"`);
        for (const opt of screen.options) assert.ok(opt.scene, `${at} 选项缺少场景`);
      }

      if (screen.type === 'speak') {
        const p = norm(screen.text);
        assert.ok(knownPhrases.has(p), `${at} 跟读了未教授的内容: "${screen.text}"`);
      }

      if (screen.type === 'build') {
        assert.ok(Array.isArray(screen.words) && screen.words.length >= 2, `${at} 排序词块不足`);
        const answer = norm(screen.answer);
        const phraseKnown = knownPhrases.has(answer);
        const wordsKnown = words(screen.answer).every((w) => knownWords.has(w));
        assert.ok(
          phraseKnown || wordsKnown,
          `${at} 排序题使用了未教授的词组合: "${screen.answer}"`,
        );
        for (const w of screen.words) assert.ok(knownWords.has(w) || phraseKnown, `${at} 词块 "${w}" 未教授`);
      }

      if (screen.type === 'match') {
        assert.ok(Array.isArray(screen.pairs) && screen.pairs.length >= 3, `${at} 配对数量不足`);
        for (const pair of screen.pairs) {
          assert.ok(pair.scene && pair.text, `${at} 配对缺少场景或文本`);
          assert.ok(knownWords.has(words(pair.text)[0]), `${at} 配对使用了未教授的词: "${pair.text}"`);
        }
      }

      if (screen.type === 'dictation') {
        assert.ok(screen.text && screen.scene, `${at} 听写缺少文本或场景`);
        const p = norm(screen.text);
        const ok = knownPhrases.has(p) || words(screen.text).every((w) => knownWords.has(w));
        assert.ok(ok, `${at} 听写了未教授的内容: "${screen.text}"`);
        // 振假名：含汉字的日语听写应带读音（kana 或 furigana），便于判分时接受假名写法
        if (/[\u4e00-\u9fff]/.test(screen.text)) {
          assert.ok(screen.kana || screen.furigana, `${at} 含汉字的听写应提供读音`);
        }
      }

      if (screen.type === 'cloze') {
        assert.ok(screen.text && screen.scene && screen.answer, `${at} 完形填空缺少文本/场景/答案`);
        assert.ok(screen.text.includes(screen.answer), `${at} 挖空词必须出现在句子中`);
        const answer = norm(screen.answer);
        assert.ok(
          knownPhrases.has(answer) || knownWords.has(answer),
          `${at} 挖空词未教授: "${screen.answer}"`,
        );
        const p = norm(screen.text);
        const ok = knownPhrases.has(p) || words(screen.text).every((w) => knownWords.has(w));
        assert.ok(ok, `${at} 完形填空使用了未教授的内容: "${screen.text}"`);
      }
    }

    assert.ok(introsInLesson >= 1, `${lesson.id} 没有新词引入页`);
    if (li > 0) assert.ok(knownPhrases.size > 0, '课程顺序异常');
  }

  // 故事：只允许复用已教授短语，或全部由已教授单词组成
  for (const story of course.stories || []) {
    for (const sentence of story.sentences || []) {
      const p = norm(sentence.text);
      const ok = knownPhrases.has(p) || words(sentence.text).every((w) => knownWords.has(w));
      assert.ok(ok, `故事《${story.title}》使用了未教授的内容: "${sentence.text}"`);
      assert.ok(sentence.scene, `故事《${story.title}》句子缺少场景`);
    }
  }
}

test('课程结构完整', () => {
  const { courses } = loadCourses();
  assert.equal(courses.length, 2);
  const ids = courses.map((c) => c.id);
  assert.deepEqual(ids.sort(), ['de', 'ja']);
  for (const course of courses) {
    assert.ok(course.name && course.speechLang && course.flag, `${course.id} 元数据不完整`);
    assert.ok(['ja-JP', 'de-DE'].includes(course.speechLang), `${course.id} 语音语言异常`);
    assert.ok((course.units || []).length >= 1, `${course.id} 没有单元`);
    assert.ok((course.stories || []).length >= 1, `${course.id} 没有故事`);
    for (const unit of course.units || []) {
      for (const lesson of unit.lessons || []) {
        assert.equal(new Set(lesson.screens.map((s) => s.type)).size >= 3, true, `${lesson.id} 题型过于单一`);
      }
    }
  }
});

test('课程规模：每门课程 2+ 单元、4+ 故事，题型覆盖七种', () => {
  const { courses } = loadCourses();
  const ALL_TYPES = new Set(['intro', 'choice', 'speak', 'build', 'match', 'dictation', 'cloze']);
  for (const course of courses) {
    const lessons = course.units.flatMap((u) => u.lessons);
    const types = new Set(lessons.flatMap((l) => l.screens.map((s) => s.type)));
    assert.ok(course.units.length >= 4, `${course.id} 应至少有 4 个单元（当前 ${course.units.length}）`);
    assert.ok(lessons.length >= 17, `${course.id} 应至少有 17 课（当前 ${lessons.length}）`);
    assert.ok(course.stories.length >= 8, `${course.id} 应至少有 8 篇故事（当前 ${course.stories.length}）`);
    for (const t of ALL_TYPES) {
      assert.ok(types.has(t), `${course.id} 缺少题型 ${t}`);
    }
    // 单元 id 唯一且按序追加
    const unitIds = course.units.map((u) => u.id);
    assert.equal(new Set(unitIds).size, unitIds.length, `${course.id} 单元 id 重复`);
  }
});

test('严格递进：所有内容只使用已教授词汇（无翻译、无超纲）', () => {
  for (const course of loadCourses().courses) {
    checkCourse(course);
  }
});

test('语种辅助数据：日语振假名与德语性别色标完整', () => {
  for (const course of loadCourses().courses) {
    const isJA = course.id === 'ja';
    for (const unit of course.units || []) {
      for (const lesson of unit.lessons || []) {
        for (const screen of lesson.screens || []) {
          if (!['intro', 'speak', 'dictation', 'cloze'].includes(screen.type)) continue;
          const text = String(screen.text || '');
          if (isJA && /[\u4e00-\u9fff]/.test(text)) {
            assert.ok(screen.kana || screen.furigana, `${lesson.id} "${text}" 缺少振假名读音`);
          }
          if (screen.gender) {
            assert.ok(['m', 'f', 'n'].includes(screen.gender), `${lesson.id} gender 取值非法: ${screen.gender}`);
            assert.ok(!isJA, '振假名语种不应有德语性别');
          }
        }
      }
    }
  }
});

test('情景对话脚本：只用已教授内容', () => {
  const dialogues = JSON.parse(
    fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'dialogues.json'), 'utf8'),
  ).dialogues;
  const known = {};
  for (const course of loadCourses().courses) {
    const phraseSet = new Set();
    const wordSet = new Set();
    for (const unit of course.units || []) {
      for (const lesson of unit.lessons || []) {
        for (const screen of lesson.screens || []) {
          const texts = [
            screen.text, screen.prompt?.text, screen.answer,
            ...(screen.words || []), ...(screen.pairs || []).map((p) => p.text),
          ].filter((t) => typeof t === 'string');
          for (const t of texts) {
            phraseSet.add(norm(t));
            for (const w of words(t)) wordSet.add(w);
          }
        }
      }
    }
    known[course.id] = { phrases: phraseSet, wordSet };
  }

  for (const [courseId, turns] of Object.entries(dialogues)) {
    assert.ok(known[courseId], `对话脚本引用了不存在的课程: ${courseId}`);
    for (const [i, turn] of turns.entries()) {
      const at = `dialogue ${courseId}#${i}`;
      assert.ok(turn.scene && turn.partner, `${at} 缺少场景或对方台词`);
      assert.ok(Array.isArray(turn.options) && turn.options.length >= 2, `${at} 选项不足`);
      assert.ok(Number.isInteger(turn.answer) && turn.answer < turn.options.length, `${at} answer 非法`);
      assert.ok(known[courseId].phrases.has(norm(turn.partner)), `${at} 对方台词未教授: "${turn.partner}"`);
      for (const opt of turn.options) {
        const ok = known[courseId].phrases.has(norm(opt)) || words(opt).every((w) => known[courseId].wordSet.has(w));
        assert.ok(ok, `${at} 应答选项未教授: "${opt}"`);
      }
    }
  }
});

test('三档难度梯度：语速与辅助标识预设一致（设计文档 2.2）', async () => {
  const { DIFFICULTIES, SPEED_OPTIONS, difficultyPreset } = await import('../shared/difficulty.js');
  assert.deepEqual(Object.keys(DIFFICULTIES).sort(), ['easy', 'hard', 'medium']);  assert.deepEqual(SPEED_OPTIONS, [0.75, 1.0, 1.2]);
  assert.deepEqual(
    Object.values(DIFFICULTIES).map((d) => d.speed),
    [0.75, 1.0, 1.2],
    '三档难度应对应 0.75× / 1.0× / 1.2×',
  );
  assert.equal(DIFFICULTIES.easy.hints, true, '简单难度应开启辅助标识');
  assert.equal(DIFFICULTIES.medium.hints, false, '中/高难度应隐藏辅助标识');
  assert.equal(DIFFICULTIES.hard.hints, false);
  assert.equal(difficultyPreset('nope').speed, 0.75, '未知难度回退到简单');
});
