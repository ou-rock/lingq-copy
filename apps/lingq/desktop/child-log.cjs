'use strict';

const { parseLine } = require('../shared/production-log.js');

// stdio chunks may split a UTF-8 character or contain several records.
// Bound unfinished lines as well, since third-party programs can print blobs.
function collectChildLogs(stream, service, write, onUnstructured) {
  if (!stream) return;
  const limit = 4096;
  let pending = '';
  let oversized = false;
  let reported = false;

  function finishLine() {
    const line = pending.replace(/\r$/, '');
    if (line || oversized) {
      const record = !oversized && parseLine(line);
      if (record && record.service === service) {
        write(JSON.stringify(record), record.level);
      } else if (!reported) {
        reported = true;
        onUnstructured();
      }
    }
    pending = '';
    oversized = false;
  }

  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const parts = chunk.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (i) finishLine();
      if (oversized) continue;
      if (pending.length + parts[i].length > limit) {
        oversized = true;
        pending = '';
      } else {
        pending += parts[i];
      }
    }
  });
  stream.on('end', finishLine);
}

module.exports = { collectChildLogs };
