'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const START_TIMEOUT_MS = 75_000;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cleanTemporaryDirectory(directory) {
  const resolvedDirectory = path.resolve(directory);
  const resolvedSystemTemp = path.resolve(os.tmpdir());
  if (
    resolvedDirectory.startsWith(resolvedSystemTemp + path.sep)
    && path.basename(resolvedDirectory).startsWith('lingq-electron-packaged-smoke-')
  ) {
    let lastError = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        fs.rmSync(resolvedDirectory, { recursive: true, force: true });
        return;
      } catch (error) {
        lastError = error;
        if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error?.code)) throw error;
        await wait(250);
      }
    }
    throw lastError;
  }
}

function diagnosticOutput(userDataDirectory, stderr) {
  const logPath = path.join(userDataDirectory, 'desktop.log');
  const log = fs.existsSync(logPath)
    ? fs.readFileSync(logPath, 'utf8').slice(-8_000)
    : '';
  return [stderr.trim(), log.trim()].filter(Boolean).join('\n');
}

async function waitForReady({ child, statusFile, userDataDirectory, getStderr }) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  let spawnError = null;
  child.once('error', (error) => {
    spawnError = error;
  });

  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (child.exitCode !== null) {
      throw new Error(
        `Packaged LingQ exited before readiness (code=${child.exitCode}).\n${diagnosticOutput(
          userDataDirectory,
          getStderr()
        )}`
      );
    }

    if (fs.existsSync(statusFile)) {
      try {
        const status = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
        if (status?.kind === 'event' && status.event === 'ready') {
          return status.data;
        }
        if (status?.kind === 'event' && status.event === 'fatal') {
          throw new Error(status.data?.message || 'Packaged LingQ reported a fatal startup error.');
        }
      } catch (error) {
        if (error instanceof SyntaxError) {
          // A small status file may be observed while it is being replaced.
        } else {
          throw error;
        }
      }
    }
    await wait(200);
  }

  throw new Error(
    `Timed out waiting for packaged LingQ readiness.\n${diagnosticOutput(
      userDataDirectory,
      getStderr()
    )}`
  );
}

async function stopProcessTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    childProcess.spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
  } else {
    child.kill('SIGKILL');
  }

  const deadline = Date.now() + 10_000;
  while (child.exitCode === null && Date.now() < deadline) {
    await wait(100);
  }
  // Chromium helpers can release LevelDB locks just after the root exits.
  await wait(300);
}

async function main() {
  const executableArgument = process.argv[2] || 'release/win-unpacked/LingQ.exe';
  const executablePath = path.resolve(process.cwd(), executableArgument);
  if (!fs.existsSync(executablePath)) {
    throw new Error(`Packaged LingQ executable was not found: ${executablePath}`);
  }

  const userDataDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'lingq-electron-packaged-smoke-')
  );
  const statusFile = path.join(userDataDirectory, 'packaged-test-status.json');
  let stderr = '';
  const child = childProcess.spawn(executablePath, [], {
    cwd: path.dirname(executablePath),
    env: {
      ...process.env,
      LINGQ_DESKTOP_TEST_DRIVER: '1',
      LINGQ_DESKTOP_USER_DATA: userDataDirectory,
      LINGQ_DESKTOP_TEST_STATUS_FILE: statusFile,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  child.stderr?.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  try {
    const ready = await waitForReady({
      child,
      statusFile,
      userDataDirectory,
      getStderr: () => stderr,
    });
    assert.match(ready?.backendUrl || '', /^http:\/\/127\.0\.0\.1:\d+$/);

    const healthResponse = await fetch(`${ready.backendUrl}/health`);
    assert.equal(healthResponse.status, 200);
    assert.deepEqual(await healthResponse.json(), { status: 'ok' });

    const pageResponse = await fetch(`${ready.backendUrl}/login`);
    const page = await pageResponse.text();
    assert.equal(pageResponse.status, 200);
    assert.match(page, /<div id="root"><\/div>/);

    console.log(
      JSON.stringify(
        {
          packaged: true,
          executable: executablePath,
          backend: { status: healthResponse.status, body: { status: 'ok' } },
          rendererEntry: { status: pageResponse.status, rootElement: true },
        },
        null,
        2
      )
    );
  } finally {
    await stopProcessTree(child);
    await cleanTemporaryDirectory(userDataDirectory);
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
