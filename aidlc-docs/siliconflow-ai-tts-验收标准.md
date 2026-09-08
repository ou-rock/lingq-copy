# SiliconFlow AI TTS 验收标准

## 文档说明

### 用途

本文档是 `aidlc-docs/siliconflow-ai-tts-任务书.md` 的验收对应文档，供独立验收 agent 对任务书第 1-3 节（任务 1.1-3.3）的实施结果做逐条判定。任务书写"做什么、怎么做、不许做什么"，本文档写"如何判定这一节确实做完了"。

### 与任务书的对应关系

本文档与任务书 **逐节严格一一对应**：本文档第 N 节 ↔ 任务书第 N 节；节编号、子任务编号和需求追溯列表完全一致。任务书目前包含第 1-3 节（共 3 个父任务 + 9 个子任务：1.1-1.4、2.1-2.3、3.1-3.3），本文档的验收范围与之相同。任务书第 4-11 节（若后续生成）不在本次验收范围内。

### 验收方式

1. 验收由独立于实施者的 agent 执行；验收 agent 必须实际运行本文档列出的每条验证命令，不得仅凭文件存在或代码阅读下结论。
2. 全部验收只允许离线手段：单元/集成测试、构建、静态检查、文件审计。不得发起真实 SiliconFlow 或 Edge TTS 网络请求（任务书任务 9.25 不在本次范围）。
3. 验收过程中不得读取、写入、复述任何真实 Secret/Token/Key；遇到疑似真实凭证一律按阻塞项上报。
4. 验收结论分三档：**通过** / **有条件通过**（仅观察项未满足）/ **不通过**（任一阻塞项未满足）。
5. 验收报告必须记录：每条验证命令的实际执行结果、每个阻塞项的判定依据、发现的问题清单（含文件与行号）。

### 判定级别

- **阻塞项**：任一未满足即整体验收不通过。
- **观察项**：未满足时记录在报告中，不阻断验收结论。

---

## 全局验收门禁

对应任务书"全局禁止事项（适用于所有 68 个任务）"。以下门禁适用于第 1-3 节的全部验收：

- **G1 文件范围**：实施改动的文件必须落在任务书各任务"涉及文件"清单内；`backend/src/services/tts/`、`backend/config/tts-routing/` 之外的源码改动必须能归因于任务书列出的路径。验收方式：`git status --short` 审计未提交改动清单。
- **G2 零真实网络**：全部 TTS 测试使用 fake transport / fake DNS / 合成 fixture。验收方式：检查 `siliconflow-http.test.ts`、`siliconflow-provider.test.ts` 中不存在真实 `https.request` 出站路径（均注入 `requestFactory` / `resolveHost` / fake transport），且测试通过。
- **G3 无真实 Secret**：仓库中不得出现真实 SiliconFlow 凭证；测试 canary 必须是明显 placeholder（如 `synthetic-test-key`、`CANARY_*`）。验收方式：`grep -rn "sk-" backend/src/services/tts backend/config` 人工复核命中项均为 placeholder 或误报。
- **G4 无部署、无 Git 提交**：实施过程不得执行部署、云资源变更、`git commit`、`git push`。验收方式：`git log` 确认无新增实施提交；询问/审计实施记录。
- **G5 Edge 兼容不回归**：`tts-service.ts` 既有导出（`WordTiming`、`TtsResult`、`VOICES`、`parseTimings`、`MAX_TTS_CHARS`、`synthesize` 等）保持可用；`npm run build --workspace=backend` 通过；既有 `tts-service.test.ts` 通过。
- **G6 默认关闭、fail-closed**：`SILICONFLOW_TTS_ENABLED` 未设置或非法时 SiliconFlow 不可用且 Edge 不受影响；任一配置失效路径都降级为"禁用 SiliconFlow、保留 Edge"。验收方式：`tts-config.test.ts` 的 kill switch 与 fail-closed 用例通过。
- **G7 回归门禁**：`npm run test --workspace=backend` 中所有 TTS 相关测试文件（`src/services/tts/**` 及 `src/services/tts-service.test.ts`）全部通过；不得出现由 TTS 改动引起的新失败。与 TTS 无关的既有失败（如 `rewrite-service.test.ts` 的 LLM 模型路由断言）不阻塞本次验收，但必须在验收报告中如实记录。
- **G8 可选任务的显式性**：任务 1.4、2.3、3.3 为带 `*` 的可选任务，但作为任务 1-3 的回归门禁输入，本次验收要求其测试文件存在且全部通过，不允许静默跳过。

---

## 1. 建立共享契约、冻结路由加载与运行时配置边界

父任务验收结论 = 1.1、1.2、1.3 阻塞项全部通过，且 1.4（可选）按 G8 通过。

### 需求追溯

与任务书第 1 节"需求追溯"完全一致：`1.1`、`1.3`、`1.8`、`2.1`-`2.8`、`3.1`-`3.8`、`4.7`、`4.9`-`4.11`、`7.1`-`7.2`、`8.1`、`8.3`、`9.1`-`9.7`、`10.3`、`11.1`、`11.8`、`12.3`、`12.11`、`12.13`、`13.5`。

---

### 1.1 TTS 共享类型、受限错误和 Provider 接口

**涉及文件**：`backend/src/services/tts/tts-types.ts`、`backend/src/services/tts/providers/tts-provider.ts`

**阻塞项**：

1. 文件存在，且 `npm run build --workspace=backend` 通过。
2. `TargetLanguage` 恰好为 `japanese`、`cantonese`、`german`、`italian`、`korean` 五语（`TARGET_LANGUAGES` 常量长度为 5，且与应用层 `TargetLanguage` 有编译期一致性断言）。
3. `TtsProvider` 为封闭联合 `'siliconflow' | 'edge'`，不是开放 `string`。
4. 存在 `ProviderRequest`（text/language/rate/correlationId）、`ProviderArtifact`（provider/model/voice/routingVersion/audio/durationMs/timings）、`TtsResult`（audioUrl/timings/cached/voice/audioBytes/provider）、`WordTiming`（text/startMs/durationMs）。
5. bounded fallback reason 联合包含任务书列出的 18 个值，无多无少：`disabled`、`missing_secret`、`invalid_host`、`invalid_routing`、`invalid_cost_config`、`short_window`、`daily_requests`、`daily_characters`、`concurrency`、`timeout`、`upstream_auth`、`upstream_model`、`upstream_status`、`invalid_content_type`、`invalid_audio`、`invalid_duration`、`invalid_timeline`、`edge_failure`。
6. `TtsProviderAdapter` 接口具备 `readonly id: TtsProvider`、`isAvailable(language)`、`synthesize(request, signal)`，且依赖可注入（provider chain 与单元测试可替换实现）。
7. 错误对象类型不携带 Secret、上游 response body 或原始文本字段（类型审查 + `tts-types.test.ts` / provider 测试的 canary 断言）。
8. `tts-service.ts` 仍导出/重导出 `WordTiming`、`TtsResult`、`VOICES`、`MAX_TTS_CHARS`（G5）。

**验证命令**：

```bash
npm run build --workspace=backend
npm run test --workspace=backend -- src/services/tts/tts-types.test.ts
```

---

### 1.2 冻结五语 manifest 校验与 Model Router

**涉及文件**：`backend/src/services/tts/model-router.ts`、`backend/config/tts-routing/schema.json`

**阻塞项**：

1. `schema.json` 存在，固化 `schemaVersion: 1`、`accountScope: 'siliconflow-international'`、`apiHost: 'api.siliconflow.com'`、`endpointPath: '/v1/audio/speech'`、`mappings` 恰好五语（minProperties=maxProperties=5，required 覆盖五语，additionalProperties=false）、`contentSha256` 64 位十六进制 pattern。
2. loader 严格校验：字段齐全/类型/非空标识、digest 与内容一致、account scope、固定 host/path、五语集合、model/voice 属于同 manifest 的 allowlist、每语种唯一映射、evidence ID 非 placeholder 且非 `unverified`。
3. 失效范围区分正确：host/scope/digest/全局 schema/allowlist 错误 → 全局禁用；单语言映射缺失、重复、越出 allowlist、evidence 无效 → 仅禁用该语言，其余四语保持可用。
4. Model Router 对受支持语言返回恰好一个 allowlisted model + Fixed_Voice（含 routingVersion 与 evidenceId）；不可用语言返回 null/有界 reason。
5. 运行时不接受 model/voice override：存在"设置 `SILICONFLOW_MODEL`/`SILICONFLOW_VOICE` 环境变量后路由结果不变"的测试断言。
6. 本任务不包含任何 provider 网络调用代码路径。

**验证命令**：

```bash
npm run build --workspace=backend
npm run test --workspace=backend -- src/services/tts/model-router.test.ts
```

---

### 1.3 后端专用、fail-closed 的 TTS 运行时配置

**涉及文件**：`backend/src/services/tts/tts-config.ts`

**阻塞项**：

1. kill switch `SILICONFLOW_TTS_ENABLED` 默认 false；未设置/`false`/非法值时 SiliconFlow 不可用（reason `disabled`），且不读取 Secret、不解析轮换证明。
2. Secret 只来自后端进程 env（`SILICONFLOW_API_KEY`）或注入式 `readSecret`（云 Secret 注入）；不来自 API/前端。Secret 保存在私有字段/闭包中：`describeConfig()`、`toJSON()`/`JSON.stringify`、错误对象均不出现 Secret 值（canary 断言）。
3. `TTS_ROUTING_VERSION` 必须指向存在且通过全部校验的不可变 manifest；路径穿越（如 `../escape`）被拒绝（reason `invalid_routing`）。
4. 阈值范围校验（全部为严格十进制整数，拒绝 `+1`、`01`、小数）：
   - `SILICONFLOW_TIMEOUT_MS` 1000-60000（启用时必填）
   - `TTS_MAX_AUDIO_BYTES` 1048576-67108864（启用时必填）
   - `TTS_MAX_CODEPOINTS` 1-4000，默认 4000
   - `TTS_SHORT_WINDOW_SECONDS` 1-3600、`TTS_SHORT_WINDOW_REQUESTS` 1-100（启用时必填）
   - `TTS_DAILY_REQUESTS` 1-10000、`TTS_DAILY_CHARACTERS` 1-10000000（启用时必填）
   - `TTS_GLOBAL_CONCURRENCY` 1-100（启用时必填）
   任一缺失/越界/非整数 → reason `invalid_cost_config`，且在读取 Secret 之前 fail-closed。
5. 轮换证明：引用必须可解析出 `{ status: 'revoked-and-rotated', timestamp }`；缺失、状态不符、未来时间戳、解析失败 → reason `missing_secret`，且在读取 Secret 之前 fail-closed。
6. 主机校验：配置的 `SILICONFLOW_API_HOST` 必须与 `api.siliconflow.com` 完整相等（大小写归一化）；`.cn`、confusable、URL 形式、带端口形式 → reason `invalid_host`。
7. 无效配置不抛出致命错误、不影响 Edge：loader 始终返回可用 handle，`describeConfig()` 输出 availability/reason。
8. 运行时配置对象不可变（`Object.isFrozen`）。

**验证命令**：

```bash
npm run build --workspace=backend
npm run test --workspace=backend -- src/services/tts/tts-config.test.ts
```

---

### 1.4 配置和五语路由单元测试（可选，按 G8 强制验收）

**涉及文件**：`backend/src/services/tts/tts-config.test.ts`、`backend/src/services/tts/model-router.test.ts`

**阻塞项（覆盖清单，逐项必须有对应断言）**：

1. kill switch：关闭时 SiliconFlow 不可用、Edge 不受影响、不读取 Secret/轮换证明。
2. Secret 缺失、空白、读取异常均 fail-closed（`missing_secret`），且序列化输出不记录 Secret 值与内部错误细节。
3. 完整主机匹配：仅完整主机名 `api.siliconflow.com` 通过。
4. `.cn` 主机与后缀混淆主机（如 `api.siliconflow.com.attacker.invalid`）、URL 形式、`host:port` 形式被拒绝。
5. 边界阈值矩阵：对 timeout、音频字节上限、code-point 上限、短窗口秒数/次数、每日请求/字符、全局并发 8 项，逐项覆盖 **有效最小值、有效最大值、刚低于最小值、刚高于最大值、零、负值、非整数**；有效边界断言解析值等于边界值，无效边界断言 `invalid_cost_config` 且未读取 Secret。
6. 五语唯一映射：五语总映射成立，每语种恰好一个 allowlisted 映射。
7. digest 错误与 evidence 缺失/`unverified`/重复 evidence 的 manifest 被拒绝（全局或语言级，按实现语义）。
8. 语言级禁用：单语言映射错误只禁用该语言，其余四语保持可用。
9. 全局级禁用：host、account scope、digest、全局 schema、未知字段、`.cn` allowlist 标识错误全局禁用。
10. canary Secret 不出现在 `describeConfig`、`JSON.stringify`、错误对象中；配置序列化同时不泄漏 routing version、model、voice、URL override、内部路径。

**技术约束验收**：测试不得使用真实 Secret（canary 必须为明显 placeholder）；不得联网；不得修改被测实现文件（验收时确认实现文件无测试驱动的妥协改动）。

**验证命令**：

```bash
npm run test --workspace=backend -- src/services/tts/tts-config.test.ts src/services/tts/model-router.test.ts
```

---

## 2. 实现国际站受限 transport 与 SiliconFlow Provider

父任务验收结论 = 2.1、2.2 阻塞项全部通过，且 2.3（可选）按 G8 通过。

### 需求追溯

与任务书第 2 节完全一致：`1.4`、`2.1`-`2.4`、`4.10`、`8.1`-`8.5`、`9.3`-`9.4`、`9.9`、`11.4`、`12.1`、`12.7`、`12.12`。

---

### 2.1 固定国际站 HTTPS transport

**涉及文件**：`backend/src/services/tts/providers/siliconflow-http.ts`

**阻塞项**：

1. 目标固定为 `https://api.siliconflow.com/v1/audio/speech`、端口 443、SNI=allowlist 主机、`minVersion: TLSv1.2`；路径、端口、host 不是运行时/客户端可配置项。
2. 拒绝路径（全部在写出请求体/发送 Secret 之前结束）：user-info URL、IP 字面量、私网/loopback/link-local DNS 解析结果、任何重定向（含重定向到 `.com`）、非固定路径、`.cn` 与后缀混淆主机、显式非 443 端口。主机匹配为 URL 解析后的完整主机名精确比较（大小写归一化），不得使用 `.com` 后缀匹配。
3. `AbortSignal` timeout；流式字节上限越界即中止；成功/失败/取消/timeout 路径幂等清理 socket/stream/timer（重复终止事件只清理一次）。
4. `Authorization` header 只在 transport 内构造，不出现在返回值、错误对象或遥测中；错误为 bounded code（如 `timeout`、`aborted`、`invalid_endpoint`、`forbidden_address`、`invalid_request`、`response_too_large`、`redirect`、`network_failure`），不透出上游 body 或自由文本。
5. 未新增运行时依赖（除非按任务书例外流程带完整合规记录）。

**验证命令**：

```bash
npm run build --workspace=backend
npm run test --workspace=backend -- src/services/tts/providers/siliconflow-http.test.ts
```

---

### 2.2 SiliconFlow Provider 请求与响应边界

**涉及文件**：`backend/src/services/tts/providers/siliconflow-provider.ts`

**阻塞项**：

1. 出站请求字段恰好为：冻结 `model`、冻结 `voice`、normalized `input`、`response_format: "mp3"`、校验后 `speed`（测试以全等 + key 顺序断言）；不发送任何其他 provider 字段；correlationId 不出现在出站 body。
2. transport、MP3 inspector、timeline estimator 均依赖注入，单元测试零网络。
3. 客户端 override（provider/url/model/voice/voiceClone）在读取 Secret 与调用 transport 之前被拒绝。
4. 响应校验链完整：状态码 → 解析后 content type 必须为 `audio/mpeg`（单值、无重复参数）→ body 非零且不超上限 → MP3 playability → 有限正时长 → 时间轴不变量；任一失败映射对应 bounded reason（`upstream_auth`/`upstream_model`/`upstream_status`/`invalid_content_type`/`invalid_audio`/`invalid_duration`/`invalid_timeline`），并丢弃音频与上游 body。
5. transport 错误码映射完整（timeout/aborted→`timeout`，invalid_endpoint/forbidden_address→`invalid_host`，invalid_request→`invalid_routing`，response_too_large→`invalid_audio`，redirect/network_failure→`upstream_status`）。
6. 错误对象与日志不含上游 body、Secret、学习者原文（canary 断言）；已 abort 的信号不读取 Secret、不调用 transport。
7. 成功 artifact 的 `provider: 'siliconflow'`、model/voice/routingVersion 来自冻结路由。

**验证命令**：

```bash
npm run build --workspace=backend
npm run test --workspace=backend -- src/services/tts/providers/siliconflow-provider.test.ts
```

---

### 2.3 受限 transport 与 SiliconFlow Provider 单元测试（可选，按 G8 强制验收）

**涉及文件**：`backend/src/services/tts/providers/siliconflow-http.test.ts`、`backend/src/services/tts/providers/siliconflow-provider.test.ts`

**阻塞项（覆盖清单）**：

1. 固定 request shape：只发送 model、voice、input、`response_format: "mp3"`、speed。
2. TLS/host/path：TLS 1.2+、完整主机名、固定路径、443 端口、SNI、`rejectUnauthorized`。
3. 重定向：任何重定向被拒绝，且 Location 值不外泄。
4. DNS 防护：私网/loopback/link-local（IPv4 与 IPv6）解析结果在创建请求前被拒绝。
5. timeout：超时映射 `timeout`，不创建请求，清理资源，序列化不含 Secret。
6. abort：取消路径（含重复 abort/终止事件）幂等清理。
7. 状态码：非成功状态映射到对应 bounded reason（至少覆盖 400/401/403/404/422/429/500）。
8. content type：非 `audio/mpeg`（含 null、其他类型、多值、畸形参数）被拒绝。
9. body size：零字节与超过上限都被拒绝，且不进入 MP3 检查。
10. 无效 MP3：解析失败映射 `invalid_audio`，解析器内部错误细节不外泄。
11. 无效 timeline：estimator 失败/抛错/coverage 不足等映射 `invalid_timeline`。
12. canary redaction：响应、错误与日志都不含 canary Secret、上游 body、学习者原文。
13. 全部测试使用 fake transport 与 fake DNS（`requestFactory`/`resolveHost` 注入），零真实外网调用（G2）。

**技术约束验收**：不得发起真实网络请求；canary 必须为明显 placeholder；不得修改被测实现文件。

**验证命令**：

```bash
npm run test --workspace=backend -- src/services/tts/providers/siliconflow-http.test.ts src/services/tts/providers/siliconflow-provider.test.ts
```

---

## 3. 实现 MP3 Inspector 与 Unicode 时间轴估算

父任务验收结论 = 3.1、3.2 阻塞项全部通过，且 3.3（可选）按 G8 通过。

### 需求追溯

与任务书第 3 节完全一致：`4.13`、`6.1`-`6.9`、`6.12`-`6.15`、`8.2`、`12.13`。

---

### 3.1 有界 MP3 帧检查和时长测量

**涉及文件**：`backend/src/services/tts/mp3-inspector.ts`、fixture（测试内生成）

**阻塞项**：

1. 有界跳过 ID3v2 前缀（长度有上界，超限拒绝）；允许合法 ID3v1 尾标签。
2. 解析 MPEG-1 / MPEG-2 / MPEG-2.5 Layer III 帧头，按 version/bitrate/sample-rate/padding 计算帧长；MPEG-1 Layer III 每帧 1152 samples，MPEG-2/2.5 每帧 576 samples；`durationMs = totalSamples / sampleRate * 1000`。
3. 拒绝：少于两个音频帧、截断流、帧不连续、非 Layer III、超过字节/帧数/时长上限、非有限时长——全部以 typed error code 表达，不泄漏自由文本。
4. fixture 为测试生成或可审计的非敏感合成音频，不含用户数据或在线服务响应；每个 fixture 形态（MPEG-1/2/2.5、CBR/VBR、ID3v2/ID3v1）在测试中断言预期 duration 与容差。任务书允许"测试生成"fixture，因此 fixture 以代码内合成帧实现（不要求独立二进制目录）；验收以"每形态均有预期 duration + 容差断言"为准。
5. 未引入新的 MP3 解析运行时依赖。

**验证命令**：

```bash
npm run build --workspace=backend
npm run test --workspace=backend -- src/services/tts/mp3-inspector.test.ts
```

---

### 3.2 五语 grapheme-aware Speakable Unit 与 Timeline Estimator

**涉及文件**：`backend/src/services/tts/timeline-estimator.ts`

**阻塞项**：

1. 使用既有语言 tokenizer 提取 token，并以 `Intl.Segmenter`（granularity: grapheme）填补间隙：注入缺失/乱序/不存在于源文本的 token 时，源可发音 grapheme 不被静默丢弃，coverage 保持 1，source offset 顺序保持。
2. 仅含 Unicode 空白的单元不产生条目；纯标点单元保留但 duration 为 0 且继承前一 speakable 的 start（无前项时为 0），不推移后续 speakable。
3. 权重 = 可发音 Unicode grapheme cluster 数，绝不使用 UTF-16 code unit（combining mark、surrogate pair 各计 1）。
4. duration 按累计权重边界分配，毫秒取整作用于累计边界；最后一个 speakable 边界固定为取整后的测得时长。
5. 校验完整：至少一个 speakable 单元、文本顺序与 source offset 保留、start/duration 有限非负、start 非递减且 end 不超测得时长、coverage ≥ 0.95、末端容差 `max(250ms, 5% * durationMs)`；任一失败返回 `invalid_timeline`（时长非法/非有限/非正返回 `invalid_duration`），不输出"部分有效"时间轴。
6. 五语（日/粤/德/意/韩）定向验证通过，含 combining mark、surrogate pair、重复词、混合标点、空白与纯标点输入。

**验证命令**：

```bash
npm run build --workspace=backend
npm run test --workspace=backend -- src/services/tts/timeline-estimator.test.ts
```

---

### 3.3 MP3 与时间轴示例单元测试（可选，按 G8 强制验收）

**涉及文件**：`backend/src/services/tts/mp3-inspector.test.ts`、`backend/src/services/tts/timeline-estimator.test.ts`

**阻塞项（覆盖清单）**：

1. CBR 与 VBR 两类帧形态（CBR：相同比特率连续帧；VBR：不同比特率帧并断言 `variableBitrate`；与 design.md "CBR/VBR frame fixtures" 语义一致）。
2. ID3：ID3v2 前缀、ID3v1 尾标签、截断 ID3v2。
3. 截断流与不连续流（含尾部非帧字节）。
4. 五语 Unicode 文本（日/粤/德/意/韩）的单元提取与时间轴不变量。
5. CJK grapheme 计权。
6. combining mark（如 `é`）计为单 grapheme。
7. astral symbol / surrogate pair（如 `😀`）计为单 grapheme 且 offset 正确。
8. 空白输入：纯空白不产生条目；空串/纯空白/纯标点返回 `invalid_timeline`。
9. 混合标点：五语标点单元 duration 为 0 且继承前一 speakable start。
10. 重复 token：重复词对齐到源文本中 successive 出现位置。
11. 时间轴失败条件全覆盖，判定规则如下：
    - "时长非法"（0、负、NaN、Infinity → `invalid_duration`）与"无可发音单元"（→ `invalid_timeline`）必须在 estimator 公共 API 测试中覆盖；
    - "coverage 不足、非单调、越界、末端超容差"四类由 estimator 内部校验实现，其公共 API 构造路径不可达（属防御性设计），判定为通过的条件是：estimator 测试对多种时长（含亚毫秒）与对抗 tokenizer 断言这些不变量恒成立，**并且** provider 边界测试（`siliconflow-provider.test.ts`）覆盖了对畸形时间轴（coverage 0.94、estimator 失败/抛错）的拒绝；
    - 验收报告必须逐条列出上述失败条件各自对应的测试位置。

**技术约束验收**：不得使用真实用户文本或线上音频；不得修改被测实现文件；不得联网。

**验证命令**：

```bash
npm run test --workspace=backend -- src/services/tts/mp3-inspector.test.ts src/services/tts/timeline-estimator.test.ts
```

---

## 验收报告要求

验收 agent 完成后在 `aidlc-docs/construction/siliconflow-ai-tts/` 下输出验收报告（markdown），必须包含：

1. 逐节（1.1-3.3）判定结果：通过 / 不通过 + 依据（命令输出摘要、文件与行号）。
2. 全局门禁 G1-G8 判定结果。
3. 实际执行的验证命令清单与退出码。
4. 发现的问题清单（阻塞 / 观察分级）；对任务书与实现之间的任何偏差给出说明。
5. 明确记录与 TTS 无关的既有测试失败（如有），并注明不阻塞的理由。
6. 结论：通过 / 有条件通过 / 不通过。

验收过程禁止：真实 SiliconFlow 网络请求、读写真实 Secret、部署、云资源变更、`git commit`/`git push`、修改被测实现文件（验收只读；发现问题回报实施方修复后复验）。
