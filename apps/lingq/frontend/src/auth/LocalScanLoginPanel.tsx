import { useCallback, useEffect, useRef, useState } from 'react';
import { cancelLocalScan, LocalScanAttempt, pollLocalScan, startLocalScan } from './auth-api';

export function isLocalScanHost(host: string) {
  return host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

interface ScanRequest {
  controller: AbortController;
  attempt?: LocalScanAttempt;
}

function discardAttempt(request: ScanRequest | null) {
  if (!request) return;
  request.controller.abort();
  // On navigation the request is best effort. Unused codes also expire on the server.
  if (request.attempt) void cancelLocalScan(request.attempt).catch(() => {});
}

export default function LocalScanLoginPanel({ onComplete, autoStart = false }: { onComplete: () => Promise<void>; autoStart?: boolean }) {
  const request = useRef<ScanRequest | null>(null);
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState<LocalScanAttempt | null>(null);
  const [address, setAddress] = useState(0);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const scanUrl = attempt?.scanUrls[address]?.url;

  useEffect(() => () => {
    discardAttempt(request.current);
    request.current = null;
  }, []);

  function clearAttempt() {
    discardAttempt(request.current);
    request.current = null;
    setAttempt(null);
    setStarting(false);
    setImage('');
    setError('');
  }

  const begin = useCallback(async () => {
    if (request.current) return;
    const next: ScanRequest = { controller: new AbortController() };
    request.current = next;
    setStarting(true);
    setError('');
    try {
      const result = await startLocalScan();
      if (request.current !== next) {
        void cancelLocalScan(result).catch(() => {});
        return;
      }
      next.attempt = result;
      if (!result.scanUrls.length) throw new Error('未找到可供手机访问的局域网地址，请检查电脑的网络连接。');
      setAddress(0);
      setAttempt(result);
      setStarting(false);
    } catch (cause) {
      if (request.current !== next) return;
      clearAttempt();
      setError(cause instanceof Error ? cause.message : '无法生成本地体验码。');
    }
  }, []);

  useEffect(() => {
    if (!autoStart) return;
    const timer = setTimeout(() => void begin(), 0);
    return () => clearTimeout(timer);
  }, [autoStart, begin]);

  useEffect(() => {
    if (!scanUrl) return;
    let stale = false;
    import('qrcode')
      .then(({ default: qrcode }) => qrcode.toDataURL(scanUrl, { width: 256, margin: 4 }))
      .then((src) => { if (!stale) setImage(src); })
      .catch(() => {
        if (stale) return;
        clearAttempt();
        setError('二维码生成失败，请重新生成。');
      });
    return () => { stale = true; };
  }, [scanUrl]);

  useEffect(() => {
    const current = request.current;
    if (!attempt || !current) return;
    const { signal } = current.controller;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const expires = Date.parse(attempt.expiresAt);
    const expiryTimer = setTimeout(() => {
      if (stopped || signal.aborted) return;
      clearAttempt();
      setError('本地体验码已过期，请重新生成。');
    }, Math.max(0, expires - Date.now()));

    async function poll(active: LocalScanAttempt) {
      try {
        const result = await pollLocalScan(active, signal);
        if (stopped || signal.aborted) return;
        if (result.status === 'complete') {
          clearTimeout(expiryTimer);
          request.current = null;
          await onComplete();
        } else {
          timer = setTimeout(() => void poll(active), 1200);
        }
      } catch (cause) {
        if (stopped || signal.aborted) return;
        clearAttempt();
        setError(cause instanceof Error ? cause.message : '无法检查扫码状态，请重新生成。');
      }
    }
    timer = setTimeout(() => void poll(attempt), 900);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(expiryTimer);
    };
  }, [attempt, onComplete]);

  return (
    <section className="local-scan-login" aria-label="本地扫码体验">
      {attempt ? (
        <div className="oauth-qr local-scan-code">
          <strong>用手机微信「扫一扫」</strong>
          <p>手机和电脑请连接同一 Wi-Fi。在手机上确认后，电脑会自动登录。</p>
          {attempt.scanUrls.length > 1 && (
            <label>
              电脑网络地址
              <select value={address} onChange={(event) => {
                setImage('');
                setAddress(Number(event.target.value));
              }}>
                {attempt.scanUrls.map(({ name, url }, index) => (
                  <option key={url} value={index}>{name} · {new URL(url).hostname}</option>
                ))}
              </select>
            </label>
          )}
          {image
            ? <img src={image} alt="本地扫码体验二维码" width={256} height={256} />
            : <span role="status">正在绘制二维码…</span>}
          <span role="status">等待手机确认，有效至 {new Date(attempt.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}。</span>
          <div className="local-scan-actions">
            <button type="button" onClick={() => { clearAttempt(); void begin(); }}>重新生成</button>
            <button type="button" onClick={clearAttempt}>取消扫码</button>
          </div>
        </div>
      ) : (
        <button type="button" className="oauth-button local-scan-button" onClick={begin} disabled={starting}>
          {starting ? '正在生成本地体验码…' : error ? '重新生成本地体验码' : '微信扫一扫 · 本地账号'}
        </button>
      )}
      {error && <div className="auth-alert" role="alert">{error}</div>}
      <p>手机和电脑需连接同一 Wi-Fi。扫码登录此浏览器绑定的本地体验账号，无需开通微信开放平台。</p>
    </section>
  );
}
