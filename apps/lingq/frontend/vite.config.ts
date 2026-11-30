import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  // langRock 统一挂载：reader 模块在网关下位于 /reader/（Web 与 Electron 桌面一致）。
  // 路由 basename 在 App.tsx 按 location 动态解析，桌面根路径部署同样成立。
  base: '/reader/',
  plugins: [react()],
  build: {
    // Electron Builder packages this directory verbatim. Stale hashed chunks
    // otherwise accumulate across builds and inflate startup disk I/O.
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    // API 不再由 Vite 代理：浏览器只面向 langRock 网关（:4310），
    // /reader/api/* 由网关转发到 reader-api(:3001)。
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
});
