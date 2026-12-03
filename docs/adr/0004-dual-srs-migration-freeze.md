# 双 SRS 迁移期禁止单向回写

reader 使用 level 与 `next_review_date`，course 使用 Leitner box 与 due 时间，两者暂存且调度口径不同。统一聚合端点保留 `bySource` 来源标记。迁移期禁止把一侧调度结果单向写回另一侧，以免污染用户复习队列；任何收敛必须先定义映射、备份、迁移和回滚策略。
