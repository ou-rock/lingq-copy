import type { ExerciseMode, Prompt, WritingRecord, TargetLanguage } from '../api/writing';
type State = { mode: ExerciseMode; draft: string; prompt: Prompt | null; record: WritingRecord | null; loading: boolean; error: string | null; lessonId: string | null; };
let activeLanguage: TargetLanguage | null = null;
let version = 0;
export function getWritingVersion() { return version; }
export function isWritingLanguage(language: TargetLanguage) { return activeLanguage === language; }
export function cancelWritingRequests() { version++; if (state.loading) update({ loading: false }); }
let state: State = { mode: 'progressive', draft: '', prompt: null, record: null, loading: false, error: null, lessonId: null };
const listeners = new Set<() => void>();
function update(patch: Partial<State>) { state = { ...state, ...patch }; listeners.forEach((listener) => listener()); }
export function getWritingSnapshot() { return state; }
export function subscribeWriting(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }
export function setWritingMode(mode: ExerciseMode) { version++; update({ mode, prompt: null, record: null, error: null, loading: false }); }
export function setWritingDraft(draft: string) { update({ draft }); }
export function setWritingLessonContext(lessonId: string | null) { update({ lessonId }); }
export function selectWritingLanguage(language: TargetLanguage) {
  if (activeLanguage === language) return;
  resetWritingState();
  activeLanguage = language;
}
export function resetWritingState() { activeLanguage = null; version++; state = { mode: 'progressive', draft: '', prompt: null, record: null, loading: false, error: null, lessonId: null }; listeners.forEach((listener) => listener()); }
export function setWritingState(patch: Partial<State>) { update(patch); }
