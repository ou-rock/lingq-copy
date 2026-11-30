// 课程完整性测试：固化「沉浸式 + 严格递进」教学原则。
// 规则：任何活动页（选择/跟读/排序/配对/听写/完形填空/故事）只能使用先前课程中已引入的词汇或句子；
//       新词汇必须先进 intro（看图听音）页，再被使用。
// 迁移前在 apps/immerso/tests/curriculum.test.js（node:test → vitest）。
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// store.ts / paths.ts 在 import 期快照运行期路径，env 必须先于动态 import 设好。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-curriculum-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');

type StoreModule = typeof import('./lib/store');
type PathsModule = typeof import('./paths');
type DifficultyModule = typeof import('../../shared/difficulty');

let store: StoreModule;
let contentDir: string;

// 仓库根：src/course → src → backend → apps/lingq → apps → repo（与原测试同级算法）。
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..');

beforeAll(async () => {
  store = await import('./lib/store');
  const paths = await import('./paths') as PathsModule;
  contentDir = paths.CONTENT_DIR;
});

const SCREEN_TYPES = new Set(['intro', 'choice', 'speak', 'build', 'match', 'dictation', 'cloze']);
const PUNCT = /[!?。、！？「」『』（）()\[\].,;:'"„“”«»¿¡]/g;

const norm = (s: unknown) => String(s || '').replace(PUNCT, '').replace(/\s+/g, ' ').trim();
const words = (s: unknown) => norm(s).split(' ').filter(Boolean);
const isBookUnit = (unit: { kind?: string } | null | undefined) => unit?.kind === 'book';

function checkBookUnit(courseId: string, unit: any) {
  expect(!!(unit.id && unit.title), `书库单元缺少 id 或 title`).toBe(true);
  expect(Array.isArray(unit.lessons) && unit.lessons.length >= 1, `${unit.id} 书库单元至少应有 1 节`).toBe(true);
  const seenIntros: string[] = [];
  for (const lesson of unit.lessons) {
    expect(lesson.supplemental === true, `${lesson.id} 书库小节必须标记 supplemental: true`).toBe(true);
    expect(Array.isArray(lesson.screens) && lesson.screens.length >= 1, `${lesson.id} 书库小节缺少学习屏`).toBe(true);
    for (const [si, screen] of lesson.screens.entries()) {
      const at = `${lesson.id}#${si}`;
      expect(SCREEN_TYPES.has(screen.type), `${at} 未知题型 ${screen.type}`).toBe(true);
      if (screen.sceneImage) {
        expect(!!String(screen.sceneAlt || '').trim(), `${at} 书页插图缺少 sceneAlt`).toBe(true);
        expect(String(screen.sceneImage).startsWith(`/course/images/curriculum/${courseId}-`), `${at} 书页插图路径异常: ${screen.sceneImage}`).toBe(true);
      }
      if (screen.type === 'intro') {
        expect(!!(screen.text && screen.scene), `${at} intro 缺少文本或场景`).toBe(true);
        seenIntros.push(norm(screen.text));
      } else if (screen.type === 'speak') {
        expect(!!(screen.text && screen.scene), `${at} speak 缺少文本或场景`).toBe(true);
        const target = norm(screen.text);
        expect(seenIntros.some((intro) => intro.includes(target)), `${at} 书库跟读句子未在本书前文出现: "${screen.text}"`).toBe(true);
      } else if (screen.type === 'cloze') {
        expect(!!(screen.text && screen.scene && screen.answer), `${at} cloze 缺少文本/场景/答案`).toBe(true);
        expect(String(screen.text).includes(String(screen.answer)), `${at} 挖空词必须出现在句子中`).toBe(true);
        const target = norm(screen.text);
        expect(seenIntros.some((intro) => intro.includes(target)), `${at} 书库完形句子未在本书前文出现: "${screen.text}"`).toBe(true);
      }
    }
  }
}

function checkCourse(course: any) {
  const knownPhrases = new Set<string>();
  const knownWords = new Set<string>();
  const lessons = (course.units || []).flatMap((u: any) => u.lessons || []);

  for (const [li, lesson] of lessons.entries()) {
    expect((lesson.screens || []).length >= 5, `${lesson.id} 活动页过少`).toBe(true);
    let introsInLesson = 0;

    for (const [si, screen] of (lesson.screens || []).entries()) {
      const at = `${lesson.id}#${si}`;
      expect(SCREEN_TYPES.has(screen.type), `${at} 未知题型 ${screen.type}`).toBe(true);

      if (screen.type === 'intro') {
        introsInLesson += 1;
        expect(!!(screen.text && screen.scene), `${at} intro 缺少文本或场景`).toBe(true);
        expect(knownPhrases.has(norm(screen.text)), `${at} 重复教授 "${screen.text}"`).toBe(false);
        knownPhrases.add(norm(screen.text));
        for (const w of words(screen.text)) knownWords.add(w);
        continue;
      }

      // 其余题型只允许使用已引入内容
      if (screen.type === 'choice') {
        expect(Array.isArray(screen.options) && screen.options.length >= 2, `${at} 选项不足`).toBe(true);
        expect(
          Number.isInteger(screen.answer) && screen.answer >= 0 && screen.answer < screen.options.length,
          `${at} answer 非法`,
        ).toBe(true);
        expect(!!screen.prompt?.text, `${at} 缺少提示文本`).toBe(true);
        if (screen.sceneImage && screen.options.every((opt: any) => typeof opt.text === 'string')) {
          expect(screen.sceneImage).toMatch(/^\/course\/images\/curriculum\/[\w-]+\.webp$/);
          expect(screen.sceneAlt?.trim()).toBeTruthy();
          expect(introsInLesson, at).toBeGreaterThan(0);
          const labels = screen.options.map((opt: any) => norm(opt.text));
          expect(labels.every(Boolean) && new Set(labels).size === labels.length, at).toBe(true);
          expect(screen.options.every((opt: any) => !opt.scene && !opt.sceneImage), at).toBe(true);
        } else {
          const p = norm(screen.prompt.text);
          expect(knownPhrases.has(p), `${at} 四选一使用了未教授的词汇/句子: "${screen.prompt.text}"`).toBe(true);
          for (const opt of screen.options) expect(!!opt.scene, `${at} 选项缺少场景`).toBe(true);
        }
      }

      if (screen.type === 'speak') {
        const p = norm(screen.text);
        expect(knownPhrases.has(p), `${at} 跟读了未教授的内容: "${screen.text}"`).toBe(true);
      }

      if (screen.type === 'build') {
        expect(Array.isArray(screen.words) && screen.words.length >= 2, `${at} 排序词块不足`).toBe(true);
        const answer = norm(screen.answer);
        const phraseKnown = knownPhrases.has(answer);
        const wordsKnown = words(screen.answer).every((w: string) => knownWords.has(w));
        expect(
          phraseKnown || wordsKnown,
          `${at} 排序题使用了未教授的词组合: "${screen.answer}"`,
        ).toBe(true);
        for (const w of screen.words) {
          expect(knownWords.has(w) || phraseKnown, `${at} 词块 "${w}" 未教授`).toBe(true);
        }
      }

      if (screen.type === 'match') {
        expect(Array.isArray(screen.pairs) && screen.pairs.length >= 3, `${at} 配对数量不足`).toBe(true);
        for (const pair of screen.pairs) {
          expect(!!(pair.scene && pair.text), `${at} 配对缺少场景或文本`).toBe(true);
          expect(knownWords.has(words(pair.text)[0]), `${at} 配对使用了未教授的词: "${pair.text}"`).toBe(true);
        }
      }

      if (screen.type === 'dictation') {
        expect(!!(screen.text && screen.scene), `${at} 听写缺少文本或场景`).toBe(true);
        const p = norm(screen.text);
        const ok = knownPhrases.has(p) || words(screen.text).every((w: string) => knownWords.has(w));
        expect(ok, `${at} 听写了未教授的内容: "${screen.text}"`).toBe(true);
        // 振假名：含汉字的日语听写应带读音（kana 或 furigana），便于判分时接受假名写法
        if (/[一-鿿]/.test(screen.text)) {
          expect(!!(screen.kana || screen.furigana), `${at} 含汉字的听写应提供读音`).toBe(true);
        }
      }

      if (screen.type === 'cloze') {
        expect(!!(screen.text && screen.scene && screen.answer), `${at} 完形填空缺少文本/场景/答案`).toBe(true);
        expect(screen.text.includes(screen.answer), `${at} 挖空词必须出现在句子中`).toBe(true);
        const answer = norm(screen.answer);
        expect(
          knownPhrases.has(answer) || knownWords.has(answer),
          `${at} 挖空词未教授: "${screen.answer}"`,
        ).toBe(true);
        const p = norm(screen.text);
        const ok = knownPhrases.has(p) || words(screen.text).every((w: string) => knownWords.has(w));
        expect(ok, `${at} 完形填空使用了未教授的内容: "${screen.text}"`).toBe(true);
      }
    }

    expect(introsInLesson >= 1, `${lesson.id} 没有新词引入页`).toBe(true);
    if (li > 0) expect(knownPhrases.size > 0, '课程顺序异常').toBe(true);
  }

  // 故事：只允许复用已教授短语，或全部由已教授单词组成
  for (const story of course.stories || []) {
    for (const sentence of story.sentences || []) {
      const p = norm(sentence.text);
      const ok = knownPhrases.has(p) || words(sentence.text).every((w: string) => knownWords.has(w));
      expect(ok, `故事《${story.title}》使用了未教授的内容: "${sentence.text}"`).toBe(true);
      expect(!!sentence.scene, `故事《${story.title}》句子缺少场景`).toBe(true);
    }
  }
}

describe('course 课程内容', () => {
  it('课程结构完整', () => {
    const { courses } = store.loadCourses();
    expect(courses.length).toBe(2);
    const ids = courses.map((c: any) => c.id);
    expect(ids.sort()).toEqual(['de', 'ja']);
    for (const course of courses) {
      expect(!!(course.name && course.speechLang && course.flag), `${course.id} 元数据不完整`).toBe(true);
      expect(['ja-JP', 'de-DE'].includes(course.speechLang!), `${course.id} 语音语言异常`).toBe(true);
      expect((course.units || []).length >= 1, `${course.id} 没有单元`).toBe(true);
      expect((course.stories || []).length >= 1, `${course.id} 没有故事`).toBe(true);
      for (const unit of course.units || []) {
        if (isBookUnit(unit)) {
          checkBookUnit(course.id, unit);
          continue;
        }
        for (const lesson of unit.lessons || []) {
          expect(
            new Set(lesson.screens!.map((s: any) => s.type)).size >= 3,
            `${lesson.id} 题型过于单一`,
          ).toBe(true);
        }
      }
    }
  });

  it('课程规模：每门课程 2+ 单元、4+ 故事，题型覆盖七种', () => {
    const { courses } = store.loadCourses();
    const ALL_TYPES = new Set(['intro', 'choice', 'speak', 'build', 'match', 'dictation', 'cloze']);
    for (const course of courses) {
      const lessons = course.units!.flatMap((u: any) => u.lessons);
      const types = new Set(lessons.flatMap((l: any) => l.screens.map((s: any) => s.type)));
      expect(course.units!.length >= 4, `${course.id} 应至少有 4 个单元（当前 ${course.units!.length}）`).toBe(true);
      expect(lessons.length >= 17, `${course.id} 应至少有 17 课（当前 ${lessons.length}）`).toBe(true);
      expect(course.stories!.length >= 8, `${course.id} 应至少有 8 篇故事（当前 ${course.stories!.length}）`).toBe(true);
      for (const t of ALL_TYPES) {
        expect(types.has(t), `${course.id} 缺少题型 ${t}`).toBe(true);
      }
      // 单元 id 唯一且按序追加
      const unitIds = course.units!.map((u: any) => u.id);
      expect(new Set(unitIds).size, `${course.id} 单元 id 重复`).toBe(unitIds.length);
    }
  });

  it('严格递进：所有内容只使用已教授词汇（无翻译、无超纲）', () => {
    for (const course of store.loadCourses().courses) {
      const optional = (item: { supplemental?: boolean }) => item.supplemental === true;
      const allUnits = course.units || [];
      for (const unit of allUnits.filter(isBookUnit)) {
        checkBookUnit(course.id, unit);
      }
      const units = allUnits.filter((unit) => !isBookUnit(unit));
      const stories = (course.stories || []) as Array<{ supplemental?: boolean; hostUnitId?: string }>;
      const required = units.map(unit => ({
        ...unit,
        lessons: (unit.lessons || []).filter(lesson => !optional(lesson as { supplemental?: boolean })),
      }));
      checkCourse({ ...course, units: required, stories: stories.filter(story => !optional(story)) });
      for (const [index, unit] of units.entries()) {
        if (unit.lessons?.length === required[index].lessons.length) continue;
        checkCourse({
          ...course,
          units: [...required.slice(0, index), unit],
          stories: stories.filter(story => optional(story) && story.hostUnitId === unit.id),
        });
      }
    }
  });

  it('语种辅助数据：日语振假名与德语性别色标完整', () => {
    for (const course of store.loadCourses().courses) {
      const isJA = course.id === 'ja';
      for (const unit of course.units || []) {
        const isBook = isBookUnit(unit);
        for (const lesson of unit.lessons || []) {
          for (const screen of lesson.screens || []) {
            if (!['intro', 'speak', 'dictation', 'cloze'].includes(screen.type)) continue;
            const text = String(screen.text || '');
            if (isJA && !isBook && /[一-鿿]/.test(text)) {
              expect(!!(screen.kana || screen.furigana), `${lesson.id} "${text}" 缺少振假名读音`).toBe(true);
            }
            if (screen.gender) {
              expect(['m', 'f', 'n'].includes(screen.gender), `${lesson.id} gender 取值非法: ${screen.gender}`).toBe(true);
              expect(!isJA, '振假名语种不应有德语性别').toBe(true);
            }
          }
        }
      }
    }
  });

  it('书库单元（kind="book"）：支持图页与书摘练习，且不进入 SRS 闪卡词池', async () => {
    const srs = await import('./lib/srs');
    const sampleBookUnit = {
      id: 'ja-u-book-sample',
      title: '日本語総まとめN1文法',
      kind: 'book' as const,
      lessons: [
        {
          id: 'ja-u-book-sample-l1',
          title: '日本語総まとめN1文法（1–2）',
          supplemental: true,
          screens: [
            {
              type: 'intro',
              scene: '📖',
              text: '資料を読みましょう（1/2）。集中力がすべてを解決する。',
              sceneImage: '/course/images/curriculum/ja-book-sample.webp',
              sceneAlt: '日本語総まとめN1文法（1–2）',
            },
            {
              type: 'speak',
              scene: '🗣️',
              text: '集中力がすべてを解決する。',
            },
            {
              type: 'cloze',
              scene: '✏️',
              text: '集中力がすべてを解決する。',
              answer: '集中力',
            },
          ],
        },
      ],
    };
    expect(() => checkBookUnit('ja', sampleBookUnit)).not.toThrow();
    const vocab = srs.extractVocab({
      id: 'ja',
      speechLang: 'ja-JP',
      units: [
        {
          id: 'ja-u1',
          title: '第一单元',
          lessons: [{ id: 'ja-u1-l1', screens: [{ type: 'intro', scene: '👋', text: 'こんにちは' }] }],
        },
        sampleBookUnit,
      ],
    });
    expect(vocab.map((v) => v.text)).toEqual(['こんにちは']);
  });

  it('情景对话脚本：只用已教授内容', () => {
    const dialogues = JSON.parse(
      fs.readFileSync(path.join(contentDir, 'dialogues.json'), 'utf8'),
    ).dialogues;
    const known: Record<string, { phrases: Set<string>; wordSet: Set<string> }> = {};
    for (const course of store.loadCourses().courses) {
      const phraseSet = new Set<string>();
      const wordSet = new Set<string>();
      for (const unit of course.units || []) {
        for (const lesson of unit.lessons || []) {
          for (const screen of lesson.screens || []) {
            const texts = [
              screen.text, screen.prompt?.text, screen.answer,
              ...(screen.words || []), ...(screen.pairs || []).map((p: any) => p.text),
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
      expect(!!known[courseId], `对话脚本引用了不存在的课程: ${courseId}`).toBe(true);
      for (const [i, turn] of (turns as any[]).entries()) {
        const at = `dialogue ${courseId}#${i}`;
        expect(!!(turn.scene && turn.partner), `${at} 缺少场景或对方台词`).toBe(true);
        expect(Array.isArray(turn.options) && turn.options.length >= 2, `${at} 选项不足`).toBe(true);
        expect(Number.isInteger(turn.answer) && turn.answer < turn.options.length, `${at} answer 非法`).toBe(true);
        expect(known[courseId].phrases.has(norm(turn.partner)), `${at} 对方台词未教授: "${turn.partner}"`).toBe(true);
        for (const opt of turn.options) {
          const ok = known[courseId].phrases.has(norm(opt))
            || words(opt).every((w: string) => known[courseId].wordSet.has(w));
          expect(ok, `${at} 应答选项未教授: "${opt}"`).toBe(true);
        }
      }
    }
  });

  it('三档难度梯度：语速与辅助标识预设一致（设计文档 2.2）', async () => {
    const difficulty = await import('../shared/difficulty') as DifficultyModule;
    // 预设函数（SPEED_OPTIONS / difficultyPreset）不在 backend 门面的导出面上，
    // 直接对共享内核断言——算法/预设只有一份，门面导出值与内核逐字相等另在
    // shared-kernel.test.ts 锁定。
    const { createRequire } = await import('node:module');
    const shared = createRequire(__filename)(path.join(REPO, 'packages', 'shared', 'index.js'));
    expect(Object.keys(difficulty.DIFFICULTIES).sort()).toEqual(['easy', 'hard', 'medium']);
    expect(shared.curriculum.SPEED_OPTIONS).toEqual([0.75, 1.0, 1.2]);
    expect(Object.values(difficulty.DIFFICULTIES).map((d: any) => d.speed)).toEqual([0.75, 1.0, 1.2]);
    expect(difficulty.DIFFICULTIES.easy.hints, '简单难度应开启辅助标识').toBe(true);
    expect(difficulty.DIFFICULTIES.medium.hints, '中/高难度应隐藏辅助标识').toBe(false);
    expect(difficulty.DIFFICULTIES.hard.hints).toBe(false);
    expect(shared.curriculum.difficultyPreset('nope').speed, '未知难度回退到简单').toBe(0.75);
  });
});
