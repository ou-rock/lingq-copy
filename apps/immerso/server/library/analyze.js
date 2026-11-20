// 语料分析引擎（设计文档「生产模块」第 4 步 + 2.4 理解度缺口分析的 JS 落地）。
// 设计文档建议 SudachiPy / spaCy 做分词；本仓库为零依赖 Node 服务，
// 这里用同一套确定性轻量规则替代：同一 tokenizer 同时作用于
// 「用户已掌握词」与「视频字幕」，保证匹配口径一致、结果可复现。

/* ---------------- 归一化 ---------------- */

const PUNCT = /[!?。、！？「」『』（）()［］\[\]{},，.;:;:'"“”‘’·…—–\-_/\\|@#$%^&*+=~`]/g;

export function normalizeText(s) {
  return String(s || '')
    .replace(PUNCT, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 功能词（不计入理解度缺口）：日语助词/惯用结尾、德语冠词/介词/代词/助动词。
const JA_FUNCTION_WORDS = new Set([
  'です', 'ます', 'でした', 'ました', 'ません', 'ましょう', 'ください', 'ございます',
  'います', 'あります', 'します', 'しました', 'なる', 'いる', 'おる',
  'こと', 'もの', 'さん', 'くん', 'ちゃん', 'さま',
  'これ', 'それ', 'あれ', 'どの', 'この', 'その', 'あの', 'ここ', 'そこ', 'あそこ', 'どこ',
  'だれ', 'なに', 'なん', 'なんで', 'なぜ', 'いつ', 'どう', 'どんな', 'どんなに',
  'とても', 'ちょっと', 'もう', 'まだ', 'また', 'ずっと', 'きっと', 'たぶん', 'もし',
  'ても', 'のに', 'ように',
  'から', 'まで', 'より', 'ほど', 'など', 'ぐらい', 'ばかり', 'しか', 'こそ', 'でも',
  'けれど', 'けれども', 'それで', 'それから', 'なので', 'そうです', 'でしょう',
  'ね', 'よ', 'ぞ', 'さ', 'わ', 'の', 'は', 'が', 'を', 'に', 'で', 'と', 'も', 'へ', 'や', 'か',
]);

const DE_FUNCTION_WORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'eines', 'einer',
  'und', 'oder', 'aber', 'doch', 'denn', 'weil', 'dass', 'wenn', 'als', 'wie', 'was', 'wer',
  'wen', 'wem', 'wessen', 'wo', 'wann', 'warum', 'wohin', 'woher',
  'ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'mich', 'dich', 'sich', 'uns', 'euch',
  'mir', 'dir', 'ihm', 'ihn', 'man', 'mein', 'dein', 'sein', 'unser', 'euer', 'meine', 'deine',
  'nicht', 'kein', 'keine', 'keinen', 'mit', 'ohne', 'für', 'über', 'unter', 'auf', 'in',
  'im', 'am', 'an', 'ans', 'zu', 'zur', 'zum', 'von', 'vom', 'bei', 'nach', 'vor', 'hinter',
  'neben', 'zwischen', 'durch', 'gegen', 'um', 'auch', 'noch', 'schon', 'nur',
  'ja', 'nein', 'okay', 'bitte', 'danke',
  // 注：heute/morgen/jetzt/hier 等时间地点副词是可教学词汇，刻意不作停用词。
  // 高频助动词/轻动词（教学中不作为「关键生词」）
  'habe', 'hast', 'hat', 'haben', 'habt', 'hatte', 'hatten', 'hättest',
  'ist', 'sind', 'war', 'waren', 'bin', 'bist', 'seid', 'sein',
  'werde', 'wirst', 'wird', 'werden', 'wurde', 'wurden', 'worden',
  'kann', 'kannst', 'könnt', 'können', 'konnte', 'konnten', 'könnte',
  'muss', 'musst', 'müssen', 'musste', 'müsste',
  'soll', 'sollst', 'sollen', 'sollte', 'sollten',
  'will', 'willst', 'wollen', 'wollte',
  'darf', 'dürfen', 'durfte', 'mag', 'magst', 'mögen', 'mochte',
  'möchte', 'möchtest', 'möchten',
  'macht', 'machen', 'machte', 'geht', 'gehen', 'ging',
  'kommt', 'kommen', 'kam', 'sieht', 'sehen', 'sah',
  'sagt', 'sagen', 'gibt', 'geben', 'gab',
  'steht', 'stehen', 'liegt', 'liegen', 'bleibt', 'bleiben',
]);

/* ---------------- 分词 ---------------- */

const CHAR_CLASS = {
  kanji: /[\u4e00-\u9fff\u3400-\u4dbf]/,
  hiragana: /[\u3040-\u309f]/,
  katakana: /[\u30a0-\u30ff\u31f0-\u31ff]/,
  latin: /[a-zäöüß]/i,
  digit: /[0-9０-９]/,
};

// 句中助词（仅剥离词头，避免把「こんにちは」结尾的は或「わたし」的わ切开）。
const JA_LEADING_PARTICLES = new Set([...'はがをにとでもへやのかよねぞさ']);
// 词尾助词（ excluding は —— 「こんにちは」「わたしは」的结尾は是词的一部分）。
const JA_TRAILING_PARTICLES = new Set([...'をがにでもへやのかよねぞさ']);

// 词尾功能词（最长优先剥离）：「をください」→ を，「食べています」→ 食べ。
const JA_TRAILING_FUNCTION = [
  'ください', 'でしょう', 'ましょう', 'ていました', 'ています', 'ていて', 'ている',
  'てある', 'てしまう', 'しまう', 'でした', 'ました', 'ません', 'ます', 'です',
  'する', 'いる', 'ある', 'ない', 'たい', 'そう',
];

// 假名串归一：剥词尾功能词 + 剥词头助词；「こんにちは」「わたしは」这类完整词保持原样。
function normalizeHiraganaRun(run) {
  let s = run;
  for (const suffix of JA_TRAILING_FUNCTION) {
    if (s.length > suffix.length && s.endsWith(suffix)) {
      s = s.slice(0, -suffix.length);
      break;
    }
  }
  while (s.length > 1 && JA_LEADING_PARTICLES.has(s[0])) s = s.slice(1);
  while (s.length > 2 && JA_TRAILING_PARTICLES.has(s[s.length - 1])) s = s.slice(0, -1);
  return s;
}

function charClass(ch) {
  for (const [name, re] of Object.entries(CHAR_CLASS)) {
    if (re.test(ch)) return name;
  }
  return 'other';
}

// 返回 [{surface, key}]；key 为归一化后的匹配键（统一小写）。
export function tokenize(text, lang = 'ja') {
  const src = String(text || '');
  const isDE = String(lang).startsWith('de');
  const tokens = [];
  let buf = '';
  let bufClass = null;

  const emit = (surface, key) => {
    if (!key) return;
    if (isDE) {
      if (key.length < 3 || DE_FUNCTION_WORDS.has(key)) return;
    } else if (JA_FUNCTION_WORDS.has(key)) {
      return;
    }
    if (/^[0-9０-９]+$/.test(key)) return;
    if (!tokens.some((t) => t.key === key)) tokens.push({ surface, key });
  };

  const flush = () => {
    if (!buf) { bufClass = null; return; }
    const cls = bufClass;
    const raw = buf;
    buf = '';
    bufClass = null;
    if (cls === 'hiragana') {
      const norm = normalizeHiraganaRun(raw);
      if (norm.length >= 2) emit(raw, norm.toLowerCase());
      return;
    }
    if (cls === 'kanji') {
      if (raw.length >= 1) emit(raw, raw.toLowerCase());
      return;
    }
    // 片假名（外来语）/ 拉丁：至少 2 字符
    if (raw.length >= 2) emit(raw, raw.toLowerCase());
  };

  for (const ch of src) {
    const cls = charClass(ch);
    if (cls === 'other' || cls === 'digit') { flush(); continue; }
    if (cls !== bufClass) { flush(); bufClass = cls; }
    buf += ch;
  }
  flush();
  return tokens;
}

// 一段文本的匹配键集合（用于把课程/生词簿内容并入「已掌握」）。
export function keysOf(text, lang) {
  return new Set(tokenize(text, lang).map((t) => t.key));
}

/* ---------------- 字幕断句清洗（替代 LLM 合并，确定性规则） ---------------- */

const ENDS_SENTENCE = /[。！？.!?…」』）)]\s*$/;

// 单条字幕内部的多句拆分（F-11 的确定性部分）：YouTube 自动字幕常把
// 两三句话塞进同一条 cue（如 "Tolger. Tolger, du bist Fahlehrer."），
// 不拆会让切片听辨的片段横跨多句、二刷字幕一行显示多句。
// 切点规则：句末标点之后仍有非空白内容即切；德语额外要求标点后是空白，
// 以免误拆 "z.B." 这类无空格的缩写。时间窗按字符数比例分配（无逐句时间戳的近似）。
function splitCueSentences(text, lang) {
  const src = String(text || '');
  const isDE = String(lang).startsWith('de');
  const marks = [...src.matchAll(/[。！？.!?…]+/g)];
  if (marks.length < 2) return [src];

  const cuts = [];
  for (const m of marks) {
    const after = m.index + m[0].length;
    if (after >= src.length) continue;
    const nextCh = src[after];
    if (isDE) {
      // 德语：句末标点 + 空白 才是句子边界（". "）；"z.B." 的点后无空白，不拆
      if (!/\s/.test(nextCh)) continue;
      // 单字母缩写（z.B. / u.a.）的点后虽有空白也不拆
      const before = src.slice(0, m.index);
      if (/[A-Za-zÄÖÜäöüß]$/.test(before) && !/[A-Za-zÄÖÜäöüß]{2}$/.test(before)) continue;
    } else if (!nextCh.trim()) {
      continue;
    }
    cuts.push(after);
  }
  if (!cuts.length) return [src];

  const bounds = [0, ...cuts];
  const out = [];
  for (let i = 0; i < bounds.length; i++) {
    const from = bounds[i];
    const to = i + 1 < bounds.length ? bounds[i + 1] : src.length;
    const seg = src.slice(from, to).trim();
    if (seg) out.push(seg);
  }
  return out.length ? out : [src];
}

// 把一句（可能含多句）按切点拆分，并按字符数比例分配 [start, end] 时间窗。
function pushSplit(cleaned, sentence, lang) {
  const segs = splitCueSentences(sentence.text, lang);
  if (segs.length <= 1 || sentence.start === null || sentence.end === null) {
    cleaned.push({ text: sentence.text.trim(), start: sentence.start, end: sentence.end });
    return;
  }
  const total = sentence.text.length || 1;
  const span = sentence.end - sentence.start;
  let cursor = sentence.start;
  for (const seg of segs) {
    const share = (seg.length / total) * span;
    const segStart = Math.round(cursor * 10) / 10;
    cursor += share;
    const segEnd = Math.round(cursor * 10) / 10;
    cleaned.push({ text: seg, start: segStart, end: Math.max(segEnd, segStart) });
  }
}

// 输入 TranscriptAPI 的句子（{text, start, duration}），输出合并后的完整句
// [{text, start, end}]；end 供前端 YouTube IFrame 精准切片使用。
export function cleanSentences(sentences = [], lang = 'ja', { maxLen = 90 } = {}) {
  const cleaned = [];
  let carry = null;

  const pushCarry = () => {
    if (carry) {
      pushSplit(cleaned, carry, lang);
      carry = null;
    }
  };

  for (const raw of sentences) {
    const text = String(raw?.text || '').trim();
    if (!text) continue;
    const start = Number.isFinite(Number(raw?.start)) ? Number(raw.start) : null;
    const duration = Number.isFinite(Number(raw?.duration)) ? Number(raw.duration) : null;
    const end = start !== null && duration !== null ? start + duration : null;

    if (carry) {
      const gap = start !== null && carry.end !== null ? Math.max(0, start - carry.end) : 0;
      const shouldMerge = gap <= 1.5 && (carry.text.length + text.length) <= maxLen;
      if (shouldMerge) {
        carry.text = `${carry.text}${joiner(lang)}${text}`;
        carry.end = end !== null ? end : carry.end;
        // 已成完整句（句末标点）立即收句，不再要求长度门槛：
        // 对话类视频里「はい。」「そうですね。」这类短句若继续拼下去，
        // 会把多轮对话链成一句，导致切片听辨的片段横跨多轮、字幕列表失真。
        if (ENDS_SENTENCE.test(carry.text)) pushCarry();
        continue;
      }
      pushCarry();
    }

    carry = { text, start, end };
    if (ENDS_SENTENCE.test(text)) pushCarry();
  }
  pushCarry();
  return cleaned;
}

function joiner(lang) {
  return String(lang).startsWith('de') ? ' ' : '';
}

/* ---------------- 用户已掌握词 ---------------- */

const LESSON_PASS_SCORE = 50;
const REVIEW_MASTERED_BOX = 2;

// 汇总用户已掌握内容的匹配键：已完成课程的词汇、生词簿、SRS 中进过 2 盒以上的词。
export function userKnownWords(progress, courses = [], courseId = null) {
  const known = new Set();
  const langOf = (id) => (id === 'de' || id === 'ja' ? id : null);
  const target = courseId ? langOf(courseId) : null;

  const addText = (text, lang) => {
    if (!text) return;
    const norm = normalizeText(text).toLowerCase();
    if (norm) known.add(norm);
    for (const k of keysOf(text, lang)) known.add(k);
  };

  for (const course of courses) {
    if (target && course.id !== target) continue;
    const lang = course.id === 'de' ? 'de' : 'ja';
    for (const unit of course.units || []) {
      for (const lesson of unit.lessons || []) {
        if (!progress?.lessons?.[lesson.id] || progress.lessons[lesson.id].score < LESSON_PASS_SCORE) continue;
        for (const screen of lesson.screens || []) {
          if (screen.text) addText(screen.text, lang);
          if (screen.prompt?.text) addText(screen.prompt.text, lang);
          if (screen.answer && typeof screen.answer === 'string') addText(screen.answer, lang);
          for (const w of screen.words || []) addText(w, lang);
          for (const p of screen.pairs || []) addText(p.text, lang);
        }
      }
    }
  }

  for (const phrase of progress?.phrases || []) {
    if (target && phrase.courseId !== target) continue;
    const lang = phrase.courseId === 'de' || phrase.lang?.startsWith('de') ? 'de' : 'ja';
    addText(phrase.text, lang);
  }

  for (const [id, state] of Object.entries(progress?.review || {})) {
    if ((state?.box || 0) < REVIEW_MASTERED_BOX) continue;
    if (target && !String(id).startsWith(`${target}:`)) continue;
    // review 条目 id 形如 "ja:こんにちは"，文本部分是 id 后缀。
    // wordId() 不做编码，字幕里的 "50%" 一类词会原样落库；decodeURIComponent
    // 遇到孤立 '%' 会抛 URIError，直接把 /api/library/plan 打成 500（BUG-R12-01），
    // 因此解码失败时原样使用该后缀（匹配键本来就是小写原串）。
    let text = String(id).slice(String(id).indexOf(':') + 1);
    try { text = decodeURIComponent(text); } catch { /* 非编码串，原样使用 */ }
    addText(text, target || 'ja');
  }

  return known;
}

/* ---------------- 理解度缺口分析 ---------------- */

// known: userKnownWords() 返回的键集合。
// 返回：清洗后的句子、覆盖率前后值、15–30 个关键生词（含原视频切片定位）。
export function analyzeVideo({
  sentences = [],
  lang = 'ja',
  known = new Set(),
  min = 15,
  max = 30,
} = {}) {
  const cleaned = cleanSentences(sentences, lang);
  const unknown = new Map(); // key -> {surface, count, clips: []}
  let total = 0;
  let covered = 0;

  cleaned.forEach((sentence, index) => {
    for (const token of tokenize(sentence.text, lang)) {
      total += 1;
      const isKnown = known.has(token.key) || coveredByKnownPhrase(token.key, known);
      if (isKnown) {
        covered += 1;
        continue;
      }
      if (!unknown.has(token.key)) {
        unknown.set(token.key, { key: token.key, surface: token.surface, count: 0, clips: [] });
      }
      const entry = unknown.get(token.key);
      entry.count += 1;
      if (entry.clips.length < 3 && sentence.start !== null) {
        entry.clips.push({ start: sentence.start, end: sentence.end, sentenceIndex: index });
      }
    }
  });

  const ranked = [...unknown.values()].sort(
    (a, b) => b.count - a.count || a.key.localeCompare(b.key),
  );
  const take = Math.min(max, Math.max(min, ranked.length));
  const keyWords = ranked.slice(0, take);

  const learnedWeight = keyWords.reduce((sum, w) => sum + w.count, 0);
  const coverageBefore = total ? Math.round((covered / total) * 100) : 0;
  const coverageAfter = total
    ? Math.min(100, Math.round(((covered + learnedWeight) / total) * 100))
    : 0;

  return {
    lang,
    sentenceCount: cleaned.length,
    tokenTotal: total,
    knownTokens: covered,
    unknownTokenCount: ranked.length,
    coverageBefore,
    coverageAfter,
    keyWords,
    sentences: cleaned,
  };
}

// 已知短语可能覆盖多个 token（如「こんにちは」本身是完整短语），做一次包含判断。
function coveredByKnownPhrase(key, known) {
  if (known.has(key)) return true;
  for (const phrase of known) {
    if (phrase.length > key.length && phrase.includes(key)) return true;
  }
  return false;
}

// 关键生词的稳定 ID（与 SRS review 条目 id 口径一致：`<lang>:<word>`）。
export function wordId(lang, key) {
  return `${lang}:${key}`;
}
