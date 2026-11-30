// 错误/404 页：从 public/js/app.js 的 renderError() 移植。
// 未命中路由（页面不存在）与视图异常共用此页（旧行为一致）。
// React 以文本节点渲染消息（自动转义），不使用 innerHTML。
export function ErrorPage({ error }: { error: unknown }) {
  const message = String((error as Error)?.message || error || '未知错误');
  return (
    <div className="page">
      <div className="empty">
        <div className="big">🧭</div>
        <b>出了点问题</b>
        <p>{message}</p>
        <p style={{ marginTop: '14px' }}><a className="btn btn-primary" href="#/">回到首页</a></p>
      </div>
    </div>
  );
}

export default ErrorPage;
