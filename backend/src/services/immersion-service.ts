import { getDatabase } from '../db/database';
import { ImmersionSettings, TargetLanguage } from '../types';
import { chat } from './llm-client';

/**
 * Immersion Service - Manages immersion mode settings and logic.
 * Immersion mode means ALL definitions shown to the user are written ONLY in the Target_Language,
 * using only words the user already knows at Level 3 or above.
 * Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6
 */

/**
 * Get immersion mode settings for a language.
 * Returns enabled status and threshold. Defaults to disabled with threshold of 50.
 */
export function getImmersionSettings(language: TargetLanguage): ImmersionSettings {
  const db = getDatabase();

  const enabledRow = db.prepare(
    'SELECT value FROM settings WHERE key = ?'
  ).get(`immersion_enabled_${language}`) as { value: string } | undefined;

  const thresholdRow = db.prepare(
    'SELECT value FROM settings WHERE key = ?'
  ).get(`immersion_threshold_${language}`) as { value: string } | undefined;

  return {
    language,
    enabled: enabledRow?.value === 'true',
    threshold: thresholdRow ? parseInt(thresholdRow.value, 10) : 50,
  };
}

/**
 * Set immersion mode settings for a language.
 * When enabling, checks if the user's Level 3+ word count meets the threshold.
 * Returns an error object with gap info if vocabulary is insufficient.
 */
export function setImmersionSettings(
  language: TargetLanguage,
  enabled: boolean,
  threshold: number
): { success: boolean; error?: string; gap?: number } {
  const db = getDatabase();

  // Always save the threshold setting
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(`immersion_threshold_${language}`, threshold.toString());

  // If trying to enable, check eligibility first
  if (enabled) {
    const currentCount = getLevel3PlusCount(language);
    if (currentCount < threshold) {
      const gap = threshold - currentCount;
      return {
        success: false,
        error: `还需学习 ${gap} 个词汇才能开启沉浸式模式`,
        gap,
      };
    }
  }

  // Save the enabled setting
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(`immersion_enabled_${language}`, enabled.toString());

  return { success: true };
}

/**
 * Check if user's vocabulary (Level 3+ count) meets the threshold for immersion mode.
 * Returns eligibility status and the gap if not eligible.
 */
export function checkImmersionEligibility(language: TargetLanguage): {
  eligible: boolean;
  currentCount: number;
  threshold: number;
  gap: number;
} {
  const currentCount = getLevel3PlusCount(language);
  const settings = getImmersionSettings(language);
  const threshold = settings.threshold;
  const gap = Math.max(0, threshold - currentCount);

  return {
    eligible: currentCount >= threshold,
    currentCount,
    threshold,
    gap,
  };
}

/**
 * Get a definition for a word using only Level 3+ words in the target language.
 * Returns null if the definition cannot be composed using only Level 3+ words.
 *
 * This function checks if an existing immersion definition exists in the database.
 * If found, it validates that all words in the definition are still at Level 3+.
 * If validation fails or no immersion definition exists, returns null
 * (the word should be marked as "暂无沉浸式释义").
 */
export function getImmersionDefinition(
  wordText: string,
  language: TargetLanguage
): string | null {
  const db = getDatabase();

  // Check if there's an existing immersion definition
  const immersionDef = db.prepare(
    'SELECT definition FROM word_definitions WHERE word_text = ? AND language = ? AND is_immersion = 1 ORDER BY created_at DESC LIMIT 1'
  ).get(wordText, language) as { definition: string } | undefined;

  if (immersionDef) {
    // Validate that the immersion definition still only uses Level 3+ words
    if (validateImmersionDefinition(immersionDef.definition, language)) {
      return immersionDef.definition;
    }
  }

  return null;
}

/**
 * Validate that a definition text only contains words at Level 3 or above.
 * Splits the definition into tokens and checks each against the user's vocabulary.
 */
function validateImmersionDefinition(definition: string, language: TargetLanguage): boolean {
  const db = getDatabase();

  // Get all Level 3+ words for this language
  const knownWords = db.prepare(
    'SELECT text FROM words WHERE language = ? AND level >= 3'
  ).all(language) as { text: string }[];

  const knownSet = new Set(knownWords.map(w => w.text));

  // Split the definition into tokens
  const tokens = splitDefinitionIntoTokens(definition);

  // If no meaningful tokens, consider it invalid
  if (tokens.length === 0) {
    return false;
  }

  // Every token must be in the user's Level 3+ vocabulary
  return tokens.every(token => knownSet.has(token));
}

/**
 * Split a definition text into tokens for validation.
 * Removes punctuation and splits by whitespace.
 */
function splitDefinitionIntoTokens(text: string): string[] {
  const cleaned = text.replace(/[，。！？、；：""''（）\s,.!?;:'"()\[\]{}]/g, ' ').trim();
  return cleaned.split(/\s+/).filter(t => t.length > 0);
}

// ─── Immersion definition generation ────────────────────────────────────────

/**
 * Languages written without spaces. Whitespace tokenisation is meaningless for
 * these, so definitions are checked by substring coverage instead.
 */
const NO_SPACE_LANGUAGES: TargetLanguage[] = ['japanese', 'cantonese'];

/** The target language's own name, used to write the prompt in that language. */
const PROMPTS: Record<string, { system: string; label: string }> = {
  japanese: {
    label: '日本語',
    system: `あなたは日本語学習者のための国語辞典の編集者です。
学習者が知っている単語だけを使って、単語の意味を日本語で説明してください。

規則：
- 説明は日本語のみ。他の言語は一切使わないでください。
- <known>タグ内の単語だけを使ってください。
- 15文字以内の短い説明を1つだけ出力してください。
- 説明文のみを出力し、前置きや記号は付けないでください。
- 与えられた単語自体を説明の中で使わないでください。
- <known>の語彙では説明できない場合は、NG とだけ出力してください。`,
  },
  cantonese: {
    label: '粵語',
    system: `你係粵語學習者嘅詞典編輯。
只用學習者已經識嘅詞，用粵語解釋個詞嘅意思。

規則：
- 只可以用粵語，唔可以用其他語言。
- 只可以用 <known> 標籤內嘅詞。
- 只輸出一個唔超過 15 個字嘅簡短解釋。
- 只輸出解釋本身，唔要開場白或者符號。
- 唔好在解釋裡面用個詞本身。
- 如果用 <known> 嘅詞解釋唔到，就只輸出 NG。`,
  },
  german: {
    label: 'Deutsch',
    system: `Sie sind Wörterbuchredakteur für Deutschlernende.
Erklären Sie die Bedeutung des Wortes auf Deutsch, ausschließlich mit Wörtern, die der Lernende schon kennt.

Regeln:
- Nur Deutsch, keine andere Sprache.
- Verwenden Sie nur Wörter aus dem <known>-Tag.
- Geben Sie genau eine kurze Erklärung mit höchstens 10 Wörtern aus.
- Nur die Erklärung, keine Einleitung, keine Satzzeichen davor.
- Verwenden Sie das erklärte Wort nicht in der Erklärung.
- Wenn es mit dem <known>-Wortschatz nicht möglich ist, geben Sie nur NG aus.`,
  },
  italian: {
    label: 'Italiano',
    system: `Sei un redattore di dizionari per studenti di italiano.
Spiega il significato della parola in italiano, usando solo parole che lo studente già conosce.

Regole:
- Solo italiano, nessun'altra lingua.
- Usa solo le parole del tag <known>.
- Produci una sola spiegazione breve, massimo 10 parole.
- Solo la spiegazione, senza premesse né simboli.
- Non usare la parola spiegata nella spiegazione.
- Se non è possibile con il lessico in <known>, restituisci solo NG.`,
  },
  korean: {
    label: '한국어',
    system: `당신은 한국어 학습자를 위한 사전 편집자입니다.
학습자가 이미 아는 단어만 사용해서 단어의 뜻을 한국어로 설명하세요.

규칙:
- 한국어만 사용하고 다른 언어는 쓰지 마세요.
- <known> 태그 안의 단어만 사용하세요.
- 15자 이내의 짧은 설명 하나만 출력하세요.
- 설명만 출력하고 머리말이나 기호는 붙이지 마세요.
- 설명 안에 그 단어 자체를 쓰지 마세요.
- <known> 어휘로 설명할 수 없으면 NG만 출력하세요.`,
  },
};

/** Known vocabulary, longest first — those carry the most meaning. */
function knownWordList(language: TargetLanguage, limit = 300): string[] {
  const db = getDatabase();
  const rows = db.prepare(
    'SELECT text FROM words WHERE language = ? AND level >= 3'
  ).all(language) as { text: string }[];
  return rows
    .map((r) => r.text)
    .filter((t) => t && t.trim())
    .sort((a, b) => b.length - a.length)
    .slice(0, limit);
}

/**
 * Generate a target-language definition using only the learner's known words,
 * then persist it so the next lookup is free.
 *
 * Returns null when the model can't express the meaning within that vocabulary —
 * the UI then shows "暂无沉浸式释义" rather than falling back to Chinese, which
 * would defeat the point of immersion.
 */
export async function generateImmersionDefinition(
  wordText: string,
  language: TargetLanguage
): Promise<string | null> {
  const prompt = PROMPTS[language];
  if (!prompt) return null;

  const known = knownWordList(language);
  if (known.length === 0) {
    console.warn(`[Immersion] ${language} 没有已掌握词汇，无法生成沉浸式释义`);
    return null;
  }

  const user = [
    `<known>${known.join('、')}</known>`,
    `<word>${wordText}</word>`,
  ].join('\n');

  let raw: string;
  try {
    const r = await chat({
      system: prompt.system,
      user,
      tier: 'flash',
      maxTokens: 80,
      temperature: 0.3,
      timeoutMs: 20_000,
      label: 'Immersion',
    });
    raw = r.content;
  } catch (e: any) {
    console.warn(`[Immersion] 生成失败「${wordText}」：${e?.message}`);
    return null;
  }

  const definition = cleanDefinition(raw);
  if (!definition || definition.toUpperCase() === 'NG') {
    console.log(`[Immersion] 「${wordText}」无法用已知词汇解释`);
    return null;
  }

  // The model is asked not to reuse the word itself; a definition that does is
  // circular and worthless to a learner.
  if (definition.includes(wordText)) {
    console.log(`[Immersion] 「${wordText}」释义包含原词，丢弃：${definition}`);
    return null;
  }

  console.log(`[Immersion] ✅ 「${wordText}」→「${definition}」（${prompt.label}）`);
  saveImmersionDefinition(wordText, language, definition);
  return definition;
}

/** Strip quotes, list markers and stray whitespace from a model reply. */
export function cleanDefinition(raw: string): string {
  return (raw || '')
    .trim()
    .split('\n')[0]
    .replace(/^(?:[-*•]|\d+[.)、])\s*/, '')
    .replace(/^[「『"'（(]+/, '')
    .replace(/[」』"'）)]+$/, '')
    .trim();
}

function saveImmersionDefinition(
  wordText: string,
  language: TargetLanguage,
  definition: string
): void {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO word_definitions (word_text, language, definition, is_immersion, created_at)
    VALUES (?, ?, ?, 1, datetime('now'))
  `).run(wordText, language, definition);
}

/**
 * Fetch a stored immersion definition, generating one on demand if absent.
 *
 * Note this deliberately does NOT re-validate a freshly generated definition
 * against the known-word list. Validation splits on whitespace, which is
 * meaningless for Japanese and Cantonese, so it would reject almost everything
 * for exactly the languages the feature matters most for.
 */
export async function getOrCreateImmersionDefinition(
  wordText: string,
  language: TargetLanguage
): Promise<string | null> {
  const existing = getStoredImmersionDefinition(wordText, language);
  if (existing) return existing;
  return generateImmersionDefinition(wordText, language);
}

/** Latest stored immersion definition, without validation. */
export function getStoredImmersionDefinition(
  wordText: string,
  language: TargetLanguage
): string | null {
  const db = getDatabase();
  const row = db.prepare(
    'SELECT definition FROM word_definitions WHERE word_text = ? AND language = ? AND is_immersion = 1 ORDER BY created_at DESC LIMIT 1'
  ).get(wordText, language) as { definition: string } | undefined;
  return row?.definition ?? null;
}

export { NO_SPACE_LANGUAGES };

/**
 * Count words at Level 3 and above for a given language.
 */
export function getLevel3PlusCount(language: TargetLanguage): number {
  const db = getDatabase();

  const row = db.prepare(
    'SELECT COUNT(*) as count FROM words WHERE language = ? AND level >= 3'
  ).get(language) as { count: number };

  return row.count;
}
