# 全功能点检证据索引

本文件记录本轮证据文件位置，不记录密码、Cookie、Bearer token 或完整课程正文。

- 用例：`c:/Users/DELL/lingq项目/aidlc-docs/full-functional-audit-cases-20260803.md`
- BrowserAct 截图：`C:/Dell/lingq-full-evidence/`
- BrowserAct 网络/状态导出：`C:/Dell/lingq-full-evidence/`
- API 检查结果：`C:/Dell/lingq-full-evidence/api/`
- 缺陷工单：`c:/Users/DELL/lingq项目/aidlc-docs/full-functional-audit-work-orders/`
- 报告中间产物：`C:/Dell/lingq-full-report/`

## 记录规则
- 每个 Case ID 至少记录 PASS、FAIL、PARTIAL、INCONCLUSIVE 或 ENV。
- FAIL 只在产品行为明确偏离期望且已保留证据时使用。
- 首个产品缺陷工单编号为 SWIM-001；发现后不修复业务代码。

## 本轮 r3 证据结果（2026-08-03）

- 隔离环境：前端 `127.0.0.1:5175`，后端 `127.0.0.1:3003`，数据目录 `C:/Dell/lingq-audit-full-r3-20260803`。
- 正常认证：通过登录页创建一次性首位管理员；API 复核 login=200、me=200、role=admin。
- 文本导入：`C:/Dell/lingq-full-r3-text-import-pass.png`；API 201；临时德语课程 `AUDIT-TEMP-r3-text`，totalWords=7。
- 阅读器：DOM 复核 6 个可点击 token，文章/句子/沉浸控件均存在；第一次脚本 FAIL 为 BrowserAct 中文字符串编码误报，ASCII-only 复核 PASS。
- 阅读辅助：普通样本 bionic=6、morpheme=0；静态词表命中样本 `Wissenschaftler/Freundschaft` 的 morpheme=2/2、bionic=2/2，判定为 PASS。
- 边界：未登录 GET `/api/lessons`=401；跨站 POST=403；错误扩展名=400；空白文本=400。
- TTS：25 个语音，五种目标语言均有匹配。
- 清理：`C:/Dell/lingq-r3-cleanup-result.json`；删除 2 门、失败 0、清理后课程数 0、注销 200、注销后访问 401。
- BrowserAct 后半程本地 Edge 连接健康检查失败，依赖视觉交互的未完成项记为 ENV，不创建 SWIM-001。
- 本轮未确认产品缺陷，未生成工单。
