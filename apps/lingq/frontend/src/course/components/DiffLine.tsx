// 跟读纠音差异渲染：从 speech.js 的 diffNode() 移植为 React 组件。
// 示范文本为基线，错读处显示识别到的音（title 提示）。
import type { DiffSegment } from '../speech/speech';

export function DiffLine({ segments }: { segments: DiffSegment[] }) {
  return (
    <div className="diff-line">
      {segments.map((seg, i) => {
        if (seg.type === 'extra') {
          return <span key={i} className="diff extra" title="多读">{seg.actual}</span>;
        }
        if (seg.type === 'sub') {
          return <span key={i} className="diff sub" title={`读成了「${seg.actual}」`}>{seg.expected}</span>;
        }
        return <span key={i} className={`diff ${seg.type}`}>{seg.expected}</span>;
      })}
    </div>
  );
}

export default DiffLine;
