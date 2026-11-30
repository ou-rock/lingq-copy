// 统一加载态（替代各处手写的「⏳ 正在加载」）。从 components.js 的 loadingBox() 移植。
export function LoadingBox({ text = '正在加载…' }: { text?: string }) {
  return (
    <div className="loading-box" role="status" aria-live="polite">
      <div className="spinner" />
      <b>{text}</b>
    </div>
  );
}

export default LoadingBox;
