import fs from 'node:fs';
import path from 'node:path';
import { CONTENT_DIR, COURSES_PATH } from '../paths';
import { extractVocab } from './srs';
import { loadCourses } from './store';

// 课程包可在运行时替换。只复用同一版本的公共词表，不在此缓存账号或复习调度。
function catalogIndex<T>(file: string, index: () => T): () => T {
  let previous: fs.Stats | undefined;
  let value: T;
  return () => {
    const stat = fs.statSync(file);
    if (!previous || previous.ino !== stat.ino || previous.ctimeMs !== stat.ctimeMs ||
        previous.mtimeMs !== stat.mtimeMs || previous.size !== stat.size) {
      value = index();
      previous = stat;
    }
    return value;
  };
}

export const courseVocabulary = catalogIndex(COURSES_PATH, () =>
  new Map(loadCourses().courses.map(course => [course.id, extractVocab(course)])));

interface BankWord { id: string; text: string; scene?: string; speechLang?: string }
interface BankLanguage { speechLang?: string; words: BankWord[] }
interface BankCard { id: string; text: string; scene?: string; lang?: string; courseId: string }

const bankFile = path.join(CONTENT_DIR, 'vocab-bank.json');
const readBank = catalogIndex(bankFile, () => {
  const bank: { languages: Record<string, BankLanguage> } = JSON.parse(fs.readFileSync(bankFile, 'utf8'));
  const byId = new Map<string, BankCard>();
  for (const [courseId, language] of Object.entries(bank.languages)) {
    for (const word of language.words) {
      byId.set(word.id, { id: word.id, courseId, text: word.text, scene: word.scene, lang: word.speechLang || language.speechLang });
    }
  }
  return byId;
});

export function bankVocabulary(): ReadonlyMap<string, BankCard> {
  try {
    return readBank();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw error;
  }
}
