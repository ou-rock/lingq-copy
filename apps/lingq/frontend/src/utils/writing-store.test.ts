import { describe, expect, it } from 'vitest';
import { getWritingSnapshot, resetWritingState, setWritingDraft, setWritingLessonContext, setWritingMode } from './writing-store';

describe('writing session store', () => {
  it('clears learner draft and lesson context when a session changes', () => {
    setWritingMode('proposed');
    setWritingDraft('保留到本次会话结束的草稿');
    setWritingLessonContext('lesson-a');

    resetWritingState();

    expect(getWritingSnapshot()).toMatchObject({
      mode: 'progressive', draft: '', lessonId: null, prompt: null, record: null, error: null,
    });
  });
});
