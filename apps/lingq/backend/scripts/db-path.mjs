// 种子脚本共用的数据库定位。
//
// 与 backend/src/runtime-paths.ts 保持同一事实源：reader 的运行期状态统一落在
// 仓库根 var/reader/。此处不 import dist 的 runtime-paths.js，是为了让种子脚本
// 在「未先构建」时也能直接跑；若两处逻辑需要变更，请同步修改。
//
// LINGQ_DATA_DIR 仍可整体覆写（与 runtime-paths.ts 同一环境变量）。
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** 返回 reader 的 SQLite 主库路径（目录不存在时由 better-sqlite3 调用方创建）。 */
export function readerDbPath() {
  const override = process.env.LINGQ_DATA_DIR?.trim();
  const dir = override
    ? path.resolve(override)
    : path.resolve(here, '..', '..', '..', '..', 'var', 'reader');
  return path.join(dir, 'lingq.db');
}
