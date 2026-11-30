// 离线提示（PWA）：从 public/js/app.js 的 setupOfflineNotice() 移植。
// 断网时如实告知可用范围，恢复联网时自动消失并 toast。
import { useEffect, useState } from 'react';
import { toast } from '../components/ToastHost';

export function OfflineNotice() {
  const [online, setOnline] = useState(() => navigator.onLine !== false);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine !== false);
    const onOnline = () => { sync(); toast('已恢复联网', 'ok'); };
    const onOffline = () => { sync(); toast('已进入离线模式，已下载内容仍可学习', 'warn'); };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (online) return null;
  return <div className="offline-pill">✈ 离线模式 · 已缓存的课程与发音可用</div>;
}

export default OfflineNotice;
