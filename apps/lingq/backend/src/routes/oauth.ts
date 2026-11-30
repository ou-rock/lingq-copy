import { log } from '../logging';
import { Request, Response, Router } from 'express';
import {
  completeOAuthCallback,
  describeOAuthProviders,
  OAuthServiceError,
  pollOAuthLogin,
  startOAuthLogin,
} from '../services/oauth-service';
import { setSessionCookie } from './auth-cookie';

const router = Router();

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function requestOrigin(req: Request): string {
  const host = req.get('host') || '127.0.0.1';
  return `${req.protocol}://${host}`;
}

function routeParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] || '' : value;
}

function handleError(res: Response, error: unknown): Response {
  if (error instanceof OAuthServiceError) {
    return res.status(error.statusCode).json({ error: error.message, code: error.code });
  }
  log.fail('OPERATION_FAILED', { operation: 'oauth', reason: 'provider-error' });
  return res.status(500).json({ error: '第三方登录服务异常', code: 'OAUTH_INTERNAL_ERROR' });
}

router.get('/providers', (req: Request, res: Response) => {
  return res.json({
    providers: describeOAuthProviders(requestOrigin(req)),
    attemptTtlSeconds: 300,
  });
});

router.post('/:provider/start', (req: Request, res: Response) => {
  try {
    return res
      .status(201)
      .json(startOAuthLogin(routeParam(req.params.provider), requestOrigin(req)));
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/:provider/poll', (req: Request, res: Response) => {
  try {
    const { attemptId, pollToken } = req.body || {};
    const result = pollOAuthLogin(routeParam(req.params.provider), attemptId, pollToken);
    if (result.status === 'complete') {
      setSessionCookie(res, result.sessionToken);
      return res.json({ status: 'complete', user: result.user });
    }
    return res.json(result);
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/:provider/callback', async (req: Request, res: Response) => {
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;
  const providerError = typeof req.query.error === 'string' ? req.query.error : undefined;
  try {
    const result = await completeOAuthCallback(
      routeParam(req.params.provider),
      state,
      code,
      providerError
    );
    return res.redirect(
      303,
      `/api/auth/oauth/result?provider=${encodeURIComponent(result.provider)}&status=${result.status}`
    );
  } catch (error) {
    if (error instanceof OAuthServiceError) {
      return res.status(error.statusCode).type('text/plain').send(error.message);
    }
    log.fail('OPERATION_FAILED', { operation: 'oauth', reason: 'callback-failed' });
    return res.status(500).type('text/plain').send('第三方登录回调处理失败');
  }
});

router.get('/result', (req: Request, res: Response) => {
  const provider = req.query.provider === 'wechat' ? '微信' : 'Google';
  const approved = req.query.status === 'approved';
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
  );
  res.setHeader('Cache-Control', 'no-store');
  return res
    .status(approved ? 200 : 400)
    .type('html')
    .send(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${provider}登录${approved ? '完成' : '失败'}</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#17171b;color:#f7f7fa;
      font:16px/1.6 system-ui,-apple-system,sans-serif}
    main{max-width:420px;margin:24px;padding:32px;border:1px solid #36363f;border-radius:16px;background:#202025}
    h1{margin:0 0 12px;font-size:24px}p{margin:0;color:#b9bac5}
  </style>
</head>
<body><main><h1>${approved ? '登录已完成' : '登录未完成'}</h1>
<p>${
      approved
        ? `已完成 ${provider} 授权，请回到 LingQ。此页面可以关闭。`
        : `${provider} 授权失败或已取消，请回到 LingQ 重新尝试。`
    }</p></main></body>
</html>`);
});

export default router;
