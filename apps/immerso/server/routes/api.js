import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getProgress, mutate, loadCourses, findCourse, touchActivity,
} from '../data/store.js';
import { extractVocab, grade, isDue } from '../data/srs.js';
import { analyzeVideo, userKnownWords, wordId } from '../library/analyze.js';
import { buildExport } from '../library/export.js';
import {
  validateProgressSnapshot, summarizeProgress, mergeProgress, buildExportSnapshot,
} from '../data/merge.js';
import { DIFFICULTIES } from '../../shared/difficulty.js';
import * as stepfun from '../stepfun.js';
import { publicStatus, saveConfig, getApiKey } from '../config.js';
import * as transcriptapi from '../transcriptapi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TTS_CACHE_DIR = process.env.TTS_CACHE_DIR
  ? path.resolve(process.env.TTS_CACHE_DIR)
  : path.join(__dirname, '..', 'data', 'tts-cache');

export const api = Router();

// 分页上限参数净化：非数字 / 非正数一律回退默认值（避免 limit=-3 被 clamp 成 1 这种意外值）。
function clampLimit(value, { min = 1, max = 24, def = 12 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(max, Math.max(min, Math.round(n)));
}

api.get('/courses', (_req, res) => {
  res.json({ courses: loadCourses().courses });
});

api.get('/courses/:courseId', (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return res.status(404).json({ error: 'course not found' });
  res.json({ course });
});

api.get('/courses/:courseId/vocab', (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return res.status(404).json({ error: 'course not found' });
  const progress = getProgress();
  const vocab = extractVocab(course).map((item) => ({
    ...item,
    review: progress.review[item.id] || null,
  }));
  res.json({ vocab });
});

api.get('/progress', (_req, res) => {
  res.json({ progress: getProgress() });
});

api.post('/progress/lesson', (req, res) => {
  const { lessonId, courseId, score } = req.body || {};
  if (!lessonId || !courseId) {
    return res.status(400).json({ error: 'lessonId and courseId are required' });
  }
  // 校验课程/课程存在：否则进度里会堆积查无此课的死条目（线上 progress.json 里
  // 就出现过 en-u1-l1 这样的孤儿记录），统计与导出都会被污染（BUG-R8-01）。
  // 注意：只校验这一入口；/api/progress/import 是数据恢复通道，保持宽松以兼容历史快照。
  const course = loadCourses().courses.find((c) => c.id === courseId);
  const lessonExists = course?.units?.some((u) => (u.lessons || []).some((l) => l.id === lessonId));
  if (!course || !lessonExists) {
    return res.status(404).json({ error: 'lesson not found', code: 'LESSON_NOT_FOUND' });
  }
  const safeScore = Math.min(100, Math.max(0, Number(score) || 0));
  const progress = mutate((draft) => {
    const prev = draft.lessons[lessonId];
    const best = prev ? Math.max(prev.score, safeScore) : safeScore;
    draft.lessons[lessonId] = { courseId, score: best, completedAt: new Date().toISOString() };
    draft.stats.xp += Math.round(safeScore / 10);
    touchActivity(draft);
  });
  res.json({ progress });
});

api.post('/progress/phrase', (req, res) => {
  const { action, phrase } = req.body || {};
  if (!phrase || !phrase.text || !phrase.courseId) {
    return res.status(400).json({ error: 'phrase with text and courseId is required' });
  }
  const progress = mutate((draft) => {
    const id = `${phrase.courseId}:${phrase.text.trim().toLowerCase()}`;
    if (action === 'remove') {
      draft.phrases = draft.phrases.filter((p) => p.id !== id);
    } else if (!draft.phrases.some((p) => p.id === id)) {
      draft.phrases.push({ ...phrase, id, addedAt: new Date().toISOString() });
    }
  });
  res.json({ progress });
});

api.post('/progress/review', (req, res) => {
  const { item, correct } = req.body || {};
  if (!item || !item.id) {
    return res.status(400).json({ error: 'item with id is required' });
  }
  const progress = mutate((draft) => {
    draft.review[item.id] = grade(draft.review[item.id], !!correct);
    if (correct) {
      draft.stats.xp += 2;
      touchActivity(draft);
    }
  });
  res.json({ progress });
});

api.post('/progress/settings', (req, res) => {
  const { dailyGoal, hints, speechRate, voiceURI, difficulty, ttsVoices } = req.body || {};
  const progress = mutate((draft) => {
    if (Number.isFinite(Number(dailyGoal)) && Number(dailyGoal) > 0) {
      draft.stats.dailyGoal = Math.round(Number(dailyGoal));
    }
    if (typeof hints === 'boolean') draft.settings.hints = hints;
    if (Number.isFinite(Number(speechRate)) && Number(speechRate) > 0) {
      draft.settings.speechRate = Number(speechRate);
    }
    if (voiceURI !== undefined) draft.settings.voiceURI = voiceURI;
    if (ttsVoices && typeof ttsVoices === 'object' && !Array.isArray(ttsVoices)) {
      // 只保留非空字符串值；传空串等价于清除该语种配置
      const cleaned = {};
      for (const [lang, id] of Object.entries(ttsVoices)) {
        if (typeof id === 'string' && id.trim()) cleaned[lang] = id.trim();
      }
      draft.settings.ttsVoices = cleaned;
    }
    // 难度是「语速 + 辅助标识」的预设（设计文档 2.2）；未显式给出的字段按预设落地。
    if (difficulty && DIFFICULTIES[difficulty]) {
      draft.settings.difficulty = difficulty;
      const preset = DIFFICULTIES[difficulty];
      if (typeof hints !== 'boolean') draft.settings.hints = preset.hints;
      if (!Number.isFinite(Number(speechRate))) draft.settings.speechRate = preset.speed;
    }
  });
  res.json({ progress });
});

// 视频学习会话（设计文档 2.4）：记录预习微课结果；完成二刷后把攻克的新词
// 写入 SRS 长期记忆库（review 条目带 source=video，进入到期复习队列）。
api.post('/progress/video-session', (req, res) => {
  const { videoId, courseId, words = [], initialCoverage, targetCoverage, rewatchCompleted } = req.body || {};
  if (!videoId || !courseId) {
    return res.status(400).json({ error: 'videoId and courseId are required' });
  }
  const course = findCourse(courseId);
  if (!course) return res.status(404).json({ error: 'course not found' });

  const cleanWords = (Array.isArray(words) ? words : [])
    .map((w) => ({
      id: typeof w === 'string' ? wordId(courseId, w) : wordId(courseId, String(w?.key || w?.text || '')),
      text: String(typeof w === 'string' ? w : (w?.text || w?.key || '')).trim(),
    }))
    .filter((w) => w.text);

  const progress = mutate((draft) => {
    const entry = {
      videoId: String(videoId),
      courseId,
      initialCoverage: clampCoverage(initialCoverage),
      targetCoverage: clampCoverage(targetCoverage),
      words: cleanWords.map((w) => w.id),
      rewatchCompleted: !!rewatchCompleted,
      updatedAt: new Date().toISOString(),
    };
    const idx = draft.videoSessions.findIndex(
      (s) => s.videoId === entry.videoId && s.courseId === courseId,
    );
    if (idx >= 0) draft.videoSessions[idx] = { ...draft.videoSessions[idx], ...entry };
    else draft.videoSessions.push({ ...entry, createdAt: entry.updatedAt });

    if (entry.rewatchCompleted) {
      for (const w of cleanWords) {
        draft.review[w.id] = {
          ...grade(draft.review[w.id], true),
          courseId,
          text: w.text,
          scene: '🎬',
          lang: course.speechLang,
          source: 'video',
        };
      }
      draft.stats.xp += cleanWords.length * 2;
      touchActivity(draft);
    }
  });
  res.json({ progress });
});

function clampCoverage(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

api.get('/review/due', (req, res) => {
  const { courseId, limit } = req.query;
  const cap = clampLimit(limit, { max: 200, def: 50 }); // BUG-07：上限参数化，默认 50
  const progress = getProgress();
  const courses = loadCourses().courses;
  const scope = courseId ? courses.filter((c) => c.id === courseId) : courses;
  const now = Date.now();
  const items = [];
  for (const course of scope) {
    for (const item of extractVocab(course)) {
      const state = progress.review[item.id];
      if (isDue(state, now)) {
        items.push({ ...item, review: state || null });
      }
    }
  }
  items.sort((a, b) => (a.review?.due || 0) - (b.review?.due || 0));
  const vocabIds = new Set(items.map((i) => i.id));

  // 视频闭环攻克的新词不在课程词表内，补进入期队列（自动写入长期记忆库）。
  for (const [id, state] of Object.entries(progress.review || {})) {
    if (vocabIds.has(id) || state?.source !== 'video') continue;
    if (!isDue(state, now)) continue;
    items.push({
      id,
      courseId: state.courseId,
      text: state.text,
      scene: state.scene || '🎬',
      lang: state.lang,
      source: 'video',
      review: state,
    });
  }

  // 已在学的词条（有复习状态）优先，全新词条补足——避免词库变大后
  // 到期复习被「从未学过的新词」挤出队列。
  const learning = items.filter((i) => i.review).sort((a, b) => (a.review?.due || 0) - (b.review?.due || 0));
  const fresh = items.filter((i) => !i.review);
  res.json({ items: [...learning, ...fresh].slice(0, cap) });
});

/* ---------------- 语音（StepFun 阶跃星辰） ---------------- */

// 服务端语音能力。浏览器端能力由客户端本地探测后一并呈现。
api.get('/speech/status', (_req, res) => {
  res.json({ stepfun: stepfun.capabilities() });
});

// 文本转语音：优先 StepFun（带磁盘缓存），不支持时返回 501 让客户端降级到浏览器语音。
api.post('/tts', async (req, res) => {
  const { text, lang, speed, voice } = req.body || {};
  if (!text) return res.status(400).json({ error: 'text is required' });
  if (!stepfun.ttsSupported(lang || 'ja-JP')) {
    return res.status(501).json({ error: 'stepfun-tts-unsupported', lang, fallback: 'browser' });
  }
  try {
    const key = crypto.createHash('sha1')
      .update(`${stepfun.capabilities().models.tts}|${lang}|${speed || 1}|${voice || ''}|${text}`)
      .digest('hex');
    const cachePath = path.join(TTS_CACHE_DIR, `${key}.mp3`);
    if (fs.existsSync(cachePath)) {
      res.set('Content-Type', 'audio/mpeg');
      res.set('X-TTS-Cache', 'hit');
      return res.send(fs.readFileSync(cachePath));
    }
    const { buffer } = await stepfun.synthesize(text, lang || 'ja-JP', { speed: speed || 1, voice });
    fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
    fs.writeFileSync(cachePath, buffer);
    res.set('Content-Type', 'audio/mpeg');
    res.set('X-TTS-Cache', 'miss');
    res.send(buffer);
  } catch (err) {
    res.status(502).json({ error: String(err.message || err), fallback: 'browser' });
  }
});

// 语音识别：StepFun 仅支持中英文；日/德返回 501，客户端用浏览器识别或录音自评。
api.post('/asr', async (req, res) => {
  const { audio, mime, lang } = req.body || {};
  if (!audio) return res.status(400).json({ error: 'audio(base64) is required' });
  if (!stepfun.asrSupported(lang || 'zh')) {
    return res.status(501).json({ error: 'stepfun-asr-unsupported', lang, fallback: 'browser' });
  }
  try {
    const buffer = Buffer.from(audio, 'base64');
    const { text } = await stepfun.transcribe(buffer, mime || 'audio/webm', lang);
    res.json({ text, engine: 'stepfun' });
  } catch (err) {
    res.status(502).json({ error: String(err.message || err), fallback: 'browser' });
  }
});

// 读取 StepFun 配置状态（key 只回掩码，绝不外泄完整值）。
api.get('/speech/config', (_req, res) => {
  res.json({ config: publicStatus() });
});

// 保存设置页提交的 API Key / 模型覆写。
api.post('/speech/config', (req, res) => {
  const { apiKey, transcriptApiKey, ttsModel, ttsVoice, asrModel } = req.body || {};
  const status = publicStatus(saveConfig({ apiKey, transcriptApiKey, ttsModel, ttsVoice, asrModel }));
  res.json({ config: status, saved: true });
});

// 连接测试：用一句话实际调用一次 TTS，验证 key 与模型可用。
api.post('/speech/test', async (req, res) => {
  const lang = req.body?.lang || 'ja-JP';
  const samples = { 'ja-JP': 'こんにちは', 'de-DE': 'Hallo', zh: '你好', en: 'Hello' };
  if (!getApiKey()) {
    return res.json({ ok: false, reason: 'no-key', message: '尚未填写 API Key' });
  }
  try {
    const { buffer } = await stepfun.synthesize(samples[lang] || samples['ja-JP'], lang, { speed: 1 });
    res.json({ ok: true, engine: 'stepfun', bytes: buffer.length, message: `连接成功，已合成 ${buffer.length} 字节音频` });
  } catch (err) {
    res.json({ ok: false, engine: 'stepfun', reason: String(err.code || ''), message: String(err.message || err).slice(0, 300) });
  }
});

/* ---------------- 真实语料库（TranscriptAPI: YouTube 字幕） ---------------- */

api.get('/library/search', async (req, res) => {
  const { q, courseId, limit, captionsOnly } = req.query;
  if (!q) return res.status(400).json({ error: 'q is required' });
  try {
    const result = await transcriptapi.searchVideos(q, {
      limit: clampLimit(limit, { max: 24, def: 12 }),
    });
    const course = courseId ? findCourse(courseId) : null;
    const langPrefix = course?.speechLang?.split('-')[0] || '';
    // info 接口免费：给搜索结果补充真实字幕语种，解决「搜出来什么都有」。
    const videos = langPrefix
      ? await transcriptapi.enrichWithCaptions(result.videos, langPrefix)
      : result.videos;
    // 有目标语字幕的排前面，其余保持原顺序。
    videos.sort((a, b) => Number(!!b.hasTargetCaptions) - Number(!!a.hasTargetCaptions));
    const withTarget = videos.filter((v) => v.hasTargetCaptions).length;
    const only = captionsOnly === '1' || captionsOnly === 'true';
    res.json({
      videos: only ? videos.filter((v) => v.hasTargetCaptions) : videos,
      total: videos.length,
      withTarget,
      filtered: only,
    });
  } catch (err) {
    const status = String(err.code || '').startsWith('HTTP_') ? Number(String(err.code).slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: String(err.message || err), code: String(err.code || '') });
  }
});

api.get('/library/transcript', async (req, res) => {
  const { video, courseId } = req.query;
  if (!video) return res.status(400).json({ error: 'video is required' });
  // 与 /api/library/plan 一致：传了 courseId 就必须是真实课程，
  // 否则静默返回默认语种字幕会给出错误语种的素材（R3-01 同类问题）
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  try {
    const course = courseId ? findCourse(courseId) : null;
    const lang = course?.speechLang?.split('-')[0] || '';
    const result = await transcriptapi.getTranscript(video, { language: lang });
    res.json(result);
  } catch (err) {
    const status = String(err.code || '').startsWith('HTTP_') ? Number(String(err.code).slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: String(err.message || err), code: String(err.code || '') });
  }
});

api.post('/library/test', async (_req, res) => {
  res.json(await transcriptapi.testConnection());
});

/* ---------------- 频道追踪（设计文档 §2.4 发现与检索：免费 channel/latest） ---------------- */

// 解析频道句柄/ID（免费）。
api.get('/library/channel', async (req, res) => {
  const { input } = req.query;
  if (!input) return res.status(400).json({ error: 'input is required（@handle 或频道 ID）' });
  try {
    const { channelId, raw } = await transcriptapi.resolveChannel(input);
    if (!channelId) {
      return res.status(404).json({ error: '未找到该频道', code: 'CHANNEL_NOT_FOUND' });
    }
    res.json({ channelId, channel: raw?.channel || raw });
  } catch (err) {
    const status = String(err.code || '').startsWith('HTTP_') ? Number(String(err.code).slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: String(err.message || err), code: String(err.code || '') });
  }
});

// 频道最新视频（免费）：用于持续追踪优质母语频道更新。
api.get('/library/channel/latest', async (req, res) => {
  const { channel, limit } = req.query;
  if (!channel) return res.status(400).json({ error: 'channel is required（频道 ID，非 @handle——请先调 /api/library/channel?input=@handle 解析）', code: 'CHANNEL_REQUIRED' });
  try {
    const result = await transcriptapi.getChannelLatest(channel, {
      limit: clampLimit(limit, { max: 24, def: 12 }),
    });
    res.json(result);
  } catch (err) {
    const status = String(err.code || '').startsWith('HTTP_') ? Number(String(err.code).slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: String(err.message || err), code: String(err.code || '') });
  }
});
/* ---------------- 多设备进度同步（导出 / 导入） ---------------- */

// 导出进度快照（带元数据与摘要，便于另一台设备预览）。
api.get('/progress/export', (_req, res) => {
  const snapshot = buildExportSnapshot(getProgress());
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="immerso-progress.json"');
  res.send(JSON.stringify(snapshot, null, 2));
});

// 导入进度：先校验，再按策略合并（merge 保留双方已学内容 / replace 整体替换）。
api.post('/progress/import', (req, res) => {
  const payload = req.body?.snapshot || req.body?.progress || req.body;
  const strategy = req.body?.strategy === 'replace' ? 'replace' : 'merge';
  const check = validateProgressSnapshot(payload);
  if (!check.ok) {
    return res.status(400).json({ error: '进度文件无法识别', details: check.errors });
  }
  const incoming = payload.progress || payload;
  const preview = summarizeProgress(incoming);
  const progress = mutate((draft) => {
    const merged = mergeProgress(draft, incoming, strategy);
    // 只保留「本机设备相关」的语音偏好（音色/系统发音音色因机器而异）；
    // 学习偏好（难度/辅助标识/语速）随文件同步，否则多设备同步后设置永远对不上。
    const local = draft.settings || {};
    Object.assign(draft, merged, {
      settings: {
        ...merged.settings,
        voiceURI: local.voiceURI ?? null,
        ttsVoices: local.ttsVoices || {},
      },
    });
  });
  res.json({ progress, imported: preview, strategy });
});

// JSONL 交换层（设计文档 4.2）：课程资产快照导出，字段对齐 text_items 表。
api.get('/export.jsonl', (_req, res) => {
  try {
    const { jsonl, count, langs } = buildExport();
    res.set('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="immerso-text-items.jsonl"');
    res.set('X-Export-Count', String(count));
    res.set('X-Export-Langs', langs.join(','));
    res.send(jsonl);
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

// 免费元数据预检：确认字幕语种后再决定是否消耗字幕提取额度（设计文档第 2 步）。
api.get('/library/info', async (req, res) => {
  const { video } = req.query;
  if (!video) return res.status(400).json({ error: 'video is required' });
  try {
    res.json(await transcriptapi.getVideoInfo(video));
  } catch (err) {
    const status = String(err.code || '').startsWith('HTTP_') ? Number(String(err.code).slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: String(err.message || err), code: String(err.code || '') });
  }
});

// 理解度缺口分析 + 预习微课蓝图（设计文档 2.4）：
// 免费预检字幕语种 → 提取字幕 → 清洗断句 → 与用户已掌握词库做差集 →
// 产出 15–30 个关键生词（含原视频切片定位）与前后理解度预估。
api.get('/library/plan', async (req, res) => {
  const { video, courseId } = req.query;
  if (!video) return res.status(400).json({ error: 'video is required' });
  // 指定了 courseId 就必须是真实课程——否则静默按日语分析会给出错误结论
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  const lang = courseId === 'de' ? 'de' : 'ja';

  // 第 1 步：免费预检（失败不阻塞，字幕提取自带错误透传）
  let info = null;
  let captionWarning = null;
  try {
    info = await transcriptapi.getVideoInfo(video);
    const codes = (info.languages || []).map((l) => l.code);
    if (codes.length && !codes.some((c) => c === lang || c === `asr-${lang}` || c.startsWith(lang))) {
      captionWarning = `该视频似乎没有 ${lang === 'ja' ? '日语' : '德语'}字幕（可用：${codes.join(', ')}），提取可能失败`;
    }
  } catch { /* 预检失败时继续，由字幕接口给出真实错误 */ }

  let transcript;
  try {
    transcript = await transcriptapi.getTranscript(video, { language: lang });
  } catch (err) {
    const code = String(err.code || '');
    // 链接无法解析成视频 ID 属于调用方错误（400），其余按上游状态映射
    if (code === 'BAD_VIDEO') {
      return res.status(400).json({ error: String(err.message || err), code });
    }
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: String(err.message || err), code });
    return;
  }

  const progress = getProgress();
  const known = userKnownWords(progress, loadCourses().courses, courseId || null);
  const analysis = analyzeVideo({ sentences: transcript.sentences, lang, known });

  const session = progress.videoSessions.find(
    (s) => s.videoId === (transcript.videoId || transcriptapi.parseVideoId(video)) && s.courseId === lang,
  ) || null;

  // 长视频字幕可能上百句，前端只需要足够定位切片与前若干句，超出部分截断并如实标记。
  const MAX_SENTENCES = 400;
  const sentences = analysis.sentences.slice(0, MAX_SENTENCES);
  const sentencesTruncated = analysis.sentences.length > sentences.length;

  res.json({
    video: {
      videoId: transcript.videoId || transcriptapi.parseVideoId(video),
      title: info?.title || transcript.title || null,
      author: info?.author || transcript.author || null,
      thumbnail: info?.thumbnail || transcript.thumbnail || null,
      duration: info?.duration || null,
      captionLanguages: info?.languages || [],
      cached: !!transcript.cached,
    },
    captionWarning,
    analysis: { ...analysis, sentences, sentencesTruncated },
    session,
  });
});
