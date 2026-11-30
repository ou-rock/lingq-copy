import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { courseShellPlugin } from './scripts/course-shell-plugin';

// @langrock/shared/curriculum 是纯 CJS 且用「exports.X = X」点号导出：
// rollup 的静态分析识别不出命名导出（cjs-module-lexer 只认 module.exports/exports
// 解构形式），且 vite 的 commonjs 插件不过滤……不，它会按 include 规则跳过
// node_modules 内的 CJS。这里在 pre 阶段把点号导出改写成 ESM export，
// 只作用于含 CJS 标记的文件（curriculum.js），不影响 reader 构建。
function sharedCjsNamedExports(): Plugin {
  return {
    name: 'langrock-shared-cjs-named-exports',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('.js')) return null;
      if (!/\b(module\.exports|exports\.[A-Za-z_$])/.test(code)) return null;
      const rewritten = code.replace(
        /^exports\.([A-Za-z_$][\w$]*) = ([\w$]+);$/gm,
        (_m, name, ref) => `export { ${ref} as ${name} };`,
      );
      if (rewritten === code) return null;
      return { code: rewritten, map: null };
    },
  };
}

// course 第二入口（react-migration-design.md §1 方案 A）：
// 与 reader 共用同一个 vite 应用（依赖 / tsconfig / vitest 全部复用），但
//   · 独立入口 course.html（reader 的 index.html 原样不动）
//   · 独立 base '/'（reader 是 '/reader/'，同一应用里无法共存，故拆成两个 config）
//   · 独立产物目录 dist-course（L4：绝不直写 apps/immerso/public/，
//     构建成功后由 scripts/publish-course.mjs 做原子替换）
//   · publicDir 指向 apps/immerso/static（W1 搬迁后的静态资产源：
//     manifest + icons，随构建复制进产物，发布时落到 public/）
export default defineConfig({
  base: '/',
  publicDir: path.resolve(__dirname, '../../immerso/static'),
  plugins: [sharedCjsNamedExports(), react(), courseShellPlugin()],
  build: {
    outDir: 'dist-course',
    // 与 reader 同理： Electron Builder 逐字打包 frontend/，陈旧 hash chunk 会累积
    emptyOutDir: true,
    // 资产落 js/：shell 根别名 /js 与 course 应用 static 都伺服 public/js/
    assetsDir: 'js',
    rollupOptions: {
      input: path.resolve(__dirname, 'course.html'),
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '0.0.0.0',
    // 与 reader dev server（5173）错开，dev:course 可并行独立调试
    port: 5174,
    strictPort: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 5174,
    strictPort: true,
  },
});
