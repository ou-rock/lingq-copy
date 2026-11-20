// 融合层 Bridge（端口 3300）——LingQ × Immerso 深度集成服务。
//
// 定位：不修改两个应用的任何代码，以「受信内部服务」身份把两者的能力编织起来：
//   - Immerso 的 YouTube 采集/断句/StepFun 语音（HTTP :3210）
//   - LingQ 的课程导入/分词/阅读/复习调度（直接导入 dist 服务）
//
// 端点：
//   GET  /                     统一门户页
//   GET  /api/bridge/status    双应用健康 + 能力矩阵
//   POST /api/bridge/youtube-lesson   YouTube 视频 → LingQ 课程（核心闭环）
//   GET  /api/bridge/review-today     统一今日复习（LingQ SRS + Immerso Leitner）
//   POST /api/bridge/tts             共享 StepFun 发音代理
//   GET  /api/bridge/search          YouTube 语料搜索（Immerso 富化）
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { immerso } from './lib/immerso-client.mjs';
import {
  lingqAvailable, lingqLoadError, createLingqLesson, lingqDueCards, toLingqLang,
} from './lib/lingq-bridge.mjs';
import { toSrt, toPlainText } from './lib/srt.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.BRIDGE_PORT || 3300);

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const LANG_LABEL = { ja: '日语', de: '德语' };

/* ---------------- 健康与能力 ---------------- */

app.get('/api/bridge/status', async (_req, res) => {
  const [immersoHealth] = await Promise.all([immerso.health()]);
  res.json({
    bridge: { ok: true, port: PORT },
    immerso: immersoHealth,
    lingq: {
      ok: lingqAvailable(),
      error: lingqLoadError(),
      hint: lingqAvailable() ? null : '请先在 apps/lingq 执行 npm run build:backend',
    },
    apps: {
      lingqWeb: 'http://127.0.0.1:5173',
      lingqApi: 'http://127.0.0.1:3001',
      immerso: immerso.base,
    },
  });
});

/* ---------------- 核心闭环：YouTube → LingQ 课程 ---------------- */

app.post('/api/bridge/youtube-lesson', async (req, res) => {
  const { video, courseId = 'ja', userId, mode = 'srt' } = req.body || {};
  if (!video) return res.status(400).json({ error: 'video is required（YouTube ID 或链接）' });

  try {
    // 1) Immerso：字幕采集（免费端点 + 断句清洗 + 语种指定）
    const transcript = await immerso.transcript(video, courseId);
    const sentences = transcript.sentences || [];
    if (!sentences.length) {
      return res.status(422).json({ error: '该视频没有可用字幕' });
    }

    // 2) 转换为 LingQ 原生导入格式
    const title = transcript.title || `YouTube ${video}`;
    const content = mode === 'text' ? toPlainText(sentences) : toSrt(sentences);

    // 3) LingQ：创建课程（自动分词/振假名/阅读数据入库）
    const lesson = createLingqLesson({
      text: content,
      lang: courseId,
      title: `${title}${mode === 'srt' ? '（字幕课）' : ''}`,
      userId,
    });

    res.json({
      ok: true,
      lesson: {
        id: lesson.id,
        title: lesson.title,
        language: lesson.language,
        url: `http://127.0.0.1:5173/lesson/${lesson.id}`,
      },
      source: {
        videoId: transcript.videoId || video,
        title,
        lang: transcript.lang || courseId,
        sentences: sentences.length,
        cached: !!transcript.cached,
      },
      flow: 'immerso-transcript → srt → lingq-import',
    });
  } catch (err) {
    const msg = String(err.message || err);
    const status = msg.includes('Immerso 502') || msg.includes('Immerso 4') ? 502 : 500;
    res.status(status).json({ error: msg });
  }
});

/* ---------------- 统一今日复习 ---------------- */

app.get('/api/bridge/review-today', async (req, res) => {
  const { courseId = 'ja', userId } = req.query;
  const items = [];

  // LingQ 到期闪卡（其 SRS）
  try {
    for (const card of lingqDueCards(courseId, userId)) {
      items.push({
        source: 'lingq',
        id: card.id || card.word_id || String(card.term || Math.random()),
        text: card.term || card.word || card.text || '',
        lang: courseId,
        url: card.id ? `http://127.0.0.1:5173/review` : null,
      });
    }
  } catch { /* LingQ 不可用时不阻塞 */ }

  // Immerso 到期词（Leitner，含课程词汇与视频攻克词）
  try {
    const due = await immerso.dueReviews(courseId);
    for (const item of due.items || []) {
      items.push({
        source: item.source === 'video' ? 'immerso-video' : 'immerso',
        id: item.id,
        text: item.text,
        scene: item.scene,
        lang: courseId,
      });
    }
  } catch { /* Immerso 不可用时不阻塞 */ }

  res.json({
    date: new Date().toISOString().slice(0, 10),
    courseId,
    total: items.length,
    bySource: items.reduce((acc, i) => ({ ...acc, [i.source]: (acc[i.source] || 0) + 1 }), {}),
    items,
  });
});

/* ---------------- 共享发音（StepFun） ---------------- */

app.post('/api/bridge/tts', async (req, res) => {
  const { text, lang = 'ja-JP', speed = 1 } = req.body || {};
  if (!text) return res.status(400).json({ error: 'text is required' });
  try {
    const upstream = await fetch(`${immerso.base}/api/tts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, lang, speed }),
      signal: AbortSignal.timeout(30000),
    });
    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      return res.status(upstream.status).json({ error: data.error || 'tts failed', fallback: data.fallback || 'browser' });
    }
    res.set('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (err) {
    res.status(502).json({ error: String(err.message || err) });
  }
});

/* ---------------- 语料搜索（门户用） ---------------- */

app.get('/api/bridge/search', async (req, res) => {
  const { q, courseId = 'ja' } = req.query;
  if (!q) return res.status(400).json({ error: 'q is required' });
  try {
    const data = await immerso.search(q, courseId, 12);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: String(err.message || err) });
  }
});

app.use((req, res) => {
  res.status(404).json({ error: 'not found', path: req.path });
});

app.listen(PORT, () => {
  console.log(`融合层 Bridge 已启动: http://127.0.0.1:${PORT}`);
  console.log(`  LingQ 服务: ${lingqAvailable() ? '✅ 已接入 dist' : '⚠️  ' + lingqLoadError()}`);
});

export default app;
