// course 域 HTTP API 路由（原 apps/immerso/server/routes/api.js）。
//
// 模块系统：本文件是 TypeScript，编译目标 CommonJS（backend tsconfig：module=commonjs、
// rootDir=./src），因此全文不出现 import.meta.url（CJS 下 TS1343 直接报错），也不出现
// top-level await；相对导入一律不带扩展名，与 src 下既有代码一致。
//
// DIFFICULTIES / KANA_MODES / TONES 为什么走动态 import：
//   这三份预设原定义在 apps/immerso/shared/difficulty.js，是浏览器侧 ESM 模块（内部
//   import packages/shared/index.js 的 curriculum 命名空间）。backend 编译成 CJS 之后
//   没法静态 import 那个 ESM 门面——createRequire 需要 import.meta.url（module=commonjs
//   下被禁），而 reader 的 src 也没有任何引用 apps/immerso 的先例，不引入跨 App 静态依赖。
//   新位置是 src/shared/difficulty.ts（与 apps/immerso/shared 的目录角色对应），值仍取自
//   共享内核 @langrock/shared 的 curriculum 命名空间，与原 ESM 门面完全一致。这里改为运行期
//   动态 import()：只在唯一用到这三份预设的 POST /progress/settings 里按需加载；受「禁止
//   top-level await」约束，import 只能发生在路由处理函数内部，不放模块顶层。
//
// express：目标运行时是 backend 已声明的 express ^4.21.0。原文件没有任何 express 5 专有
// 语法（无通配符路径、无可选参数），Router 面在 express 4 下逐字可用。

import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { publishedSpeech, sendLegacyCourse } from '../public-catalog';
import {
  getProgress, mutate, loadCourses, findCourse, touchActivity, type ProgressData,
} from '../lib/store';
import { extractVocab, grade, isDue } from '../lib/srs';
import { bankVocabulary, courseVocabulary } from '../lib/review-catalog';
import { ensureReaderReady, loadReaderVocab } from '../lib/reader-vocab';
import { judgeComprehension, analyzeTextDemand } from '../comprehension';
import { feedLearnedWords } from '../lib/vocab-feedback';
import { recordCalibration, recordCalibrationSamples, type CalibrationSampleInput } from '../lib/calibration';
import { bootstrapFromReader, loadLearnerProfile, recordDiscourseObservation } from '../lib/learner-profile';
import { computeComprehensionProfile, applyComprehensionFeedback, type OnlineUpdateResult } from '../lib/irt-comprehension';
import { getOrCreateGistQuiz, readGistQuizCache, toPublicGistQuiz, gradeGistQuiz } from '../lib/gist-quiz';
import { expandContexts } from '../context-expand';
import { capabilities as typesafeCapabilities } from '../typesafe';
import { analyzeVideo, analyzeCandidates, userKnownIndex, wordId } from '../library/analyze';
import { buildExport } from '../library/export';
import {
  CoursePackError,
  deleteImportedPack,
  exportCoursePack,
  importCoursePack,
  infoFromPack,
  listImportedPacks,
  packFileName,
  planFromPack,
  readImportedPack,
  resolvePlanLang,
  transcriptFromPack,
} from '../library/course-pack';
import {
  validateProgressSnapshot, summarizeProgress, mergeProgress, buildExportSnapshot,
} from '../lib/merge';
import * as stepfun from '../stepfun';
import { publicStatus, saveConfig, getApiKey } from '../config';
import * as transcriptapi from '../transcriptapi';
import { RUNTIME_DIR } from '../paths';

// TTS 音频磁盘缓存目录（原 import 期常量 TTS_CACHE_DIR）：默认值改用 ../paths 的 RUNTIME_DIR
// 推导（<repo>/var/course/tts-cache），TTS_CACHE_DIR 环境变量可覆写。
// lazy：每次调用读 env，import 期快照会让同进程内的测试串味（改了 env 不生效）。
function ttsCacheDir(): string {
  const override = process.env.TTS_CACHE_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(RUNTIME_DIR, 'tts-cache');
}

export const courseApi = Router();

// 分页上限参数净化：非数字 / 非正数一律回退默认值（避免 limit=-3 被 clamp 成 1 这种意外值）。
function clampLimit(value: unknown, { min = 1, max = 24, def = 12 }: { min?: number; max?: number; def?: number } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// 上游错误码（'HTTP_<状态码>' 之类的字符串码）取出，缺失回落空串。
function errCode(err: unknown): string {
  return String((err as { code?: unknown } | null | undefined)?.code || '');
}

function planLangOrReject(res: Response, courseId?: string): 'ja' | 'de' | null {
  const lang = resolvePlanLang(courseId);
  if (!lang) {
    res.status(400).json({ error: `学习计划目前只支持日语和德语，收到的语种是 ${courseId}`, code: 'PACK_LANG' });
    return null;
  }
  return lang;
}

function wantsOverwrite(value: unknown): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === '1' || raw === 'true' || raw === true;
}

function wantsRecompute(value: unknown): boolean {
  return wantsOverwrite(value);
}


// 错误文案：有 message 取 message，否则整体字符串化（与原有 String(err.message || err) 同口径）。
function errText(err: unknown): string {
  return String((err as { message?: unknown } | null | undefined)?.message || err);
}

courseApi.get('/courses', (req: Request, res: Response) => {
  sendLegacyCourse(req, res, 'courses', loadCourses().courses);
});

courseApi.get('/courses/:courseId', (req: Request, res: Response) => {
  const course = findCourse(req.params.courseId as string);
  if (!course) return res.status(404).json({ error: 'course not found' });
  sendLegacyCourse(req, res, 'course', course);
});

courseApi.get('/courses/:courseId/vocab', (req: Request, res: Response) => {
  const course = findCourse(req.params.courseId as string);
  if (!course) return res.status(404).json({ error: 'course not found' });
  const progress = getProgress();
  const vocab = extractVocab(course).map((item) => ({
    ...item,
    review: progress.review[item.id] || null,
  }));
  res.json({ vocab });
});

courseApi.get('/progress', (_req: Request, res: Response) => {
  res.json({ progress: getProgress() });
});

// 成绩与提交凭据一起落盘，响应丢失时可用同一 ID 取回当前进度。
function saveScore(collection: 'lessons' | 'review', id: string, submissionId: unknown, update: (draft: ProgressData) => void) {
  return mutate((draft) => {
    const stored = draft[collection][id]?.submissionIds;
    const receipts = Array.isArray(stored) ? stored : [];
    const receipt = typeof submissionId === 'string' && submissionId ? submissionId : undefined;
    if (receipt && receipts.includes(receipt)) return;
    update(draft);
    if (receipt) draft[collection][id].submissionIds = [...receipts, receipt];
  });
}

courseApi.post('/progress/lesson', (req: Request, res: Response) => {
  const { lessonId, courseId, score, submissionId } = req.body || {};
  if (!lessonId || !courseId) {
    return res.status(400).json({ error: 'lessonId and courseId are required' });
  }
  // 校验课程/课程存在：否则进度里会堆积查无此课的死条目（线上 progress.json 里
  // 就出现过 en-u1-l1 这样的孤儿记录），统计与导出都会被污染（BUG-R8-01）。
  // 注意：只校验这一入口；/api/progress/import 是数据恢复通道，保持宽松以兼容历史快照。
  const course = loadCourses().courses.find((c: any) => c.id === courseId);
  const lessonExists = course?.units?.some((u: any) => (u.lessons || []).some((l: any) => l.id === lessonId));
  if (!course || !lessonExists) {
    return res.status(404).json({ error: 'lesson not found', code: 'LESSON_NOT_FOUND' });
  }
  const safeScore = Math.min(100, Math.max(0, Number(score) || 0));
  const progress = saveScore('lessons', lessonId, submissionId, (draft) => {
    const prev = draft.lessons[lessonId];
    const best = prev ? Math.max(prev.score, safeScore) : safeScore;
    draft.lessons[lessonId] = { ...prev, courseId, score: best, completedAt: new Date().toISOString() };
    draft.stats.xp += Math.round(safeScore / 10);
    touchActivity(draft);
  });
  res.json({ progress });
});

courseApi.post('/progress/phrase', (req: Request, res: Response) => {
  const { action, phrase } = req.body || {};
  if (!phrase || !phrase.text || !phrase.courseId) {
    return res.status(400).json({ error: 'phrase with text and courseId is required' });
  }
  const progress = mutate((draft: any) => {
    const id = `${phrase.courseId}:${phrase.text.trim().toLowerCase()}`;
    if (action === 'remove') {
      draft.phrases = draft.phrases.filter((p: any) => p.id !== id);
    } else if (!draft.phrases.some((p: any) => p.id === id)) {
      draft.phrases.push({ ...phrase, id, addedAt: new Date().toISOString() });
    }
  });
  res.json({ progress });
});

courseApi.post('/progress/review', (req: Request, res: Response) => {
  const { item, correct, rating, submissionId, enqueueOnly } = req.body || {};
  if (!item || !item.id) {
    return res.status(400).json({ error: 'item with id is required' });
  }
  // rating：'good' | 'hard' | 'again'（F-33 完善：UI 三档评分直通 FSRS 评分档）；
  // 不传时按旧的 boolean correct 归一（向后兼容）。显式传了非法值必须 400，不静默。
  if (rating !== undefined && !['good', 'hard', 'again'].includes(rating)) {
    return res.status(400).json({ error: 'rating must be one of: good, hard, again' });
  }
  const progress = saveScore('review', item.id, submissionId, (draft) => {
    if (enqueueOnly === true && draft.review[item.id]) return;
    draft.review[item.id] = grade(draft.review[item.id], rating !== undefined ? rating : !!correct);
    if (correct) {
      draft.stats.xp += 2;
      touchActivity(draft);
    }
  });
  res.json({ progress });
});

courseApi.post('/progress/settings', async (req: Request, res: Response) => {
  const { dailyGoal, hints, speechRate, voiceURI, difficulty, kanaMode, tone, ttsVoices } = req.body || {};
  // 难度/书写显示/语调三份预设是 ESM 浏览器模块迁来的运行期依赖，按需动态加载（原因见文件头说明）。
  const { DIFFICULTIES, KANA_MODES, TONES } = await import('../../shared/difficulty');
  const progress = mutate((draft: any) => {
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
      const cleaned: Record<string, string> = {};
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
    // 书写显示三档（F-40，设计文档「日语适配」）；非法值静默忽略（与 difficulty 同口径），
    // 避免把设置写成脏值。
    if (kanaMode && KANA_MODES[kanaMode]) {
      draft.settings.kanaMode = kanaMode;
    }
    // 语调变体（F-03）：与 kanaMode 同口径的白名单校验
    if (tone && TONES[tone]) {
      draft.settings.tone = tone;
    }
  });
  res.json({ progress });
});

// 视频学习会话（设计文档 2.4）：记录预习微课结果；完成二刷后把攻克的新词
// 写入 SRS 长期记忆库（review 条目带 source=video，进入到期复习队列）。
courseApi.post('/progress/video-session', (req: Request, res: Response) => {
  const {
    videoId, courseId, words = [], initialCoverage, targetCoverage, rewatchCompleted,
    introMarks, clozeResults, quizResults, rewatchMode, rewatchRating, attribution,
    gistQuiz, grammarPatterns, domains, speechCps, predictedOverall,
  } = req.body || {};
  if (!videoId || !courseId) {
    return res.status(400).json({ error: 'videoId and courseId are required' });
  }
  const course = findCourse(courseId);
  if (!course) return res.status(404).json({ error: 'course not found' });

  // 学习回流结果，随响应返回供前端如实展示「这次词库长了多少」
  let vocabFeedback: ReturnType<typeof feedLearnedWords> | null = null;
  let calibrationRecorded = 0;
  let comprehensionUpdate: OnlineUpdateResult | null = null;

  const cleanWords = (Array.isArray(words) ? words : [])
    .map((w) => ({
      id: typeof w === 'string' ? wordId(courseId, w) : wordId(courseId, String(w?.key || w?.text || '')),
      key: typeof w === 'string' ? String(w).trim() : String(w?.key || w?.text || '').trim(),
      text: String(typeof w === 'string' ? w : (w?.text || w?.key || '')).trim(),
      // 模型当初对这个词的词汇覆盖预测（兼容 understands / vocabCoverage）
      understands: typeof w === 'object' && w !== null && Number.isFinite(Number(w.vocabCoverage ?? w.understands))
        ? Math.min(1, Math.max(0, Number(w.vocabCoverage ?? w.understands)))
        : null,
      jevSource: typeof w === 'object' && w !== null ? String(w.jevSource || '') : '',
    }))
    .filter((w) => w.text);

  const wordByKey = new Map(cleanWords.map((w) => [w.key, w]));
  const safeRewatchMode: 'off' | 'captions' | 'lookup' | undefined =
    rewatchMode === 'off' || rewatchMode === 'captions' || rewatchMode === 'lookup' ? rewatchMode : undefined;
  const safeRating = rewatchRating != null && Number.isFinite(Number(rewatchRating))
    ? Math.min(1, Math.max(0, Number(rewatchRating)))
    : null;
  const safeAttr = Array.isArray(attribution)
    ? attribution.map((a) => String(a || '').trim()).filter(Boolean)
    : [];
  const safeSpeechCps = speechCps != null && Number.isFinite(Number(speechCps)) ? Number(speechCps) : null;
  const safePredOverall = predictedOverall != null && Number.isFinite(Number(predictedOverall))
    ? Math.min(1, Math.max(0, Number(predictedOverall)))
    : null;
  const safeGrammar = Array.isArray(grammarPatterns)
    ? grammarPatterns
      .filter((p) => p && typeof p.id === 'string' && p.id.trim())
      .map((p) => ({ id: String(p.id).trim(), label: String(p.label || p.id), level: Number(p.level) || 1 }))
    : [];
  const safeDomains = Array.isArray(domains) ? domains.map((d) => String(d || '').trim()).filter(Boolean) : [];

  const progress = mutate((draft: any) => {
    const entry = {
      videoId: String(videoId),
      courseId,
      initialCoverage: clampCoverage(initialCoverage),
      targetCoverage: clampCoverage(targetCoverage),
      words: cleanWords.map((w) => w.id),
      rewatchCompleted: !!rewatchCompleted,
      ...(safeRewatchMode ? { rewatchMode: safeRewatchMode } : {}),
      ...(safeRating !== null ? { rewatchRating: safeRating } : {}),
      ...(safeAttr.length ? { attribution: safeAttr } : {}),
      updatedAt: new Date().toISOString(),
    };
    const idx = draft.videoSessions.findIndex(
      (s: any) => s.videoId === entry.videoId && s.courseId === courseId,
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
      try {
        vocabFeedback = feedLearnedWords(cleanWords, courseId);
      } catch (err) {
        vocabFeedback = {
          written: 0, alreadyKnown: 0, skipped: cleanWords.length, available: false,
          error: String((err as Error)?.message || err),
        };
      }
    }
  });

  // Phase 1–3 信号回收与校准落盘（含真实正负样本 + 在线 IRT 参数更新）
  const samples: CalibrationSampleInput[] = [];
  const vidStr = String(videoId || '');

  // 1) 图音初识 introMarks（逐词认识/不认识 → 真实正负样本）
  if (introMarks && typeof introMarks === 'object' && !Array.isArray(introMarks)) {
    for (const [k, mark] of Object.entries(introMarks as Record<string, unknown>)) {
      if (mark !== 'known' && mark !== 'unknown') continue;
      const matched = wordByKey.get(k);
      samples.push({
        courseId,
        videoId: vidStr,
        key: matched?.id || wordId(courseId, k),
        surface: matched?.text || k,
        predicted: matched?.understands ?? null,
        source: matched?.jevSource || 'intro',
        actual: mark === 'known',
        actualType: 'intro_mark',
      });
    }
  }

  // 2) 切片听辨 clozeResults（逐题 ok + 切片语速 → 负样本校准 + comfortCps/θ_d 更新）
  if (Array.isArray(clozeResults)) {
    for (const item of clozeResults) {
      if (!item || typeof item !== 'object') continue;
      const k = String((item as Record<string, unknown>).key || '').trim();
      if (!k) continue;
      const ok = !!(item as Record<string, unknown>).ok;
      const clipCpsRaw = (item as Record<string, unknown>).speechCps;
      const clipCps = clipCpsRaw != null && Number.isFinite(Number(clipCpsRaw)) ? Number(clipCpsRaw) : null;
      const matched = wordByKey.get(k);
      const predRaw = (item as Record<string, unknown>).predicted;
      const pred = predRaw != null && Number.isFinite(Number(predRaw)) ? Number(predRaw) : (matched?.understands ?? null);
      samples.push({
        courseId,
        videoId: vidStr,
        key: matched?.id || wordId(courseId, k),
        surface: String((item as Record<string, unknown>).surface || matched?.text || k),
        predicted: pred,
        source: matched?.jevSource || 'cloze',
        actual: ok,
        actualType: 'cloze',
        speechCps: clipCps,
      });
      if (clipCps !== null) {
        try {
          recordDiscourseObservation(courseId, {
            y: ok ? 0.85 : 0.25,
            speechCps: clipCps,
            understood: ok,
          });
        } catch { /* 旁路观测 */ }
      }
    }
  }

  // 3) 快速复测 quizResults（逐题 ok → 巩固校验信号 + 校准样本）
  if (Array.isArray(quizResults)) {
    for (const item of quizResults) {
      if (!item || typeof item !== 'object') continue;
      const k = String((item as Record<string, unknown>).key || '').trim();
      if (!k) continue;
      const ok = !!(item as Record<string, unknown>).ok;
      const matched = wordByKey.get(k);
      const predRaw = (item as Record<string, unknown>).predicted;
      const pred = predRaw != null && Number.isFinite(Number(predRaw)) ? Number(predRaw) : (matched?.understands ?? null);
      samples.push({
        courseId,
        videoId: vidStr,
        key: matched?.id || wordId(courseId, k),
        surface: String((item as Record<string, unknown>).surface || matched?.text || k),
        predicted: pred,
        source: matched?.jevSource || 'quiz',
        actual: ok,
        actualType: 'quiz',
      });
    }
  }

  // 4) 二刷 1-tap 理解度回执 + 条件残差归因
  if (safeRating !== null) {
    samples.push({
      courseId,
      videoId: vidStr,
      key: `video:${vidStr}`,
      surface: vidStr,
      predicted: safePredOverall,
      source: 'irt',
      actual: safeRating,
      actualType: 'rewatch_rating',
      attribution: safeAttr.length ? safeAttr : undefined,
      speechCps: safeSpeechCps,
    });
  }

  // 5) 可选 L1 中文主旨微测结果
  if (gistQuiz && typeof gistQuiz === 'object' && typeof (gistQuiz as Record<string, unknown>).correct === 'boolean') {
    const correct = !!(gistQuiz as Record<string, unknown>).correct;
    samples.push({
      courseId,
      videoId: vidStr,
      key: `gist:${vidStr}`,
      surface: vidStr,
      predicted: safePredOverall,
      source: 'irt',
      actual: correct ? 1 : 0,
      actualType: 'gist_quiz',
    });
  }

  try {
    if (samples.length) {
      calibrationRecorded = recordCalibrationSamples(samples);
    } else if (rewatchCompleted && cleanWords.length) {
      // 兼容旧客户端：仅传 rewatchCompleted + words 时仍写 rewatch_complete 校准样本
      recordCalibration(courseId, cleanWords, vidStr);
      calibrationRecorded = cleanWords.length;
    }
  } catch { /* 校准记录失败不影响学习闭环 */ }

  // 6) 在线贝叶斯 / Elo 更新学习者画像（θ_g / θ_d / θ_w / comfortCps / 构式账本 / 领域）
  const observedY = safeRating !== null
    ? safeRating
    : (gistQuiz && typeof (gistQuiz as Record<string, unknown>).correct === 'boolean'
      ? ((gistQuiz as Record<string, unknown>).correct ? 1 : 0)
      : (rewatchCompleted
        ? (safeRewatchMode === 'off' ? 0.85 : safeRewatchMode === 'lookup' ? 0.6 : 0.75)
        : null));

  if (observedY !== null && (safeRating !== null || gistQuiz != null || safeGrammar.length || safeDomains.length || safeRewatchMode)) {
    try {
      comprehensionUpdate = applyComprehensionFeedback({
        lang: courseId,
        y: observedY,
        predictedOverall: safePredOverall ?? (clampCoverage(targetCoverage) / 100 || 0.5),
        grammarPatterns: safeGrammar,
        domains: safeDomains,
        speechCps: safeSpeechCps,
        attribution: safeAttr,
        rewatchMode: safeRewatchMode,
      });
    } catch { /* 旁路更新不影响会话提交 */ }
  }

  res.json({ progress, vocabFeedback, calibrationRecorded, comprehensionUpdate });
});

function clampCoverage(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

courseApi.get('/review/due', (req: Request, res: Response) => {
  const { courseId, limit } = req.query as Record<string, string | undefined>;
  const cap = clampLimit(limit, { max: 200, def: 50 }); // BUG-07：上限参数化，默认 50
  const progress = getProgress();
  const catalog = courseVocabulary();
  const scope = courseId ? [catalog.get(courseId) || []] : catalog.values();
  const now = Date.now();
  const learning = [];
  const fresh = [];
  const courseIds = new Set<string>();
  for (const entries of scope) {
    for (const item of entries) {
      courseIds.add(item.id);
      const state = progress.review[item.id];
      if (state) {
        if (isDue(state, now)) learning.push({ ...item, review: state });
      } else if (fresh.length < cap) {
        fresh.push({ ...item, review: null });
      }
    }
  }

  // 存量词库记录只有调度字段。按已加入的 ID 回查公共词库，避免把未加入的词全部列入。
  let bank: ReturnType<typeof bankVocabulary> | undefined;
  for (const [id, state] of Object.entries((progress.review || {}) as Record<string, any>)) {
    if (!state || courseIds.has(id) || !isDue(state, now)) continue;
    const item = state.source === 'video'
      ? { id, courseId: state.courseId, text: state.text, scene: state.scene || '🎬', lang: state.lang, source: 'video' }
      : (bank ??= bankVocabulary()).get(id);
    if (item && (!courseId || item.courseId === courseId)) learning.push({ ...item, review: state });
  }

  learning.sort((a, b) => (a.review.due || 0) - (b.review.due || 0));
  res.json({ items: [...learning, ...fresh].slice(0, cap) });
});

/* ---------------- 语音（StepFun 阶跃星辰） ---------------- */

// 服务端语音能力。浏览器端能力由客户端本地探测后一并呈现。
courseApi.get('/speech/status', (_req: Request, res: Response) => {
  res.json({ stepfun: stepfun.capabilities() });
});

// 文本转语音：优先 StepFun（带磁盘缓存），不支持时返回 501 让客户端降级到浏览器语音。
courseApi.post('/tts', async (req: Request, res: Response) => {
  const { text, lang, speed, voice, tone } = req.body || {};
  // Only default pronunciations of published course utterances can be saved
  // by a standalone deployment. Mounted sessions always have private responses.
  const canShare = !res.get('Cache-Control') && publishedSpeech(text, lang, speed, voice, tone);
  res.set('Cache-Control', 'private, no-store');
  if (!text) return res.status(400).json({ error: 'text is required' });
  if (!stepfun.ttsSupported(lang || 'ja-JP')) {
    return res.status(501).json({ error: 'stepfun-tts-unsupported', lang, fallback: 'browser' });
  }
  try {
    const key = crypto.createHash('sha1')
      .update(`${stepfun.capabilities().models.tts}|${lang}|${speed || 1}|${voice || ''}|${tone || 'neutral'}|vol=${stepfun.DEFAULT_TTS_VOLUME}|${text}`)
      .digest('hex');
    // TTS 音频磁盘缓存目录：默认值由 ../paths 的 RUNTIME_DIR 推导（<repo>/var/course/tts-cache），
    // TTS_CACHE_DIR 可覆写；lazy 读取，vitest 单进程下改 env 才生效。
    const cacheDir = ttsCacheDir();
    const cachePath = path.join(cacheDir, `${key}.mp3`);
    if (fs.existsSync(cachePath)) {
      if (canShare) res.set({ 'Cache-Control': 'public, max-age=86400', 'X-Course-Public-Audio': 'published' });
      res.set('Content-Type', 'audio/mpeg');
      res.set('X-TTS-Cache', 'hit');
      return res.send(fs.readFileSync(cachePath));
    }
    const { buffer } = await stepfun.synthesize(text, lang || 'ja-JP', { speed: speed || 1, voice, tone: tone || 'neutral' });
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cachePath, buffer);
    if (canShare) res.set({ 'Cache-Control': 'public, max-age=86400', 'X-Course-Public-Audio': 'published' });
    res.set('Content-Type', 'audio/mpeg');
    res.set('X-TTS-Cache', 'miss');
    res.send(buffer);
  } catch (err) {
    res.status(502).json({ error: errText(err), fallback: 'browser' });
  }
});

// 语音识别：StepFun 仅支持中英文；日/德返回 501，客户端用浏览器识别或录音自评。
courseApi.post('/asr', async (req: Request, res: Response) => {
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
    res.status(502).json({ error: errText(err), fallback: 'browser' });
  }
});

// 读取 StepFun 配置状态（key 只回掩码，绝不外泄完整值）。
courseApi.get('/speech/config', (_req: Request, res: Response) => {
  res.json({ config: publicStatus() });
});

// 保存设置页提交的 API Key / 模型覆写。
courseApi.post('/speech/config', (req: Request, res: Response) => {
  const { apiKey, transcriptApiKey, ttsModel, ttsVoice, asrModel } = req.body || {};
  // publicStatus() 不接参数（原 JS 里多传的 saveConfig 返回值本就被忽略）：先落盘，再读状态。
  // 钥匙统一（第三批）：saveConfig 委托 ai/config.setProviderConfig 写 var/ai.json，
  // 与阅读器设置页同一事实源；旧 var/course/stepfun.json 只读兼容、不再写。
  saveConfig({ apiKey, transcriptApiKey, ttsModel, ttsVoice, asrModel });
  const status = publicStatus();
  res.json({ config: status, saved: true });
});

// 连接测试：用一句话实际调用一次 TTS，验证 key 与模型可用。
courseApi.post('/speech/test', async (req: Request, res: Response) => {
  const lang = req.body?.lang || 'ja-JP';
  const samples: Record<string, string> = { 'ja-JP': 'こんにちは', 'de-DE': 'Hallo', zh: '你好', en: 'Hello' };
  if (!getApiKey()) {
    return res.json({ ok: false, reason: 'no-key', message: '尚未填写 API Key' });
  }
  try {
    const { buffer } = await stepfun.synthesize(samples[lang] || samples['ja-JP'], lang, { speed: 1 });
    res.json({ ok: true, engine: 'stepfun', bytes: buffer.length, message: `连接成功，已合成 ${buffer.length} 字节音频` });
  } catch (err) {
    res.json({ ok: false, engine: 'stepfun', reason: errCode(err), message: errText(err).slice(0, 300) });
  }
});

/* ---------------- 真实语料库（TranscriptAPI: YouTube 字幕） ---------------- */

courseApi.get('/library/search', async (req: Request, res: Response) => {
  const { q, courseId, limit, captionsOnly } = req.query as Record<string, string | undefined>;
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
    videos.sort((a: any, b: any) => Number(!!b.hasTargetCaptions) - Number(!!a.hasTargetCaptions));
    const withTarget = videos.filter((v: any) => v.hasTargetCaptions).length;
    const only = captionsOnly === '1' || captionsOnly === 'true';
    res.json({
      videos: only ? videos.filter((v: any) => v.hasTargetCaptions) : videos,
      total: videos.length,
      withTarget,
      filtered: only,
    });
  } catch (err) {
    const code = errCode(err);
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: errText(err), code });
  }
});

courseApi.get('/library/transcript', async (req: Request, res: Response) => {
  const { video, courseId } = req.query as Record<string, string | undefined>;
  if (!video) return res.status(400).json({ error: 'video is required' });
  // 与 /api/library/plan 一致：传了 courseId 就必须是真实课程，
  // 否则静默返回默认语种字幕会给出错误语种的素材（R3-01 同类问题）
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  const pack = readImportedPack(video, courseId || null);
  if (pack) return res.json(transcriptFromPack(pack));
  try {
    const course = courseId ? findCourse(courseId) : null;
    const lang = course?.speechLang?.split('-')[0] || '';
    const result = await transcriptapi.getTranscript(video, { language: lang });
    res.json(result);
  } catch (err) {
    const code = errCode(err);
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: errText(err), code });
  }
});

courseApi.post('/library/test', async (_req: Request, res: Response) => {
  res.json(await transcriptapi.testConnection());
});

/* ---------------- 频道追踪（设计文档 §2.4 发现与检索：免费 channel/latest） ---------------- */

// 解析频道句柄/ID（免费）。
courseApi.get('/library/channel', async (req: Request, res: Response) => {
  const { input } = req.query as Record<string, string | undefined>;
  if (!input) return res.status(400).json({ error: 'input is required（@handle 或频道 ID）' });
  try {
    const { channelId, raw } = await transcriptapi.resolveChannel(input);
    if (!channelId) {
      return res.status(404).json({ error: '未找到该频道', code: 'CHANNEL_NOT_FOUND' });
    }
    res.json({ channelId, channel: raw?.channel || raw });
  } catch (err) {
    const code = errCode(err);
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: errText(err), code });
  }
});

// 频道最新视频（免费）：用于持续追踪优质母语频道更新。
courseApi.get('/library/channel/latest', async (req: Request, res: Response) => {
  const { channel, limit } = req.query as Record<string, string | undefined>;
  if (!channel) return res.status(400).json({ error: 'channel is required（频道 ID，非 @handle——请先调 /api/library/channel?input=@handle 解析）', code: 'CHANNEL_REQUIRED' });
  try {
    const result = await transcriptapi.getChannelLatest(channel, {
      limit: clampLimit(limit, { max: 24, def: 12 }),
    });
    res.json(result);
  } catch (err) {
    const code = errCode(err);
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: errText(err), code });
  }
});

/* ---------------- 多设备进度同步（导出 / 导入） ---------------- */

// 导出进度快照（带元数据与摘要，便于另一台设备预览）。
courseApi.get('/progress/export', (_req: Request, res: Response) => {
  const snapshot = buildExportSnapshot(getProgress());
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="langrock-progress.json"');
  res.send(JSON.stringify(snapshot, null, 2));
});

// 导入进度：先校验，再按策略合并（merge 保留双方已学内容 / replace 整体替换）。
courseApi.post('/progress/import', (req: Request, res: Response) => {
  const payload = req.body?.snapshot || req.body?.progress || req.body;
  const strategy = req.body?.strategy === 'replace' ? 'replace' : 'merge';
  const check = validateProgressSnapshot(payload);
  if (!check.ok) {
    return res.status(400).json({ error: '进度文件无法识别', details: check.errors });
  }
  const incoming = payload.progress || payload;
  const preview = summarizeProgress(incoming);
  const progress = mutate((draft: any) => {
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
courseApi.get('/export.jsonl', (_req: Request, res: Response) => {
  try {
    const { jsonl, count, langs } = buildExport();
    res.set('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="langrock-text-items.jsonl"');
    res.set('X-Export-Count', String(count));
    res.set('X-Export-Langs', langs.join(','));
    res.send(jsonl);
  } catch (err) {
    res.status(500).json({ error: errText(err) });
  }
});

// 免费元数据预检：确认字幕语种后再决定是否消耗字幕提取额度（设计文档第 2 步）。
// 模型能力自检：Jev 理解度模型是否就位、当前模型与端点。
// 前端设置页与 /api/v1/status 都靠它如实呈现，避免「配了 key 却静默降级」。
courseApi.get('/models', (_req: Request, res: Response) => {
  res.json({
    typesafe: typesafeCapabilities(),
    stepfun: stepfun.capabilities(),
  });
});

// 语境拓展：给一个词/词组生成 N 个不同语境句（跨情境重复的生成侧）。
courseApi.post('/library/contexts', async (req: Request, res: Response) => {
  const {
    surface, lang = 'ja', hint, count, known = [],
  } = req.body || {};
  if (!surface || typeof surface !== 'string' || !surface.trim()) {
    return res.status(400).json({ error: 'surface is required' });
  }
  try {
    const out = await expandContexts({
      lang: String(lang),
      surface: String(surface).trim(),
      hint: hint ? String(hint) : undefined,
      count: Number(count) || undefined,
      known: Array.isArray(known) ? known.map(String) : [],
    });
    res.json(out);
  } catch (err) {
    res.status(502).json({ error: String((err as Error)?.message || err) });
  }
});

courseApi.get('/library/info', async (req: Request, res: Response) => {
  const { video } = req.query as Record<string, string | undefined>;
  if (!video) return res.status(400).json({ error: 'video is required' });
  const pack = readImportedPack(video);
  if (pack) return res.json(infoFromPack(pack));
  try {
    res.json(await transcriptapi.getVideoInfo(video));
  } catch (err) {
    const code = errCode(err);
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: errText(err), code });
  }
});

// 理解度缺口分析 + 预习微课蓝图（设计文档 2.4）：
// 免费预检字幕语种 → 提取字幕 → 清洗断句 → 与用户已掌握词库做差集 →
// 产出 15–30 个关键生词（含原视频切片定位）与前后理解度预估。
courseApi.get('/library/plan', async (req: Request, res: Response) => {
  const { video, courseId } = req.query as Record<string, string | undefined>;
  if (!video) return res.status(400).json({ error: 'video is required' });
  // 指定了 courseId 就必须是真实课程——否则静默按日语分析会给出错误结论
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  const lang = planLangOrReject(res, courseId);
  if (!lang) return;

  const imported = readImportedPack(video, lang);
  const recompute = wantsRecompute((req.query as Record<string, unknown>).recompute);
  if (imported && !recompute) {
    const resolvedVideoId = imported.course.videoId;
    const session = getProgress().videoSessions.find(
      (s: any) => s.videoId === resolvedVideoId && s.courseId === lang,
    ) || null;
    return res.json(planFromPack(imported, session));
  }

  // 元信息只补全标题和语种警告。提取字幕无需等待预检。
  // 已导入课程包且用户明确选择「按我的词库重算」时，只用包内字幕，不回源 TranscriptAPI。
  let info: any = null;
  let transcript: any;
  try {
    if (imported) {
      info = infoFromPack(imported);
      transcript = transcriptFromPack(imported);
    } else {
      [info, transcript] = await Promise.all([
        transcriptapi.getVideoInfo(video).catch(() => null),
        transcriptapi.getTranscript(video, { language: lang }),
      ]);
    }
  } catch (err) {
    const code = errCode(err);
    // 链接无法解析成视频 ID 属于调用方错误（400），其余按上游状态映射
    if (code === 'BAD_VIDEO') {
      return res.status(400).json({ error: errText(err), code });
    }
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: errText(err), code });
    return;
  }
  let captionWarning: string | null = null;
  const codes = (info?.languages || []).map((l: any) => l.code);
  if (codes.length && !codes.some((c: any) => c === lang || c === `asr-${lang}` || c.startsWith(lang))) {
    captionWarning = `该视频似乎没有 ${lang === 'ja' ? '日语' : '德语'}字幕（可用：${codes.join(', ')}），提取可能失败`;
  }

  const progress = getProgress();
  // reader 侧事实源：真实分词器（Kuromoji 词典，异步加载）+ 词库词级。
  // 必须先 await——词典没就绪时 analyzeVideo 只能回落到规则分词，
  // 「どこでさ」这类碎片会让整块理解度缺口失真（这正是本次重做要消掉的）。
  let readerError: string | null = null;
  try {
    await ensureReaderReady();
  } catch (err) {
    readerError = String((err as Error)?.message || err);
  }
  const readerVocab = loadReaderVocab(lang);
  const knownIndex = userKnownIndex(
    progress, loadCourses().courses, courseId || null, readerVocab.levels,
  );
  // 第一遍：本地启发式产出**完整候选池**（不截断）。
  // 必须判全池而不是只判第一遍的 keyWords——comprehension 会改变打分，
  // 第二遍选出的条目可能与第一遍不同，漏判的条目前端只能显示「懂 —」。
  const pool = analyzeCandidates({
    sentences: transcript.sentences,
    lang,
    knownIndex,
    readerLevels: readerVocab.levels,
  });
  // 第二遍：让 Jev 判「这些我能理解吗、该花多大力气」，再带判定重排。
  // key 缺失/上游故障时 judgeComprehension 内部降级，这里不 try/catch——
  // 它自己保证不抛，否则一个判定服务的故障会整条链路 500。
  const jev = await judgeComprehension({
    lang,
    known: knownIndex.tokens,
    items: pool.keyWords.map((w) => ({
      key: w.key,
      surface: w.surface,
      kind: w.kind,
      tokens: w.tokens,
      readerLevel: w.readerLevel,
    })),
  });
  const comprehension = new Map(
    Object.entries(jev.verdicts).map(([k, v]) => [k, {
      understands: v.understands,
      effort: v.effort,
      effortConfidence: v.effortConfidence,
      source: v.source,
    }]),
  );
  const analysis = analyzeVideo({
    sentences: transcript.sentences,
    lang,
    knownIndex,
    readerLevels: readerVocab.levels,
    comprehension,
  });

  const resolvedVideoId = String(transcript.videoId || transcriptapi.parseVideoId(video) || video);

  // 幂等回收 reader 存量信号（lessons / phrases / 极简版 / 写作反馈 / 发现源），绝不抛错
  try {
    bootstrapFromReader(lang);
  } catch { /* 旁路回收失败不影响主链路 */ }

  // 双侧解耦（§14.2）：文本需求侧绝不接收用户词库，按 <lang>-<videoId> 永久缓存
  const textDemand = await analyzeTextDemand({
    id: resolvedVideoId,
    lang,
    sentences: analysis.sentences,
    grammarPatterns: analysis.grammarPatterns,
    speechCps: analysis.speechCps,
    title: info?.title || transcript.title || null,
  });

  // 合取 IRT 四维综合理解度（§14.4 / §14.5）：词汇通过率 × 非词汇三维生存乘积
  const vocabCoverageRatio = analysis.tokenTotal > 0 ? analysis.knownTokens / analysis.tokenTotal : 1;
  const vocabObservations = Math.max(readerVocab.levels.size, knownIndex.tokens.size);
  const comprehensionProfile = computeComprehensionProfile({
    lang,
    textDemand,
    vocabCoverage: vocabCoverageRatio,
    vocabObservations,
    profile: loadLearnerProfile(lang),
  });

  const session = progress.videoSessions.find(
    (s: any) => s.videoId === resolvedVideoId && s.courseId === lang,
  ) || null;

  // 长视频字幕可能上百句，前端只需要足够定位切片与前若干句，超出部分截断并如实标记。
  const MAX_SENTENCES = 400;
  const sentences = analysis.sentences.slice(0, MAX_SENTENCES);
  const sentencesTruncated = analysis.sentences.length > sentences.length;

  res.json({
    video: {
      videoId: resolvedVideoId,
      title: info?.title || transcript.title || null,
      author: info?.author || transcript.author || null,
      thumbnail: info?.thumbnail || transcript.thumbnail || null,
      duration: info?.duration || null,
      captionLanguages: info?.languages || [],
      cached: !!transcript.cached,
    },
    captionWarning,
    reader: {
      // 供前端如实展示「已掌握词汇到底有没有被算进来」，以及降级原因
      available: readerVocab.available && !readerError,
      error: readerError || readerVocab.error,
      wordCount: readerVocab.levels.size,
    },
    // Jev 词级词汇熟悉度判定：模型可用性、失败原因、token 用量、词库是否被截断
    jev: {
      available: jev.available,
      error: jev.error,
      model: jev.model || null,
      usage: jev.usage || null,
      knownSent: jev.knownSent,
      knownTruncated: jev.knownTruncated,
    },
    textDemand,
    comprehensionProfile,
    analysis: { ...analysis, sentences, sentencesTruncated },
    session,
    ...(imported ? {
      pack: {
        kind: imported.kind,
        version: imported.version,
        exportedAt: imported.exportedAt,
        source: 'pack-recomputed',
      },
    } : {}),
  });
});

/* ---------------- 课程包：自包含字幕 + 学习计划，导入不回源 YouTube ---------------- */

courseApi.get('/library/imported-packs', (_req: Request, res: Response) => {
  res.json({ packs: listImportedPacks() });
});

courseApi.post('/library/import-pack', (req: Request, res: Response) => {
  try {
    const overwrite = wantsOverwrite((req.query as Record<string, unknown>).overwrite);
    const { pack, summary, overwritten } = importCoursePack(req.body, { overwrite });
    res.json({ ok: true, ...summary, overwritten, packKind: pack.kind, version: pack.version });
  } catch (err) {
    if (err instanceof CoursePackError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...(err.details || {}) });
    }
    throw err;
  }
});

courseApi.delete('/library/imported-pack', (req: Request, res: Response) => {
  const { video, courseId } = req.query as Record<string, string | undefined>;
  if (!video) return res.status(400).json({ error: 'video is required' });
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  const lang = planLangOrReject(res, courseId);
  if (!lang) return;
  try {
    const summary = deleteImportedPack(video, lang);
    res.json({ ok: true, ...summary });
  } catch (err) {
    if (err instanceof CoursePackError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    throw err;
  }
});

courseApi.get('/library/export-pack', (req: Request, res: Response) => {
  const { video, courseId } = req.query as Record<string, string | undefined>;
  if (!video) return res.status(400).json({ error: 'video is required' });
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  const lang = planLangOrReject(res, courseId);
  if (!lang) return;
  try {
    const pack = exportCoursePack(video, lang);
    const filename = packFileName(pack.course.lang, pack.course.videoId, pack.course.title);
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    res.json(pack);
  } catch (err) {
    if (err instanceof CoursePackError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    throw err;
  }
});

/* ---------------- 可选 1 题 L1（简体中文）篇章主旨微测（设计文档 §14.3 B #2） ---------------- */

courseApi.get('/library/gist-quiz', async (req: Request, res: Response) => {
  const { video, courseId, title } = req.query as Record<string, string | undefined>;
  if (!video) return res.status(400).json({ error: 'video is required' });
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  const lang = planLangOrReject(res, courseId);
  if (!lang) return;
  const parsedId = transcriptapi.parseVideoId(video) || video;

  // 优先命中永久磁盘缓存，避免重复拉字幕或调模型
  const cached = readGistQuizCache(lang, parsedId);
  if (cached) {
    return res.json({ quiz: toPublicGistQuiz(cached) });
  }

  let sentences: Array<{ text: string }> = [];
  let resolvedTitle = title || null;
  const packed = readImportedPack(video, lang);
  try {
    if (packed) {
      sentences = packed.transcript.sentences;
      resolvedTitle = resolvedTitle || packed.course.title || null;
    } else {
      const transcript = await transcriptapi.getTranscript(video, { language: lang });
      sentences = Array.isArray(transcript?.sentences) ? transcript.sentences : [];
      resolvedTitle = resolvedTitle || transcript?.title || null;
    }
  } catch (err) {
    const code = errCode(err);
    if (code === 'BAD_VIDEO') {
      return res.status(400).json({ error: errText(err), code });
    }
    const status = code.startsWith('HTTP_') ? Number(code.slice(5)) : 502;
    return res.status(status === 400 || status === 401 || status === 429 ? status : 502)
      .json({ error: errText(err), code });
  }

  const quiz = await getOrCreateGistQuiz({
    id: parsedId,
    lang,
    title: resolvedTitle,
    sentences,
  });
  res.json({ quiz: toPublicGistQuiz(quiz) });
});

courseApi.post('/library/gist-quiz/answer', (req: Request, res: Response) => {
  const {
    videoId, courseId = 'ja', selectedIndex, predictedOverall,
    grammarPatterns, domains, speechCps,
  } = req.body || {};
  if (!videoId) return res.status(400).json({ error: 'videoId is required' });
  if (courseId && !findCourse(courseId)) {
    return res.status(404).json({ error: `课程不存在: ${courseId}` });
  }
  const lang = planLangOrReject(res, courseId);
  if (!lang) return;
  const idx = Number(selectedIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
    return res.status(400).json({ error: 'selectedIndex must be an integer between 0 and 3' });
  }
  const quiz = readGistQuizCache(lang, String(videoId));
  if (!quiz) {
    return res.status(404).json({ error: 'gist quiz not found; fetch /api/library/gist-quiz first' });
  }
  const graded = gradeGistQuiz(quiz, idx);
  const pred = predictedOverall != null && Number.isFinite(Number(predictedOverall))
    ? Math.min(1, Math.max(0, Number(predictedOverall)))
    : null;

  try {
    recordCalibrationSamples([{
      courseId: lang,
      videoId: String(videoId),
      key: `gist:${videoId}`,
      surface: quiz.question.slice(0, 80),
      predicted: pred,
      source: 'irt',
      actual: graded.y,
      actualType: 'gist_quiz',
    }]);
  } catch { /* 旁路观测 */ }

  let update: OnlineUpdateResult | null = null;
  try {
    update = applyComprehensionFeedback({
      lang,
      y: graded.y,
      predictedOverall: pred ?? 0.5,
      grammarPatterns: Array.isArray(grammarPatterns) ? grammarPatterns : undefined,
      domains: Array.isArray(domains) ? domains : undefined,
      speechCps: speechCps != null && Number.isFinite(Number(speechCps)) ? Number(speechCps) : null,
    });
  } catch { /* 旁路观测 */ }

  res.json({
    ...graded,
    residual: update?.residual ?? null,
    updatedProfile: update?.updatedProfile ?? null,
  });
});
