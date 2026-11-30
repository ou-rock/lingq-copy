// course 域路径统一出口。
//
// 目录边界（三者为正交的，不互相混放）：
//   apps/immerso/content   只读内容资源（课程/对话/词库 JSON）——随版本发布
//   apps/immerso/shared    前后端共用的代码模块——随版本发布
//   apps/immerso/public    零构建 SPA 静态资产——随版本发布
//   var/course             运行期状态（进度、API Key、TTS/字幕缓存）——随使用增长，不入库
//
// 历史问题：这些状态曾散落在 server/data/ 里，和 store.js/srs.js/merge.js 这些逻辑模块
// 同目录，导致「数据目录」既是代码目录又是状态目录。
//
// 为什么 course 要有自己的路径模块而不是复用 reader 的 src/runtime-paths.ts：
// 那个模块的 getDataDirectory() 指向 var/reader（reader 的事实源），course 复用会改变
// var/course 的落盘位置——直接踩真实用户数据。两者各自独立，互不影响。
import path from 'node:path';
import fs from 'node:fs';

// src/course/paths.ts（与 dist/course/paths.js 同深）→ 上溯五级到仓库根
// （course → src → backend → apps/lingq → apps → repo）。
// 不用 process.cwd()：同一份代码在不同启动目录下会解析出不同的运行期目录
//（历史上 apps/lingq/data 与 apps/lingq/backend/data 两处库并存就是这么来的）。
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');

/** 运行期可写状态目录；IMMERSO_DATA_DIR 可整体覆写（测试/隔离部署用）。 */
export const RUNTIME_DIR = process.env.IMMERSO_DATA_DIR?.trim()
  ? path.resolve(process.env.IMMERSO_DATA_DIR.trim())
  : path.join(REPO_ROOT, 'var', 'course');

// course 的静态资产仍在 apps/immerso（shell 与 course 前端从同源引用，不复制、不迁移）。
// 本文件位于 apps/lingq/backend/src/course，需上溯四级再进 apps/immerso：
// course → src → backend → apps/lingq → apps，然后 immerso。
const IMMERSO_DEFAULT_ROOT = path.resolve(__dirname, '..', '..', '..', '..', 'immerso');

/**
 * course 静态资产根。默认由本模块位置推回 apps/immerso；
 * IMMERSO_ROOT 可覆写（backend 被单独打包/仓库搬移时用）。
 */
export const IMMERSO_ROOT = process.env.IMMERSO_ROOT?.trim()
  ? path.resolve(process.env.IMMERSO_ROOT.trim())
  : IMMERSO_DEFAULT_ROOT;

/** 前端静态资产目录（零构建 SPA）。 */
export const PUBLIC_DIR = path.join(IMMERSO_ROOT, 'public');

/** 只读内容资源目录（courses / dialogues / vocab-bank）。 */
export const CONTENT_DIR = path.join(IMMERSO_ROOT, 'content');

/** 前后端共用代码模块目录（difficulty）。 */
export const SHARED_DIR = path.join(IMMERSO_ROOT, 'shared');

/** 课程内容 JSON；COURSES_PATH 可覆写。 */
export const COURSES_PATH = process.env.COURSES_PATH?.trim()
  ? path.resolve(process.env.COURSES_PATH.trim())
  : path.join(CONTENT_DIR, 'courses.json');

/**
 * 启动期校验静态资产根是否可达。
 * 默认值靠 __dirname 上溯，仓库搬移或 backend 被单独打包后会失效——此时必须显式报错
 * 并带上绝对路径，而不是让请求静默 404。
 */
export function assertStaticRoots(): void {
  for (const [name, dir] of [
    ['public', PUBLIC_DIR],
    ['content', CONTENT_DIR],
    ['shared', SHARED_DIR],
  ] as const) {
    if (!fs.existsSync(dir)) {
      throw new Error(
        `course 静态资产目录缺失：${dir}（${name}）。` +
        `若 backend 被单独部署，请设置 IMMERSO_ROOT 指向 apps/immerso。`
      );
    }
  }
}
