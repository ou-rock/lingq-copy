// 可选 1 题 L1（简体中文）篇章主旨微测（设计文档 §14.3 B #2 / Phase 3）。
//
// 为什么用母语（中文）问因果/立场而非单词释义：
//   · 避免把外语产出能力混进理解度测量；
//   · 答对/答错产出最硬的篇章理解客观标签 y ∈ {0, 1}，直接反馈在线 IRT 与 calibration.jsonl；
//   · 按 <lang>-<id>.json 永久缓存，同一视频/课文所有学习者复用，不重复生成计费。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RUNTIME_DIR } from '../paths';
import { chat } from '../../services/llm-client';
import { inferDomainsFromText, type TextDomain } from '../comprehension';

export interface GistQuiz {
  version: string;
  id: string;
  lang: 'ja' | 'de';
  question: string;
  options: [string, string, string, string];
  answerIndex: number;
  explanation: string;
  source: 'llm' | 'heuristic';
  cached?: boolean;
}

export interface PublicGistQuiz {
  id: string;
  lang: 'ja' | 'de';
  question: string;
  options: [string, string, string, string];
  source: 'llm' | 'heuristic';
  cached: boolean;
}

export interface GenerateGistQuizInput {
  id: string;
  lang: string;
  title?: string | null;
  sentences: Array<{ text?: string | null }>;
  domains?: string[];
  noCache?: boolean;
  skipLlm?: boolean;
}

const GIST_VERSION = 'v1';

function cacheDir(): string {
  const override = process.env.GIST_QUIZ_CACHE_DIR?.trim();
  return override ? path.resolve(override) : path.join(RUNTIME_DIR, 'gist-quiz');
}

function safeId(id: string): string {
  const cleaned = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  if (cleaned && cleaned === id) return cleaned;
  const h = crypto.createHash('sha1').update(String(id || '')).digest('hex').slice(0, 12);
  return cleaned ? `${cleaned}-${h}` : h;
}

function cachePath(lang: 'ja' | 'de', id: string): string {
  return path.join(cacheDir(), `${lang}-${safeId(id)}.json`);
}

export function readGistQuizCache(lang: 'ja' | 'de', id: string): GistQuiz | null {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(lang, id), 'utf8')) as Partial<GistQuiz>;
    if (raw?.version !== GIST_VERSION) return null;
    if (!raw.question || !Array.isArray(raw.options) || raw.options.length !== 4) return null;
    const ans = Number(raw.answerIndex);
    if (!Number.isInteger(ans) || ans < 0 || ans > 3) return null;
    return {
      version: GIST_VERSION,
      id: String(raw.id || id),
      lang,
      question: String(raw.question),
      options: [
        String(raw.options[0]),
        String(raw.options[1]),
        String(raw.options[2]),
        String(raw.options[3]),
      ],
      answerIndex: ans,
      explanation: String(raw.explanation || ''),
      source: raw.source === 'llm' ? 'llm' : 'heuristic',
      cached: true,
    };
  } catch {
    return null;
  }
}

function writeGistQuizCache(lang: 'ja' | 'de', id: string, quiz: GistQuiz): void {
  try {
    const dir = cacheDir();
    fs.mkdirSync(dir, { recursive: true });
    const target = cachePath(lang, id);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...quiz, cached: undefined }, null, 2));
    fs.renameSync(tmp, target);
  } catch { /* 缓存写失败不影响主链路 */ }
}

const DOMAIN_GIST_OPTION: Record<TextDomain, string> = {
  news_econ: '聚焦宏观经济、政策动向或公共议题的原因与影响',
  tech: '介绍某项技术原理、数字工具或工程方案的实际应用与局限',
  academic: '围绕某个研究问题展开逻辑论证、数据或观点分析',
  culture: '探讨社会文化现象、历史背景、人文作品或地域生活体验',
  daily: '围绕日常生活情境、个人经历或人际沟通展开叙述与分享',
};

const ALL_DOMAINS: TextDomain[] = ['news_econ', 'tech', 'academic', 'culture', 'daily'];

function heuristicGistQuiz(
  lang: 'ja' | 'de',
  id: string,
  text: string,
  title?: string | null,
  domains?: string[],
): GistQuiz {
  const inferred = (domains?.length ? domains : inferDomainsFromText(`${title || ''} ${text}`)) as TextDomain[];
  const primary: TextDomain = ALL_DOMAINS.includes(inferred[0]) ? inferred[0] : 'daily';
  const distractors = ALL_DOMAINS.filter((d) => d !== primary).slice(0, 3);
  const hashByte = crypto.createHash('sha1').update(`${lang}:${id}`).digest()[0] ?? 0;
  const answerIndex = hashByte % 4;

  const opts: string[] = [];
  let dIdx = 0;
  for (let i = 0; i < 4; i++) {
    if (i === answerIndex) {
      opts.push(DOMAIN_GIST_OPTION[primary]);
    } else {
      opts.push(DOMAIN_GIST_OPTION[distractors[dIdx++]]);
    }
  }

  return {
    version: GIST_VERSION,
    id,
    lang,
    question: '这段内容最核心的讨论主题或表达意图是什么？',
    options: [opts[0], opts[1], opts[2], opts[3]],
    answerIndex,
    explanation: `结合全文语境与主题特征，核心内容属于「${DOMAIN_GIST_OPTION[primary]}」。`,
    source: 'heuristic',
    cached: false,
  };
}

function parseLlmQuiz(raw: string, lang: 'ja' | 'de', id: string): GistQuiz | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    const question = String(obj.question || '').trim();
    const opts = Array.isArray(obj.options) ? obj.options.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const answerIndex = Number(obj.answerIndex);
    const explanation = String(obj.explanation || '').trim();
    if (!question || opts.length !== 4 || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex > 3) {
      return null;
    }
    return {
      version: GIST_VERSION,
      id,
      lang,
      question,
      options: [opts[0], opts[1], opts[2], opts[3]],
      answerIndex,
      explanation: explanation || '请对照原文关键因果与立场句核对。',
      source: 'llm',
      cached: false,
    };
  } catch {
    return null;
  }
}

/**
 * 获取或生成 1 道简体中文四选一主旨/推断微测题（按 <lang>-<id> 永久缓存）。
 */
export async function getOrCreateGistQuiz(input: GenerateGistQuizInput): Promise<GistQuiz> {
  const lang: 'ja' | 'de' = String(input.lang || '').toLowerCase().startsWith('de') ? 'de' : 'ja';
  const id = String(input.id || '').trim();
  if (id && !input.noCache) {
    const hit = readGistQuizCache(lang, id);
    if (hit) return hit;
  }

  const text = input.sentences.map((s) => String(s.text || '').trim()).filter(Boolean).join(lang === 'de' ? ' ' : '');
  const fallback = heuristicGistQuiz(lang, id, text, input.title, input.domains);
  if (!text || input.skipLlm) return fallback;

  let quiz: GistQuiz = fallback;
  try {
    const res = await chat({
      system: [
        '你是一位外语阅读与听力测评专家。根据给定外语字幕/短文，出 1 道「简体中文四选一」主旨/因果/立场推断题。',
        '要求：',
        '1. 问主旨、原因、态度或推断，绝对不要考单个生词释义或字面翻译；',
        '2. 4 个选项长度接近、均有迷惑性，有且仅有 1 个正确答案；',
        '3. 严格输出 JSON，不要 Markdown 围栏或多余文字：',
        '{"question":"...","options":["A","B","C","D"],"answerIndex":0,"explanation":"简短中文解析"}',
      ].join('\n'),
      user: `语种：${lang}\n标题：${input.title || '（无）'}\n文本：\n${text.slice(0, 1800)}`,
      tier: 'flash',
      temperature: 0.2,
      maxTokens: 420,
      label: 'GistMicroQuiz',
    });
    const parsed = parseLlmQuiz(res.content, lang, id);
    if (parsed) quiz = parsed;
  } catch { /* LLM 不可用或超时，回落确定性兜底题 */ }

  if (id && !input.noCache) {
    writeGistQuizCache(lang, id, quiz);
  }
  return quiz;
}

export function toPublicGistQuiz(quiz: GistQuiz): PublicGistQuiz {
  return {
    id: quiz.id,
    lang: quiz.lang,
    question: quiz.question,
    options: quiz.options,
    source: quiz.source,
    cached: !!quiz.cached,
  };
}

export function gradeGistQuiz(
  quiz: GistQuiz,
  selectedIndex: number,
): { correct: boolean; answerIndex: number; explanation: string; y: 0 | 1 } {
  const correct = selectedIndex === quiz.answerIndex;
  return {
    correct,
    answerIndex: quiz.answerIndex,
    explanation: quiz.explanation,
    y: correct ? 1 : 0,
  };
}
