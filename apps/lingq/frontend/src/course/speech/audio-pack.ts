// 音频离线包（Audio Companion 轻量版，设计文档 ADR-3 / 路线图）：
// 从 apps/immerso/public/js/audio-pack.js 移植。
// 把整门课程的发音预先合成一遍，由 Service Worker 写入音频缓存，
// 之后无网络也能播放这些发音（离线复习可用）。
import { fetchCourses, fetchShard } from '../api/api';
import type { Course } from '../types';

// 收集一门课程的全部可发音文本（去重，保序）。
export function collectSpeakableTexts(course: Course): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (text: unknown) => {
    const t = String(text || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const unit of course?.units || []) {
    for (const lesson of unit.lessons || []) {
      for (const screen of lesson.screens || []) {
        add(screen.text);
        add(screen.prompt?.text);
        if (typeof screen.answer === 'string') add(screen.answer);
        for (const w of screen.words || []) add(w);
        for (const p of screen.pairs || []) add(p.text);
      }
    }
  }
  for (const story of course?.stories || []) {
    for (const sentence of story.sentences || []) add(sentence.text);
  }
  return out;
}

export interface SynthesizeProgress {
  done: number;
  total: number;
  text: string;
  ok: number;
  failed: number;
}

// 逐条请求 TTS（Service Worker 会顺手缓存）。返回 { total, ok, failed }。
// 抽出来便于测试：给定文本数组即可跑完整计数/进度/续传语义。
export async function synthesizeAll(texts: string[], {
  lang = 'ja-JP',
  speed = 1,
  onProgress,
}: {
  lang?: string;
  speed?: number;
  onProgress?: (p: SynthesizeProgress) => void;
} = {}): Promise<{ total: number; ok: number; failed: number }> {
  const list = (texts || []).filter(Boolean);
  let ok = 0;
  let failed = 0;
  for (let i = 0; i < list.length; i++) {
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: list[i], lang, speed }),
      });
      // 501 = StepFun 不支持该语言（德语 MVP 走浏览器语音），不算失败
      if (res.ok && res.headers.get('X-Course-Offline-Audio') === 'stored') ok += 1;
      else if (res.status === 501) failed += 0;
      else failed += 1;
    } catch {
      failed += 1; // 网络中断：已缓存的条目不受影响，重试即可续传
    }
    onProgress?.({ done: i + 1, total: list.length, text: list[i], ok, failed });
  }
  return { total: list.length, ok, failed };
}

export async function downloadCourseAudio(courseId: string, {
  speed = 1,
  onProgress,
}: {
  speed?: number;
  onProgress?: (p: SynthesizeProgress) => void;
} = {}): Promise<{ total: number; ok: number; failed: number }> {
  const courses = await fetchCourses();
  const course = courses.find((c) => c.id === courseId);
  if (!course) throw new Error(`课程不存在: ${courseId}`);
  const texts = course.audioShard ? await fetchShard<string[]>(course.audioShard) : collectSpeakableTexts(course);
  return synthesizeAll(texts, { lang: course.speechLang, speed, onProgress });
}

// 当前 Service Worker 是否已接管（否则刷新一次页面让缓存生效）。
export async function swReady(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!reg?.active;
}
