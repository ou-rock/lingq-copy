import type { ExerciseMode, Prompt, WritingRecord } from '../api/writing';
type State = { mode: ExerciseMode; draft: string; prompt: Prompt | null; record: WritingRecord | null; loading: boolean; error: string | null; lessonId: string | null; };
let state: State = { mode: 'progressive', draft: '', prompt: null, record: null, loading: false, error: null, lessonId: null };
const listeners = new Set<() => void>();
function update(patch: Partial<State>) { state = { ...state, ...patch }; listeners.forEach((listener) => listener()); }
export function getWritingSnapshot() { return state; }
export function subscribeWriting(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }
export function setWritingMode(mode: ExerciseMode) { update({ mode, prompt: null, record: null, error: null }); }
export function setWritingDraft(draft: string) { update({ draft }); }
export function setWritingLessonContext(lessonId: string | null) { update({ lessonId }); }
export function resetWritingState() { state = { mode: 'progressive', draft: '', prompt: null, record: null, loading: false, error: null, lessonId: null }; listeners.forEach((listener) => listener()); }
export function setWritingState(patch: Partial<State>) { update(patch); }
