import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import FeedbackPanel from './FeedbackPanel';

vi.mock('../../utils/tts', () => ({ speak: vi.fn() }));

describe('FeedbackPanel', () => {
  it('shows an accessible source range and a text dimension label', () => {
    const html = renderToStaticMarkup(<FeedbackPanel
      draft="Ich mache eine Entscheidung."
      language="german"
      onSave={() => {}}
      items={[{ dimension: 'DIM-COLLOCATION', sourceFragment: 'mache eine Entscheidung', sourceStart: 4, sourceEnd: 27, suggestion: 'treffe eine Entscheidung', explanation: '这是固定搭配。' }]}
    />);

    expect(html).toContain('搭配与惯用');
    expect(html).toContain('原文定位：mache eine Entscheidung');
    expect(html).toContain('朗读建议');
    expect(html).toContain('收藏表达');
  });
});
