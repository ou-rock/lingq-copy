import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
    // 单个用例 5s 默认值在本项目不够：路由懒加载 + kuromoji 词典初始化 +
    // /mnt/c 跨 OS 挂载盘下冷启动就要 3s+，满载并行时会稳定误报超时
    // （reading-aids / deepseek-model-routing 均实测 3.2-3.3s 通过）。
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
