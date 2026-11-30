import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import type { TargetLanguage } from '../types';
import type { ExerciseMode, GradingResult, ProgressivePrompt, PromptContext, ProposedPrompt } from '../types/writing';
import { analyzeWriting } from './writing-feedback-service';
import { getWritingLevel } from './writing-level-service';
import { createWritingRecord } from './writing-record-service';
import { recordWritingFeedbackSignals } from '../course/lib/learner-profile';

const LANGUAGE_NAMES: Record<TargetLanguage, string> = { cantonese: '粤语', japanese: '日语', german: '德语', italian: '意大利语', korean: '韩语' };

export function createProgressivePrompt(language: TargetLanguage): ProgressivePrompt {
  const type = ['fill-blank', 'imitation', 'substitution'][Date.now() % 3] as ProgressivePrompt['type'];
  const templates: Record<ProgressivePrompt['type'], { template: string; hint: string }> = {
    'fill-blank': { template: language === 'german' ? 'Ich ___ heute Deutsch.' : '今天我想用目标语言写一句话：___', hint: '补全最自然的表达。' },
    imitation: { template: '请用“先说情境，再说感受”的结构写一句话。', hint: '模仿结构，但表达你自己的内容。' },
    substitution: { template: '把“我喜欢这个”换成更具体的一句话。', hint: '保持核心意思，换一种表达。' },
  };
  return { id: uuidv4(), type, language, instruction: `完成一项${LANGUAGE_NAMES[language]}渐进式练习。`, ...templates[type] };
}

export function createContrastivePrompt(language: TargetLanguage) {
  return { id: uuidv4(), language, instruction: '请用中文写下你真正想表达的意思；我会帮你转成自然的目标语言表达。' };
}

export function createProposedPrompt(language: TargetLanguage, userId: string, context: PromptContext = {}): ProposedPrompt {
  const db = getDatabase();
  const level = getWritingLevel(userId, language);
  let lessonTitle = context.lessonTitle;
  if (context.lessonId) {
    const row = db.prepare('SELECT title FROM lessons WHERE id = ? AND user_id = ? AND language = ?').get(context.lessonId, userId, language) as { title: string } | undefined;
    if (row) lessonTitle = row.title;
  }
  const words = db.prepare(`SELECT word_text FROM review_records WHERE user_id = ? AND language = ? ORDER BY next_review_date ASC LIMIT 3`).all(userId, language) as Array<{ word_text: string }>;
  const requiredWords = words.map((row) => row.word_text);
  const topic = lessonTitle ? `结合课程「${lessonTitle}」的主题` : '结合今天的日常生活';
  return { id: uuidv4(), language, prompt: `${topic}，写 ${level.recommendedDifficulty === 'starter' ? '1–2 句' : '3–5 句'}${LANGUAGE_NAMES[language]}短文。${requiredWords.length ? `如自然可行，请使用：${requiredWords.join('、')}。` : '先从清楚表达一个意思开始。'}`,
    context: { ...context, lessonTitle, requiredWords } };
}

export async function gradeExercise(
  userId: string, mode: ExerciseMode, language: TargetLanguage, draft: string,
  immersionOn: boolean, context: PromptContext | null = null,
): Promise<GradingResult> {
  const level = getWritingLevel(userId, language);
  const feedback = await analyzeWriting({ draft, language, immersionOn, level });
  const record = createWritingRecord(userId, mode, language, draft, feedback, context);
  // 产出侧语法形态/语序/语体弱项回流学习者画像（§14.3 A）
  try {
    if ((!process.env.VITEST || process.env.LEARNER_PROFILE_PATH || process.env.IMMERSO_DATA_DIR) && feedback.feedback.length) {
      recordWritingFeedbackSignals(language, feedback.feedback.map((f) => f.dimension));
    }
  } catch { /* 旁路观测不影响写作评分主链路 */ }
  return { record, isCorrect: mode === 'progressive' ? feedback.feedback.length === 0 : undefined,
    recommendation: level.recommendedDifficulty === 'starter' && mode === 'progressive' ? '你也可以在准备好时试试对照式练习。' : undefined };
}
