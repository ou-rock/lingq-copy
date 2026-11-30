'use strict';

const fs = require('node:fs/promises');

function openDesktopLog(path, limit = 5 * 1024 * 1024) {
  let size;
  let queue = Promise.resolve();

  async function append(line) {
    if (size === undefined) {
      try {
        size = (await fs.stat(path)).size;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        size = 0;
      }
    }
    const bytes = Buffer.byteLength(line) + 1;
    if (size > 0 && size + bytes > limit) {
      await fs.rename(path, path + '.1');
      size = 0;
    }
    await fs.appendFile(path, line + '\n', 'utf8');
    size += bytes;
  }

  return {
    write(line) {
      queue = queue.then(() => append(line)).catch(() => { size = undefined; });
      return queue;
    },
    flush() { return queue; },
  };
}

module.exports = { openDesktopLog };
