// 客户端全局状态：进度、设置、当前课程。
import { fetchProgress, postSettings } from './api.js';

const state = {
  courses: [],
  progress: null,
  settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: {} },
  ready: false,
};

const listeners = new Set();

export function getState() {
  return state;
}

export function onStateChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) fn(state);
}

export async function initState(courses) {
  state.courses = courses;
  const { progress } = await fetchProgress();
  state.progress = progress;
  if (progress?.settings) {
    state.settings = { ...state.settings, ...progress.settings };
  }
  state.ready = true;
  emit();
}

export function setProgress(progress) {
  if (!progress) return;
  state.progress = progress;
  if (progress.settings) state.settings = { ...state.settings, ...progress.settings };
  emit();
}

export async function updateSettings(patch) {
  const next = { ...state.settings, ...patch };
  state.settings = next;
  emit();
  const progress = await postSettings(patch);
  if (progress) setProgress(progress);
}

export function lessonDone(lessonId) {
  return !!state.progress?.lessons?.[lessonId];
}

export function lessonScore(lessonId) {
  return state.progress?.lessons?.[lessonId]?.score ?? null;
}

export function courseProgress(courseId) {
  const course = state.courses.find((c) => c.id === courseId);
  if (!course) return { done: 0, total: 0, pct: 0 };
  const lessons = (course.units || []).flatMap((u) => u.lessons);
  const done = lessons.filter((l) => lessonDone(l.id)).length;
  return { done, total: lessons.length, pct: lessons.length ? Math.round((done / lessons.length) * 100) : 0 };
}

export function stats() {
  return state.progress?.stats || { streak: 0, xp: 0, dailyGoal: 1, todayCount: 0 };
}


export function setDueCount(n) {
  state._dueCount = n;
  emit();
}
