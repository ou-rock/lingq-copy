# 微信与 Google 登录配置

本项目的第三方登录采用“系统浏览器/微信扫码授权 + 原设备轮询”的方式。授权码和平台令牌只由后端处理；浏览器或 Electron 渲染进程不会收到 Google、微信的 access token。

## 启用前提

首次部署仍需先创建首位管理员。这样可以防止任何外部账号抢占管理员身份。后续通过微信或 Google 首次登录的用户会自动创建为普通成员：

- 同一个平台身份重复登录，始终进入同一个本地账号。
- 不同 Google `sub`、不同微信 `openid`，分别创建不同本地账号。
- 即使邮箱相同，也不会跨身份自动合并账号。
- 第三方账号可以在“账户设置”中创建本地密码。

## Google

在 Google Cloud Console 创建 OAuth 2.0 客户端，并配置：

```env
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=https://your-domain.example/api/auth/oauth/google/callback
```

桌面 PKCE 客户端可不设置 `GOOGLE_CLIENT_SECRET`。回调地址必须和 Google Console 中登记的地址完全一致。

## 微信

需要已审核并具有网站应用微信登录能力的开放平台应用：

```env
WECHAT_APP_ID=...
WECHAT_APP_SECRET=...
WECHAT_REDIRECT_URI=https://your-domain.example/api/auth/oauth/wechat/callback
```

微信网站扫码登录要求开放平台认可的公网 HTTPS 回调域名。纯本机 Electron 安装包没有可登记的公网回调，因此需要把回调接口部署到已审核域名，或让桌面客户端连接该部署。

## 通用生产配置

```env
PUBLIC_BASE_URL=https://your-domain.example
SESSION_COOKIE_SECURE=true
```

`PUBLIC_BASE_URL` 用于生成回调地址；HTTPS 部署必须启用安全 Cookie。不要把客户端密钥写入前端环境变量、安装包配置或版本库。

## 验证

协议、账号隔离和单次轮询由后端自动测试覆盖；真实平台联调还需要上述开发者凭据：

```powershell
npm test
npm run desktop:test
npm run desktop:test:packaged
```

Electron 测试通过独立的进程级测试接口完成，不使用 browser-act，也不向生产渲染页面开放任意脚本执行能力。
