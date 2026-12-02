# Android 和 iOS 共用 Linux 上的本地模型

手机打开同一个 langRock HTTPS 地址。门户、Reader 和 Course 使用同源会话，文本 AI 由 Linux 上的网关调用 llama-server。手机只需浏览器，两台手机可以使用同一份模型。下面按 **16 GB 整机内存、核显、网关和模型在同一台 Linux 主机** 配置。

| 手机入口 | 功能 |
| --- | --- |
| `/` | 门户 |
| `/reader/` | 阅读课程、词典和句子翻译。登录入口为 `/reader/login` |
| `/course/` | 互动课程和可安装的课程 PWA |

## 1. 选择模型

先用 Qwen3-4B 的 Q4_K_M 量化，CPU 推理、单并发、4,096 token 总上下文。这个配置给 Linux、SQLite、网关和模型计算留出空间。若要对比翻译、语境释义或结构化短答的质量，可以用同一组题在 8B 上复测。以下为官方单个 GGUF 的磁盘大小，速度和教学质量需在目标机用实际题目测量。

| 模型 | Q4_K_M 文件大小 | 适用条件 |
| --- | ---: | --- |
| [Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B-GGUF/blob/main/Qwen3-4B-Q4_K_M.gguf) | 2.50 GB，约 2.33 GiB | 本例默认，可先验证查词、翻译和课程短答 |
| [Qwen3-8B](https://huggingface.co/Qwen/Qwen3-8B-GGUF/blob/main/Qwen3-8B-Q4_K_M.gguf) | 5.03 GB，约 4.68 GiB | 16 GB 整机的对比选项，从单并发短上下文开始 |
| [Qwen3-14B](https://huggingface.co/Qwen/Qwen3-14B-GGUF/blob/main/Qwen3-14B-Q4_K_M.gguf) | 9.00 GB，约 8.38 GiB | 16 GB 整机在空闲和短上下文条件下可能加载，常驻服务余量较小。若另有 16 GB 独立显存，可评估把权重放到 GPU |

GB 按十进制计算，GiB 按 2³⁰ 字节计算。运行时还要分配上下文的 KV 缓存与计算缓冲。保持每个用户的上下文长度并提高并发会占用更多内存。核显与 CPU 共享系统内存。若要试核显加速，先用对应后端的 `llama-server --list-devices` 确认实际可用设备，再与相同提示的 CPU 结果比较。[llama.cpp 构建与后端说明](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md)

## 2. 在 Linux 主机准备模型和应用

准备带 `llama-server` 的 llama.cpp 构建，以及上表 4B 的 GGUF。以下假设文件保存在 `/srv/models/Qwen3-4B-Q4_K_M.gguf`，可以换成实际路径。在第一个终端运行：

```bash
llama-server -m /srv/models/Qwen3-4B-Q4_K_M.gguf \
  --alias langrock-qwen --host 127.0.0.1 --port 8080 \
  --device none --ctx-size 4096 --parallel 1 --reasoning off
```

`--device none` 使用 CPU，`--parallel 1` 分配一个请求槽，`--reasoning off` 让这个模型直接生成短答。模型就绪后，另一终端执行 `curl -fsS http://127.0.0.1:8080/health` 应返回 `{"status":"ok"}`。如果为模型启用访问令牌，可在模型侧通过 `--api-key-file /实际路径/密钥文件` 读入，在网关服务的私有环境中设置同一值为 `LANGROCK_LOCAL_CHAT_API_KEY`。[llama-server 参数与健康检查](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)

在 Linux 上准备独立检出的 langRock 源码、Node.js 22（22.13 或更新的 22.x）和 npm。进入仓库根目录后，用当前 Linux 的 Node 安装依赖并构建。SQLite 使用 `better-sqlite3` 原生绑定，须匹配操作系统、架构和 Node ABI。缺少对应预编译包时，需有 Python 3、make 和 C++ 编译器供 node-gyp 编译。保留构建用的开发依赖。

```bash
npm run setup
node scripts/check-native.mjs
node -e "const DB=require('./apps/lingq/node_modules/better-sqlite3'); const db=new DB(':memory:'); console.log(db.prepare('select 1 as ok').get()); db.close()"
npm run build
```

## 3. 接入 HTTPS 网关

示例中 TLS 入口用 443，langRock 用 4310，模型用 8080。现有网关启动代码以 `app.listen(PORT)` 监听通配地址；日志里的 `127.0.0.1` 是进程自用地址。**启动前**在主机防火墙或部署网络中将 4310 限于反向代理，将用户入口 443 限于预期局域网、VPN 或既有鉴权入口。模型的 8080 仅监听本机回环。

以下示例在第二个终端的 langRock 根目录启动生产网关：

```bash
export LANGROCK_CHAT_MODE=local
export LANGROCK_LOCAL_CHAT_BASE_URL=http://127.0.0.1:8080/v1
export LANGROCK_LOCAL_CHAT_MODEL=langrock-qwen
export LANGROCK_PORT=4310
export SESSION_COOKIE_SECURE=true
npm start -- --skip
```

网关根据 `/v1` 基址追加 `/chat/completions`，模型名与 `--alias` 对应。令牌仅由两个服务使用。长期运行时，把这组变量写入现有进程管理器的服务环境，分别管理模型进程与网关进程；重新启动网关使配置生效。

在已有的 TLS 站点中将整个域名的请求原样转发到网关。以下是同一主机上 Nginx 的 `location` 配置片段，放入已配置域名和手机信任证书的 HTTPS `server` 块：

```nginx
location / {
    proxy_pass http://127.0.0.1:4310;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

手机访问该域名的 `https://` 地址。Android 和 iOS 浏览器均访问网关，登录 Cookie 由该域名设置并在 HTTPS 下发送。课程的 Service Worker 依赖安全上下文，手机连接 Linux 局域网 IP 的普通 HTTP 地址不享受本机 localhost 的开发例外。[Service Worker 的安全上下文要求](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)

上面的回环地址适用于网关、TLS 代理和模型在同一网络命名空间的情况。若拆成容器，将内部请求改为私有容器网络的服务名，例如网关访问 `http://llama:8080/v1`、TLS 代理访问 `http://langrock:4310`。模型在其容器内监听私有网络可达的接口，仅向同网服务开放，宿主机只发布受控的 HTTPS 入口。

## 4. 确认请求到达模型

1. 在 Linux 上分别检查 `curl -fsS http://127.0.0.1:8080/health` 和 `curl -fsS http://127.0.0.1:4310/health`。前者检查模型是否已加载，后者检查网关。
2. Android、iOS 各打开同一 HTTPS 域名并登录 Reader。打开文章，在句子视图翻译一个未查过的句子；同时观察 Linux 模型终端是否出现 `POST /v1/chat/completions`，并核对手机上显示的译文。已有缓存的内容可能直接返回。
3. 访问 `/course/` 检查课程，并用需生成的例句或主旨题测试课程侧。生成请求在手机与网关之间保持同源。若手机与网关断开连接，已由课程 PWA 缓存的内容仍可使用；新增文本推理需重新连上 Linux 主机。

共享文本通道供 Reader 的 AI 释义、翻译、改写、写作反馈、学习材料生成，以及 Course 的语境扩展示例和主旨题生成使用。课程词汇理解判断和文本难度分析在 `local` 模式下跳过 Jev，需调用模型时使用本地聊天，失败可采用已有的启发式判断。Jev/System One 专用接口有自己的配置。Jisho 在线词典、字幕采集、语音合成和语音识别也各自使用原有服务。

当本地聊天配置无效、超时或模型不可达时，共享文本通道会返回失败，避免将聊天请求自动转发到云端。具体页面可能显示可用缓存、重试提示或该功能已有的规则结果。

如需恢复原有云端聊天提供方，在网关的启动环境中移除 `LANGROCK_CHAT_MODE`，保留所需云端提供方的凭据并重启网关。手机沿用同一 HTTPS 地址和登录方式。

## 5. 云端出站的出口模式（LANGROCK_EGRESS）

网关的 HTTP 出站（云端聊天、Jisho 词典、字幕采集、StepFun 语音、Jev 判定、第三方登录）统一走出口层 `apps/lingq/backend/src/ai/egress.ts`，由网关进程环境变量 `LANGROCK_EGRESS` 声明出口策略。代码每次调用现读该变量，无导入期快照；部署时写入服务环境并重启网关生效。

| 模式 | 行为 | 适用场景 |
| --- | --- | --- |
| `direct`（默认） | 原生直连，不附加 per-request 代理，不覆盖全局 dispatcher | 网络可直达目标 API |
| `proxy` | 每个请求附加 undici `EnvHttpProxyAgent`，读 `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` | 直连被 DNS 劫持或防火墙阻断，本机有可用代理 |
| `auto` | 先直连，仅网络层失败时改走代理重试一次；超时、中止与 HTTP 错误不重试 | 希望尽量直连，又要代理兜底 |

未知模式值一律按 `direct` 兜底；`auto` 未配置代理环境变量时等价 `direct`。不做隐式探测切换。

典型场景：部署网络把 `api.stepfun.com` 的 DNS 劫持到内网地址，直连 TLS 被重置（`ECONNRESET`），同一台机器上「有的 AI 功能通、有的不通」。此时声明 `proxy` 并指向本机代理；不想让全部流量强制走代理就用 `auto`。网络层失败会归一为带真实错误码（`ECONNRESET` / `ENOTFOUND` 等）与实际出口的错误，不再被上游守卫误报成「不支持语言」。

```bash
export LANGROCK_EGRESS=proxy
export HTTPS_PROXY=http://127.0.0.1:12334
export NO_PROXY=127.0.0.1,localhost
```

回环地址由 `EnvHttpProxyAgent` 按 `NO_PROXY` 放行直连，本地 llama-server 不会被绕进代理；建议显式设置 `NO_PROXY=127.0.0.1,localhost`。调用方未自带超时信号时，出口层补 `LANGROCK_EGRESS_TIMEOUT_MS`（默认 30000 毫秒）。

Reader 设置页的「出站线路」卡片展示当前出口模式与最近一次出站结果（host、实际出口、成败、真实错误码）；回环 host 统一显示 `local`，不外泄本地模型地址。

例外：Edge 语音合成走 WebSocket，仍按 `HTTPS_PROXY` 使用 `https-proxy-agent`，不受 `LANGROCK_EGRESS` 控制；本地聊天的回环请求始终直连。

## 验证范围

已在 WSL2 Ubuntu、Linux Node.js 22.22.1 下加载生产网关和编译后的 Reader。隔离目录使用本地缓存中的同版本 Linux 原生绑定 better-sqlite3 11.10.0（ABI 127，SQLite 3.49.2）。网关健康检查返回 200，临时账号注册返回 201，匿名句译返回 401，带会话的德语句译通过本地聊天端点返回 200。模拟模型服务返回 503 时，该业务接口返回 500。模型共收到两次请求，全程仅访问回环地址。[本次 Linux 网关脱敏验证日志](../tmp/linux-native-gateway-validation-20261124-FdEome.log)

模型端点在此次验证中使用固定测试回答。真实 GGUF 在这台 16 GB 主机上的速度、教学质量和手机端实际体验仍待实测。手机浏览器已用 Chromium 的 Pixel 7 和 iPhone 13 仿真配置验证，真机 iOS Safari 和 WebKit 尚未验证。
