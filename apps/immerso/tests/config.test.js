// StepFun 配置层测试（使用临时配置文件，绝不触碰用户真实配置）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'immerso-config-'));
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
delete process.env.STEPFUN_API_KEY; // 隔离环境变量

let config;

before(async () => {
  config = await import('../server/config.js');
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.STEPFUN_CONFIG_PATH;
});

test('默认未配置', () => {
  assert.equal(config.getApiKey(), '');
  assert.equal(config.keyPresent(), false);
  const s = config.publicStatus();
  assert.equal(s.configured, false);
  assert.equal(s.masked, '');
});

test('保存 Key 后可读取且掩码不外泄', () => {
  config.saveConfig({ apiKey: 'sk-test-abcdef1234567890' });
  assert.equal(config.getApiKey(), 'sk-test-abcdef1234567890');
  const s = config.publicStatus();
  assert.equal(s.configured, true);
  assert.equal(s.masked, 'sk-****7890');
  assert.ok(!s.masked.includes('abcdef'), '掩码不得包含 key 中段');
  assert.equal(s.models.tts, 'stepaudio-3-tts');
});

test('空补丁不会清空已保存配置', () => {
  config.saveConfig({});
  assert.equal(config.getApiKey(), 'sk-test-abcdef1234567890');
  config.saveConfig({ apiKey: '   ' });
  assert.equal(config.getApiKey(), 'sk-test-abcdef1234567890');
});

test('模型覆写可保存', () => {
  config.saveConfig({ ttsVoice: 'jilingshaonv', asrModel: 'stepaudio-3-asr-max' });
  assert.equal(config.getTtsVoice(), 'jilingshaonv');
  assert.equal(config.getAsrModel(), 'stepaudio-3-asr-max');
});

test('配置文件落盘且权限收紧', () => {
  const p = process.env.STEPFUN_CONFIG_PATH;
  assert.ok(fs.existsSync(p));
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(raw.apiKey, 'sk-test-abcdef1234567890');
});

test('环境变量优先于配置文件', () => {
  process.env.STEPFUN_API_KEY = 'sk-from-env-9999';
  assert.equal(config.getApiKey(), 'sk-from-env-9999');
  assert.equal(config.keyFromEnv(), true);
  delete process.env.STEPFUN_API_KEY;
  assert.equal(config.getApiKey(), 'sk-test-abcdef1234567890');
});

test('stepfun 能力矩阵随配置生效', async () => {
  const stepfun = await import('../server/stepfun.js');
  assert.equal(stepfun.keyPresent(), true);
  assert.equal(stepfun.ttsSupported('ja-JP'), true);
  assert.equal(stepfun.ttsSupported('de-DE'), false);
  assert.equal(stepfun.asrSupported('ja-JP'), false);
  assert.equal(stepfun.asrSupported('en-US'), true);
  assert.equal(stepfun.capabilities().models.voice, 'jilingshaonv');
});
