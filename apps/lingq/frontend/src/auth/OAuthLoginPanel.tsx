import { useEffect, useState } from 'react';
import {
  getOAuthProviders,
  OAuthLoginAttempt,
  OAuthProvider,
  OAuthProvidersResponse,
  pollOAuthLogin,
  startOAuthLogin,
} from './auth-api';

interface ActiveAttempt extends OAuthLoginAttempt {
  provider: OAuthProvider;
  qrDataUrl?: string;
}

interface OAuthLoginPanelProps {
  onComplete: () => Promise<void>;
}

const EMPTY_PROVIDERS: OAuthProvidersResponse['providers'] = {
  google: { enabled: false, reason: '正在检查配置' },
  wechat: { enabled: false, reason: '正在检查配置' },
};

export default function OAuthLoginPanel({ onComplete }: OAuthLoginPanelProps) {
  const [providers, setProviders] = useState(EMPTY_PROVIDERS);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [active, setActive] = useState<ActiveAttempt | null>(null);
  const [starting, setStarting] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getOAuthProviders()
      .then((result) => {
        if (!cancelled) setProviders(result.providers);
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(requestError instanceof Error ? requestError.message : '无法读取第三方登录配置');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingProviders(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function checkStatus() {
      try {
        const result = await pollOAuthLogin(
          active!.provider,
          active!.attemptId,
          active!.pollToken,
        );
        if (cancelled) return;
        if (result.status === 'complete') {
          setActive(null);
          await onComplete();
          return;
        }
        if (result.status === 'failed' || result.status === 'expired') {
          setActive(null);
          setError(result.error);
          return;
        }
        timer = setTimeout(checkStatus, 1_400);
      } catch (requestError) {
        if (cancelled) return;
        setActive(null);
        setError(requestError instanceof Error ? requestError.message : '登录状态检查失败');
      }
    }

    timer = setTimeout(checkStatus, 900);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, onComplete]);

  async function begin(provider: OAuthProvider) {
    setStarting(provider);
    setError(null);
    try {
      const attempt = await startOAuthLogin(provider);
      if (provider === 'wechat') {
        const { default: QRCode } = await import('qrcode');
        const qrDataUrl = await QRCode.toDataURL(attempt.authorizationUrl, {
          errorCorrectionLevel: 'M',
          margin: 1,
          width: 236,
          color: { dark: '#17171b', light: '#ffffff' },
        });
        setActive({ ...attempt, provider, qrDataUrl });
      } else {
        setActive({ ...attempt, provider });
        if (window.lingqDesktop) {
          const opened = await window.lingqDesktop.openExternalAuth(attempt.authorizationUrl);
          if (!opened) setError('无法打开系统浏览器，请使用下方链接继续');
        } else {
          const opened = window.open(
            attempt.authorizationUrl,
            '_blank',
            'noopener,noreferrer',
          );
          if (!opened) setError('浏览器拦截了登录窗口，请使用下方链接继续');
        }
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '无法开始第三方登录');
    } finally {
      setStarting(null);
    }
  }

  return (
    <section className="oauth-login" aria-label="第三方账号登录">
      <div className="oauth-divider"><span>或使用第三方账号</span></div>
      <div className="oauth-actions">
        <button
          className="oauth-button oauth-button--wechat"
          type="button"
          disabled={loadingProviders || !providers.wechat.enabled || starting !== null}
          title={providers.wechat.reason}
          onClick={() => begin('wechat')}
        >
          <span aria-hidden="true">微</span>
          {starting === 'wechat' ? '正在生成二维码…' : '微信扫码登录'}
        </button>
        <button
          className="oauth-button oauth-button--google"
          type="button"
          disabled={loadingProviders || !providers.google.enabled || starting !== null}
          title={providers.google.reason}
          onClick={() => begin('google')}
        >
          <span className="oauth-google-mark" aria-hidden="true">G</span>
          {starting === 'google' ? '正在打开…' : '使用 Google 登录'}
        </button>
      </div>

      {!loadingProviders && !providers.wechat.enabled && !providers.google.enabled && (
        <p className="oauth-config-note">
          第三方登录需由管理员在服务端配置开放平台凭据。
        </p>
      )}

      {active?.provider === 'wechat' && active.qrDataUrl && (
        <div className="oauth-qr" role="status" aria-live="polite">
          <img src={active.qrDataUrl} alt="微信登录二维码" width="236" height="236" />
          <strong>请使用微信扫一扫</strong>
          <span>授权后此页面会自动登录，二维码 5 分钟内有效。</span>
          <a href={active.authorizationUrl} target="_blank" rel="noreferrer">
            无法扫码？在新窗口打开
          </a>
        </div>
      )}

      {active?.provider === 'google' && (
        <div className="oauth-progress" role="status" aria-live="polite">
          <span className="auth-spinner" aria-hidden="true" />
          <div>
            <strong>等待 Google 授权</strong>
            <span>请在系统浏览器中选择账号并完成登录。</span>
          </div>
          <a href={active.authorizationUrl} target="_blank" rel="noreferrer">
            浏览器未打开？点此继续
          </a>
        </div>
      )}

      {error && <div className="auth-alert oauth-alert" role="alert">{error}</div>}
    </section>
  );
}
