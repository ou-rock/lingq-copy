# Performance Test Instructions

## Scope
No dedicated load-test tool or performance threshold is defined in the current package scripts. This run therefore covered build completion and deterministic test execution time only; it is not a load or stress test.

## Recommended Future Run
- Start isolated backend and frontend services.
- Exercise lesson listing, reader loading, vocabulary lookup, review queue, and statistics endpoints with representative data.
- Record p50/p95 latency, throughput, and error rate.
- Keep the database isolated from `backend/data/`.

## Current Result — Writing Coach Construction (2026-08-07)
性能/压力测试：未执行（N/A）。已验证写作反馈服务设置 90 秒 LLM 超时、服务端草稿限制 1000 字符，且写作记录查询使用用户/语言/时间索引。
