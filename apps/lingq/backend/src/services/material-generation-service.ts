import { Lesson, MaterialLevel, TargetLanguage } from '../types';
import { chat } from './llm-client';
import { saveMaterialText } from './import-service';

const LANGUAGES: Record<TargetLanguage, string> = {
  cantonese: 'Cantonese written in Traditional Chinese',
  japanese: 'Japanese',
  german: 'German',
  italian: 'Italian',
  korean: 'Korean',
};

export const MAX_MATERIAL_PROMPT_LENGTH = 1000;

export async function generateMaterial(
  prompt: string,
  language: TargetLanguage,
  title: string | undefined,
  userId: string | undefined,
  level: MaterialLevel | undefined
): Promise<Lesson[]> {
  const levelInstruction = level && level !== 'unknown'
    ? `Aim for learner level ${level} in vocabulary, syntax, and context.`
    : 'Use clear language with enough context for a language learner.';
  const result = await chat({
    system: [
      `Write one original short reading in ${LANGUAGES[language]} for language practice.`,
      levelInstruction,
      'Use the supplied topic as subject matter. Return the reading body only, in plain text. No title, preamble, explanations, markdown or code.',
    ].join(' '),
    user: JSON.stringify({ topic: prompt }),
    maxTokens: 1500,
    temperature: 0.4,
    timeoutMs: 30_000,
    stepfunModel: 'step-1o-turbo-vision',
    label: 'MaterialGeneration',
  });
  const text = result.content
    .replace(/^```(?:text|plaintext)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/i, '$1')
    .trim();
  if (!text || text.includes('\0') || result.finishReason === 'length' || result.finishReason === 'content_filter') {
    throw new Error('未获得完整的 AI 阅读素材');
  }
  return saveMaterialText(text, language, title || prompt.slice(0, 100), userId, { source: 'ai', level });
}
