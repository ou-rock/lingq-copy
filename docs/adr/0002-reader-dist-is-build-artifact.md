# Reader dist 是跨模块链路的构建产物

生产 shell 通过 `apps/lingq/backend/dist/server.js` 挂载 reader，课程导入等跨模块能力也依赖 reader 的构建产物。因此 `npm run build` 是生产启动的前置条件，dist 缺失时必须显式降级并报告，不能静默伪装成可用。开发模式虽可代理 reader API，但依赖 dist 的跨模块链路仍需先构建后端。
