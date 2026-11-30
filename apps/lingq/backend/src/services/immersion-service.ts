import { log } from '../logging';
import { getDatabase } from '../db/database';
import { ImmersionSettings, TargetLanguage } from '../types';
import { chat } from './llm-client';

const NO_SPACE_LANGUAGES: TargetLanguage[] = ['japanese', 'cantonese'];

interface ImmersionPrompt {
  label: string;
  system: string;
}

const PROMPTS: Record<TargetLanguage, ImmersionPrompt> = {
  japanese: {
    label: '日本語',
    system: `あなたは日本語チューターです。
与えられた単語の「日本語での説明（言い換え）」を 1 行で作成してください。

【厳格ルール】
1. 説明文は <known> タグに列挙された学習済みの単語と、助詞・助動詞・基本文法（〜です、〜ます、〜こと、〜もの等）だけを使って書いてください。
2. <known> にない名詞・動詞・形容詞は 1 文字たりとも使ってはいけません。
3. 説明文の中に <word> 自身の単語を含めてはいけません（循環定義の禁止）。
4. 候補となる説明文が作れない場合は「NG」とだけ出力してください。
5. 出力は説明文または「NG」の 1 行のみ。解説・記号・Markdown は禁止。`,
  },
  cantonese: {
    label: '粵語',
    system: `你係粵語導師。
請用粵語（廣東話口語）為指定詞語寫 1 句解釋/替換表達。

【嚴格規則】
1. 解釋文必須只使用 <known> 標籤中已掌握嘅詞語，加上常見助詞/膠著語素（嘅、喺、同、用、嚟、噉等）。
2. 唔可以使用任何未在 <known> 出現嘅實詞。
3. 解釋文內決不可以包含 <word> 本身（禁止循環定義）。
4. 如果無法用已知詞語解釋，請只輸出「NG」。
5. 只輸出解釋文或「NG」，禁止任何 Markdown 或多餘文字。`,
  },
  german: {
    label: 'Deutsch',
    system: `Du bist ein Deutschlehrer.
Erkläre das Wort in EINEM kurzen deutschen Satz.

REGELN:
1. Verwende NUR Wörter aus der Liste <known>, ergänzt durch einfache Grammatikwörter (der/die/das, in, ist, ein, etc.).
2. Benutze KEINE Wörter ausserhalb von <known>.
3. Benutze NICHT das Wort aus <word> selbst in der Erklärung.
4. Wenn eine Erklärung nicht möglich ist, antworte NUR mit "NG".
5. Gib NUR die Erklärung oder "NG" aus. Keine Anmerkungen.`,
  },
  italian: {
    label: 'Italiano',
    system: `Sei un insegnante di italiano.
Spiega la parola in UNA sola breve frase in italiano.

REGOLE:
1. Usa SOLO le parole presenti nella lista <known>, oltre alle parole grammaticali di base (il/la, in, è, un, etc.).
2. NON usare parole al di fuori di <known>.
3. NON usare la parola <word> stessa nella spiegazione.
4. Se non è possibile spiegare la parola, rispondi SOLO con "NG".
5. Restituisci SOLO la spiegazione o "NG".`,
  },
  korean: {
    label: '한국어',
    system: `당신은 한국어 튜터입니다.
지정된 단어의 뜻을 한국어로 한 문장으로 설명하세요.

[엄격 규칙]
1. 설명은 <known> 태그에 제공된 단어와 기본 조사/어미만 사용하여 작성하세요.
2. <known>에 없는 실사(명사, 동사, 형용사 등)는 절대로 사용하지 마세요.
3. 설명 안에 <word> 단어 자체를 포함하지 마세요 (순환 정의 금지).
4. 설명할 수 없다면 오직 "NG"만 출력하세요.
5. 오직 설명 문장 또는 "NG"만 출력하세요.`,
  },
};


/**
 * Get immersion mode settings for a language.
 * Returns enabled status and threshold. Defaults to disabled with threshold of 50.
 */
export function getImmersionSettings(
  language: TargetLanguage,
  userId?: string
): ImmersionSettings {
  const db = getDatabase();

  let enabledSql = 'SELECT value FROM settings WHERE key = ?';
  const enabledParams: any[] = [`immersion_enabled_${language}`];
  if (userId) {
    enabledSql += ' AND user_id = ?';
    enabledParams.push(userId);
  }

  let thresholdSql = 'SELECT value FROM settings WHERE key = ?';
  const thresholdParams: any[] = [`immersion_threshold_${language}`];
  if (userId) {
    thresholdSql += ' AND user_id = ?';
    thresholdParams.push(userId);
  }

  const enabledRow = db.prepare(enabledSql).get(...enabledParams) as { value: string } | undefined;
  const thresholdRow = db.prepare(thresholdSql).get(...thresholdParams) as { value: string } | undefined;

  return {
    language,
    enabled: enabledRow?.value === 'true',
    threshold: thresholdRow ? parseInt(thresholdRow.value, 10) : 50,
  };
}

export function setImmersionSettings(
  language: TargetLanguage,
  enabled: boolean,
  threshold: number,
  userId?: string
): { success: boolean; error?: string; gap?: number } {
  const db = getDatabase();

  db.prepare(`
    INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `).run(userId || null, `immersion_threshold_${language}`, threshold.toString());

  if (enabled) {
    const currentCount = getLevel3PlusCount(language, userId);
    if (currentCount < threshold) {
      const gap = threshold - currentCount;
      return {
        success: false,
        error: `还需学习 ${gap} 个词汇才能开启沉浸式模式`,
        gap,
      };
    }
  }

  db.prepare(`
    INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `).run(userId || null, `immersion_enabled_${language}`, enabled.toString());

  return { success: true };
}

export function checkImmersionEligibility(
  language: TargetLanguage,
  userId?: string
): {
  eligible: boolean;
  currentCount: number;
  threshold: number;
  gap: number;
} {
  const currentCount = getLevel3PlusCount(language, userId);
  const settings = getImmersionSettings(language, userId);
  const threshold = settings.threshold;
  const gap = Math.max(0, threshold - currentCount);

  return {
    eligible: currentCount >= threshold,
    currentCount,
    threshold,
    gap,
  };
}

export function getImmersionDefinition(
  wordText: string,
  language: TargetLanguage,
  userId?: string
): string | null {
  const db = getDatabase();

  let query = 'SELECT definition FROM word_definitions WHERE word_text = ? AND language = ? AND is_immersion = 1';
  const params: any[] = [wordText, language];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }
  query += ' ORDER BY created_at DESC LIMIT 1';

  const immersionDef = db.prepare(query).get(...params) as { definition: string } | undefined;

  if (immersionDef) {
    if (validateImmersionDefinition(immersionDef.definition, language, userId)) {
      return immersionDef.definition;
    }
  }

  return null;
}

function validateImmersionDefinition(
  definition: string,
  language: TargetLanguage,
  userId?: string
): boolean {
  const db = getDatabase();

  let query = 'SELECT text FROM words WHERE language = ? AND level >= 3';
  const params: any[] = [language];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const knownWords = db.prepare(query).all(...params) as { text: string }[];
  const knownSet = new Set(knownWords.map((w) => w.text));

  const tokens = splitDefinitionIntoTokens(definition);
  if (tokens.length === 0) return false;

  return tokens.every((token) => knownSet.has(token));
}

function splitDefinitionIntoTokens(text: string): string[] {
  const cleaned = text.replace(/[，。！？、；：""''（）\s,.!?;:'"()\[\]{}]/g, ' ').trim();
  return cleaned.split(/\s+/).filter((t) => t.length > 0);
}

function knownWordList(language: TargetLanguage, limit = 300, userId?: string): string[] {
  const db = getDatabase();
  let query = 'SELECT text FROM words WHERE language = ? AND level >= 3';
  const params: any[] = [language];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const rows = db.prepare(query).all(...params) as { text: string }[];
  return rows
    .map((r) => r.text)
    .filter((t) => t && t.trim())
    .sort((a, b) => b.length - a.length)
    .slice(0, limit);
}

export async function generateImmersionDefinition(
  wordText: string,
  language: TargetLanguage,
  userId?: string
): Promise<string | null> {
  const prompt = PROMPTS[language];
  if (!prompt) return null;

  const known = knownWordList(language, 300, userId);
  if (known.length === 0) {
    log.debug('OPERATION_TRACE', { operation: 'immersion-definition', reason: 'no-vocabulary' });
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
  } catch {
    log.warn('OPERATION_DEGRADED', { operation: 'immersion-definition', reason: 'upstream-failed' });
    return null;
  }

  const definition = cleanDefinition(raw);
  if (!definition || definition.toUpperCase() === 'NG') {
    log.debug('OPERATION_TRACE', { operation: 'immersion-definition', reason: 'no-result' });
    return null;
  }

  if (definition.includes(wordText)) {
    log.debug('OPERATION_TRACE', { operation: 'immersion-definition', reason: 'self-reference' });
    return null;
  }

  saveImmersionDefinition(wordText, language, definition, userId);
  log.debug('OPERATION_TRACE', { operation: 'immersion-definition', reason: 'generated' });
  return definition;
}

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
  definition: string,
  userId?: string
): void {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO word_definitions (user_id, word_text, language, definition, is_immersion, created_at)
    VALUES (?, ?, ?, ?, 1, datetime('now'))
  `).run(userId || null, wordText, language, definition);
}

export async function getOrCreateImmersionDefinition(
  wordText: string,
  language: TargetLanguage,
  userId?: string
): Promise<string | null> {
  const existing = getStoredImmersionDefinition(wordText, language, userId);
  if (existing) return existing;
  return generateImmersionDefinition(wordText, language, userId);
}

export function getStoredImmersionDefinition(
  wordText: string,
  language: TargetLanguage,
  userId?: string
): string | null {
  const db = getDatabase();
  let query = 'SELECT definition FROM word_definitions WHERE word_text = ? AND language = ? AND is_immersion = 1';
  const params: any[] = [wordText, language];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }
  query += ' ORDER BY created_at DESC LIMIT 1';

  const row = db.prepare(query).get(...params) as { definition: string } | undefined;
  return row?.definition ?? null;
}

export { NO_SPACE_LANGUAGES };

export function getLevel3PlusCount(language: TargetLanguage, userId?: string): number {
  const db = getDatabase();
  let query = 'SELECT COUNT(*) as count FROM words WHERE language = ? AND level >= 3';
  const params: any[] = [language];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const row = db.prepare(query).get(...params) as { count: number };
  return row.count;
}

