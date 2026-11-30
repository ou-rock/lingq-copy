import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, getDatabase } from '../db/database';
import { createUser } from './auth-service';
import { updateWordStatus } from './vocabulary-service';
import {
  answerLessonClosureGistQuiz,
  commitLessonClosure,
  computeFocusBlockers,
  generateMicroActivationCards,
  getLatestClosureWithRevisit,
  getLessonClosureGistQuiz,
  previewLessonClosure,
} from './closure-service';
import { loadLearnerProfile } from '../course/lib/learner-profile';

function seedTokenizedLesson(
  lessonId: string,
  userId: string,
  title: string,
  sentences: Array<Array<{ text: string; pos?: string; reading?: string; baseForm?: string | null }>>,
  language: 'japanese' | 'german' = 'japanese',
) {
  const db = getDatabase();
  const content = sentences.map((s) => s.map((t) => t.text).join('')).join('\n');
  db.prepare(
    `INSERT INTO lessons (id, user_id, title, language, content, imported_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))`,
  ).run(lessonId, userId, title, language, content);

  const insertTok = db.prepare(
    `INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index, reading, part_of_speech, base_form)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  let pos = 0;
  sentences.forEach((sent, sIdx) => {
    for (const tok of sent) {
      insertTok.run(
        lessonId,
        tok.text,
        pos++,
        sIdx,
        tok.reading ?? null,
        tok.pos ?? '名詞',
        tok.baseForm === undefined ? tok.text : tok.baseForm,
      );
    }
  });
}

describe('Closure & Progressive Reading Signal Engine', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-closure-svc-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('reader_one', 'password123', 'member').id;
  });

  afterEach(() => {
    delete process.env.LEARNER_PROFILE_PATH;
    delete process.env.CALIBRATION_PATH;
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('filters out low-dwell skimmed pages and keeps unread pages parked', () => {
    // 8 sentences with sentencesPerPage=4 -> 2 pages (page 0: sent 0..3, page 1: sent 4..7)
    seedTokenizedLesson('l-dwell', userId, '街の暮らし', [
      [{ text: '裕福', reading: 'ユウフク' }, { text: 'な', pos: '助動詞' }, { text: '家' }, { text: '。', pos: '記号' }],
      [{ text: '静か', pos: '形状詞' }, { text: 'な', pos: '助動詞' }, { text: '朝' }, { text: '。', pos: '記号' }],
      [{ text: '散歩' }, { text: 'を', pos: '助詞' }, { text: 'する', pos: '動詞' }, { text: '。', pos: '記号' }],
      [{ text: '公園' }, { text: 'へ', pos: '助詞' }, { text: '行く', pos: '動詞' }, { text: '。', pos: '記号' }],
      [{ text: '難解', reading: 'ナンカイ' }, { text: 'な', pos: '助動詞' }, { text: '議論' }, { text: '。', pos: '記号' }],
      [{ text: '専門' }, { text: '用語' }, { text: '。', pos: '記号' }],
      [{ text: '抽象' }, { text: '概念' }, { text: '。', pos: '記号' }],
      [{ text: '結論' }, { text: '。', pos: '記号' }],
    ]);

    const preview = previewLessonClosure('l-dwell', userId, {
      sentencesPerPage: 4,
      visitedPages: [0, 1],
      dwellMsPerPage: { '0': 6500, '1': 800 }, // page 1 was skimmed < 3000ms
      lookedUpWords: [{ word: '裕福', count: 1 }],
      translatedSentences: [],
    });

    expect(preview.pagesRead).toBe(1);
    expect(preview.effectiveReadPages).toEqual([0]);
    // Words from page 1 must be parked, NOT silentPass
    const silentWords = preview.silentPass.map((s) => s.word);
    expect(silentWords).not.toContain('難解');
    expect(silentWords).not.toContain('議論');
    expect(preview.parked).toContain('難解');
    expect(preview.parked).toContain('議論');
    expect(preview.recommendedStage).toBe(1);
  });

  it('prevents same-lesson double counting and promotes to fluent after 2 distinct lessons', () => {
    seedTokenizedLesson('l-a', userId, '記事A', [
      [{ text: '雰囲気', reading: 'フンイキ' }, { text: 'が', pos: '助詞' }, { text: '良い', pos: '形容詞' }, { text: '。', pos: '記号' }],
    ]);
    seedTokenizedLesson('l-b', userId, '記事B', [
      [{ text: '雰囲気', reading: 'フンイキ' }, { text: 'を', pos: '助詞' }, { text: '楽しむ', pos: '動詞' }, { text: '。', pos: '記号' }],
    ]);

    const traj = { visitedPages: [0], dwellMsPerPage: { '0': 5000 }, lookedUpWords: [], translatedSentences: [] };

    // First closure on l-a -> silent_exposures = 1
    commitLessonClosure('l-a', userId, { stage: 1, trajectory: traj });
    const db = getDatabase();
    const afterFirst = db.prepare(
      'SELECT level, fluency_stage, silent_exposures, last_silent_lesson_id FROM words WHERE text = ? AND user_id = ?',
    ).get('雰囲気', userId) as any;
    expect(afterFirst.silent_exposures).toBe(1);
    expect(afterFirst.fluency_stage).toBe('blind');
    expect(afterFirst.last_silent_lesson_id).toBe('l-a');

    // Second closure on SAME l-a -> must NOT double increment
    commitLessonClosure('l-a', userId, { stage: 1, trajectory: traj });
    const afterDup = db.prepare(
      'SELECT level, fluency_stage, silent_exposures FROM words WHERE text = ? AND user_id = ?',
    ).get('雰囲気', userId) as any;
    expect(afterDup.silent_exposures).toBe(1);
    expect(afterDup.fluency_stage).toBe('blind');

    // Closure on DIFFERENT l-b -> promotes to fluent (level = 3)
    const commitB = commitLessonClosure('l-b', userId, { stage: 2, trajectory: traj });
    expect(commitB.promotedWords).toContain('雰囲気');

    const afterSecond = db.prepare(
      'SELECT level, fluency_stage, silent_exposures FROM words WHERE text = ? AND user_id = ?',
    ).get('雰囲気', userId) as any;
    expect(afterSecond.level).toBe(3);
    expect(afterSecond.fluency_stage).toBe('fluent');
    expect(afterSecond.silent_exposures).toBe(2);
  });

  it('fast-tracks cross-lesson carry-over seed to fluent on clean re-encounter and enforces cap <= 5 + zero SRS bloat', () => {
    seedTokenizedLesson('l-seed-1', userId, '経済ニュース', [
      [
        { text: '裕福' }, { text: 'な', pos: '助動詞' }, { text: '家庭' },
        { text: '背景' }, { text: '環境' }, { text: '制度' }, { text: '課題' }, { text: '政策' },
        { text: '。', pos: '記号' },
      ],
      [
        { text: '難渋' }, { text: '。', pos: '記号' },
      ],
    ]);

    const db = getDatabase();
    updateWordStatus('裕福', 'japanese', 2, userId);

    const commit1 = commitLessonClosure('l-seed-1', userId, {
      stage: 1,
      trajectory: {
        sentencesPerPage: 1,
        visitedPages: [0], // page 1 ('難渋') unread -> parked
        dwellMsPerPage: { '0': 6000 },
        lookedUpWords: [
          { word: '裕福', count: 1 },
          { word: '家庭', count: 1 },
          { word: '背景', count: 1 },
          { word: '環境', count: 1 },
          { word: '制度', count: 1 },
          { word: '課題', count: 1 },
        ],
        translatedSentences: [],
      },
      carryOverWords: ['裕福', '家庭', '背景', '環境', '制度', '課題'], // 6 requested -> hard capped to 5
    });

    expect(commit1.seedWords.length).toBeLessThanOrEqual(5);
    expect(commit1.seedWords).toContain('裕福');

    // Zero SRS bloat: neither parked ('難渋') nor newly seeded words ('家庭') were added to review_records
    const rrCount = db.prepare('SELECT COUNT(*) AS n FROM review_records WHERE user_id = ?').get(userId) as { n: number };
    // Only '裕福' had an explicit updateWordStatus(level=2) before closure; closure itself added 0 review_records
    expect(rrCount.n).toBe(1);

    // Now encounter '裕福' in a brand-new lesson l-seed-2 and pass silently
    seedTokenizedLesson('l-seed-2', userId, '旅行日記', [
      [{ text: '裕福' }, { text: 'な', pos: '助動詞' }, { text: '旅行' }, { text: '。', pos: '記号' }],
    ]);

    const blockers = computeFocusBlockers('l-seed-2', userId, 16);
    expect(blockers.allReencounterSeeds.map((s) => s.word)).toContain('裕福');

    const commit2 = commitLessonClosure('l-seed-2', userId, {
      stage: 2,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 4500 },
        lookedUpWords: [],
        translatedSentences: [],
      },
    });
    expect(commit2.promotedWords).toContain('裕福');

    const seedRow = db.prepare(
      'SELECT level, fluency_stage, seed_priority FROM words WHERE text = ? AND user_id = ?',
    ).get('裕福', userId) as any;
    expect(seedRow.level).toBe(3);
    expect(seedRow.fluency_stage).toBe('fluent');
    expect(seedRow.seed_priority).toBe(0);
  });

  it('demotes fluent words back to recognizable when looked up heavily or expanded', () => {
    seedTokenizedLesson('l-demote', userId, '文化論', [
      [{ text: '伝統', reading: 'デントウ' }, { text: 'を', pos: '助詞' }, { text: '守る', pos: '動詞' }, { text: '。', pos: '記号' }],
    ]);
    updateWordStatus('伝統', 'japanese', 3, userId);

    const res = commitLessonClosure('l-demote', userId, {
      stage: 1,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [{ word: '伝統', count: 2, expandedDetail: true }],
        translatedSentences: [],
      },
    });
    expect(res.demotedWords).toContain('伝統');

    const row = getDatabase()
      .prepare('SELECT level, fluency_stage, silent_exposures FROM words WHERE text = ? AND user_id = ?')
      .get('伝統', userId) as any;
    expect(row.level).toBe(2);
    expect(row.fluency_stage).toBe('recognizable');
    expect(row.silent_exposures).toBe(0);
  });

  it('detects local revisit growth >= 15% when parked words are later learned', () => {
    seedTokenizedLesson('l-rev', userId, '社会記事', [
      [{ text: '社会' }, { text: '構造' }, { text: '変化' }, { text: '分析' }, { text: '。', pos: '記号' }],
    ]);

    commitLessonClosure('l-rev', userId, {
      stage: 1,
      trajectory: { visitedPages: [0], dwellMsPerPage: { '0': 4000 }, lookedUpWords: [{ word: '社会', count: 1 }], translatedSentences: [] },
    });

    const before = getLatestClosureWithRevisit('l-rev', userId)!;
    expect(before.revisitReady).toBe(false);

    // User learns those words later in other articles
    updateWordStatus('社会', 'japanese', 4, userId);
    updateWordStatus('構造', 'japanese', 3, userId);
    updateWordStatus('変化', 'japanese', 4, userId);

    const after = getLatestClosureWithRevisit('l-rev', userId)!;
    expect(after.deltaUnderstanding).toBeGreaterThanOrEqual(0.15);
    expect(after.revisitReady).toBe(true);
    expect(after.suggestedNextStage).toBe(2);
  });

  it('feeds 4D learner profile in isolation and supports micro-activation & gist quiz', async () => {
    const profilePath = path.join(tmpDir, 'learner-profile.json');
    const calPath = path.join(tmpDir, 'calibration.jsonl');
    process.env.LEARNER_PROFILE_PATH = profilePath;
    process.env.CALIBRATION_PATH = calPath;

    seedTokenizedLesson('l-4d', userId, '経済政策', [
      [
        { text: '政府' }, { text: 'は', pos: '助詞' }, { text: '決断' },
        { text: 'せ', pos: '動詞', baseForm: 'する' }, { text: 'ざる', pos: '助動詞' },
        { text: 'を', pos: '助詞' }, { text: '得', pos: '動詞', baseForm: '得る' },
        { text: 'ない', pos: '助動詞' }, { text: '。', pos: '記号' },
      ],
    ]);

    commitLessonClosure('l-4d', userId, {
      stage: 1,
      selfRating: 'gist',
      gistQuizCorrect: true,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 6000 },
        lookedUpWords: [{ word: '決断', count: 1 }],
        translatedSentences: [],
        readAlongUsed: true,
        playbackRate: 0.9,
      },
    });

    // Check account-isolated profile was written for userId
    const { withCourseOwner } = await import('../course/lib/account-context');
    const profile = withCourseOwner(userId, () => loadLearnerProfile('ja'));
    expect(profile.discourse.observations).toBeGreaterThanOrEqual(1);
    expect(Object.keys(profile.domains).length).toBeGreaterThanOrEqual(1);

    const cards = await generateMicroActivationCards('l-4d', userId, [{ word: '決断', gloss: '决断' }]);
    expect(cards).toHaveLength(1);
    expect(cards[0].clozeSentence).toContain('＿＿＿');

    const quiz = await getLessonClosureGistQuiz('l-4d', userId);
    expect(quiz.options).toHaveLength(4);
    const graded = await answerLessonClosureGistQuiz('l-4d', userId, 0);
    expect(typeof graded.correct).toBe('boolean');

    // Check calibration.jsonl recorded actualType: 'closure' under userId's isolated account path
    const { readCalibration } = await import('../course/lib/calibration');
    const calEntries = withCourseOwner(userId, () => readCalibration());
    expect(calEntries.length).toBeGreaterThanOrEqual(1);
    expect(calEntries[calEntries.length - 1].actualType).toBe('closure');
  });

  it('promotes and demotes inflected words via baseForm without duplicate rows and applies baseForm family silentPass dedup', () => {
    const db = getDatabase();
    seedTokenizedLesson('l-base-1', userId, '料理1', [
      [{ text: '食べる', pos: '動詞', baseForm: '食べる' }, { text: '。', pos: '記号' }],
    ]);
    updateWordStatus('食べる', 'japanese', 2, userId);

    commitLessonClosure('l-base-1', userId, {
      stage: 1,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [{ word: '食べる', count: 1 }],
        translatedSentences: [],
      },
      carryOverWords: ['食べる'],
    });

    // Next lesson uses inflected form '食べ' with baseForm '食べる'
    seedTokenizedLesson('l-base-2', userId, '料理2', [
      [
        { text: '食べ', pos: '動詞', baseForm: '食べる' },
        { text: 'た', pos: '助動詞', baseForm: 'た' },
        { text: '。', pos: '記号' },
      ],
    ]);

    const prev = previewLessonClosure('l-base-2', userId, {
      visitedPages: [0],
      dwellMsPerPage: { '0': 5000 },
      lookedUpWords: [],
      translatedSentences: [],
    });
    expect(prev.silentPass.some((s) => s.word === '食べ' && s.willPromoteToFluent && s.isSeedReencounter)).toBe(true);

    const commit2 = commitLessonClosure('l-base-2', userId, {
      stage: 2,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [],
        translatedSentences: [],
      },
    });
    expect(commit2.promotedWords).toContain('食べる');

    // Must promote '食べる' and clear seed_priority without inserting duplicate '食べ'
    const rows = db.prepare('SELECT text, level, fluency_stage, seed_priority FROM words WHERE user_id = ?').all(userId) as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ text: '食べる', level: 3, fluency_stage: 'fluent', seed_priority: 0 });

    // Inflected lookup demotion on '食べ' (baseForm: '食べる') demotes '食べる' back to level 2
    const commitDemote = commitLessonClosure('l-base-2', userId, {
      stage: 1,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [{ word: '食べ', baseForm: '食べる', count: 2, expandedDetail: true }],
        translatedSentences: [],
      },
    });
    expect(commitDemote.demotedWords).toContain('食べる');
    const afterDemote = db.prepare('SELECT text, level, fluency_stage FROM words WHERE user_id = ?').all(userId) as any[];
    expect(afterDemote).toHaveLength(1);
    expect(afterDemote[0]).toMatchObject({ text: '食べる', level: 2, fluency_stage: 'recognizable' });
  });

  it('excludes German stopwords of length >= 3 from blockers and content aggregation', () => {
    seedTokenizedLesson(
      'l-de-stop',
      userId,
      'Der Garten',
      [
        [
          { text: 'Das' }, { text: 'Haus' }, { text: 'ist' }, { text: 'nicht' },
          { text: 'klein' }, { text: 'und' }, { text: 'die' }, { text: 'Katze' },
          { text: 'haben' }, { text: 'wir' }, { text: 'gesehen' }, { text: '.' },
        ],
      ],
      'german',
    );

    const blockers = computeFocusBlockers('l-de-stop', userId, 16);
    for (const sw of ['Das', 'ist', 'nicht', 'und', 'die', 'haben', 'wir']) {
      expect(blockers.allBlockers).not.toContain(sw);
    }

    const preview = previewLessonClosure('l-de-stop', userId, {
      visitedPages: [0],
      dwellMsPerPage: { '0': 4000 },
      lookedUpWords: [],
      translatedSentences: [],
    });
    const allContent = new Set([
      ...preview.silentPass.map((s) => s.word),
      ...preview.carryOver.map((c) => c.word),
      ...preview.parked,
    ]);
    for (const sw of ['Das', 'ist', 'nicht', 'und', 'die', 'haben', 'wir']) {
      expect(allContent.has(sw)).toBe(false);
    }
    expect(preview.snapshot.totalContentWords).toBe(4); // Haus, klein, Katze, gesehen
  });

  it('keeps revisit baseline understanding consistent across partial reads', () => {
    seedTokenizedLesson('l-partial-rev', userId, '多ページ記事', [
      [{ text: '簡単' }, { text: '。', pos: '記号' }],
      [{ text: '語' }, { text: '。', pos: '記号' }],
      [{ text: '初級' }, { text: '。', pos: '記号' }],
      [{ text: '表現' }, { text: '。', pos: '記号' }],
      [{ text: '難解' }, { text: '概念' }, { text: '。', pos: '記号' }],
      [{ text: '専門' }, { text: '理論' }, { text: '。', pos: '記号' }],
      [{ text: '抽象' }, { text: '構造' }, { text: '。', pos: '記号' }],
      [{ text: '制度' }, { text: '課題' }, { text: '。', pos: '記号' }],
    ]);

    // Page 0 (sentences 0..3) words are already known; Page 1 (sentences 4..7) words are blind and unread
    for (const w of ['簡単', '語', '初級', '表現']) {
      updateWordStatus(w, 'japanese', 4, userId);
    }

    const commit = commitLessonClosure('l-partial-rev', userId, {
      stage: 1,
      trajectory: {
        sentencesPerPage: 4,
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [],
        translatedSentences: [],
      },
    });

    // Whole-article baseline understanding: (4 * 1.0 + 8 * 0.15) / 12 = 0.433, so delta immediately after commit is 0
    expect(commit.closure.pagesRead).toBe(1);
    expect(commit.closure.totalPages).toBe(2);
    expect(commit.closure.estimatedUnderstanding).toBeCloseTo(0.433, 2);
    expect(commit.closure.deltaUnderstanding).toBe(0);
    expect(commit.closure.revisitReady).toBe(false);

    // Master several parked words from page 1 -> delta >= 0.15 triggers revisitReady
    for (const w of ['難解', '概念', '専門', '理論']) {
      updateWordStatus(w, 'japanese', 4, userId);
    }
    const revisit = getLatestClosureWithRevisit('l-partial-rev', userId)!;
    expect(revisit.deltaUnderstanding).toBeGreaterThanOrEqual(0.15);
    expect(revisit.revisitReady).toBe(true);
  });

  it('does not fall back to page 0 when all visited pages have < 3000ms dwell & 0 interactions, scopes lookups by sentenceIndex, and filters level 4/5 carryOverWords', () => {
    seedTokenizedLesson('l-denoise', userId, '去噪テスト', [
      [{ text: '共通' }, { text: '単語' }, { text: '。', pos: '記号' }],
      [{ text: '既知' }, { text: '。', pos: '記号' }],
      [{ text: '序盤' }, { text: '。', pos: '記号' }],
      [{ text: '導入' }, { text: '。', pos: '記号' }],
      [{ text: '共通' }, { text: '後半' }, { text: '。', pos: '記号' }],
      [{ text: '末尾' }, { text: '。', pos: '記号' }],
      [{ text: '結論' }, { text: '。', pos: '記号' }],
      [{ text: '余韻' }, { text: '。', pos: '記号' }],
    ]);
    updateWordStatus('既知', 'japanese', 4, userId);

    // 1) All pages < 3000ms and 0 interactions -> effectiveReadPages = []
    const zeroDwell = previewLessonClosure('l-denoise', userId, {
      sentencesPerPage: 4,
      visitedPages: [0, 1],
      dwellMsPerPage: { '0': 400, '1': 300 },
      lookedUpWords: [],
      translatedSentences: [],
    });
    expect(zeroDwell.pagesRead).toBe(0);
    expect(zeroDwell.effectiveReadPages).toEqual([]);
    expect(zeroDwell.silentPass).toEqual([]);
    expect(zeroDwell.recommendedStage).toBe(1);

    // 2) Lookup '共通' on sentenceIndex 0 (page 0) must NOT mark page 1 (dwell 500ms, also contains '共通') as read
    const scopedLookup = previewLessonClosure('l-denoise', userId, {
      sentencesPerPage: 4,
      visitedPages: [0, 1],
      dwellMsPerPage: { '0': 500, '1': 500 },
      lookedUpWords: [{ word: '共通', count: 1, sentenceIndex: 0 }],
      translatedSentences: [],
    });
    expect(scopedLookup.effectiveReadPages).toEqual([0]);
    expect(scopedLookup.parked).toContain('後半');

    // 3) Client passing level 4 word '既知' in carryOverWords must be filtered out
    const commitFiltered = commitLessonClosure('l-denoise', userId, {
      stage: 1,
      trajectory: {
        sentencesPerPage: 4,
        visitedPages: [0],
        dwellMsPerPage: { '0': 4000 },
        lookedUpWords: [{ word: '共通', count: 1, sentenceIndex: 0 }],
        translatedSentences: [],
      },
      carryOverWords: ['既知', '共通'],
    });
    expect(commitFiltered.seedWords).toEqual(['共通']);
    expect(commitFiltered.closure.carryOverWords.map((c) => c.word)).not.toContain('既知');
  });

  it('does not pollute default calibration.jsonl in VITEST when only LEARNER_PROFILE_PATH is set', () => {
    const profilePath = path.join(tmpDir, 'only-profile.json');
    process.env.LEARNER_PROFILE_PATH = profilePath;
    delete process.env.CALIBRATION_PATH;
    delete process.env.IMMERSO_DATA_DIR;

    const repoDefaultCal = path.resolve(__dirname, '../../../../var/course/calibration.jsonl');
    const beforeSize = fs.existsSync(repoDefaultCal) ? fs.statSync(repoDefaultCal).size : null;

    seedTokenizedLesson('l-iso-cal', userId, 'テスト', [
      [{ text: '政策' }, { text: '。', pos: '記号' }],
    ]);
    commitLessonClosure('l-iso-cal', userId, {
      stage: 1,
      selfRating: 'gist',
      trajectory: { visitedPages: [0], dwellMsPerPage: { '0': 4000 }, lookedUpWords: [], translatedSentences: [] },
    });

    const afterSize = fs.existsSync(repoDefaultCal) ? fs.statSync(repoDefaultCal).size : null;
    expect(afterSize).toBe(beforeSize);
  });

  it('prevents sibling inflected forms from leaking into carryOver/parked and overwriting seed_priority on promoted baseForm words', () => {
    const db = getDatabase();
    seedTokenizedLesson(
      'l-de-1',
      userId,
      'Reise 1',
      [[{ text: 'gehen', pos: 'VERB', baseForm: 'gehen' }, { text: '.', pos: 'PUNCT' }]],
      'german',
    );
    updateWordStatus('gehen', 'german', 2, userId);

    commitLessonClosure('l-de-1', userId, {
      stage: 1,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [{ word: 'gehen', count: 1 }],
        translatedSentences: [],
      },
      carryOverWords: ['gehen'],
    });

    // Lesson 2 has two un-looked-up conjugated forms of 'gehen': 'ging' and 'gehst' (both with baseForm 'gehen').
    // 'ging' appears multiple times so even without silentPass filtering, 'gehst' would score >= 2.0 if leaked.
    seedTokenizedLesson(
      'l-de-2',
      userId,
      'Reise 2',
      [
        [
          { text: 'ging', pos: 'VERB', baseForm: 'gehen' },
          { text: 'gehst', pos: 'VERB', baseForm: 'gehen' },
          { text: '.', pos: 'PUNCT' },
        ],
      ],
      'german',
    );

    const preview = previewLessonClosure('l-de-2', userId, {
      visitedPages: [0],
      dwellMsPerPage: { '0': 5000 },
      lookedUpWords: [],
      translatedSentences: [],
    });

    expect(preview.silentPass.some((s) => s.word === 'ging' && s.willPromoteToFluent)).toBe(true);
    expect(preview.carryOver.map((c) => c.word)).not.toContain('gehst');
    expect(preview.parked).not.toContain('gehst');

    const commit = commitLessonClosure('l-de-2', userId, {
      stage: 2,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [],
        translatedSentences: [],
      },
    });
    expect(commit.promotedWords).toContain('gehen');
    expect(commit.seedWords).not.toContain('gehen');

    const gehenRow = db.prepare(
      'SELECT text, level, fluency_stage, seed_priority FROM words WHERE text = ? AND user_id = ?',
    ).get('gehen', userId) as any;
    expect(gehenRow).toMatchObject({
      text: 'gehen',
      level: 3,
      fluency_stage: 'fluent',
      seed_priority: 0,
    });
  });

  it('keeps revisitReady=false and deltaUnderstanding=0 immediately after committing a short blind lesson with carryOver lookups', () => {
    const words = ['語1', '語2', '語3', '語4', '語5', '語6', '語7', '語8', '語9', '語10'];
    seedTokenizedLesson(
      'l-short-rev',
      userId,
      '短い記事',
      [words.map((w) => ({ text: w })), [{ text: '。', pos: '記号' }]].flat().reduce<Array<Array<{ text: string; pos?: string }>>>(
        (acc, tok) => { acc[0].push(tok); return acc; },
        [[]],
      ),
    );

    const commit = commitLessonClosure('l-short-rev', userId, {
      stage: 1,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [
          { word: '語1', count: 1 },
          { word: '語2', count: 1 },
          { word: '語3', count: 1 },
          { word: '語4', count: 1 },
        ],
        translatedSentences: [],
      },
    });

    expect(commit.closure.deltaUnderstanding).toBe(0);
    expect(commit.closure.revisitReady).toBe(false);
    // SEED-REQ-12: default carry-over is now 3 seeds (was 4), so only 語1-語3 are
    // lifted to recognizable; 語4 stays blind. 3*0.58 + 7*0.15 = 2.79 / 10 = 0.279.
    expect(commit.closure.estimatedUnderstanding).toBeCloseTo(0.279, 3);
    expect(commit.closure.currentUnderstanding).toBeCloseTo(0.279, 3);

    // Subsequent external learning still triggers revisitReady cleanly
    updateWordStatus('語5', 'japanese', 4, userId);
    updateWordStatus('語6', 'japanese', 4, userId);
    const later = getLatestClosureWithRevisit('l-short-rev', userId)!;
    expect(later.deltaUnderstanding).toBeGreaterThanOrEqual(0.15);
    expect(later.revisitReady).toBe(true);
  });

  it('deduplicates req.carryOverWords by word family and removes promoted words from parkedWords in snapshot & DB', () => {
    const db = getDatabase();
    seedTokenizedLesson(
      'l-override-1',
      userId,
      'Reise',
      [
        [
          { text: 'ging', pos: 'VERB', baseForm: 'gehen' },
          { text: 'gehst', pos: 'VERB', baseForm: 'gehen' },
          { text: 'WortA', pos: 'NOUN', baseForm: 'WortA' },
          { text: '.', pos: 'PUNCT' },
        ],
        [{ text: 'WortB', pos: 'NOUN', baseForm: 'WortB' }, { text: '.', pos: 'PUNCT' }],
        [{ text: 'WortC', pos: 'NOUN', baseForm: 'WortC' }, { text: '.', pos: 'PUNCT' }],
        [{ text: 'WortD', pos: 'NOUN', baseForm: 'WortD' }, { text: '.', pos: 'PUNCT' }],
        [
          { text: 'WortF', pos: 'NOUN', baseForm: 'WortF' },
          { text: 'WortG', pos: 'NOUN', baseForm: 'WortG' },
          { text: '.', pos: 'PUNCT' },
        ],
      ],
      'german',
    );
    updateWordStatus('gehen', 'german', 2, userId);

    // Page 0 (sentences 0..3) is read; sentence 4 (page 1) with WortF & WortG is unread -> parked in preview
    const preview = previewLessonClosure('l-override-1', userId, {
      sentencesPerPage: 4,
      visitedPages: [0],
      dwellMsPerPage: { '0': 5000 },
      lookedUpWords: [],
      translatedSentences: [],
    });
    expect(preview.parked).toContain('WortF');

    // Override carryOverWords with sibling 'gehst' + parked 'WortF' without passing req.parkedWords
    const commit1 = commitLessonClosure('l-override-1', userId, {
      stage: 1,
      trajectory: {
        sentencesPerPage: 4,
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [],
        translatedSentences: [],
      },
      carryOverWords: ['gehst', 'WortF'],
    });
    expect(commit1.seedWords).toEqual(['gehen', 'WortF']);
    expect(commit1.closure.carryOverWords.map((c) => c.word)).toEqual(['gehst', 'WortF']);

    const row1 = db.prepare(
      'SELECT parked_words_json, vocab_snapshot_json FROM lesson_closures WHERE id = ?',
    ).get(commit1.closure.id) as { parked_words_json: string; vocab_snapshot_json: string };
    const storedParked = JSON.parse(row1.parked_words_json) as string[];
    const storedSnapshot = JSON.parse(row1.vocab_snapshot_json) as { parkedWords: string[]; parked: number };
    expect(storedParked).not.toContain('WortF');
    expect(storedSnapshot.parkedWords).not.toContain('WortF');
    expect(storedSnapshot.parked).toBe(storedParked.length);
    expect(storedParked).toContain('WortG');

    // Passing two inflected siblings ['ging', 'gehst'] in carryOverWords must deduplicate by family
    seedTokenizedLesson(
      'l-override-2',
      userId,
      'Reise 2',
      [
        [
          { text: 'ging', pos: 'VERB', baseForm: 'gehen' },
          { text: 'gehst', pos: 'VERB', baseForm: 'gehen' },
          { text: '.', pos: 'PUNCT' },
        ],
      ],
      'german',
    );
    const commit2 = commitLessonClosure('l-override-2', userId, {
      stage: 1,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [],
        translatedSentences: [],
      },
      carryOverWords: ['ging', 'gehst'],
      parkedWords: ['gehst'],
    });
    expect(commit2.seedWords).toEqual(['gehen']);
    expect(commit2.closure.carryOverWords.map((c) => c.word)).toEqual(['ging']);
    expect(commit2.parkedCount).toBe(0);
  });

  it('blocks inflected sibling from silentPass when base-form token with base_form=null is looked up and outscored from top-3 carryOver', () => {
    seedTokenizedLesson(
      'l-base-null',
      userId,
      'Top1 Top2 Top3 Top4',
      [
        [
          { text: 'Top1', pos: 'NOUN', baseForm: 'Top1' },
          { text: 'Top2', pos: 'NOUN', baseForm: 'Top2' },
          { text: 'Top3', pos: 'NOUN', baseForm: 'Top3' },
          { text: 'Top4', pos: 'NOUN', baseForm: 'Top4' },
          { text: 'gehen', pos: 'VERB', baseForm: null },
          { text: 'ging', pos: 'VERB', baseForm: 'gehen' },
          { text: '.', pos: 'PUNCT' },
        ],
      ],
      'german',
    );
    for (const w of ['Top1', 'Top2', 'Top3', 'Top4']) {
      updateWordStatus(w, 'german', 2, userId);
    }

    const preview = previewLessonClosure('l-base-null', userId, {
      visitedPages: [0],
      dwellMsPerPage: { '0': 5000 },
      lookedUpWords: [
        { word: 'Top1', count: 1 },
        { word: 'Top2', count: 1 },
        { word: 'Top3', count: 1 },
        { word: 'Top4', count: 1 },
        { word: 'gehen', count: 1 },
      ],
      translatedSentences: [],
    });

    // SEED-REQ-12: default carry-over is 3 seeds per lesson (hard cap stays 5).
    expect(preview.carryOver).toHaveLength(3);
    expect(preview.carryOver.map((c) => c.word)).not.toContain('gehen');
    expect(preview.silentPass.map((s) => s.word)).not.toContain('ging');
    expect(preview.parked).toContain('ging');
  });

  it('demotes a fluent word when two distinct inflected forms are each looked up once (count=1 + count=1)', () => {
    const db = getDatabase();
    seedTokenizedLesson(
      'l-dual-demote',
      userId,
      'Dual Lookup',
      [
        [
          { text: 'ging', pos: 'VERB', baseForm: 'gehen' },
          { text: 'gehst', pos: 'VERB', baseForm: 'gehen' },
          { text: '.', pos: 'PUNCT' },
        ],
      ],
      'german',
    );
    updateWordStatus('gehen', 'german', 3, userId);

    const commit = commitLessonClosure('l-dual-demote', userId, {
      stage: 1,
      trajectory: {
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [
          { word: 'ging', count: 1 },
          { word: 'gehst', count: 1 },
        ],
        translatedSentences: [],
      },
    });

    expect(commit.demotedWords).toEqual(['gehen']);
    const gehenRow = db.prepare(
      'SELECT level, fluency_stage, silent_exposures, lookup_count FROM words WHERE text = ? AND user_id = ?',
    ).get('gehen', userId) as any;
    expect(gehenRow).toMatchObject({
      level: 2,
      fluency_stage: 'recognizable',
      silent_exposures: 0,
      lookup_count: 2,
    });
  });

  it('advances monotonic closure closed_at cleanly past legacy ISO T...Z timestamps without .1 suffix corruption', () => {
    const db = getDatabase();
    seedTokenizedLesson(
      'l-ts-iso',
      userId,
      'ISO Legacy',
      [[{ text: 'Haus', pos: 'NOUN', baseForm: 'Haus' }, { text: '.', pos: 'PUNCT' }]],
      'german',
    );

    // Seed an earlier same-UTC-day ISO 'T...Z' closure row
    const sameDayIso = `${new Date().toISOString().slice(0, 10)}T00:00:00.001Z`;
    db.prepare(
      `INSERT INTO lesson_closures (
         id, lesson_id, user_id, stage, closed_at, pages_read, total_pages,
         friction_rate, sentence_translate_rate, estimated_understanding,
         carry_over_words_json, parked_words_json, silent_passed_words_json,
         vocab_snapshot_json, ai_summary
       ) VALUES (?, ?, ?, 1, ?, 1, 1, 0, 0, 0.15, '[]', '["Haus"]', '[]', '{}', 'legacy')`,
    ).run('c-legacy-iso', 'l-ts-iso', userId, sameDayIso);

    const traj = { visitedPages: [0], dwellMsPerPage: { '0': 5000 }, lookedUpWords: [], translatedSentences: [] };
    const c1 = commitLessonClosure('l-ts-iso', userId, { stage: 2, trajectory: traj });
    const c2 = commitLessonClosure('l-ts-iso', userId, { stage: 3, trajectory: traj });

    expect(c1.closure.closedAt).not.toContain('.1');
    expect(c2.closure.closedAt).not.toContain('.1');
    expect(c1.closure.closedAt > sameDayIso).toBe(true);
    expect(c2.closure.closedAt > c1.closure.closedAt).toBe(true);
    expect(Number.isFinite(Date.parse(c1.closure.closedAt))).toBe(true);
    expect(Number.isFinite(Date.parse(c2.closure.closedAt))).toBe(true);

    const latest = getLatestClosureWithRevisit('l-ts-iso', userId)!;
    expect(latest.id).toBe(c2.closure.id);
    expect(latest.stage).toBe(3);
  });
});
