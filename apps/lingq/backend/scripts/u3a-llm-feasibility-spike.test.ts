import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ANCHORS,
  type FeedbackItem,
  parseFeedback,
  validateFeedback,
  VALID_DIMENSIONS,
} from './u3a-llm-feasibility-spike';

const languageText = ['私の心が痛いです', '我好開心見到你', 'Ich helfe meinen Bruder', "Ho vent'anni", '저는 밥을 먹고 싶다'];
const nonEmptyText = fc.constantFrom(...languageText);
const feedbackItemArbitrary = fc.record({
  dimension: fc.constantFrom(...VALID_DIMENSIONS),
  sourceFragment: nonEmptyText,
  suggestion: nonEmptyText,
  explanation: fc.constantFrom('中文说明', '这是中文解释', '学习者需要注意'),
});

describe('U3a structured feedback parser', () => {
  it('parses the required strict JSON feedback shape', () => {
    const parsed = parseFeedback(JSON.stringify({
      feedback: [{
        dimension: 'DIM-MORPHOLOGY',
        sourceFragment: 'meinen Bruder',
        suggestion: 'meinem Bruder',
        explanation: 'helfen 要接第三格。',
      }],
    }));

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.items[0].dimension).toBe('DIM-MORPHOLOGY');
  });

  it('rejects a preamble, Markdown fence, invalid JSON, and invalid dimension', () => {
    for (const raw of [
      '说明：{"feedback":[]}',
      '```json\n{"feedback":[]}\n```',
      '{not json}',
      '{"feedback":[{"dimension":"BAD","sourceFragment":"x","suggestion":"y","explanation":"中文"}]}',
    ]) expect(parseFeedback(raw).ok).toBe(false);
  });


  it('validates the concrete German anchor and rejects missing expected dimensions', () => {
    const anchor = ANCHORS.find((item) => item.id === 'DE-01')!;
    const valid: FeedbackItem[] = [{
      dimension: 'DIM-MORPHOLOGY',
      sourceFragment: 'meinen Bruder',
      suggestion: 'meinem Bruder',
      explanation: 'helfen 支配第三格，所以这里要用 meinem Bruder。',
    }];
    expect(validateFeedback(anchor, valid)).toEqual([]);
    expect(validateFeedback(anchor, [{ ...valid[0], dimension: 'DIM-ORDER' }])).toContain('expected_dimension_not_found');
  });

  it('PBT-02: parses JSON emitted from valid feedback structures', () => {
    fc.assert(fc.property(fc.array(feedbackItemArbitrary, { minLength: 1, maxLength: 4 }), (feedback) => {
      const parsed = parseFeedback(JSON.stringify({ feedback }));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.items).toEqual(feedback);
    }), { seed: 20260807, numRuns: 100 });
  });

  it('PBT-03/PBT-07/PBT-08: five-language feedback retains only legal dimensions and valid required fields', () => {
    fc.assert(fc.property(
      fc.constantFrom(...ANCHORS.map((anchor) => anchor.id)),
      fc.array(feedbackItemArbitrary, { minLength: 1, maxLength: 4 }),
      (anchorId, feedback) => {
        const anchor = ANCHORS.find((item) => item.id === anchorId)!;
        const parsed = parseFeedback(JSON.stringify({ feedback }));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
          expect(parsed.items.every((item) => VALID_DIMENSIONS.includes(item.dimension))).toBe(true);
          expect(parsed.items.every((item) => item.sourceFragment.length > 0 && item.suggestion.length > 0 && item.explanation.length > 0)).toBe(true);
          expect(validateFeedback(anchor, parsed.items).every((failure) => ['expected_dimension_not_found', 'source_fragment_not_in_draft'].includes(failure))).toBe(true);
        }
      }
    ), { seed: 20260807, numRuns: 100 });
  });
});
