'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DesktopTestDriver } = require('./test-driver.cjs');
const { parseLine } = require('../shared/production-log.js');

async function waitForLoginRenderer(driver) {
  const deadline = Date.now() + 15_000;
  let snapshot = null;
  while (Date.now() < deadline) {
    snapshot = await driver.rpc('getRendererState');
    if (snapshot.readyState === 'complete' && snapshot.heading === '创建首位管理员') {
      return snapshot;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Renderer did not reach the setup page: ${JSON.stringify(snapshot)}`);
}

async function main() {
  const appRoot = path.resolve(__dirname, '..');
  const packagedExecutable = process.argv[2] ? path.resolve(process.argv[2]) : null;
  if (packagedExecutable && !fs.existsSync(packagedExecutable)) {
    throw new Error(`Packaged Electron executable not found: ${packagedExecutable}`);
  }
  const userDataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-electron-smoke-'));
  const driver = new DesktopTestDriver({
    appRoot,
    userDataDirectory,
    executablePath: packagedExecutable || undefined,
  });

  try {
    await driver.ready;

    const state = await driver.rpc('getState');
    assert.equal(state.ready, true);
    assert.equal(state.windowCount, 1);
    assert.match(state.backendUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(state.currentUrl, state.backendUrl + '/');
    assert.equal(state.electronVersion, require('electron/package.json').version);
    assert.equal(state.isPackaged, Boolean(packagedExecutable));

    const health = await driver.rpc('getBackendHealth');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });

    const security = await driver.rpc('getSecurityState');
    assert.equal(security.contextIsolation, true);
    assert.equal(security.sandbox, true);
    assert.equal(security.nodeIntegration, false);
    assert.equal(security.webSecurity, true);
    assert.equal(security.webviewTag, false);
    assert.equal(security.permissionPolicy, 'deny-all');
    assert.deepEqual(security.preloadApi, ['platform', 'openExternalAuth']);

    const renderer = await waitForLoginRenderer(driver);
    assert.equal(renderer.pathname, '/login');
    assert.equal(renderer.hasDesktopBridge, true);
    assert.match(renderer.bodyText, /创建首位管理员/);

    const bounds = await driver.rpc('resize', { width: 500, height: 700 });
    assert.equal(bounds.width, 500);
    assert.equal(bounds.height, 700);

    assert.equal(
      await driver.rpc('validateExternalAuthUrl', {
        url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test',
      }),
      true
    );
    assert.equal(
      await driver.rpc('validateExternalAuthUrl', {
        url: 'https://open.weixin.qq.com/connect/qrconnect?appid=test',
      }),
      true
    );
    assert.equal(
      await driver.rpc('validateExternalAuthUrl', {
        url: 'https://attacker.invalid/o/oauth2/v2/auth',
      }),
      false
    );

    if (!['warn', 'fail'].includes(process.env.LOG_LEVEL?.toLowerCase())) {
      const logFile = path.join(userDataDirectory, 'desktop.log');
      const records = fs.readFileSync(logFile, 'utf8').trim().split('\n').map(parseLine);
      assert.ok(records.every(Boolean), 'desktop.log contains validated structured records');
      assert.ok(records.some(record => record.service === 'lingq-api' && record.code === 'SERVICE_STARTED'));
      assert.ok(records.some(record => record.service === 'lingq-desktop' && record.code === 'DESKTOP_READY'));
      assert.ok(records.some(record => record.service === 'lingq-web' && record.operation === 'bootstrap'));
    }

    console.log(
      JSON.stringify(
        {
          electron: state.electronVersion,
          appVersion: state.appVersion,
          packaged: state.isPackaged,
          backend: health,
          renderer: {
            pathname: renderer.pathname,
            heading: renderer.heading,
            desktopBridge: renderer.hasDesktopBridge,
          },
          security,
          resizedBounds: bounds,
        },
        null,
        2
      )
    );
  } finally {
    await driver.shutdown();
    const resolvedTemp = path.resolve(userDataDirectory);
    const resolvedSystemTemp = path.resolve(os.tmpdir());
    if (
      resolvedTemp.startsWith(resolvedSystemTemp + path.sep)
      && path.basename(resolvedTemp).startsWith('lingq-electron-smoke-')
    ) {
      fs.rmSync(resolvedTemp, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    }
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
