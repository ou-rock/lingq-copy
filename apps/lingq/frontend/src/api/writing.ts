import type { TargetLanguage } from '@langrock/shared';

// 域类型统一来自共享内核 @langrock/shared；再导出保持既有 import 路径不变。
export type { TargetLanguage };

const BASE_URL = '/reader/api';
async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, { headers: { 'Content-Type': 'application/json', ...options?.headers }, ...options });
  if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || body.message || response.statusText); }
  return response.status === 204 ? undefined as T : response.json();
}
export type ExerciseMode = 'progressive' | 'contrastive' | 'proposed';
export type FeedbackDimension = 'DIM-LITERAL' | 'DIM-ORDER' | 'DIM-REGISTER' | 'DIM-COLLOCATION' | 'DIM-MORPHOLOGY';
export interface FeedbackItem { id?: string; dimension: FeedbackDimension; sourceFragment: string; sourceStart: number | null; sourceEnd: number | null; suggestion: string; explanation: string; }
export interface WritingRecord { id: string; mode: ExerciseMode; language: TargetLanguage; draft: string; feedback: FeedbackItem[]; createdAt: string; promptContext: { lessonId?: string; lessonTitle?: string; requiredWords?: string[] } | null; }
export interface Prompt { id: string; language: TargetLanguage; instruction?: string; template?: string; hint?: string; prompt?: string; context?: WritingRecord['promptContext']; }
export interface WritingStats { wordCount: number; dimensionDistribution: Record<FeedbackDimension, number>; trend: { date: string; draftCount: number; errorDensity: number }[]; }
export const getPrompt = (mode: ExerciseMode, language: TargetLanguage, lessonId?: string) => request<Prompt>(`/writing/${mode}/prompt?language=${language}${lessonId ? `&lessonId=${encodeURIComponent(lessonId)}` : ''}`);
export const submitWriting = (mode: ExerciseMode, payload: { language: TargetLanguage; draft: string; immersionOn: boolean; context?: Prompt['context'] }) => request<{ record: WritingRecord; recommendation?: string }>(`/writing/${mode}/submit`, { method: 'POST', body: JSON.stringify(payload) });
export const getWritingRecords = (language: TargetLanguage) => request<WritingRecord[]>(`/writing/records?language=${language}`);
export const deleteWritingRecord = (id: string) => request<void>(`/writing/records/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const getWritingStats = (language: TargetLanguage) => request<WritingStats>(`/writing/stats?language=${language}`);
export const getWritingCollection = (language: TargetLanguage) => request<Array<{ id: string; expression: string; dimension: FeedbackDimension }>>(`/writing/collection?language=${language}`);
export const addWritingCollection = (payload: { sourceRecordId: string; language: TargetLanguage; expression: string; dimension: FeedbackDimension }) => request('/writing/collection', { method: 'POST', body: JSON.stringify(payload) });
export const deleteWritingCollection = (id: string) => request<void>(`/writing/collection/${encodeURIComponent(id)}`, { method: 'DELETE' });
