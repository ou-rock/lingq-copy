# langRock · Agent 环境与数据目录约定（务必遵守）

> 本文件是 langRock 运行时环境/数据目录/密钥位置的**唯一约定来源**。改服务、录 GIF、调试前先读这里。

## 两套运行环境
| 环境 | 端口 | 数据目录 | 用途 |
|---|---|---|---|
| **正式 4310** | 4310 | 仓库默认 `var/reader` + `var/course`（**严禁传 `LINGQ_DATA_DIR` / `IMMERSO_DATA_DIR` / `TYPESAFE_*` 覆写**） | 正式 / 日常 |
| **demo·调试 4320** | 4320 | `LANGROCK_PORT=4320` `LINGQ_DATA_DIR=/tmp/demo-aha/data` `IMMERSO_DATA_DIR=/tmp/demo-aha/course-data`（已配 mock Jev → `127.0.0.1:4399`） | demo、录 GIF、调试 |

**铁律：做 demo / 录 GIF / 调试只用 4320；不要停、不要重启、不要改 4310 的配置。**

## 真 Key 位置（4310 的生效来源）
- `var/course/stepfun.json` —— StepFun：同时供 `services/llm-client.ts`（chat）与 `services/tts-service.ts`（日语 TTS），另含 TranscriptAPI key。
- `var/course/typesafe.json` —— 真 Jev（`https://api.typesafe.ai`）。
- **不要**把 key 写进 `var/ai.json`——那不是真 key 的家。
- 启动 4310 **不需要**手传任何 API key 环境变量。

## ⚠️ 曾经的坑（勿再犯）
密钥/模型配置目录由 `RUNTIME_DIR = IMMERSO_DATA_DIR || <repo>/var/course` 决定。一旦给服务传了 `IMMERSO_DATA_DIR=/tmp/demo/course-data` 之类覆写，就会**离开 `var/course`**，读不到 `stepfun.json` / `typesafe.json` → AI / Jev "全没有"。**看似丢 key，实为指错数据目录**，与重启、env 无关。

## 启动方式
- **4310（WSL，仓库根，不带任何数据目录覆写）**：`node shell/server.mjs` 或 `bash start-gateway.sh`；Windows：`npm run dev` / `start.ps1`。
- **4320**：带上表 demo 数据目录 + `LANGROCK_PORT=4320` 起 `shell/server.mjs`。
- 录 GIF 用 skill：`.agents/skills/demo-gif-recorder`（默认打 4320 这类 demo 实例）。
