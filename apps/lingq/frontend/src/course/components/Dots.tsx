// 底部进度点。从 components.js 的 dots() 移植。
// results[i] 真值即「已作答」（Player 存 {correct, attempts}，与旧口径一致——
// 旧 dots 同样只判真值，不判对错）。
export function Dots({
  total,
  current,
  results,
}: {
  total: number;
  current: number;
  results: unknown[];
}) {
  return (
    <div className="dots" role="progressbar" aria-label="活动进度" aria-valuemin={1} aria-valuenow={current + 1} aria-valuemax={total}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={i === current ? 'cur' : results[i] ? 'ok' : ''} />
      ))}
    </div>
  );
}

export default Dots;
