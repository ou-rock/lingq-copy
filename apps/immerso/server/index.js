import express from 'express';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { api } from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

export function createApp() {
  const app = express();
  app.use(express.json());

  app.use('/api', api);
  // 课程静态数据（前端离线回退用）与前后端共用模块（难度梯度）
  app.use('/data', express.static(path.join(ROOT, 'shared')));
  app.use('/shared', express.static(path.join(ROOT, 'shared')));
  app.use(express.static(path.join(ROOT, 'public')));

  app.use((req, res) => {
    res.status(404).json({ error: 'not found', path: req.path });
  });
  return app;
}

// 直接运行（而非被测试 import）时才监听端口。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const PORT = Number(process.env.PORT || 3210);
  createApp().listen(PORT, () => {
    console.log(`沉浸语 Immerso 已启动: http://localhost:${PORT}`);
  });
}
