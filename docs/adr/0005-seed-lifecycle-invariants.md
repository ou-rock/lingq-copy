# Seed 生命周期不变量

Seed 状态机是词友成长系统的核心不变量：carried、awaiting、reunion、consolidating、captured、retired 之间的迁移必须显式且幂等。所有路径隔离 `COALESCE(user_id, '')`；carry、reunion、capture 不写 `review_records`；`lesson_closures` 创建后不可更新，lineage 只写入 `seed_journal` 与 `aha_events`。两条 fluent 晋升路径必须通过同一组 writer 保持字段一致。
