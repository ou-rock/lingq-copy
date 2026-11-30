import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { npmInvocation } from './npm-invocation.mjs';

test('direct Node entry can launch npm without a shell or a lifecycle environment', (t) => {
  const cli = process.env.npm_execpath;
  delete process.env.npm_execpath;
  t.after(() => { if (cli !== undefined) process.env.npm_execpath = cli; });
  const { cmd, args } = npmInvocation(['--version']);
  const probe = spawnSync(cmd, args, { encoding: 'utf8', shell: false });
  assert.equal(probe.status, 0, probe.error?.message || probe.stderr);
  assert.match(probe.stdout.trim(), /^\d+\.\d+\.\d+/);
  const literalArgs = ['run', 'a script with spaces', '--', 'a&b'];
  assert.deepEqual(npmInvocation(literalArgs).args.slice(-literalArgs.length), literalArgs);
});
