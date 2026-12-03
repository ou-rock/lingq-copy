// 课程库缺 key / 网络失败时的引导：钥匙只在阅读器设置里填写。
export const READER_SETTINGS_HREF = '/reader/settings';

export function isTranscriptNetworkError(message: string | undefined): boolean {
  return !!message && /无法连接|网络连接失败|超时/.test(message);
}

export function KeySettingsLink({ error, className }: { error?: string; className?: string }) {
  if (isTranscriptNetworkError(error)) {
    return (
      <p style={{ marginTop: '12px' }}>
        这是网络问题，钥匙已经保存，不必再填一遍。请确认这台电脑可以访问 transcriptapi.com，然后刷新重试。
        <br />
        <button className={className || 'btn btn-ghost'} type="button" onClick={() => window.location.reload()}>重试</button>
      </p>
    );
  }
  return (
    <p style={{ marginTop: '12px' }}>
      <a className={className || 'btn btn-ghost'} href={READER_SETTINGS_HREF}>去阅读器设置检查 TranscriptAPI Key</a>
    </p>
  );
}
