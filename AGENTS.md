# langRock · Agent 环境与数据目录约定（务必遵守）

> 本文件是 langRock 运行时环境/数据目录/密钥位置的**唯一约定来源**。改服务、录 GIF、调试前先读这里。

## 两套运行环境
| 环境 | 端口 | 数据目录 | 用途 |
|---|---|---|---|
| **正式 4310** | 4310 | 仓库默认 `var/reader` + `var/course`（**严禁传 `LINGQ_DATA_DIR` / `IMMERSO_DATA_DIR` / `TYPESAFE_*` 覆写**） | 正式 / 日常 |
| **demo·调试 4320** | 4320 | `LANGROCK_PORT=4320` `LINGQ_DATA_DIR=/tmp/demo-aha/data` `IMMERSO_DATA_DIR=/tmp/demo-aha/course-data`（已配 mock Jev → `127.0.0.1:4399`） | demo、录 GIF、调试 |

**铁律：做 demo / 录 GIF / 调试只用 4320；不要停、不要重启、不要改 4310 的配置。**

## 真 Key 位置（4310 的生效来源）
- `var/ai.json` —— **AI 层与设置页的实际读写位置**（`ai/config.ts`）：DeepSeek / Ark / StepFun / TranscriptAPI。环境变量（`DEEPSEEK_API_KEY` / `ARK_API_KEY` / `STEPFUN_API_KEY` / `TRANSCRIPT_API_KEY`）优先级最高；首次读取时若 `var/ai.json` 不存在，会把旧 `var/course/stepfun.json` 迁移进来（原文件保留不删）。
- `var/course/stepfun.json` —— course 侧仍读这里（`course/config.ts`）：供 `services/tts-service.ts`（日语 TTS，经 `course/stepfun.ts`）与 `services/llm-client.ts` 的 StepFun chat 兜底，另含 TranscriptAPI key。设置页保存只写 `var/ai.json`，两处并存时各读各的。
- `var/course/typesafe.json` —— 真 Jev（`https://api.typesafe.ai`）。
- 启动 4310 **不需要**手传任何 API key 环境变量。

## ⚠️ 曾经的坑（勿再犯）
密钥/模型配置目录由 `RUNTIME_DIR = IMMERSO_DATA_DIR || <repo>/var/course` 决定。一旦给服务传了 `IMMERSO_DATA_DIR=/tmp/demo/course-data` 之类覆写，就会**离开 `var/course`**，读不到 `stepfun.json` / `typesafe.json` → course 侧 AI / Jev "全没有"。**看似丢 key，实为指错数据目录**，与重启、env 无关。（AI 层的 `var/ai.json` 在仓库根，不受此覆写影响。）

## 启动方式
- **4310（WSL，仓库根，不带任何数据目录覆写）**：`node shell/server.mjs` 或 `bash start-gateway.sh`；Windows：`npm run dev` / `start.ps1`。
- **4320**：带上表 demo 数据目录 + `LANGROCK_PORT=4320` 起 `shell/server.mjs`。
- 录 GIF 用 skill：`.agents/skills/demo-gif-recorder`（默认打 4320 这类 demo 实例）。

## Agent 工程体系

- 领域术语：`GLOSSARY.md`；架构决策：`docs/adr/`。
- 工作流与模板：`docs/agents/README.md`、`docs/agents/workflow.md`。
- Spec / ticket / review / retro 模板：`docs/agents/templates/`。
- 测试 seam 与验证纪律：`docs/agents/testing.md`。
- 双轴审查：`docs/agents/review.md`。
- 本地任务：`.scratch/<feature>/spec.md` + `.scratch/<feature>/issues/NN-*.md`。
- 核心 skills：`.agents/skills/{grill-with-docs,to-spec,to-tickets,tdd,code-review,retro}`。
- 文档守门：`npm run check`（含 skill / artifact / 边界 / 文档链接）。
