// 字幕句子 → SRT 转换：把 Immerso 的 [{text,start,duration}] 转成 LingQ
// 导入管线原生支持的 SRT 格式（保留毫秒级时间戳，阅读器可逐句定位发音）。

function pad(n, width = 2) {
  return String(Math.floor(n)).padStart(width, '0');
}

export function srtTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${pad(h)}:${pad(m)}:${pad(sec)},${pad(ms, 3)}`;
}

// sentences: [{text, start, duration}]；返回 SRT 文本。
export function toSrt(sentences) {
  return (sentences || [])
    .filter((s) => s && String(s.text || '').trim())
    .map((s, i) => {
      const start = Number(s.start) || 0;
      const end = start + (Number(s.duration) || 0);
      return `${i + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${String(s.text).trim()}\n`;
    })
    .join('\n');
}

// 纯文本版（无时间戳）：适合 importText 的普通课程导入。
export function toPlainText(sentences) {
  return (sentences || [])
    .filter((s) => s && String(s.text || '').trim())
    .map((s) => String(s.text).trim())
    .join('\n');
}

const SRT_TS_RE = /^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}$/;

/** 从原始 SRT 文本中剥离序号与时间戳，仅保留字幕正文行。 */
export function stripSrtTimestamps(rawText) {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (SRT_TS_RE.test(trimmed)) continue;
    if (/^\d+$/.test(trimmed) && i + 1 < lines.length && SRT_TS_RE.test(lines[i + 1].trim())) {
      continue;
    }
    out.push(trimmed);
  }
  return out;
}

const CJK_LANGS = new Set(['ja', 'zh', 'japanese', 'cantonese']);
const TERMINAL_RE = /[。！？.!?…]+$/;
const JA_CLAUSE_END_RE = /(?:ました|でした|ません|でしょう|ですね|ですよ|でしたよ|だった|です|ます)$/;
const JA_CONTINUATIVE_START_RE = /^(?:が|けど|けれど|けれども|ので|から|し|て|と|の|を|に|は|も|で|へ|より|ながら|たり|ば)/;

/**
 * 将截断的字幕片段（[{text, start, duration}] 或 string[]）合并成通顺完整的句子与段落，
 * 不含任何时间戳与序号，作为无 LLM 时的确定性合并/兜底。
 */
export function mergeSubtitleSentences(sentences, lang = 'ja') {
  const isCjk = CJK_LANGS.has(String(lang || 'ja').toLowerCase());
  const cues = [];
  for (const item of sentences || []) {
    if (typeof item === 'string') {
      for (const line of stripSrtTimestamps(item)) {
        cues.push({ text: line, start: null, duration: null });
      }
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const raw = String(item.text || '').trim();
    if (!raw) continue;
    const cleaned = stripSrtTimestamps(raw).join(isCjk ? '' : ' ').trim();
    if (!cleaned) continue;
    cues.push({
      text: cleaned,
      start: Number.isFinite(Number(item.start)) ? Number(item.start) : null,
      duration: Number.isFinite(Number(item.duration)) ? Number(item.duration) : null,
    });
  }
  if (!cues.length) return '';

  const joinedSentences = [];
  let buf = '';
  for (let i = 0; i < cues.length; i++) {
    const cur = cues[i];
    const next = cues[i + 1];
    if (!buf) {
      buf = cur.text;
    } else if (isCjk) {
      buf += cur.text;
    } else {
      buf += ' ' + cur.text;
    }

    const hasTerminal = TERMINAL_RE.test(buf);
    const gap =
      next && cur.start !== null && cur.duration !== null && next.start !== null
        ? next.start - (cur.start + cur.duration)
        : 0;
    const isJaEnd =
      isCjk &&
      JA_CLAUSE_END_RE.test(buf) &&
      (!next || !JA_CONTINUATIVE_START_RE.test(next.text));

    if (hasTerminal || isJaEnd || (gap >= 0.9 && buf.length >= 14) || buf.length >= (isCjk ? 48 : 130)) {
      const finalized = !hasTerminal && isCjk ? `${buf}。` : buf;
      joinedSentences.push(finalized);
      buf = '';
    }
  }
  if (buf) {
    joinedSentences.push(isCjk && !TERMINAL_RE.test(buf) ? `${buf}。` : buf);
  }

  // 每句占一行（表达一个完整意思即可），方便阅读器逐句朗读与翻译
  return joinedSentences.join('\n');
}
