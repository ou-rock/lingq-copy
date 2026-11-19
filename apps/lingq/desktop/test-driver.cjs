'use strict';

const childProcess = require('node:child_process');
const path = require('node:path');

const MESSAGE_TYPE = 'lingq-desktop-test';

class DesktopTestDriver {
  constructor({
    appRoot,
    userDataDirectory,
    executablePath,
    launchArgs,
    timeoutMs = 120_000,
  }) {
    this.timeoutMs = timeoutMs;
    this.nextId = 1;
    this.pending = new Map();
    this.stopping = false;
    this.stderr = '';
    this.stdout = '';
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.exited = new Promise((resolve) => {
      this.resolveExited = resolve;
    });

    const electronPath = executablePath || require('electron');
    const electronArgs = launchArgs || (executablePath ? [] : ['.']);
    this.process = childProcess.spawn(electronPath, electronArgs, {
      cwd: path.resolve(appRoot),
      env: {
        ...process.env,
        LINGQ_DESKTOP_TEST_DRIVER: '1',
        LINGQ_DESKTOP_USER_DATA: path.resolve(userDataDirectory),
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true,
    });

    this.process.stdout?.on('data', (chunk) => {
      this.stdout += chunk.toString('utf8');
    });
    this.process.stderr?.on('data', (chunk) => {
      this.stderr += chunk.toString('utf8');
    });
    this.process.on('message', (message) => this.handleMessage(message));
    this.process.once('error', (error) => {
      this.rejectReady(error);
      this.rejectAll(error);
    });
    this.process.once('exit', (code, signal) => {
      this.resolveExited({ code, signal });
      if (this.stopping) return;
      const error = new Error(
        `Electron exited before the test driver stopped it (code=${code}, signal=${signal}).\n${this.stderr}`
      );
      this.rejectReady(error);
      this.rejectAll(error);
    });

    this.readyTimer = setTimeout(() => {
      const error = new Error(`Timed out waiting for Electron.\n${this.stderr}`);
      this.rejectReady(error);
      this.stop();
    }, timeoutMs);
  }

  handleMessage(message) {
    if (!message || message.type !== MESSAGE_TYPE) return;
    if (message.kind === 'event') {
      if (message.event === 'ready') {
        clearTimeout(this.readyTimer);
        this.resolveReady(message.data);
      } else if (message.event === 'fatal') {
        const detail = this.stderr ? `\n${this.stderr}` : '';
        const error = new Error(
          (message.data?.message || 'Electron reported a fatal error.') + detail
        );
        this.rejectReady(error);
        this.rejectAll(error);
      }
      return;
    }
    if (message.kind !== 'response' || typeof message.id !== 'number') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) {
      const error = new Error(message.error.message || 'Desktop test RPC failed.');
      error.name = message.error.name || 'Error';
      pending.reject(error);
    } else {
      pending.resolve(message.result);
    }
  }

  rejectAll(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  async rpc(method, params) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Desktop RPC timed out: ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.process.send({
        type: MESSAGE_TYPE,
        kind: 'request',
        id,
        method,
        params,
      });
    });
  }

  async shutdown() {
    if (!this.process || this.process.killed) return;
    this.stopping = true;
    try {
      await this.rpc('shutdown');
    } catch {
      this.stop();
    }
    const exited = await Promise.race([
      this.exited.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 5_000)),
    ]);
    if (!exited) {
      this.stop();
      await this.exited;
    }
  }

  stop() {
    this.stopping = true;
    if (!this.process || this.process.exitCode !== null) return;
    if (process.platform === 'win32' && this.process.pid) {
      childProcess.spawnSync(
        'taskkill.exe',
        ['/PID', String(this.process.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore' }
      );
      return;
    }
    this.process.kill('SIGKILL');
  }
}

module.exports = { DesktopTestDriver };
