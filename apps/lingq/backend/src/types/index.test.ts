import { describe, it, expect } from 'vitest';
import {
  REVIEW_INTERVALS,
  LEVEL_COLORS,
  type FileFormat,
  type TargetLanguage,
  type WordLevel,
  type Token,
  type SubtitleEntry,
  type WordStatus,
  type Flashcard,
  type ReviewResult,
  type LessonProgress,
  type VocabDistribution,
  type Lesson,
  type Phrase,
  type ImmersionSettings,
  type SubtitleParser,
  type Tokenizer,
} from './index';

describe('REVIEW_INTERVALS constant', () => {
  it('maps Level 1 to 1 day', () => {
    expect(REVIEW_INTERVALS[1]).toBe(1);
  });

  it('maps Level 2 to 3 days', () => {
    expect(REVIEW_INTERVALS[2]).toBe(3);
  });

  it('maps Level 3 to 7 days', () => {
    expect(REVIEW_INTERVALS[3]).toBe(7);
  });

  it('maps Level 4 to 15 days', () => {
    expect(REVIEW_INTERVALS[4]).toBe(15);
  });

  it('maps Level 5 (ignored) to 0 days so it is never reviewed', () => {
    expect(REVIEW_INTERVALS[5]).toBe(0);
  });

  it('covers all five levels', () => {
    const levels = Object.keys(REVIEW_INTERVALS).map(Number);
    expect(levels).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('LEVEL_COLORS constant', () => {
  it('maps Level 1 to blue', () => {
    expect(LEVEL_COLORS[1]).toBe('blue');
  });

  it('maps Level 2 to yellow', () => {
    expect(LEVEL_COLORS[2]).toBe('yellow');
  });

  it('maps Level 3 to lightyellow', () => {
    expect(LEVEL_COLORS[3]).toBe('lightyellow');
  });

  it('maps Level 4 to none', () => {
    expect(LEVEL_COLORS[4]).toBe('none');
  });

  it('maps Level 5 (ignored) to none', () => {
    expect(LEVEL_COLORS[5]).toBe('none');
  });

  it('covers all five levels', () => {
    const levels = Object.keys(LEVEL_COLORS).map(Number);
    expect(levels).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('Type structure validation', () => {
  it('Token satisfies interface', () => {
    const token: Token = { text: '你好', position: 0, sentenceIndex: 0 };
    expect(token.text).toBe('你好');
    expect(token.position).toBe(0);
    expect(token.sentenceIndex).toBe(0);
  });

  it('SubtitleEntry satisfies interface', () => {
    const entry: SubtitleEntry = {
      index: 1,
      startTime: '00:00:01,000',
      endTime: '00:00:03,000',
      text: 'Hello world',
    };
    expect(entry.index).toBe(1);
    expect(entry.text).toBe('Hello world');
  });

  it('WordStatus satisfies interface', () => {
    const status: WordStatus = {
      text: '学习',
      language: 'cantonese',
      level: 2,
      definition: 'to study',
      createdAt: '2024-01-01',
      updatedAt: '2024-01-02',
    };
    expect(status.level).toBe(2);
    expect(status.language).toBe('cantonese');
  });

  it('Flashcard satisfies interface', () => {
    const card: Flashcard = {
      word: 'Haus',
      language: 'german',
      definition: 'house',
      contextSentence: 'Das Haus ist groß.',
      level: 2,
      nextReviewDate: '2024-01-04',
    };
    expect(card.word).toBe('Haus');
    expect(card.level).toBe(2);
  });

  it('LessonProgress satisfies interface', () => {
    const progress: LessonProgress = {
      lessonId: 'lesson-1',
      title: 'Episode 1',
      language: 'japanese',
      totalWords: 100,
      knownWords: 25,
      progress: 25,
    };
    expect(progress.progress).toBe(25);
  });

  it('VocabDistribution satisfies interface', () => {
    const dist: VocabDistribution = {
      level1: 10,
      level2: 20,
      level3: 15,
      level4: 5,
      total: 50,
    };
    expect(dist.level1 + dist.level2 + dist.level3 + dist.level4).toBe(dist.total);
  });

  it('Lesson satisfies interface', () => {
    const lesson: Lesson = {
      id: 'abc-123',
      title: 'Test Lesson',
      language: 'italian',
      content: 'Ciao mondo!',
      importedAt: '2024-01-01T00:00:00Z',
    };
    expect(lesson.language).toBe('italian');
  });

  it('Phrase satisfies interface', () => {
    const phrase: Phrase = {
      id: 'phrase-1',
      text: '食飯',
      language: 'cantonese',
      lessonId: 'lesson-1',
      startPosition: 5,
      endPosition: 7,
      level: 1,
    };
    expect(phrase.startPosition).toBeLessThan(phrase.endPosition);
  });

  it('ImmersionSettings satisfies interface', () => {
    const settings: ImmersionSettings = {
      language: 'japanese',
      enabled: false,
      threshold: 500,
    };
    expect(settings.threshold).toBe(500);
  });
});
