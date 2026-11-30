// StepFun 配置层测试（使用临时配置文件，绝不触碰用户真实配置）。
// 迁移前在 apps/immerso/tests/config.test.js（node:test → vitest）。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-config-'));
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
delete process.env.STEPFUN_API_KEY; // 隔离环境变量

type ConfigModule = typeof import('./config');
type StepfunModule = typeof import('./stepfun');

let config: ConfigModule;
let stepfun: StepfunModule;

beforeAll(async () => {
  // 动态 import：保证上面的 env 先于任何 import 期路径快照生效。
  config = await import('./config');
  stepfun = await import('./stepfun');
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.STEPFUN_CONFIG_PATH;
  delete process.env.STEPFUN_API_KEY;
});

describe('course config', () => {
  it('默认未配置', () => {
    expect(config.getApiKey()).toBe('');
    expect(config.keyPresent()).toBe(false);
    const s = config.publicStatus();
    expect(s.configured).toBe(false);
    expect(s.masked).toBe('');
  });

  it('保存 Key 后可读取且掩码不外泄', () => {
    config.saveConfig({ apiKey: 'sk-test-abcdef1234567890' });
    expect(config.getApiKey()).toBe('sk-test-abcdef1234567890');
    const s = config.publicStatus();
    expect(s.configured).toBe(true);
    expect(s.masked).toBe('sk-****7890');
    expect(s.masked.includes('abcdef')).toBe(false); // 掩码不得包含 key 中段
    expect(s.models.tts).toBe('stepaudio-3-tts');
  });

  it('空补丁不会清空已保存配置', () => {
    config.saveConfig({});
    expect(config.getApiKey()).toBe('sk-test-abcdef1234567890');
    config.saveConfig({ apiKey: '   ' });
    expect(config.getApiKey()).toBe('sk-test-abcdef1234567890');
  });

  it('模型覆写可保存', () => {
    config.saveConfig({ ttsVoice: 'jilingshaonv', asrModel: 'stepaudio-3-asr-max' });
    expect(config.getTtsVoice()).toBe('jilingshaonv');
    expect(config.getAsrModel()).toBe('stepaudio-3-asr-max');
  });

  it('配置文件落盘', () => {
    const p = process.env.STEPFUN_CONFIG_PATH as string;
    expect(fs.existsSync(p)).toBe(true);
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    expect(raw.apiKey).toBe('sk-test-abcdef1234567890');
  });

  it('环境变量优先于配置文件', () => {
    process.env.STEPFUN_API_KEY = 'sk-from-env-9999';
    try {
      expect(config.getApiKey()).toBe('sk-from-env-9999');
      expect(config.keyFromEnv()).toBe(true);
    } finally {
      delete process.env.STEPFUN_API_KEY;
    }
    expect(config.getApiKey()).toBe('sk-test-abcdef1234567890');
  });

  it('stepfun 能力矩阵随配置生效', () => {
    expect(stepfun.keyPresent()).toBe(true);
    expect(stepfun.ttsSupported('ja-JP')).toBe(true);
    expect(stepfun.ttsSupported('de-DE')).toBe(false);
    expect(stepfun.asrSupported('ja-JP')).toBe(false);
    expect(stepfun.asrSupported('en-US')).toBe(true);
    expect(stepfun.capabilities().models.voice).toBe('jilingshaonv');
  });
});
