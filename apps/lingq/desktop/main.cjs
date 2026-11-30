'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  session,
  shell,
  utilityProcess,
} = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogger, parseLine } = require('../shared/production-log.js');
const { collectChildLogs } = require('./child-log.cjs');
const { openDesktopLog } = require('./file-log.cjs');
const { openAppearanceStore } = require('./appearance.cjs');

const APP_ID = 'com.lingq.languagelearner';
const BACKEND_START_TIMEOUT_MS = 60_000;
const TEST_DRIVER_ENABLED = process.env.LINGQ_DESKTOP_TEST_DRIVER === '1';
const TEST_MESSAGE_TYPE = 'lingq-desktop-test';
const TEST_STATUS_FILE = process.env.LINGQ_DESKTOP_TEST_STATUS_FILE?.trim() || '';

let mainWindow = null;
let backendProcess = null;
let backendUrl = null;
let isQuitting = false;
let fileLog = null;
const log = createLogger('lingq-desktop', { sink: writeLog });
let lastBackendStage = 'not-started';

if (process.env.LINGQ_DESKTOP_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.LINGQ_DESKTOP_USER_DATA));
}
if (TEST_DRIVER_ENABLED) {
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-software-rasterizer');
}

app.setName('LingQ');
app.setAppUserModelId(APP_ID);

function getAppRoot() {
  return app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..');
}

function writeLog(line) {
  if (!fileLog || TEST_DRIVER_ENABLED) process.stderr.write(line + '\n');
  return fileLog?.write(line);
}

function prepareUserData() {
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  fileLog ??= openDesktopLog(path.join(userData, 'desktop.log'));

  const envPath = path.join(userData, '.env');
  const samplePath = path.join(getAppRoot(), 'desktop', 'env.example');
  if (!fs.existsSync(envPath) && fs.existsSync(samplePath)) {
    fs.copyFileSync(samplePath, envPath);
  }

  return { userData, envPath };
}

function isAppUrl(url) {
  if (!backendUrl) return false;
  try {
    const candidate = new URL(url);
    const origin = new URL(backendUrl);
    return (
      candidate.protocol === origin.protocol
      && candidate.hostname === origin.hostname
      && candidate.port === origin.port
    );
  } catch {
    return false;
  }
}

function isAllowedExternalAuthUrl(url) {
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:') return false;
    if (
      target.hostname === 'accounts.google.com'
      && target.pathname === '/o/oauth2/v2/auth'
    ) {
      return true;
    }
    return (
      target.hostname === 'open.weixin.qq.com'
      && target.pathname === '/connect/qrconnect'
    );
  } catch {
    return false;
  }
}

async function openSafeExternal(url) {
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
    await shell.openExternal(target.toString());
    return true;
  } catch {
    return false;
  }
}

function stopBackend() {
  const child = backendProcess;
  backendProcess = null;
  backendUrl = null;
  if (child) child.kill();
}

function startBackend() {
  const { userData, envPath } = prepareUserData();
  const packagedBackendEntry = path.join(
    getAppRoot(),
    'backend',
    'dist',
    'desktop.js'
  );
  const backendEntry = app.isPackaged
    ? path.join(
        process.resourcesPath,
        'app.asar.unpacked',
        'desktop',
        'backend-bootstrap.cjs'
      )
    : packagedBackendEntry;
  const frontendDirectory = app.isPackaged
    ? path.join(
        process.resourcesPath,
        'app.asar.unpacked',
        'frontend',
        'dist'
      )
    : path.join(getAppRoot(), 'frontend', 'dist');

  if (!fs.existsSync(backendEntry)) {
    return Promise.reject(new Error(`Desktop backend was not found at ${backendEntry}`));
  }
  if (!fs.existsSync(path.join(frontendDirectory, 'index.html'))) {
    return Promise.reject(new Error(`Built frontend was not found at ${frontendDirectory}`));
  }

  const stagedNativeBinding = path.join(
    os.tmpdir(),
    'lingq-electron-native',
    'node_modules',
    'better-sqlite3',
    'build',
    'Release',
    'better_sqlite3.node'
  );
  const localNativeBinding = path.join(getAppRoot(), 'desktop', '.native', 'better_sqlite3.node');
  const nativeBinding = process.env.BETTER_SQLITE3_NATIVE_BINDING
    || (!app.isPackaged && [stagedNativeBinding, localNativeBinding].find(candidate => fs.existsSync(candidate)))
    || '';

  return new Promise((resolve, reject) => {
    let settled = false;
    let startupTimer = null;
    const child = utilityProcess.fork(backendEntry, [], {
      // ASAR paths are virtual and cannot be used as a child-process cwd.
      cwd: app.isPackaged ? process.resourcesPath : getAppRoot(),
      env: {
        ...process.env,
        NODE_ENV: app.isPackaged ? 'production' : 'development',
        PORT: '0',
        BIND_HOST: '127.0.0.1',
        LINGQ_DATA_DIR: path.join(userData, 'data'),
        LINGQ_ENV_FILE: envPath,
        LINGQ_FRONTEND_DIR: frontendDirectory,
        ...(app.isPackaged
          ? { LINGQ_PACKAGED_BACKEND_ENTRY: packagedBackendEntry }
          : {}),
        ...(nativeBinding ? { BETTER_SQLITE3_NATIVE_BINDING: nativeBinding } : {}),
      },
      serviceName: 'LingQ API',
      stdio: 'pipe',
    });
    backendProcess = child;
    lastBackendStage = 'spawned';

    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (startupTimer) clearTimeout(startupTimer);
      if (backendProcess === child) backendProcess = null;
      child.kill();
      reject(error);
    };

    const succeed = (url) => {
      if (settled) return;
      settled = true;
      if (startupTimer) clearTimeout(startupTimer);
      backendUrl = url;
      resolve(url);
    };

    child.on('spawn', () => log.debug('OPERATION_TRACE', { component: 'backend', operation: 'spawn' }));
    child.on('message', (message) => {
      if (!message || typeof message !== 'object') return;
      if (
        message.type === 'ready'
        && Number.isInteger(message.port)
        && message.port > 0
        && message.port <= 65535
      ) {
        succeed(`http://127.0.0.1:${message.port}`);
      } else if (message.type === 'progress' && typeof message.stage === 'string') {
        lastBackendStage = message.stage;
        log.debug('OPERATION_TRACE', { component: 'backend', operation: 'startup', reason: message.stage });
        sendTestEvent('backend-progress', { stage: message.stage });
      } else if (message.type === 'error') {
        fail(
          new Error(
            typeof message.message === 'string'
              ? message.message
              : 'Desktop backend failed to start.'
          )
        );
      }
    });
    child.on('exit', (code) => {
      if (!isQuitting) log.fail('SERVICE_FAILED', { component: 'backend', operation: 'run', reason: 'unexpected_exit' });
      if (!settled) {
        fail(new Error(`Desktop backend stopped before it was ready (exit code ${code}).`));
        return;
      }
      if (!isQuitting && backendProcess === child) {
        backendProcess = null;
        backendUrl = null;
        if (TEST_DRIVER_ENABLED) {
          sendTestEvent('fatal', {
            message: `LingQ backend stopped unexpectedly (exit code ${code}).`,
          });
          app.quit();
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          dialog.showErrorBox(
            'LingQ 后台服务已停止',
            '请重新启动 LingQ；详细日志位于“打开数据目录”中的 desktop.log。'
          );
          mainWindow.close();
        }
      }
    });
    collectChildLogs(child.stdout, 'lingq-api', writeLog, () =>
      log.debug('OPERATION_TRACE', { component: 'backend', operation: 'stdout', reason: 'unstructured_output' }));
    collectChildLogs(child.stderr, 'lingq-api', writeLog, () =>
      log.warn('SERVICE_DEGRADED', { component: 'backend', operation: 'stderr', reason: 'unstructured_output' }));

    startupTimer = setTimeout(() => {
      fail(new Error(`等待 LingQ 后台服务启动超时（阶段：${lastBackendStage}）。`));
    }, BACKEND_START_TIMEOUT_MS);
  });
}

function configureWindowSecurity(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url)) void openSafeExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      void openSafeExternal(url);
    }
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      void openSafeExternal(url);
    }
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 500,
    minHeight: 640,
    backgroundColor: '#f6f7fb',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  });

  configureWindowSecurity(win);
  win.webContents.on('console-message', ({ frame, message }) => {
    if (!frame || frame !== win.webContents.mainFrame || !isAppUrl(frame.url)) return;
    const record = parseLine(message);
    if (record?.service === 'lingq-web') writeLog(JSON.stringify(record));
  });
  win.once('ready-to-show', () => {
    if (!TEST_DRIVER_ENABLED) win.show();
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  try {
    await win.loadFile(path.join(__dirname, 'loading.html'));
    sendTestEvent('shell-ready', {
      currentUrl: win.webContents.getURL(),
    });
  } catch (error) {
    log.fail('SERVICE_FAILED', { component: 'window', operation: 'load_application' });
    throw new Error('LingQ 页面加载失败，请查看 desktop.log。');
  }

  return win;
}

async function loadApplication(win) {
  if (!backendUrl) throw new Error('Cannot load the application before the backend is ready.');
  if (!win || win.isDestroyed()) {
    throw new Error('Cannot load the application into a closed window.');
  }

  win.webContents.once('did-finish-load', () => {
    log.info('DESKTOP_READY', { component: 'window', operation: 'load_application' });
    sendTestEvent('ready', {
      backendUrl,
      currentUrl: win.webContents.getURL(),
    });
  });

  try {
    await win.loadURL(backendUrl);
  } catch (error) {
    log.fail('SERVICE_FAILED', { component: 'window', operation: 'load_application' });
    throw new Error('LingQ application page failed to load. See desktop.log for details.');
  }
}

function configureSessionSecurity() {
  const currentSession = session.defaultSession;
  currentSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  currentSession.setPermissionCheckHandler(() => false);
  if (typeof currentSession.setDevicePermissionHandler === 'function') {
    currentSession.setDevicePermissionHandler(() => false);
  }
}

function configureRendererBridge() {
  let appearance;
  function fromMainPage(event) {
    const contents = mainWindow?.webContents;
    return contents && event.sender === contents && event.senderFrame === contents.mainFrame
      && isAppUrl(event.senderFrame.url);
  }
  ipcMain.on('appearance:read', (event) => {
    if (!fromMainPage(event)) { event.returnValue = null; return; }
    appearance ??= openAppearanceStore(app.getPath('userData'));
    event.returnValue = appearance.get();
  });
  ipcMain.on('appearance:save', (event, values) => {
    if (!fromMainPage(event) || !appearance) return;
    try { appearance.save(values); }
    catch { writeLog('[appearance] Could not persist desktop appearance.'); }
  });
  ipcMain.handle('auth:open-external', async (event, url) => {
    const senderUrl = event.senderFrame?.url || event.sender.getURL();
    if (!isAppUrl(senderUrl)) {
      throw new Error('Untrusted IPC sender.');
    }
    if (typeof url !== 'string' || !isAllowedExternalAuthUrl(url)) {
      throw new Error('Unsupported external authentication URL.');
    }
    return openSafeExternal(url);
  });
}

function createMenu() {
  const template = [
    {
      label: 'LingQ',
      submenu: [
        {
          label: '打开数据目录',
          click: async () => {
            const result = await shell.openPath(app.getPath('userData'));
            if (result) dialog.showErrorBox('无法打开数据目录', result);
          },
        },
        { type: 'separator' },
        { role: 'quit', label: '退出 LingQ' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function sendTestMessage(message) {
  if (!TEST_DRIVER_ENABLED) return;

  const payload = { type: TEST_MESSAGE_TYPE, ...message };
  if (TEST_STATUS_FILE) {
    try {
      const userData = path.resolve(app.getPath('userData'));
      const statusFile = path.resolve(TEST_STATUS_FILE);
      // The test parent supplies a temporary user-data folder. Refuse a path
      // outside it so the test-only transport cannot write arbitrary files.
      if (statusFile.startsWith(userData + path.sep)) {
        fs.mkdirSync(path.dirname(statusFile), { recursive: true });
        fs.writeFileSync(statusFile, JSON.stringify(payload), 'utf8');
      }
    } catch {
      // IPC remains the source-build transport; status-file failures must not
      // affect a normal desktop launch.
    }
  }

  if (typeof process.send === 'function') process.send(payload);
}

function sendTestEvent(event, data) {
  sendTestMessage({ kind: 'event', event, data });
}

function serializeError(error) {
  return {
    name: error instanceof Error ? error.name : 'Error',
    message: error instanceof Error ? error.message : String(error),
  };
}

const TEST_METHODS = {
  async getState() {
    return {
      ready: Boolean(backendUrl && mainWindow && !mainWindow.isDestroyed()),
      backendUrl,
      windowCount: BrowserWindow.getAllWindows().length,
      currentUrl:
        mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : null,
      isPackaged: app.isPackaged,
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
    };
  },

  async getSecurityState() {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window is unavailable.');
    const preferences = mainWindow.webContents.getLastWebPreferences();
    return {
      contextIsolation: preferences.contextIsolation === true,
      sandbox: preferences.sandbox === true,
      nodeIntegration: preferences.nodeIntegration === true,
      webSecurity: preferences.webSecurity !== false,
      webviewTag: preferences.webviewTag === true,
      permissionPolicy: 'deny-all',
      navigationPolicy: 'same-origin-only',
      preloadApi: ['platform', 'openExternalAuth'],
    };
  },

  async getRendererState() {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window is unavailable.');
    return mainWindow.webContents.executeJavaScript(
      `({
        title: document.title,
        readyState: document.readyState,
        pathname: location.pathname,
        heading: document.querySelector('h1')?.textContent || '',
        hasDesktopBridge: Boolean(window.lingqDesktop),
        bodyText: (document.body?.innerText || '').slice(0, 500)
      })`,
      true
    );
  },

  async getBackendHealth() {
    if (!backendUrl) throw new Error('Backend is unavailable.');
    const response = await fetch(`${backendUrl}/health`);
    return {
      status: response.status,
      body: await response.json(),
    };
  },

  async resize(params) {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window is unavailable.');
    const width = Number(params?.width);
    const height = Number(params?.height);
    if (
      !Number.isInteger(width)
      || !Number.isInteger(height)
      || width < 500
      || width > 2560
      || height < 640
      || height > 1800
    ) {
      throw new Error('Invalid window dimensions.');
    }
    mainWindow.setSize(width, height);
    return mainWindow.getBounds();
  },

  async validateExternalAuthUrl(params) {
    return isAllowedExternalAuthUrl(params?.url);
  },

  async shutdown() {
    setImmediate(() => app.quit());
    return true;
  },
};

function configureTestDriver() {
  if (!TEST_DRIVER_ENABLED || typeof process.on !== 'function') return;
  process.on('message', async (message) => {
    if (
      !message
      || typeof message !== 'object'
      || message.type !== TEST_MESSAGE_TYPE
      || message.kind !== 'request'
      || typeof message.id !== 'number'
    ) {
      return;
    }

    const method = TEST_METHODS[message.method];
    if (!method) {
      sendTestMessage({
        kind: 'response',
        id: message.id,
        error: { name: 'Error', message: 'Unknown desktop test method.' },
      });
      return;
    }

    try {
      const result = await method(message.params);
      sendTestMessage({ kind: 'response', id: message.id, result });
    } catch (error) {
      sendTestMessage({
        kind: 'response',
        id: message.id,
        error: serializeError(error),
      });
    }
  });
}

configureTestDriver();

app.whenReady().then(async () => {
  configureSessionSecurity();
  configureRendererBridge();
  createMenu();
  try {
    const win = await createWindow();
    await startBackend();
    await loadApplication(win);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.fail('SERVICE_FAILED', { component: 'desktop', operation: 'startup' });
    if (TEST_DRIVER_ENABLED) {
      sendTestEvent('fatal', { message });
    } else {
      dialog.showErrorBox(
        'LingQ 无法启动',
        `${message}\n\n可在“打开数据目录”中的 desktop.log 查看详情。`
      );
    }
    app.quit();
  }
});

app.on('activate', async () => {
  if (BrowserWindow.getAllWindows().length > 0) return;
  try {
    const win = await createWindow();
    if (!backendUrl) await startBackend();
    await loadApplication(win);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (TEST_DRIVER_ENABLED) sendTestEvent('fatal', { message });
    else dialog.showErrorBox('LingQ 无法恢复窗口', message);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', event => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  stopBackend();
  log.info('SERVICE_STOPPED', { component: 'desktop', operation: 'quit' });
  void Promise.resolve(fileLog?.flush()).finally(() => app.quit());
});
