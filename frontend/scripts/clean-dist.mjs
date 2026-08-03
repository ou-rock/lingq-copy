import {
  existsSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs';
import { dirname, basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = resolve(frontendRoot, 'dist');

if (
  dirname(outputDirectory) !== frontendRoot
  || basename(outputDirectory) !== 'dist'
) {
  throw new Error(`Refusing to clean an unexpected build directory: ${outputDirectory}`);
}

function removeDirectory(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      removeDirectory(entryPath);
    } else {
      unlinkSync(entryPath);
    }
  }
  rmdirSync(directory);
}

if (existsSync(outputDirectory)) {
  removeDirectory(outputDirectory);
}
