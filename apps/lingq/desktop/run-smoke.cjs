'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const npmCli = process.env.npm_execpath;

function run(args) {
  if (!npmCli || !fs.existsSync(npmCli)) {
    throw new Error('npm CLI path is unavailable.');
  }
  const result = childProcess.spawnSync(process.execPath, [npmCli, ...args], {
    cwd: appRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(' ')} failed with exit code ${result.status}`);
  }
}

try {
  run(['run', 'desktop:build']);
  run(['run', 'desktop:prepare-native']);

  const smoke = childProcess.spawnSync(process.execPath, ['desktop/smoke-test.cjs'], {
    cwd: appRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (smoke.error) throw smoke.error;
  if (smoke.status !== 0) {
    throw new Error(`Electron smoke test failed with exit code ${smoke.status}`);
  }
} catch (error) {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
}
