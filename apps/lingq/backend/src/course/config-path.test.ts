// 默认配置路径回归测试：STEPFUN_CONFIG_PATH 未覆写时，StepFun 配置必须落在
// var/course/stepfun.json（迁移前在 apps/immerso/tests/config-path.test.js）。
//
// 隔离：本文件的断言前提恰恰是「不覆写 STEPFUN_CONFIG_PATH」，因此顶层仍按惯例把五个
// 运行期路径全部指向 mkdtemp（config.ts 的 configFilePath() 是 lazy 的，每次调用读 env），
// 再在用例内删除 STEPFUN_CONFIG_PATH 后才加载模块——既满足「import 前隔离」的硬要求，
// 又保住「默认路径」这条回归断言。本用例只读路径、不写任何文件。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-config-path-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');
delete process.env.STEPFUN_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

describe('course config：默认路径', () => {
  it('StepFun 配置默认落在 var/course/stepfun.json', async () => {
    // 还原「无覆写」环境：configFilePath() 每次调用读 env，删除后即走默认分支。
    // 注意 IMMERSO_DATA_DIR 也在默认路径的推导链上（RUNTIME_DIR），一并删除。
    delete process.env.STEPFUN_CONFIG_PATH;
    delete process.env.IMMERSO_DATA_DIR;
    expect(process.env.STEPFUN_CONFIG_PATH).toBeUndefined();

    const { configFilePath } = await import('./config');
    const p = configFilePath();
    expect(p.endsWith(path.join('var', 'course', 'stepfun.json'))).toBe(true);
  });
});
