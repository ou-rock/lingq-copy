# 运行数据与密钥目录隔离

正式 4310 使用仓库默认 `var/reader` 与 `var/course`，demo/调试 4320 使用独立临时目录。AI 层配置位于 `var/ai.json`，course 兼容读取 `var/course/stepfun.json`，Jev 配置位于 `var/course/typesafe.json`。给正式服务传 `LINGQ_DATA_DIR`、`IMMERSO_DATA_DIR` 或 `TYPESAFE_*` 覆写会离开正式配置来源，因此禁止。运行数据和密钥绝不进入 Git。
