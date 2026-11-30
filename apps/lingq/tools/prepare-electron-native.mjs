/**
 * Rebuild the SQLite native addon in an isolated directory.
 *
 * The normal development backend can keep running while desktop artifacts are
 * built: rebuilding the repository's node_modules would otherwise fail on
 * Windows because its loaded .node binary is locked by that server.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nativeRoot = join(tmpdir(), 'lingq-electron-native');

if (resolve(nativeRoot) !== join(resolve(tmpdir()), 'lingq-electron-native')) {
  throw new Error(`Refusing to reset unexpected native staging directory: ${nativeRoot}`);
}

const rootPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const sqlitePackage = JSON.parse(readFileSync(join(root, 'node_modules', 'better-sqlite3', 'package.json'), 'utf8'));
const electronVersion = String(
  process.env.LINGQ_ELECTRON_VERSION || rootPackage.devDependencies?.electron || '',
).replace(/^[^0-9]*/, '');
if (!electronVersion || !sqlitePackage.version) {
  throw new Error('Electron or better-sqlite3 version is missing from package metadata.');
}

const stagedBinary = join(nativeRoot, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');
const localBinary = join(root, 'desktop', '.native', 'better_sqlite3.node');
if (existsSync(localBinary)) {
  const electron = createRequire(import.meta.url)('electron');
  const check = spawnSync(electron, ['-e',
    'const db = new (require("better-sqlite3"))(":memory:", { nativeBinding: process.argv[1] }); db.close();',
    localBinary
  ], {
    cwd: root,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    stdio: 'ignore'
  });
  if (check.status === 0) {
    mkdirSync(dirname(stagedBinary), { recursive: true });
    copyFileSync(localBinary, stagedBinary);
    console.log('Prepared the compatible project-local Electron SQLite module.');
    process.exit(0);
  }
}

rmSync(nativeRoot, { recursive: true, force: true });
mkdirSync(nativeRoot, { recursive: true });
writeFileSync(join(nativeRoot, 'package.json'), JSON.stringify({ private: true }, null, 2));

const npmCli = process.env.npm_execpath;
const rebuildCli = join(root, 'node_modules', '@electron', 'rebuild', 'lib', 'cli.js');
if (!npmCli || !existsSync(npmCli) || !existsSync(rebuildCli)) {
  throw new Error('npm or @electron/rebuild CLI was not found in this installation.');
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} failed with exit code ${result.status ?? 'unknown'}.`);
  }
}

run(process.execPath, [npmCli,
  'install',
  '--prefix', nativeRoot,
  '--no-package-lock',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  `better-sqlite3@${sqlitePackage.version}`,
]);
run(process.execPath, [rebuildCli,
  '--version', electronVersion,
  '--module-dir', nativeRoot,
  '--which-module', 'better-sqlite3',
  '--force',
]);

const rebuiltBinary = join(nativeRoot, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');
if (!existsSync(rebuiltBinary)) {
  throw new Error(`Electron rebuild finished without producing ${rebuiltBinary}`);
}

console.log(`Prepared Electron-native better-sqlite3 at ${rebuiltBinary}`);
