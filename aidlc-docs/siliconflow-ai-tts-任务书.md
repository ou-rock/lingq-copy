# SiliconFlow AI TTS 实施任务书

## 文档说明

### 用途

本文档把 `.kiro/specs/siliconflow-ai-tts/tasks.md` 中的实现计划展开为可直接分派、可独立执行的施工任务书。每个任务条目给出当前状态、涉及文件、逐条可执行的实施步骤、技术约束与禁止事项、依赖关系和需求追溯，供实施人员在不回读 spec 的情况下开工。

### 来源

- 任务编号、标题、层级、checkbox 状态、文件清单、bullet 内容、`**Verification:**` 与 `_Requirements:_` 标注：`.kiro/specs/siliconflow-ai-tts/tasks.md`
- 需求编号与需求摘要：`.kiro/specs/siliconflow-ai-tts/requirements.md`
- 组件职责、接口、边界值、SQL schema、property 定义、测试策略：`.kiro/specs/siliconflow-ai-tts/design.md`
- 依赖关系：`tasks.md` 末尾的 `Task Dependency Graph`（wave 划分）加同名文件的直接依赖
- 命令形态：仓库根 `package.json`、`backend/package.json`、`frontend/package.json`（monorepo workspaces = `backend`、`frontend`；两侧 `test` 均为 `vitest run`）

本文档不新增任何源文件未记载的技术决策。凡 spec 未写明的内容，统一在末尾"信息不足与待人工补充"一节列出，不在任务条目中臆造。

### 编号体系

- 一级编号 `1` 到 `11` 对应 tasks.md 的父任务。
- 二级编号 `x.y` 对应 tasks.md 的子任务，编号与顺序完全一致。
- 标题中保留 `*` 标记的可选测试/验收任务，并在标题后注明"可选"。按 Fast Task 规则，可选任务需显式启动；但 Requirement 13.1 把 PBT-02、PBT-03、PBT-07、PBT-08、PBT-09 列为发布阻塞门禁，因此对应可选任务不能在发布验收中静默跳过。
- 全文共 68 个任务条目：11 个父任务 + 57 个子任务。

### 与验收标准文档的对应关系

本文档与 `aidlc-docs/siliconflow-ai-tts-验收标准.md` **逐节严格一一对应**：本文档第 N 节 ↔ 验收标准第 N 节。任务书写"做什么、怎么做、不许做什么"，验收标准写"如何判定这一节确实做完了"。两份文档的节编号、节标题编号和需求追溯列表完全一致。

### 全局禁止事项（适用于所有 68 个任务）

以下约束来自 tasks.md 的 Overview 与 Notes、design.md 第 8.2/16 节、requirements.md 的 11.9-11.10：

1. 除任务 9.25 外，任何任务不得发起真实 SiliconFlow 网络请求；所有单元、集成和 PBT 必须使用 fake provider / fake transport / 合成 fixture / 非敏感文本。
2. 不得在任何文件、命令参数、日志、证据或聊天中写入、读取、复述真实 Secret、Token、Key；示例值必须是明显的 placeholder。
3. 不得部署、不得创建或修改云资源。
4. 不得执行 Git commit、Git push 或仓库发布。
5. 不得越界到其他任务的文件范围；每个任务只改动本节"涉及文件"列出的路径。
6. 不得为 TTS 放宽任何既有全局安全控制（认证、same-origin、CORS、安全 header）。
7. 不得让 SiliconFlow 相关配置失效导致 Edge 服务中断：所有配置失效路径必须 fail-closed 到"禁用 SiliconFlow、保留 Edge"。
8. SiliconFlow kill switch 默认关闭；在任务 9.25 的 gate 未满足前保持关闭。

---

## 1. 建立共享契约、冻结路由加载与运行时配置边界

- **当前状态**：已完成（tasks.md 中为 `[x]`）
- **任务性质**：父任务，由 1.1、1.2、1.3、1.4 组成。父任务本身不产出独立代码，其完成表示 1.1-1.3 已完成（1.4 为可选任务，仍未开始）。

### 涉及文件

- `backend/src/services/tts/tts-types.ts` — 新建（1.1）
- `backend/src/services/tts/providers/tts-provider.ts` — 新建（1.1）
- `backend/src/services/tts/model-router.ts` — 新建（1.2）
- `backend/config/tts-routing/schema.json` — 新建（1.2）
- `backend/src/services/tts/tts-config.ts` — 新建（1.3）
- `backend/src/services/tts/tts-config.test.ts` — 新建（1.4，可选）
- `backend/src/services/tts/model-router.test.ts` — 新建（1.4，可选）

### 实施内容

1. 先完成 1.1，建立后续所有后端任务共用的类型与错误契约。
2. 再完成 1.2，建立冻结五语 manifest 的 schema、loader 与 Model Router。
3. 再完成 1.3，建立后端专用、fail-closed 的运行时配置。
4. 可选执行 1.4，为 1.2、1.3 补齐单元测试。
5. 本组任务只建立"契约与边界"，不接线到 `tts-service.ts` 的实际合成路径（接线属于任务 4.2 与 7.2）。

### 技术约束与禁止事项

- 不得在本组任务中调用任何真实 provider。
- 不得激活或臆造未经在线验收的模型/音色。
- 不得让运行时接受来自 API、前端或任意 env 的 model/voice override。
- 不得破坏 `tts-service.ts` 既有 import（`WordTiming`、`TtsResult`、`VOICES`、请求上限）。

### 依赖关系

- 前置任务：无（wave 0 起点）
- 后继任务：2、3、4、5、6、7（全部依赖本组的共享契约与配置）

### 需求追溯

- `1.1` Provider_Chain 顺序为 SiliconFlow → Edge → Browser。
- `1.3` 配置不合格时跳过 SiliconFlow 直接用 Edge。
- `1.8` 成功的服务端结果 `provider` 只能是 `siliconflow` 或 `edge`。
- `2.1`-`2.8` 出站只允许 TLS 1.2+ 且完整主机名在国际站 allowlist 内；`.cn` 或非 allowlist 主机禁用 SiliconFlow 并保留 Edge；model/voice 只能取自国际站 allowlist；仅与 `.cn` 关联的标识必须被拒绝；发布前逐语种用固定非敏感样本对国际账号验证；验证须确认成功响应、非空 Playable_MP3 与人工可懂度接受；任一语种失败即阻断该映射推广并保留 Edge；五语全通过后部署配置引用该冻结版本且运行时不接受任意 model/voice。
- `3.1`-`3.8` Model_Router 恰好支持五语；对受支持语言返回恰好一个 allowlisted model 与一个 Fixed_Voice；japanese/cantonese/german/italian/korean 各用其冻结映射；映射缺失、重复或越出 allowlist 时该语言 SiliconFlow 不可用并选 Edge。
- `4.7` 单请求文本上限可配置为 1-4000 Unicode code point，默认 4000。
- `4.9`-`4.11` 服务端成功返回既有六个字段且含义不变；SiliconFlow 成功返回 `provider: "siliconflow"` 与 Fixed_Voice；Edge 成功返回 `provider: "edge"` 与 Edge voice。
- `7.1`-`7.2` 启用 SiliconFlow 时四类阈值必须为正整数；任一阈值缺失/为零/负/非整数/越界时禁用 SiliconFlow 并保留 Edge。
- `8.1` 每个国际站上游请求都应用可配置的有限 timeout。
- `8.3` 上游错误 body 不出现在客户端响应与持久日志中。
- `9.1`-`9.7` 旧凭证须有撤销与轮换证明才允许启用；新 Secret 只从后端 env 或云 Secret 注入读取；对前端与客户端存储不可见；不出现在 Git、DB、日志、错误、遥测、指标标签、缓存元数据与 cache identity 中；缺失时跳过 SiliconFlow 且不记录 Secret 值；轮换后后端可直接消费；云运行时只授予 TTS 后端身份读取指定 Secret。
- `9.2`-`9.6` 同上（1.3 引用的子集，聚焦 Secret 注入来源、前端不可见、全渠道排除、缺失时降级、轮换消费）。
- `10.3` 日志/trace/指标标签/告警排除 Secret、header、cookie、原文、音频、完整 cache identity、上游 body 和个人资料数据。
- `11.1` 部署配置定义 Secret 注入、host allowlist、冻结路由版本、五个 Fixed_Voice、timeout、单请求上限、四类阈值、缓存位置、日志目标与启用开关，且不含 Secret 值。
- `11.8` 启用开关关闭时跳过 SiliconFlow 并保留 Edge 与 Browser 行为。
- `12.3` provider 认证、Secret 访问、输入校验、Cost_Guard、缓存授权与错误翻译隔离在服务端组件中。
- `12.11` 认证、授权、输入校验、配额持久化、缓存授权或 Secret 获取出现不确定错误时拒绝受保护操作或跳过 SiliconFlow。
- `12.13` 未处理路由错误交由全局错误处理器并返回脱敏生产响应。
- `13.5` PBT 验证 Model_Router 只返回 allowlisted model 与 Fixed_Voice 并拒绝非 allowlist 覆盖。

---

### 1.1 定义 TTS 共享类型、受限错误和 Provider 接口

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/tts-types.ts` — 新建
- `backend/src/services/tts/providers/tts-provider.ts` — 新建

#### 实施内容

1. 定义五种 `TargetLanguage` 字面量类型：`japanese`、`cantonese`、`german`、`italian`、`korean`（恰好五个，不多不少）。
2. 定义 `TtsProvider` 联合类型，取值恰好为 `'siliconflow' | 'edge'`。
3. 定义请求类型（`ProviderRequest`：`text`、`language`、`rate`、`correlationId`）。
4. 定义产物类型（`ProviderArtifact`：`provider`、`model`、`voice`、`routingVersion`、`audio`、`durationMs`、`timings`）。
5. 定义结果类型（`TtsResult`：`audioUrl`、`timings`、`cached`、`voice`、`audioBytes`、`provider`）。
6. 定义时间轴类型（`WordTiming`：`text`、`startMs`、`durationMs`）。
7. 定义配置类型（运行时配置的公开投影，含 availability 与 reason，不含 Secret 字段）。
8. 定义 availability 类型（`ProviderAvailability`，供 `isAvailable(language)` 返回）。
9. 定义 lease 类型（Cost Guard 预留句柄的公共形状）。
10. 定义 bounded fallback reason 联合类型，取值为 design.md 第 5 节列出的 18 个值：`disabled`、`missing_secret`、`invalid_host`、`invalid_routing`、`invalid_cost_config`、`short_window`、`daily_requests`、`daily_characters`、`concurrency`、`timeout`、`upstream_auth`、`upstream_model`、`upstream_status`、`invalid_content_type`、`invalid_audio`、`invalid_duration`、`invalid_timeline`、`edge_failure`。
11. 定义受限错误对象类型：错误对象不得携带 Secret、上游 response body 或原始文本，只允许携带 bounded reason 与非敏感上下文。
12. 在 `providers/tts-provider.ts` 中定义 `TtsProviderAdapter` 接口：`readonly id: TtsProvider`、`isAvailable(language: TargetLanguage): ProviderAvailability`、`synthesize(request: ProviderRequest, signal: AbortSignal): Promise<ProviderArtifact>`，接口必须可注入以支持离线单元测试。
13. 保证 `tts-service.ts` 后续可从本文件重导出 `WordTiming`、`TtsResult`、`VOICES` 和请求上限信息，避免破坏既有 import。

#### 技术约束与禁止事项

- 错误对象、类型定义与任何导出值中不得出现 Secret、上游 body 或原始文本。
- 不得把 `provider` 定义为开放字符串；必须是封闭联合类型。
- 不得在本任务中实现任何 provider 逻辑或网络调用。
- 不得改动 `tts-service.ts` 的既有导出名称与语义。

#### 依赖关系

- 前置任务：无（wave 0）
- 后继任务：1.2、1.3、2.1、2.2、3.2、5.1、7.1（以及后续所有导入共享类型的后端任务）

#### 需求追溯

- `1.1` Provider_Chain 顺序为 SiliconFlow → Edge → Browser。
- `1.8` 成功的服务端结果 `provider` 只能是 `siliconflow` 或 `edge`。
- `3.1` Model_Router 恰好支持术语表定义的五个 Target_Language。
- `4.9` 服务端成功时返回 `audioUrl`、`timings`、`cached`、`voice`、`audioBytes`、`provider` 且含义不变。
- `4.10` SiliconFlow 成功时返回 `provider: "siliconflow"` 与所选 Fixed_Voice。
- `4.11` Edge 成功时返回 `provider: "edge"` 与所选 Edge voice。
- `8.3` 上游错误 body 不出现在客户端响应与持久日志中。
- `10.3` 日志、trace、指标标签与告警排除 Secret、原文、音频、上游 body 等敏感数据。
- `12.3` provider 认证、Secret 访问、输入校验、Cost_Guard、缓存授权与错误翻译隔离在服务端组件中。

---

### 1.2 实现冻结五语 manifest 校验与 Model Router

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/model-router.ts` — 新建
- `backend/config/tts-routing/schema.json` — 新建

#### 实施内容

1. 定义 manifest schema（`backend/config/tts-routing/schema.json`），字段依 design.md 第 7 节：`schemaVersion: 1`、`routingVersion`、`accountScope: 'siliconflow-international'`、`apiHost: 'api.siliconflow.com'`、`endpointPath: '/v1/audio/speech'`、`allowedModels`、`allowedVoices`、`mappings`（每语种 `model`、`voice`、`evidenceId`）、`contentSha256`。
2. 严格校验 schema：字段齐全、类型正确、标识非空。
3. 严格校验 digest：`contentSha256` 必须与 manifest 内容摘要一致。
4. 严格校验国际站 account scope：`accountScope` 必须等于 `siliconflow-international`。
5. 严格校验固定 host/path：`apiHost` 必须等于 `api.siliconflow.com`，`endpointPath` 必须等于 `/v1/audio/speech`。
6. 严格校验语言集合恰好五语：`japanese`、`cantonese`、`german`、`italian`、`korean`，缺一不可、多一不可。
7. 严格校验模型/音色 allowlist：每个映射的 `model` 必须属于同一 manifest 的 `allowedModels`，`voice` 必须属于 `allowedVoices`。
8. 严格校验每语种唯一映射：解析后不得存在重复语言键，每语种恰好一个映射。
9. 严格校验 evidence ID：每个映射必须带发布证据标识；placeholder 值和标记为未验证的 manifest 必须拒绝。
10. 实现失效范围区分：坏的全局字段（host、account scope、digest、全局 schema）全局禁用 SiliconFlow；坏的单语言映射只禁用该语言。
11. 实现 Model Router：输入 `TargetLanguage`，输出当前冻结版本下唯一的 `model` + Fixed_Voice；不可用时返回对应的 bounded reason。
12. 只实现 schema、loader 与 router 三部分，不实现 provider 调用。

#### 技术约束与禁止事项

- 不得臆造或激活未经在线验收的模型/音色标识。
- 运行时不得接受来自 API、前端或任意 env 的 model/voice override；运行时只接受版本标识。
- 不得编辑既有 immutable manifest 文件（推广只能新建新版本文件）。
- 不得使用 `.com` 后缀匹配替代完整主机名匹配。
- 不得联网验证 manifest；本任务只做离线 fixture 校验。

#### 依赖关系

- 前置任务：1.1（共享类型）
- 后继任务：1.4、2.2、4.2、5.1、9.3

#### 需求追溯

- `2.3` model/voice 只能取自与国际站账号语义关联的服务端 allowlist。
- `2.4` 仅与 `.cn` 关联的 model/voice 必须被国际 allowlist 拒绝。
- `2.5` 提议发布 routing version 时须用固定非敏感样本逐语种对国际账号验证。
- `2.6` 验证须确认成功响应、非空 Playable_MP3 与人工可懂度/音色接受。
- `2.7` 任一语种账号可用性或音质失败即阻断该映射的冻结推广并要求 Edge fallback。
- `2.8` 五语全部通过后部署配置引用该冻结版本，运行时不接受任意 model/voice。
- `3.1` Model_Router 恰好支持五个 Target_Language。
- `3.2` 对受支持语言返回当前冻结版本下恰好一个 allowlisted model 与一个 Fixed_Voice。
- `3.3` japanese 使用冻结的日语 model 与 Fixed_Voice 映射。
- `3.4` cantonese 使用冻结的粤语映射。
- `3.5` german 使用冻结的德语映射。
- `3.6` italian 使用冻结的意大利语映射。
- `3.7` korean 使用冻结的韩语映射。
- `3.8` 映射缺失、重复或越出 allowlist 时该语言 SiliconFlow 不可用并选 Edge。
- `11.1` 部署配置定义冻结路由版本与五个 Fixed_Voice 等设置且不含 Secret 值。
- `11.8` 启用开关关闭时跳过 SiliconFlow 并保留 Edge 与 Browser 行为。
- `12.13` 未处理路由错误交由全局错误处理器并返回脱敏生产响应。

---

### 1.3 实现后端专用、fail-closed 的 TTS 运行时配置

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/tts-config.ts` — 新建

#### 实施内容

1. 读取 kill switch `SILICONFLOW_TTS_ENABLED`，默认 false。
2. 读取后端 Secret `SILICONFLOW_API_KEY`，只允许来自后端进程环境或云 Secret 注入。
3. 读取 routing version `TTS_ROUTING_VERSION`，必须指向一个已验证的不可变 manifest。
4. 读取 timeout `SILICONFLOW_TIMEOUT_MS`，启用时必填，整数范围 1000-60000。
5. 读取音频字节上限 `TTS_MAX_AUDIO_BYTES`，启用时必填，整数范围 1048576-67108864。
6. 读取 Unicode code-point 上限 `TTS_MAX_CODEPOINTS`，整数范围 1-4000，默认 4000。
7. 读取短窗口配置 `TTS_SHORT_WINDOW_SECONDS`（整数 1-3600）与 `TTS_SHORT_WINDOW_REQUESTS`（整数 1-100），启用时必填。
8. 读取每日请求配额 `TTS_DAILY_REQUESTS`（整数 1-10000）与每日字符配额 `TTS_DAILY_CHARACTERS`（整数 1-10000000），启用时必填。
9. 读取全局并发阈值 `TTS_GLOBAL_CONCURRENCY`（整数 1-100），启用时必填。
10. 读取缓存目录 `TTS_CACHE_DIR`，默认指向既有数据目录下的 `tts-cache`。
11. 读取轮换证明引用（非 Secret 部署配置），必须能解析出状态与时间戳证据。
12. 按设计范围逐项验证正整数与 host：非整数、零、负数、越界值一律判为无效。
13. 把 Secret 仅保存在闭包或私有字段中。
14. 保证 `describeConfig`、JSON 序列化、错误对象与日志只返回 availability 与 reason，绝不返回 Secret 值。
15. 实现 fail-closed 行为：缺失 Secret、缺失轮换证明或任一阈值无效时禁用 SiliconFlow，但保留 Edge 可用。
16. 启动时一次性构建不可变的 `TtsRuntimeConfig`，在接受流量前完成全部校验；无效配置不得终止 Edge 服务。

#### 技术约束与禁止事项

- 不得把 Secret 写入 `describeConfig` 输出、JSON 序列化结果、错误对象或日志。
- 不得使用任何 `VITE_*` 或前端可见配置承载 Secret。
- 不得在配置无效时 fail-open（继续使用 SiliconFlow）。
- 不得在配置无效时抛出致命错误导致 Edge 不可用。
- 不得接受来自 env 的 model/voice 值（env 只提供版本标识）。

#### 依赖关系

- 前置任务：1.1（共享类型）、1.2（manifest loader）
- 后继任务：1.4、2.1、2.2、4.2、7.2、9.15、9.16、10.1

#### 需求追溯

- `1.3` 配置不合格时跳过 SiliconFlow 直接用 Edge。
- `2.1` 只允许 TLS 1.2+ 且完整主机名在国际站 allowlist 内的出站请求。
- `2.2` 主机以 `.cn` 结尾或不在 allowlist 时禁用 SiliconFlow 并保留 Edge。
- `4.7` 单请求文本上限可配置为 1-4000 Unicode code point，默认 4000。
- `7.1` 启用 SiliconFlow 时四类阈值必须是正整数配置。
- `7.2` 任一阈值缺失/为零/负/非整数/越界时禁用 SiliconFlow 并保留 Edge。
- `8.1` 每个国际站上游请求都应用可配置的有限 timeout。
- `9.1` 旧凭证须有撤销与轮换证明（含状态与时间戳、不含凭证材料）才允许启用 SiliconFlow。
- `9.2` 新 Valid_Secret 只接受来自后端进程环境变量或云 Secret 注入。
- `9.3` Valid_Secret 对浏览器代码、前端构建变量、前端响应和客户端存储不可见。
- `9.4` Valid_Secret 不出现在 Git 文件、数据库、日志、错误、遥测属性、指标标签、缓存元数据与 cache identity 中。
- `9.5` 缺少 Valid_Secret 时跳过 SiliconFlow 且不记录 Secret 值，改用 Edge。
- `9.6` 轮换后后端运行时可直接消费替换 Secret，无需改源码或重建前端。
- `9.7` 云运行时读取 Secret 时只授予 TTS 后端身份读取指定 Secret 的权限。
- `11.1` 部署配置定义全部非 Secret 设置且不含 Secret 值。
- `11.8` 启用开关关闭时跳过 SiliconFlow 并保留 Edge 与 Browser 行为。
- `12.11` 认证、授权、输入校验、配额持久化、缓存授权或 Secret 获取不确定时拒绝受保护操作或跳过 SiliconFlow。

---

### 1.4 编写配置和五语路由单元测试（可选任务，标记 `*`）

- **当前状态**：未开始（`[ ]*`）

#### 涉及文件

- `backend/src/services/tts/tts-config.test.ts` — 新建
- `backend/src/services/tts/model-router.test.ts` — 新建

#### 实施内容

1. 覆盖 kill switch：开关关闭时 SiliconFlow 不可用，Edge 保持可用。
2. 覆盖 Secret 缺失：无 Secret 时 SiliconFlow 不可用且不记录 Secret 值。
3. 覆盖完整主机匹配：只有完整主机名 `api.siliconflow.com` 通过。
4. 覆盖 `.cn` 与 confusable 主机：`.cn` 主机与后缀混淆主机（如 `api.siliconflow.com.attacker.invalid`）必须被拒绝。
5. 覆盖全部边界阈值：对 timeout、音频字节上限、code-point 上限、短窗口秒数/次数、每日请求/字符、全局并发逐项测试最小值、最大值、刚越界值、零、负值、非整数。
6. 覆盖五语唯一映射：五语总映射成立，且每语种恰好一个映射。
7. 覆盖 digest 与 evidence：错误 digest 与缺失 evidence 的 manifest 被拒绝。
8. 覆盖语言级禁用：单语言映射错误只禁用该语言。
9. 覆盖全局级禁用：host、account scope、digest、全局 schema 错误全局禁用。
10. 用 canary Secret 断言配置描述、错误对象与序列化结果都不包含该值。

#### 验证命令（来自 tasks.md）

- `npm run test --workspace=backend -- src/services/tts/tts-config.test.ts src/services/tts/model-router.test.ts`

#### 技术约束与禁止事项

- 不得使用真实 Secret；canary 必须是明显的 placeholder 值。
- 不得联网；全部使用离线 fixture。
- 不得修改被测实现文件（本任务只写测试）。

#### 依赖关系

- 前置任务：1.2、1.3
- 后继任务：无直接后继；作为任务 11 的回归门禁输入

#### 需求追溯

- `2.1`-`2.8` 国际站边界与路由冻结的全部验收条件（TLS/完整主机、`.cn` 禁用、allowlist、`.cn` 标识拒绝、逐语种验证、MP3 与人工接受、失败阻断推广、五语通过后引用冻结版本）。
- `3.1`-`3.8` 五语支持、唯一 allowlisted 映射、逐语种冻结映射、异常映射的语言级禁用。
- `7.1`-`7.2` 四类阈值必须为正整数；无效阈值 fail-closed 到 Edge。
- `9.2` 新 Secret 只来自后端 env 或云 Secret 注入。
- `9.3` Secret 对前端与客户端存储不可见。
- `9.4` Secret 不出现在日志、错误、指标标签、缓存元数据等渠道。
- `9.5` 缺少 Secret 时跳过 SiliconFlow 且不记录 Secret 值。
- `9.6` 轮换后后端运行时可直接消费替换 Secret。
- `13.5` PBT 验证 Model_Router 只返回 allowlisted model 与 Fixed_Voice 并拒绝非 allowlist 覆盖。

---

## 2. 实现国际站受限 transport 与 SiliconFlow Provider

- **当前状态**：已完成（`[x]`）
- **任务性质**：父任务，由 2.1、2.2、2.3 组成；2.3 为可选任务，仍未开始。

### 涉及文件

- `backend/src/services/tts/providers/siliconflow-http.ts` — 新建（2.1）
- `backend/src/services/tts/providers/siliconflow-provider.ts` — 新建（2.2）
- `backend/src/services/tts/providers/siliconflow-http.test.ts` — 新建（2.3，可选）
- `backend/src/services/tts/providers/siliconflow-provider.test.ts` — 新建（2.3，可选）

### 实施内容

1. 先完成 2.1，建立固定国际站 HTTPS transport 与全部拒绝路径。
2. 再完成 2.2，在 transport 之上建立 provider 的请求与响应边界。
3. 可选执行 2.3，为 transport 与 provider 补齐单元测试。
4. 本组任务只实现 provider 自身；接入降级链属于任务 4.2。

### 技术约束与禁止事项

- 本组任务不得调用真实 SiliconFlow（必须使用 fake transport / fake DNS）。
- Authorization header 只能在 transport 内构造，不得返回给调用方或写入遥测。
- 不得接受重定向、非固定路径、IP 地址、私网/loopback/link-local 解析结果、`.cn` 与后缀混淆主机。
- 不得把上游 body 或自由文本错误消息透出；只允许 bounded reason。

### 依赖关系

- 前置任务：1（共享契约、manifest、运行时配置）
- 后继任务：4.2（接入 provider chain）、7.2（façade 编排）、9.2、9.19

### 需求追溯

- `1.4` SiliconFlow 超时、认证失败、模型拒绝、非成功状态、无效载荷或被 Cost_Guard 阻断时同一请求内转 Edge。
- `2.1`-`2.4` 出站只允许 TLS 1.2+ 与完整 allowlist 主机；`.cn`/非 allowlist 主机禁用 SiliconFlow 并保留 Edge；model/voice 只取自国际 allowlist；仅 `.cn` 的标识必须拒绝。
- `4.10` SiliconFlow 成功时返回 `provider: "siliconflow"` 与所选 Fixed_Voice。
- `8.1`-`8.5` 每个上游请求有有限 timeout；响应须通过状态/类型/大小/MP3 可播放性校验；上游 body 不入响应与日志；失败即丢弃结果转 Edge；Edge 成功返回 200 与 `provider: "edge"`。
- `9.3`-`9.4` Secret 对前端不可见且不出现在日志、错误、遥测等渠道。
- `9.9` 上游认证失败时返回通用降级或脱敏失败，不暴露凭证片段、header、账号标识或上游 body。
- `11.4` 允许出站访问时把 egress 限制为必需 DNS、必需云服务与 allowlist 主机的 443 端口。
- `12.1` 认证与授权在服务端中间件而非客户端控制中执行。
- `12.7` 生产依赖或运行时存在未解决的受支持版本或高危安全问题时阻断发布批准。
- `12.12` 外部调用或流终止时通过确定性清理路径释放 timer、stream、文件句柄、配额预留与并发槽。

---

### 2.1 实现固定国际站 HTTPS transport

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/providers/siliconflow-http.ts` — 新建

#### 实施内容

1. 使用 `node:https` 实现 transport，固定目标 `https://api.siliconflow.com/v1/audio/speech`。
2. 固定端口 443；显式非 443 端口一律拒绝。
3. 固定 SNI 为 allowlist 主机名。
4. 设置 `minVersion: 'TLSv1.2'`，只允许 TLS 1.2+。
5. 拒绝含 user-info 的 URL。
6. 拒绝 IP 字面量目标。
7. 拒绝解析结果落在私网、loopback、link-local 范围的 DNS 结果（防御纵深）。
8. 拒绝任何重定向，包括重定向到另一个 `.com` 主机。
9. 拒绝非固定路径（路径不可配置）。
10. 拒绝任何 `.cn` 主机与后缀混淆主机（如 `api.siliconflow.com.attacker.invalid`）；匹配必须是 URL 解析后的完整主机名精确比较并做大小写归一化。
11. 实现基于 `AbortSignal` 的 timeout。
12. 实现流式字节上限：累计字节越过配置上限时立即中止流。
13. 实现幂等终止清理：成功、失败、取消、timeout 路径都释放 socket/stream/timer，且重复终止事件只清理一次。
14. 在 transport 内部构造 `Authorization`，绝不返回给调用方。
15. 保证所有拒绝路径都在写出请求（以及发送 Secret）之前结束。

#### 技术约束与禁止事项

- 不得使用 `.com` 后缀匹配替代完整主机名匹配。
- 不得让路径、端口、host 变成运行时或客户端可配置项。
- 不得在拒绝路径中已经发出 Secret。
- 不得新增依赖；若确需 proxy 支持，只能把既有 `https-proxy-agent` 按 lockfile 精确版本移入运行时依赖，且目标 URL 仍须先校验。
- 本任务不得调用真实 SiliconFlow。

#### 依赖关系

- 前置任务：1.1（共享类型）、1.3（运行时配置：timeout、字节上限、host）
- 后继任务：2.2、2.3、9.2、9.24

#### 需求追溯

- `2.1` 只允许 TLS 1.2+ 且完整主机名在国际站 allowlist 内的出站请求。
- `2.2` 主机以 `.cn` 结尾或不在 allowlist 时禁用 SiliconFlow 并保留 Edge。
- `2.3` model/voice 只取自与国际站账号语义关联的服务端 allowlist。
- `2.4` 仅与 `.cn` 关联的 model/voice 必须被国际 allowlist 拒绝。
- `8.1` 每个国际站上游请求都应用可配置的有限 timeout。
- `9.3` Secret 对浏览器代码、前端构建变量、前端响应与客户端存储不可见。
- `9.4` Secret 不出现在 Git 文件、数据库、日志、错误、遥测属性、指标标签、缓存元数据与 cache identity 中。
- `11.4` egress 限制为必需 DNS、必需云服务与 allowlist 主机的 443 端口。
- `12.1` 认证与授权在服务端中间件而非客户端控制中执行。
- `12.7` 未解决的受支持版本或高危安全问题阻断发布批准。
- `12.12` 外部调用或流终止时确定性释放 timer、stream、文件句柄、预留与并发槽。

---

### 2.2 实现 SiliconFlow Provider 请求与响应边界

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/providers/siliconflow-provider.ts` — 新建

#### 实施内容

1. 只发送以下请求字段：冻结 `model`、冻结 `voice`、normalized `input`、`response_format: "mp3"`、校验后的 `speed`。
2. 不发送任何其他 provider 字段。
3. 以依赖注入方式接收 transport、MP3 inspector 与 timeline estimator，使单元测试可完全离线。
4. 严格检查响应状态：非成功状态映射到 bounded reason（`upstream_auth`、`upstream_model`、`upstream_status`）。
5. 严格检查解析后的 content type：必须解析为 `audio/mpeg`，否则映射 `invalid_content_type`。
6. 严格检查 body 大小：必须大于零且不超过配置的最大字节数，否则映射 `invalid_audio`。
7. 严格检查 MP3 playability：通过 MP3 inspector 识别有界连续 MPEG Layer III 流。
8. 严格检查时长：必须为有限正数，否则映射 `invalid_duration`。
9. 严格检查时间轴：时间轴不变量失败时映射 `invalid_timeline`。
10. 所有失败路径都映射到 bounded reason，并丢弃音频与上游 body。
11. 在所有成功、失败、取消和 timeout 路径关闭 stream 与 timer。

#### 技术约束与禁止事项

- 本任务不得调用真实 SiliconFlow；验证必须通过 mocked transport 证明零网络访问。
- 不得把上游 body、上游错误消息、header 或账号标识透出到调用方、响应或日志。
- 不得在校验未全部通过时产出 artifact 或发布缓存。
- 不得接受来自客户端的 model/voice/speed 覆盖（speed 来自校验后的 rate）。

#### 依赖关系

- 前置任务：1.1、1.2、1.3、2.1、3.1（MP3 inspector）、3.2（timeline estimator）
- 后继任务：2.3、4.2、9.19

#### 需求追溯

- `1.4` SiliconFlow 超时、认证失败、模型拒绝、非成功状态、无效载荷或被 Cost_Guard 阻断时同一请求内转 Edge。
- `2.1` 只允许 TLS 1.2+ 与完整 allowlist 主机的出站请求。
- `4.10` SiliconFlow 成功时返回 `provider: "siliconflow"` 与所选 Fixed_Voice。
- `8.1` 每个上游请求都应用可配置的有限 timeout。
- `8.2` 响应须在缓存发布前通过成功状态、音频类型、非零 body、最大 body 与 MP3 可播放性校验。
- `8.3` 上游错误 body 不出现在客户端响应与持久日志中。
- `8.4` SiliconFlow 在返回有效 MP3 前失败时丢弃结果并尝试 Edge。
- `8.5` SiliconFlow 失败或 Cost_Guard 决策后 Edge 成功时返回 200 与 `provider: "edge"`。
- `9.9` 上游认证失败时返回通用降级或脱敏失败，不暴露凭证片段、header、账号标识或上游 body。
- `12.12` 外部调用或流终止时确定性释放 timer、stream、文件句柄、预留与并发槽。

---

### 2.3 编写受限 transport 与 SiliconFlow Provider 单元测试（可选任务，标记 `*`）

- **当前状态**：未开始（`[ ]*`）

#### 涉及文件

- `backend/src/services/tts/providers/siliconflow-http.test.ts` — 新建
- `backend/src/services/tts/providers/siliconflow-provider.test.ts` — 新建

#### 实施内容

1. 覆盖固定 request shape：只发送 model、voice、input、`response_format: "mp3"`、speed。
2. 覆盖 TLS/host/path：TLS 1.2+、完整主机名、固定路径、443 端口。
3. 覆盖重定向：任何重定向都被拒绝。
4. 覆盖 DNS 防护：私网/loopback/link-local 解析结果被拒绝。
5. 覆盖 timeout：超时映射 `timeout` 且清理资源。
6. 覆盖 abort：取消路径正确终止并清理。
7. 覆盖状态码：非成功状态映射到对应 bounded reason。
8. 覆盖 content type：非 `audio/mpeg` 被拒绝。
9. 覆盖 body size：零字节与超过上限都被拒绝。
10. 覆盖无效 MP3：非法帧结构被拒绝。
11. 覆盖无效 timeline：时间轴不变量失败被拒绝。
12. 覆盖 canary redaction：响应、错误与日志都不含 canary Secret、上游 body。
13. 断言全部测试使用 fake transport 与 fake DNS，零真实外网调用。

#### 验证命令（来自 tasks.md）

- `npm run test --workspace=backend -- src/services/tts/providers/siliconflow-http.test.ts src/services/tts/providers/siliconflow-provider.test.ts`

#### 技术约束与禁止事项

- 不得发起任何真实网络请求。
- 不得使用真实 Secret；canary 必须是明显 placeholder。
- 不得修改被测实现文件。

#### 依赖关系

- 前置任务：2.1、2.2
- 后继任务：无直接后继；作为任务 11 的回归门禁输入

#### 需求追溯

- `2.1`-`2.4` 国际站 TLS/主机/路径边界、`.cn` 禁用、allowlist 标识约束。
- `8.1` 上游 timeout。
- `8.2` 响应严格校验（状态、类型、大小、MP3 可播放性）。
- `8.3` 上游 body 不入响应与日志。
- `8.4` 失败即丢弃结果转 Edge。
- `9.4` Secret 不出现在日志、错误、遥测等渠道。
- `9.9` 上游认证失败脱敏处理。
- `12.12` 终止路径确定性清理。

---

## 3. 实现 MP3 Inspector 与 Unicode 时间轴估算

- **当前状态**：已完成（`[x]`）
- **任务性质**：父任务，由 3.1、3.2、3.3 组成；3.3 为可选任务，仍未开始。

### 涉及文件

- `backend/src/services/tts/mp3-inspector.ts` — 新建（3.1）
- `backend/src/services/tts/__tests__/fixtures/mp3/` — 新建（3.1，非敏感合成 fixtures）
- `backend/src/services/tts/timeline-estimator.ts` — 新建（3.2）
- `backend/src/services/tts/mp3-inspector.test.ts` — 新建（3.3，可选）
- `backend/src/services/tts/timeline-estimator.test.ts` — 新建（3.3，可选）

### 实施内容

1. 先完成 3.1，得到可测量有限正时长的 MP3 inspector 与合成 fixtures。
2. 再完成 3.2，得到 grapheme-aware 的 speakable unit 提取与时间轴估算/校验。
3. 可选执行 3.3，为两者补齐示例单元测试。
4. 本组任务不引入新的运行时依赖：使用 Node buffer 与 `Intl.Segmenter`。

### 技术约束与禁止事项

- fixture 必须是测试生成或可审计的非敏感短音频，不得包含用户数据或在线服务响应。
- 不得使用 UTF-16 code unit 计权（必须用 grapheme cluster）。
- 不得新增 MP3 解析依赖；若确有兼容性证据需要替换，须记录兼容性理由、官方 registry 来源、精确版本 + lockfile、漏洞审查与 SBOM 更新。
- 不得联网。

### 依赖关系

- 前置任务：1（共享类型）
- 后继任务：2.2（provider 响应校验）、4.2、7.2、9.13、9.14、9.24

### 需求追溯

- `4.13` 内部或上游错误只返回通用消息，不含 stack、内部路径、上游 body、模型配置或 Secret。
- `6.1`-`6.9` 由音频时长与 speakable 权重生成时间轴；CJK 按 grapheme 计权；空白/纯标点零权重；标点继承前一 speakable 起点；保留文本顺序；有限非负 start/duration；start 非递减且不超音频时长；coverage ≥ 95%；末端落在 max(250ms, 5%) 容差内。
- `6.12`-`6.15` 时长不可用/非有限/非正时拒绝并要求 Edge fallback；coverage/单调性/边界/末端容差失败时同样拒绝；Edge 词边界有效时返回 Edge 结果；两者都不可用时前端不宣称同步。
- `8.2` 响应须在缓存发布前通过 MP3 可播放性等校验。
- `12.13` 未处理路由错误交由全局错误处理器并返回脱敏生产响应。

---

### 3.1 实现有界 MP3 帧检查和时长测量

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/mp3-inspector.ts` — 新建
- `backend/src/services/tts/__tests__/fixtures/mp3/` — 新建（非敏感合成 fixtures）

#### 实施内容

1. 跳过有界的 ID3v2 前缀（长度必须有上界，不得无界扫描）。
2. 解析 MPEG-1 / MPEG-2 / MPEG-2.5 Layer III 帧头，按 version/bitrate/sample-rate/padding 计算每帧长度。
3. 按 samples/sample-rate 累计时长：MPEG-1 Layer III 每帧 1152 samples，MPEG-2/2.5 Layer III 每帧 576 samples；`durationMs = totalSamples / sampleRate * 1000`。
4. 允许合法的 ID3v1 尾部标签。
5. 拒绝少于两个音频帧的流。
6. 拒绝截断流。
7. 拒绝帧不连续的流。
8. 拒绝非 Layer III 流。
9. 拒绝越界（超过配置上限）的流。
10. 拒绝非有限时长结果。
11. 生成 fixture：必须是测试生成或可审计的非敏感短音频，覆盖设计要求的帧形态。
12. 为每个 fixture 记录预期 duration 与容差。

#### 技术约束与禁止事项

- 不得引入新的 MP3 解析依赖（除按 design.md 第 10.1 节的例外流程）。
- fixture 不得包含用户数据或真实在线服务响应。
- 不得做无界扫描（ID3v2 前缀与整体解析都必须有界）。

#### 依赖关系

- 前置任务：1.1（共享类型）
- 后继任务：2.2、3.2、3.3、5.2、9.19

#### 需求追溯

- `4.13` 内部或上游错误只返回通用消息，不泄漏内部细节。
- `6.1` 有有限正时长的 Playable_MP3 且存在 Speakable_Unit 时生成 Estimated_Timeline。
- `6.12` MP3 时长不可用、非有限或非正时拒绝时间轴并要求 Edge fallback。
- `8.2` 响应须在缓存发布前通过 MP3 可播放性校验。
- `12.13` 未处理路由错误交由全局错误处理器并返回脱敏生产响应。

---

### 3.2 实现五语 grapheme-aware Speakable Unit 与 Timeline Estimator

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/timeline-estimator.ts` — 新建

#### 实施内容

1. 使用既有语言 tokenizer 提取 token。
2. 用 `Intl.Segmenter(..., { granularity: 'grapheme' })` 填补 tokenizer 的间隙，保证没有可发音源 grapheme 被静默丢弃。
3. 保留每个单元的 source offset 与顺序。
4. 仅含 Unicode 空白的单元不产生任何条目。
5. 纯 Unicode 标点单元保留但 duration 为 0，并继承前一 speakable 的 start（无前项时为 0）。
6. 其他单元的权重等于其可发音 Unicode grapheme cluster 数量，绝不使用 UTF-16 code unit。
7. 按累计权重边界分配 duration：总权重 `W`、测得时长 `D`，前缀权重 `P`、自身权重 `w` 的单元边界由 `D * P / W` 与 `D * (P + w) / W` 推导。
8. 毫秒取整作用于累计边界而非各自独立 duration，以避免累计漂移。
9. 固定最后一个 speakable 边界为取整后的 `D`。
10. 校验存在至少一个 speakable 单元。
11. 校验文本顺序与 source offset 被保留。
12. 校验每个 start/duration 都是有限非负值。
13. 校验 start 非递减且每个 end 都在测得时长内。
14. 校验 coverage：被覆盖 speakable grapheme 数 / 源 speakable grapheme 数 ≥ 0.95。
15. 校验末端容差：最后一个 speakable 的 end 落在 `max(250ms, 0.05 * durationMs)` 内。
16. 任一校验失败时返回 typed fallback reason（`invalid_timeline`），不返回 SiliconFlow artifact。
17. 用日语、粤语、德语、意大利语、韩语，以及 combining mark、surrogate pair、重复词、标点、无效 duration 的示例做定向验证。

#### 技术约束与禁止事项

- 不得使用 UTF-16 `.length` 做字符计权。
- 不得让标点条目推移后续 speakable 的 start。
- 不得在校验失败时输出"部分有效"的时间轴。
- 不得联网。

#### 依赖关系

- 前置任务：1.1（共享类型）、3.1（时长来源）
- 后继任务：2.2、3.3、9.13、9.14、9.24

#### 需求追溯

- `6.1` 由音频时长与 speakable token/字符权重生成 Estimated_Timeline。
- `6.2` CJK 文本按 grapheme cluster 而非 UTF-16 code unit 计权。
- `6.3` 空白与纯标点不获得正的发音时长权重。
- `6.4` 标点高亮继承前一 speakable 起点且不推移后续 speakable token。
- `6.5` 保留 Speakable_Unit 文本顺序。
- `6.6` 每个条目的 start 与 duration 都是有限非负值。
- `6.7` start 非递减且没有条目结束于测得 MP3 时长之后。
- `6.8` 每个被接受请求的 Timeline_Coverage 至少 95%。
- `6.9` 最后一个 speakable 结束点落在 max(250ms, 5% 时长) 容差内。
- `6.12` 时长不可用、非有限或非正时拒绝时间轴并要求 Edge fallback。
- `6.13` coverage、单调性、数值边界或末端容差失败时拒绝时间轴并要求 Edge fallback。
- `6.14` 估算失败后 Edge 提供有效词边界时返回 Edge 结果且 `provider: "edge"`。
- `6.15` 估算时间轴与 Edge 词边界都不可用时前端完成降级但不宣称同步。
- `12.13` 未处理路由错误交由全局错误处理器并返回脱敏生产响应。

---

### 3.3 编写 MP3 与时间轴示例单元测试（可选任务，标记 `*`）

- **当前状态**：未开始（`[ ]*`）

#### 涉及文件

- `backend/src/services/tts/mp3-inspector.test.ts` — 新建
- `backend/src/services/tts/timeline-estimator.test.ts` — 新建

#### 实施内容

1. 覆盖 CBR header 与 VBR header 两类帧形态。
2. 覆盖 ID3（ID3v2 前缀与 ID3v1 尾）。
3. 覆盖截断流与不连续流。
4. 覆盖五语 Unicode 文本。
5. 覆盖 CJK grapheme。
6. 覆盖 combining mark。
7. 覆盖 astral symbol（surrogate pair）。
8. 覆盖空白输入。
9. 覆盖混合标点。
10. 覆盖重复 token。
11. 覆盖所有时间轴失败条件（时长非法、coverage 不足、非单调、越界、末端超容差）。

#### 验证命令（来自 tasks.md）

- `npm run test --workspace=backend -- src/services/tts/mp3-inspector.test.ts src/services/tts/timeline-estimator.test.ts`

#### 技术约束与禁止事项

- 不得使用真实用户文本或线上音频。
- 不得修改被测实现文件。
- 不得联网。

#### 依赖关系

- 前置任务：3.1、3.2
- 后继任务：无直接后继；作为任务 11 的回归门禁输入

#### 需求追溯

- `6.1`-`6.9` 时间轴生成、grapheme 计权、零权重、标点对齐、顺序、有限非负、单调与边界、coverage、末端容差。
- `6.12`-`6.15` 无效时长与不变量失败的拒绝与 Edge fallback，以及前端不宣称同步。
- `8.2` MP3 可播放性等响应校验。

---

## 4. 抽取 Edge Provider 并建立服务端 Provider Chain

- **当前状态**：已完成（`[x]`）
- **任务性质**：父任务，由 4.1、4.2、4.3 组成；4.3 为可选任务，仍未开始。

### 涉及文件

- `backend/src/services/tts/providers/edge-provider.ts` — 新建（4.1）
- `backend/src/services/tts-service.ts` — 修改（4.1、4.2）
- `backend/src/services/tts/provider-chain.ts` — 新建（4.2）
- `backend/src/services/tts/provider-chain.test.ts` — 新建（4.3，可选）
- `backend/src/services/tts-service.test.ts` — 修改（4.3，可选）

### 实施内容

1. 先完成 4.1：把既有 Edge 实现抽到 adapter，façade 先以 Edge-only 走通新 adapter。
2. 再完成 4.2：实现 provider chain，并把 SiliconFlow provider 接入 façade，但 kill switch 保持默认关闭。
3. 可选执行 4.3：补齐 chain 与 Edge 回归测试。
4. 重构过程中不得出现未接线组件或 API 回归。

### 技术约束与禁止事项

- 不得改变既有 Edge 行为、`VOICES` 值、`parseTimings` 语义与 façade 导出。
- 不得默认打开 SiliconFlow kill switch。
- 不得跨 provider 复用失败产物。
- 不得要求真实 SiliconFlow 或真实 Edge 网络（测试使用 fake provider）。

### 依赖关系

- 前置任务：1、2、3
- 后继任务：7.2（façade 完整编排）、9.1、9.2

### 需求追溯

- `1.1`-`1.5` 降级链顺序；配置合格时先试 SiliconFlow；配置缺失时跳过；SiliconFlow 各类失败在同一请求内转 Edge；Edge 也可重试失败时返回脱敏可重试失败。
- `1.8` 成功结果 `provider` 只能是 `siliconflow` 或 `edge`。
- `3.8` 映射异常时该语言 SiliconFlow 不可用并选 Edge。
- `4.9`-`4.11` 响应字段与 provider/voice 投影约定。
- `6.14` 估算失败后 Edge 有效词边界时返回 Edge 结果。
- `7.9`-`7.12` 短窗口、每日请求、每日字符、并发达到上限时跳过 SiliconFlow 转 Edge，且不向用户返回限流错误。
- `8.4`-`8.5` SiliconFlow 失败即丢弃并转 Edge；Edge 成功返回 200 与 `provider: "edge"`。
- `9.5` 缺少 Secret 时跳过 SiliconFlow 且不记录 Secret 值。
- `11.8` kill switch 关闭时跳过 SiliconFlow 并保留 Edge/Browser。
- `12.11`-`12.12` 控制面不确定即 fail-closed；终止路径确定性清理。

---

### 4.1 抽取 Edge Provider 并保持兼容 façade

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/providers/edge-provider.ts` — 新建
- `backend/src/services/tts-service.ts` — 修改

#### 实施内容

1. 把当前 `MsEdgeTTS` 调用抽到 Edge adapter。
2. 把 SSML escaping 抽到 adapter。
3. 把 word-boundary parsing 抽到 adapter。
4. 把五语 `VOICES` 映射抽到 adapter（保持现有五个 `*Neural` 值）。
5. 把 timeout 逻辑抽到 adapter。
6. 把 stream cleanup 抽到 adapter。
7. 保留 `tts-service.ts` 的 façade 导出与既有 Edge 行为（`synthesize`、`WordTiming`、`TtsResult`、`VOICES`、请求上限、`getCachedAudioPath` 兼容行为）。
8. 先让 façade 通过新 adapter 完成 Edge-only 合成，确保重构期间没有未接线组件。
9. 确认既有 API 行为无回归。

#### 技术约束与禁止事项

- 不得改变 Edge voice 名称与 `parseTimings` 行为。
- 不得在本任务接入 SiliconFlow（属于 4.2）。
- 不得要求真实 SiliconFlow。
- 不得破坏既有 `tts-service.test.ts` 的断言。

#### 依赖关系

- 前置任务：1.1（共享类型与 adapter 接口）
- 后继任务：4.2、4.3、7.2

#### 需求追溯

- `1.3` 配置不合格时跳过 SiliconFlow 直接用 Edge。
- `3.8` 映射异常时该语言选 Edge。
- `4.9` 服务端成功返回既有六字段且含义不变。
- `4.11` Edge 成功时返回 `provider: "edge"` 与所选 Edge voice。
- `6.14` Edge 提供有效词边界时返回 Edge MP3 与 timings。
- `8.5` Edge 成功时返回 HTTP 200 与 `provider: "edge"`。
- `12.12` 终止路径确定性释放 timer、stream、文件句柄等资源。

---

### 4.2 实现 Provider Chain 并接入 SiliconFlow-first/Edge fallback

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/provider-chain.ts` — 新建
- `backend/src/services/tts-service.ts` — 修改

#### 实施内容

1. 按 config availability 与 language availability 生成候选序列，序列必须是 `SiliconFlow -> Edge` 的前缀。
2. 全局或语言级不可用时，序列中零个 SiliconFlow 条目。
3. 把所有 SiliconFlow bounded failure 转为尝试 Edge。
4. 把所有费用 denial（短窗口、每日请求、每日字符、并发）转为尝试 Edge，且不向用户返回 SiliconFlow 限流错误。
5. 双服务端 retryable failure 时转为脱敏 503（通用 `{ error, message }`）。
6. 把 SiliconFlow provider 接入 façade。
7. 保持 kill switch 默认关闭。
8. 保证结果的 `provider` 与实际产出音频的 provider 精确一致。
9. 保证失败产物不跨 provider 复用。

#### 技术约束与禁止事项

- 不得因 SiliconFlow 失败而向客户端暴露 429、上游状态或上游 body。
- 不得在 SiliconFlow 不可用时仍尝试调用。
- 不得默认启用 SiliconFlow。
- 不得让 Edge 产物携带 SiliconFlow 的 voice/model 字段。

#### 依赖关系

- 前置任务：1.2、1.3、2.2、4.1
- 后继任务：4.3、7.2、9.1

#### 需求追溯

- `1.1` Provider_Chain 顺序为 SiliconFlow → Edge → Browser。
- `1.2` 配置合格时普通朗读与跟读都先尝试 SiliconFlow。
- `1.3` 配置不合格时跳过 SiliconFlow 直接用 Edge。
- `1.4` SiliconFlow 各类失败与 Cost_Guard 阻断在同一请求内转 Edge。
- `1.5` Edge 也可重试失败时返回脱敏可重试失败以允许浏览器降级。
- `1.8` 成功结果 `provider` 只能是 `siliconflow` 或 `edge`。
- `3.8` 映射异常时该语言 SiliconFlow 不可用并选 Edge。
- `7.9` 达到短窗口上限时跳过 SiliconFlow 转 Edge 且不返回限流错误。
- `7.10` 达到每日请求配额时跳过 SiliconFlow 转 Edge。
- `7.11` 会超出每日字符配额时跳过 SiliconFlow 转 Edge。
- `7.12` 达到并发上限时跳过 SiliconFlow 转 Edge。
- `8.4` SiliconFlow 失败即丢弃结果并尝试 Edge。
- `8.5` Edge 成功返回 200 与 `provider: "edge"`。
- `9.5` 缺少 Secret 时跳过 SiliconFlow 且不记录 Secret 值。
- `11.8` kill switch 关闭时跳过 SiliconFlow 并保留 Edge/Browser。
- `12.11` 控制面不确定错误时拒绝受保护操作或跳过 SiliconFlow。

---

### 4.3 编写 Provider Chain 与 Edge 回归测试（可选任务，标记 `*`）

- **当前状态**：未开始（`[ ]*`）

#### 涉及文件

- `backend/src/services/tts/provider-chain.test.ts` — 新建
- `backend/src/services/tts-service.test.ts` — 修改

#### 实施内容

1. 覆盖 disabled config（kill switch 关闭）。
2. 覆盖 missing config（Secret/routing 缺失）。
3. 覆盖 invalid config（阈值/host/manifest 无效）。
4. 覆盖每一个 SiliconFlow bounded reason。
5. 覆盖每一个 cost reason（短窗口、每日请求、每日字符、并发）。
6. 覆盖 Edge success。
7. 覆盖 Edge failure（双服务端失败 → 503）。
8. 覆盖 provider projection（结果 provider 与实际产物一致）。
9. 覆盖 `parseTimings` 兼容性。
10. 覆盖资源终止事件重复触发时的幂等清理。

#### 验证命令（来自 tasks.md）

- `npm run test --workspace=backend -- src/services/tts/provider-chain.test.ts src/services/tts-service.test.ts`

#### 技术约束与禁止事项

- 只允许 fake provider；不得联网。
- 不得为通过测试而放宽实现的 fail-closed 行为。

#### 依赖关系

- 前置任务：4.1、4.2
- 后继任务：无直接后继；作为任务 11 的回归门禁输入

#### 需求追溯

- `1.1`-`1.5` 降级链顺序与各类失败转移。
- `1.8` provider 字段取值约束。
- `4.9`-`4.11` 响应字段与 provider/voice 投影。
- `8.4`-`8.5` 失败丢弃与 Edge 成功语义。
- `12.12` 终止路径确定性清理。

---

## 5. 实现 provider-aware 原子缓存与严格 metadata

- **当前状态**：已完成（`[x]`）
- **任务性质**：父任务，由 5.1、5.2、5.3 组成；5.3 为可选任务，仍未开始。

### 涉及文件

- `backend/src/services/tts/tts-cache.ts` — 新建（5.1）、修改（5.2）
- `backend/src/services/tts/tts-cache.test.ts` — 新建（5.3，可选）

### 实施内容

1. 先完成 5.1：cache identity 与 metadata v2 严格解析。
2. 再完成 5.2：lookup、原子发布、失效与 legacy migration-on-read。
3. 可选执行 5.3：补齐缓存单元测试。

### 技术约束与禁止事项

- 不得在缓存 URL、metadata 或日志中存储原始文本或 Secret。
- 不得信任 legacy 文件名；必须完整校验后再发布 v2。
- 不得留下可用的部分条目。
- 不得修改既有已提交的最终条目（条目不可变）。

### 依赖关系

- 前置任务：1（共享类型、manifest）、3（MP3 时长测量）
- 后继任务：6.3（grant）、7.2（cache-first 编排）、7.3（授权音频读取）、9.9-9.12、9.23

### 需求追溯

- `5.1`-`5.7` 缓存保存两 provider 结果；identity 由七维度派生且外部标识不含原文/Secret；有效命中在费用预留前返回；`cached: true` 且保留存储字段；无效条目失效并继续 chain；有效结果发布为一个可用条目；失败不留可用部分条目。
- `9.4` Secret 不出现在缓存元数据与 cache identity 中。
- `12.4` 读取缓存元数据时先校验结构、类型、数值范围、provider allowlist 与音频标识。
- `12.12` 终止路径确定性清理。
- `12.13` 未处理路由错误交由全局错误处理器。
- `13.2` 缓存时间轴元数据序列化/反序列化 round-trip 相等。
- `13.6` Cache_Hit 决策对 identity 七个维度保持敏感。

---

### 5.1 实现不透明 cache identity 和 metadata v2 严格解析

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/tts-cache.ts` — 新建

#### 实施内容

1. 定义 canonical identity 输入：`provider`、`routingVersion`、`model`、`voice`、`language`、canonical `rate`（规范十进制表示）、`normalizedText`，顺序固定。
2. 使用 length-prefixed canonical encoding 编码上述字段，避免字段边界歧义。
3. 计算完整 SHA-256 作为内部 digest。
4. 外部可见 `cacheId` 取完整 digest 的前 32 位小写十六进制字符（保持 URL 兼容）。
5. metadata 中存储完整 digest，用于检测截断 ID 碰撞。
6. 定义 `TtsCacheMetadataV2`：`schemaVersion: 2`、`cacheId`、`identitySha256`、`provider`、`routingVersion`、`model`、`voice`、`language`、`rate`、`audioFile`（`*.mp3`）、`audioBytes`、`audioSha256`、`durationMs`、`timings`、`createdAt`。
7. 解析时把 JSON 视为 `unknown`，逐项校验 schema version。
8. 校验 provider 与 language 的精确 allowlist。
9. 校验 identifier 格式（`cacheId`、`identitySha256`、`audioFile`）。
10. 校验有限数值边界（`audioBytes`、`rate`、`durationMs`、timings 数值）。
11. 校验 audio filename 与 metadata 引用一致。
12. 校验 audio size 与 audio hash 一致。
13. 校验 duration 与 timings 的时间轴不变量。
14. 不存储 raw text，不存储 Secret。

#### 技术约束与禁止事项

- 不得直接把 `JSON.parse` 结果当作已知类型使用。
- 不得在外部标识、metadata 或日志中出现原文或 Secret。
- 不得以"哈希碰撞不可能"为前提省略完整 digest 校验。

#### 依赖关系

- 前置任务：1.1（共享类型）、1.2（routing 版本与 allowlist）
- 后继任务：5.2、5.3、9.9、9.10、9.11

#### 需求追溯

- `5.1` 缓存保存两 provider 成功结果的 MP3 与时间轴元数据。
- `5.2` identity 由 provider、路由版本、model、voice、语言、rate、Normalized_Text 派生且外部标识不含原文/Secret。
- `5.3` 有效命中在 Cost_Guard 预留前返回。
- `5.4` 返回缓存结果时 `cached: true` 且保留存储字段。
- `5.5` 无效/畸形/不一致/越界元数据使条目失效并继续 chain。
- `9.4` Secret 不出现在缓存元数据与 cache identity 中。
- `12.4` 读取元数据前校验结构、类型、范围、allowlist 与音频标识。
- `12.13` 未处理路由错误交由全局错误处理器返回脱敏响应。
- `13.2` metadata 序列化 round-trip 在文档精度内相等。
- `13.6` identity 对七个维度保持敏感。

---

### 5.2 实现缓存 lookup、原子发布、失效与 legacy migration-on-read

- **当前状态**：已完成（`[x]`）

#### 涉及文件

- `backend/src/services/tts/tts-cache.ts` — 修改

#### 实施内容

1. 写入使用同目录内唯一临时文件，且以 exclusive create 打开。
2. 对临时文件执行 fsync 后 close。
3. 先把 MP3 rename 为内容寻址的最终名。
4. 最后 rename metadata manifest，作为唯一提交点。
5. rename 后对目录执行 fsync。
6. 任一步骤失败时清理临时文件。
7. 保证 manifest 提交前的 orphan MP3 不可读（reader 不认为无 manifest 的 MP3 可用）。
8. 有效命中返回完整 artifact（音频路径、metadata、timings）。
9. 缺失文件、hash 不一致、size 不一致或 timeline 不一致时 quarantine 或删除该条目并按 miss 处理。
10. Edge legacy 条目必须完整校验（读取 legacy MP3、legacy 数组格式 metadata、inspect duration）后原子发布为 v2，不得仅凭文件名信任。
11. 既有最终条目保持不可变。

#### 技术约束与禁止事项

- 不得让任何 reader 观察到部分条目。
- 不得仅凭文件名信任 legacy 文件。
- 不得覆盖或编辑既有已提交条目。
- 不得在校验失败时保留可用条目。

#### 依赖关系

- 前置任务：3.1（duration inspect）、5.1（identity 与严格解析）
- 后继任务：5.3、6.3、7.2、9.23

#### 需求追溯

- `5.3` 有效命中在 Cost_Guard 预留配额/并发前返回。
- `5.4` 返回缓存结果时 `cached: true` 且保留存储的 provider、voice、字节数、URL 与 timings。
- `5.5` 缺失/畸形/不一致/越界时失效条目并继续 Provider_Chain。
- `5.6` 未命中产生完整有效结果时在校验通过后发布为一个可用条目。
- `5.7` 合成或元数据校验失败时不留下可用的部分缓存条目。
- `12.4` 元数据使用前完成严格校验。
- `12.12` 终止路径确定性释放文件句柄等资源。
- `12.13` 未处理路由错误交由全局错误处理器。

---

### 5.3 编写缓存 identity、metadata、迁移和原子发布单元测试（可选任务，标记 `*`）

- **当前状态**：未开始（`[ ]*`）

#### 涉及文件

- `backend/src/services/tts/tts-cache.test.ts` — 新建

#### 实施内容

1. 覆盖全部七个 identity 维度的敏感性。
2. 覆盖截断 ID 碰撞校验（完整 digest 不同即视为不同条目）。
3. 覆盖 unknown JSON（非对象、缺字段、类型错误）。
4. 覆盖损坏 MP3。
5. 覆盖损坏 metadata。
6. 覆盖 legacy migration-on-read。
7. 覆盖命中条目的不可变性。
8. 覆盖每一个发布失败点（temp 创建、写入、fsync、MP3 rename、manifest rename）。

#### 验证命令（来自 tasks.md）

- `npm run test --workspace=backend -- src/services/tts/tts-cache.test.ts`

#### 技术约束与禁止事项

- 使用临时目录，不得污染真实缓存目录。
- 不得使用真实用户文本或 Secret。
- 不得修改被测实现文件。

#### 依赖关系

- 前置任务：5.1、5.2
- 后继任务：无直接后继；作为任务 11 的回归门禁输入

#### 需求追溯

- `5.1`-`5.7` 缓存保存、identity、命中优先、字段保留、失效、原子发布、无部分条目。
- `12.4` 元数据严格校验。
- `13.2` metadata round-trip。
- `13.6` identity 维度敏感性。
