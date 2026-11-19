// 默认配置路径回归测试：必须在没有 env 覆写的独立进程中运行。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

test('StepFun 配置默认落在 server/data/stepfun.json', async () => {
  assert.ok(!process.env.STEPFUN_CONFIG_PATH, '本文件不得设置 STEPFUN_CONFIG_PATH');
  const { configFilePath } = await import('../server/config.js');
  const p = configFilePath();
  assert.ok(p.endsWith(path.join('server', 'data', 'stepfun.json')), `路径异常: ${p}`);
});
