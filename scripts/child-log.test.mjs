import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import productionLog from '../apps/lingq/shared/production-log.js';
import collector from '../apps/lingq/desktop/child-log.cjs';
import fileLog from '../apps/lingq/desktop/file-log.cjs';

test('child stdio preserves UTF-8 JSON records across chunks and suppresses third-party text', async () => {
  const stream = new PassThrough();
  const received = [];
  let unstructured = 0;
  collector.collectChildLogs(stream, 'lingq-api', line => received.push(line), () => unstructured++);
  const input = [];
  productionLog.createLogger('lingq-api', { sink: line => input.push(line) })
    .fail('SERVICE_FAILED', { component: 'desktop', operation: 'startup' });
  const record = input[0];
  const partial = Buffer.from(record);
  const cut = partial.indexOf(Buffer.from('服务')) + 1;
  assert.ok(cut > 1);
  stream.write('npm warning PRIVATE_TEXT\r\n' + 'x'.repeat(5000));
  stream.write('\n');
  stream.write(partial.subarray(0, cut));
  stream.write(partial.subarray(cut));
  stream.write('\r\n' + record.replace('lingq-api', 'unexpected-service') + '\n');
  const ended = once(stream, 'end');
  stream.end(record.replace('{"time":', '{"message":"PRIVATE_TEXT","time":'));
  await ended;
  assert.equal(unstructured, 1);
  assert.deepEqual(received.map(line => JSON.parse(line)), [JSON.parse(record), JSON.parse(record)]);
  assert.ok(received.every(line => !line.includes('PRIVATE_TEXT')));
});

test('desktop log rolls whole UTF-8 lines in order and retains one backup across restarts', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lingq-log-test-'));
  const active = path.join(dir, 'desktop.log');
  try {
    await writeFile(active, 'oversized existing log\n');
    const sink = fileLog.openDesktopLog(active, 12);
    for (const entry of ['一', '二', '三', '四', '五', '六', '七']) sink.write(entry);
    await sink.flush();
    assert.equal(await readFile(active, 'utf8'), '七\n');
    assert.equal(await readFile(active + '.1', 'utf8'), '四\n五\n六\n');
    assert.deepEqual((await readdir(dir)).sort(), ['desktop.log', 'desktop.log.1']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
