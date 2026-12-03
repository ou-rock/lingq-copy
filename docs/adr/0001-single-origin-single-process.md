# 单一 origin 与生产单进程

浏览器只面向 `http://127.0.0.1:4310`，reader 与 course 在 production 模式由 shell 进程内挂载。这样会话、静态资源、错误信封和跨模块调用共享同一套 HTTP 语义，避免多 origin 的 Cookie、CORS 和部署复杂度。开发模式仍允许 reader API 与 Vite 作为内部子进程存在，但它们不对浏览器暴露。
