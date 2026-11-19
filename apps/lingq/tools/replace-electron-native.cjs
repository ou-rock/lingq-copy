'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * electron-builder calls this after packaging. The staged binary is compiled
 * for Electron, while the repository copy may be loaded by a live Node dev
 * server and therefore cannot safely be rebuilt in place on Windows.
 */
exports.default = async function replaceElectronNative(context) {
  const source = path.join(
    os.tmpdir(),
    'lingq-electron-native',
    'node_modules',
    'better-sqlite3',
    'build',
    'Release',
    'better_sqlite3.node',
  );
  if (!fs.existsSync(source)) {
    throw new Error(`Missing staged Electron native module: ${source}`);
  }

  const resourcesDirectory = context.electronPlatformName === 'darwin'
    ? path.join(context.appOutDir, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const target = path.join(
    resourcesDirectory,
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3',
    'build',
    'Release',
    'better_sqlite3.node',
  );

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  console.log(`Replaced packaged better-sqlite3 native module: ${target}`);
};
