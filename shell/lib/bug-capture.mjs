import express from 'express';
import fs from 'node:fs';
import path from 'node:path';

const SAFE_ID_RE = /^[\w-]+$/;

/**
 * Determine whether client bug capture is active for the given port.
 * Respects LANGROCK_BUG_CAPTURE ('1' / '0') when set; otherwise defaults to port 4310 only.
 */
export function isBugCaptureEnabled(port) {
  const flag = process.env.LANGROCK_BUG_CAPTURE;
  if (flag === '1') return true;
  if (flag === '0') return false;
  return Number(port) === 4310;
}

function formatTimestamp(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function slugFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return 'page';
  try {
    const pathname = new URL(rawUrl, 'http://127.0.0.1').pathname;
    const slug = pathname
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^\w-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    return slug || 'portal';
  } catch {
    return 'page';
  }
}

async function allocateReportDir(reportsDir, baseId) {
  await fs.promises.mkdir(reportsDir, { recursive: true });
  let candidate = baseId;
  let attempt = 1;
  while (true) {
    const target = path.join(reportsDir, candidate);
    try {
      await fs.promises.mkdir(target);
      return { id: candidate, dir: target };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        attempt += 1;
        candidate = `${baseId}-${attempt}`;
        continue;
      }
      throw err;
    }
  }
}

function sendFileChecked(res, next, filePath, contentType) {
  const options = contentType ? { headers: { 'Content-Type': contentType } } : {};
  res.sendFile(filePath, options, (err) => {
    if (err) next(err);
  });
}

/**
 * Mount the /__bug routes for client-side ring-buffer recording, report storage,
 * and replay viewing. Must be mounted before /reader and /course proxies.
 */
export function mountBugCapture(app, { repoRoot, port }) {
  const enabled = isBugCaptureEnabled(port);
  const reportsDir = path.resolve(repoRoot, 'var', 'bug-reports');
  const bugPublicDir = path.resolve(repoRoot, 'shell', 'public', '__bug');
  const shellModulesDir = path.resolve(repoRoot, 'shell', 'node_modules');

  const recordDistPath = path.join(shellModulesDir, '@rrweb', 'record', 'dist', 'record.umd.min.cjs');
  const playerDistPath = path.join(shellModulesDir, 'rrweb-player', 'dist', 'rrweb-player.umd.min.cjs');
  const playerCssPath = path.join(shellModulesDir, 'rrweb-player', 'dist', 'style.min.css');

  app.get('/__bug/recorder.js', (_req, res, next) => {
    if (!enabled) {
      return res.type('application/javascript').send('/* bug capture disabled */\n');
    }
    return sendFileChecked(res, next, path.join(bugPublicDir, 'recorder.js'));
  });

  app.get('/__bug/vendor/record.js', (_req, res, next) => {
    sendFileChecked(res, next, recordDistPath, 'application/javascript; charset=utf-8');
  });

  app.get('/__bug/vendor/player.js', (_req, res, next) => {
    sendFileChecked(res, next, playerDistPath, 'application/javascript; charset=utf-8');
  });

  app.get('/__bug/vendor/player.css', (_req, res, next) => {
    sendFileChecked(res, next, playerCssPath, 'text/css; charset=utf-8');
  });

  const bugJsonBody = express.json({ limit: '50mb' });

  app.post('/__bug/reports', bugJsonBody, async (req, res) => {
    try {
      const body = req.body || {};
      const events = body.events;
      if (!Array.isArray(events)) {
        return res.status(400).json({ error: { code: 'INVALID_PAYLOAD', message: 'events array is required' } });
      }
      const metaInput = body.meta && typeof body.meta === 'object' ? body.meta : {};
      const consoleLogs = Array.isArray(body.console) ? body.console : [];
      const networkLogs = Array.isArray(body.network) ? body.network : [];

      const triggerAt = Number.isFinite(Number(metaInput.triggerAt)) ? Number(metaInput.triggerAt) : Date.now();
      const baseId = `${formatTimestamp(triggerAt)}-${slugFromUrl(metaInput.url)}`
        .replace(/[^\w-]+/g, '-')
        .slice(0, 64);
      const { id, dir } = await allocateReportDir(reportsDir, baseId);

      const createdAt = new Date().toISOString();
      const metaDoc = {
        id,
        createdAt,
        triggerAt,
        url: String(metaInput.url || ''),
        userAgent: String(metaInput.userAgent || req.get('user-agent') || ''),
        viewport: metaInput.viewport || null,
        console: consoleLogs,
        network: networkLogs,
      };
      const reportDoc = {
        id,
        createdAt,
        triggerAt,
        url: metaDoc.url,
        viewport: metaDoc.viewport,
        eventCount: events.length,
        consoleCount: consoleLogs.length,
        consoleErrorCount: consoleLogs.filter((entry) => entry && entry.level === 'error').length,
        networkCount: networkLogs.length,
        networkErrorCount: networkLogs.filter((entry) => entry && (Number(entry.status) >= 400 || entry.error)).length,
      };

      await Promise.all([
        fs.promises.writeFile(path.join(dir, 'events.json'), JSON.stringify(events), 'utf8'),
        fs.promises.writeFile(path.join(dir, 'meta.json'), JSON.stringify(metaDoc, null, 2), 'utf8'),
        fs.promises.writeFile(path.join(dir, 'report.json'), JSON.stringify(reportDoc, null, 2), 'utf8'),
      ]);

      return res.status(201).json({ id });
    } catch (err) {
      return res.status(500).json({ error: { code: 'SAVE_FAILED', message: String(err?.message || err) } });
    }
  });

  app.get('/__bug/reports', async (_req, res) => {
    try {
      let entries = [];
      try {
        entries = await fs.promises.readdir(reportsDir, { withFileTypes: true });
      } catch (err) {
        if (err && err.code === 'ENOENT') return res.json({ reports: [] });
        throw err;
      }

      const reports = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !SAFE_ID_RE.test(entry.name)) continue;
        const dir = path.join(reportsDir, entry.name);
        try {
          const raw = await fs.promises.readFile(path.join(dir, 'report.json'), 'utf8');
          reports.push(JSON.parse(raw));
        } catch {
          try {
            const rawMeta = await fs.promises.readFile(path.join(dir, 'meta.json'), 'utf8');
            const m = JSON.parse(rawMeta);
            const consoleLogs = Array.isArray(m.console) ? m.console : [];
            reports.push({
              id: entry.name,
              createdAt: m.createdAt || null,
              triggerAt: m.triggerAt || 0,
              url: m.url || '',
              consoleErrorCount: consoleLogs.filter((c) => c && c.level === 'error').length,
            });
          } catch {
            // Skip incomplete or unreadable directories.
          }
        }
      }

      reports.sort((a, b) => {
        const dt = Number(b.triggerAt || 0) - Number(a.triggerAt || 0);
        if (dt !== 0) return dt;
        return String(b.id).localeCompare(String(a.id));
      });

      return res.json({ reports });
    } catch (err) {
      return res.status(500).json({ error: { code: 'LIST_FAILED', message: String(err?.message || err) } });
    }
  });

  app.get('/__bug/reports/:id', async (req, res) => {
    const id = req.params.id;
    if (!id || !SAFE_ID_RE.test(id)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'invalid report id' } });
    }
    const dir = path.resolve(reportsDir, id);
    if (!dir.startsWith(reportsDir + path.sep)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'invalid report id' } });
    }
    try {
      const [eventsRaw, metaRaw, reportRaw] = await Promise.all([
        fs.promises.readFile(path.join(dir, 'events.json'), 'utf8'),
        fs.promises.readFile(path.join(dir, 'meta.json'), 'utf8'),
        fs.promises.readFile(path.join(dir, 'report.json'), 'utf8').catch(() => 'null'),
      ]);
      const events = JSON.parse(eventsRaw);
      const meta = JSON.parse(metaRaw);
      const report = JSON.parse(reportRaw);
      return res.json({ id, events, meta, report });
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'report not found' } });
      }
      return res.status(500).json({ error: { code: 'READ_FAILED', message: String(err?.message || err) } });
    }
  });

  const sendViewer = (_req, res, next) => {
    sendFileChecked(res, next, path.join(bugPublicDir, 'viewer.html'));
  };

  app.get('/__bug', sendViewer);
  app.get('/__bug/', sendViewer);
  app.get('/__bug/view/:id', sendViewer);
}
