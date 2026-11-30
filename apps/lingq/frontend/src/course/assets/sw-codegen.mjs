// sw.js codegen（纯函数，零副作用）：course-shell-plugin.ts 与守卫套件共用，
// 防「插件生成一套、测试验证另一套」的漂移。普通 .mjs 而非 .ts——它要被
// vite 配置打包（esbuild）、vitest（vite-node）、node 三态加载。
import { readFileSync } from 'node:fs';
import { previousPublicCourses, verifyCatalog } from './verify-catalog.mjs';

// djb2（与 sw.js audioCacheKey 同族）：外壳版本随资产清单变化，
// 激活时清理旧版缓存（旧immerso-shell-v1 被自动删除）。
export function djb2(input) {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h * 33) ^ input.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// 用资产清单渲染 sw.template.js：两处占位符（__SHELL_VERSION__ / __SHELL_ASSETS__）。
// 与迁移前 sw.js 的偏差仅这三处（两占位符 + claim 分支，见模板注释）。
export function generateSwSource(template, shellAssets) {
  if (!template.includes('__SHELL_VERSION__') || !template.includes('__SHELL_ASSETS__')) {
    throw new Error('sw.template.js 缺少 __SHELL_VERSION__ / __SHELL_ASSETS__ 占位符');
  }
  return template
    .replace('__VERIFY_CATALOG__', () => verifyCatalog.toString())
    .replace('__PREVIOUS_PUBLIC_COURSES__', () => previousPublicCourses.toString())
    .replace('__SHELL_VERSION__', `v2-${djb2(template + verifyCatalog.toString() + previousPublicCourses.toString() + JSON.stringify(shellAssets))}`)
    .replace('__SHELL_ASSETS__', JSON.stringify(shellAssets, null, 2));
}

// 从模板文件生成（插件侧使用；守卫套件可直接读模板文件调 generateSwSource）。
export function generateSwFromTemplate(templatePath, shellAssets) {
  return generateSwSource(readFileSync(templatePath, 'utf8'), shellAssets);
}
