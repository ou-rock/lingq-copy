import path from 'path';

/**
 * Returns the writable application-data directory.
 *
 * 代码与运行状态分离：reader 的运行期状态（SQLite 库及其备份）统一落在仓库根
 * `var/reader/`（已被 .gitignore 忽略），不再混在源码树的 `data/` 里。
 *
 * 默认值相对本模块位置推导，而不是 `process.cwd()/data`——后者会让同一份代码在
 * 不同启动目录下建出不同的库（历史上 `apps/lingq/data` 与 `apps/lingq/backend/data`
 * 两处并存、shell 建出的课在 reader 端看不见，正是这么来的）。`src/` 与 `dist/`
 * 相对仓库根的深度一致，开发与构建后行为相同。
 *
 * Electron 打包版始终通过 `LINGQ_DATA_DIR` 指向 userData，永不写进只读的安装目录
 * 或 ASAR；该变量也是测试隔离的入口。
 */
export function getDataDirectory(): string {
  const configured = process.env.LINGQ_DATA_DIR?.trim();
  if (configured) return path.resolve(configured);
  // <repo>/apps/lingq/backend/{src|dist}/runtime-paths.js → 上溯四级到仓库根
  return path.resolve(__dirname, '..', '..', '..', '..', 'var', 'reader');
}
