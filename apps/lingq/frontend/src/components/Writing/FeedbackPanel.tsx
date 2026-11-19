import type { FeedbackItem } from '../../api/writing';
import { speak } from '../../utils/tts';

const LABELS: Record<FeedbackItem['dimension'], string> = {
  'DIM-LITERAL': '直译痕迹', 'DIM-ORDER': '语序与结构', 'DIM-REGISTER': '语域与敬体',
  'DIM-COLLOCATION': '搭配与惯用', 'DIM-MORPHOLOGY': '语法形态',
};

export default function FeedbackPanel({ draft, items, language, onSave }: { draft: string; items: FeedbackItem[]; language: string; onSave: (item: FeedbackItem) => void }) {
  if (items.length === 0) return <p>这次表达已经很清楚，没有需要优先修改的地方。</p>;
  return <section aria-label="写作反馈">
    <h2>教练反馈</h2>
    {items.map((item, index) => <article key={`${item.dimension}-${index}`} style={{ borderLeft: '3px solid #6c63ff', padding: '10px 14px', margin: '10px 0', background: '#f7f7ff' }}>
      <strong>{LABELS[item.dimension]}</strong>
      <p><mark>{item.sourceFragment}</mark> → {item.suggestion}</p>
      {item.sourceStart !== null && item.sourceEnd !== null && <p aria-label="原文定位">原文定位：{draft.slice(item.sourceStart, item.sourceEnd)}</p>}
      <p>{item.explanation}</p>
      <button type="button" data-testid="writing-feedback-speak-button" onClick={() => void speak(item.suggestion, language)}>朗读建议</button>{' '}
      <button type="button" data-testid="writing-feedback-save-button" onClick={() => onSave(item)}>收藏表达</button>
    </article>)}
  </section>;
}
