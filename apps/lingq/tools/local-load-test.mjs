import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';

const DEFAULTS = {
  url: 'http://127.0.0.1:3001/health',
  duration: 10,
  connections: 25,
  timeout: 3000,
};

const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const ALLOWED_PORTS = new Set(['3001', '4173', '5173']);
const SAFE_PATHS = new Set(['/', '/health', '/api/lessons']);

function readArgs(argv) {
  const options = { ...DEFAULTS };

  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith('--') || value === undefined) {
      throw new Error(`Invalid argument near "${key ?? ''}"`);
    }

    switch (key) {
      case '--url':
        options.url = value;
        break;
      case '--duration':
        options.duration = Number(value);
        break;
      case '--connections':
        options.connections = Number(value);
        break;
      case '--timeout':
        options.timeout = Number(value);
        break;
      default:
        throw new Error(`Unknown option: ${key}`);
    }
  }

  return options;
}

function validateOptions(options) {
  const target = new URL(options.url);

  if (!['http:', 'https:'].includes(target.protocol)) {
    throw new Error('Only HTTP(S) targets are supported');
  }
  if (!ALLOWED_HOSTS.has(target.hostname) || !ALLOWED_PORTS.has(target.port)) {
    throw new Error('Safety guard: target must be a local project port');
  }
  if (!SAFE_PATHS.has(target.pathname)) {
    throw new Error('Safety guard: path is not on the read-only allowlist');
  }
  if (!Number.isInteger(options.connections) || options.connections < 1 || options.connections > 200) {
    throw new Error('Connections must be an integer between 1 and 200');
  }
  if (!Number.isFinite(options.duration) || options.duration < 1 || options.duration > 30) {
    throw new Error('Duration must be between 1 and 30 seconds');
  }
  if (!Number.isFinite(options.timeout) || options.timeout < 100 || options.timeout > 10000) {
    throw new Error('Timeout must be between 100 and 10000 milliseconds');
  }

  return target;
}

function percentile(sortedValues, percentileValue) {
  if (sortedValues.length === 0) return null;
  const index = Math.min(
    sortedValues.length - 1,
    Math.ceil((percentileValue / 100) * sortedValues.length) - 1,
  );
  return Number(sortedValues[Math.max(0, index)].toFixed(2));
}

function requestOnce(target, agent, timeoutMs) {
  const transport = target.protocol === 'https:' ? https : http;
  const startedAt = performance.now();

  return new Promise((resolve) => {
    const request = transport.request(
      target,
      {
        method: 'GET',
        agent,
        headers: {
          Accept: 'application/json,text/html;q=0.9,*/*;q=0.1',
          'User-Agent': 'lingq-local-security-load-test/1.0',
        },
      },
      (response) => {
        let bytes = 0;
        response.on('data', (chunk) => {
          bytes += chunk.length;
        });
        response.on('end', () => {
          resolve({
            ok: true,
            status: response.statusCode ?? 0,
            bytes,
            latencyMs: performance.now() - startedAt,
          });
        });
      },
    );

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error('request_timeout'));
    });
    request.on('error', (error) => {
      resolve({
        ok: false,
        error: error.message,
        bytes: 0,
        latencyMs: performance.now() - startedAt,
      });
    });
    request.end();
  });
}

async function run() {
  const options = readArgs(process.argv.slice(2));
  const target = validateOptions(options);
  const Agent = target.protocol === 'https:' ? https.Agent : http.Agent;
  const agent = new Agent({
    keepAlive: true,
    maxSockets: options.connections,
    maxFreeSockets: options.connections,
  });

  const latencies = [];
  const statuses = new Map();
  const errors = new Map();
  let completed = 0;
  let failed = 0;
  let bytes = 0;

  const startedAt = performance.now();
  const deadline = startedAt + options.duration * 1000;

  async function worker() {
    while (performance.now() < deadline) {
      const result = await requestOnce(target, agent, options.timeout);
      completed += 1;
      bytes += result.bytes;
      latencies.push(result.latencyMs);

      if (result.ok) {
        statuses.set(result.status, (statuses.get(result.status) ?? 0) + 1);
      } else {
        failed += 1;
        errors.set(result.error, (errors.get(result.error) ?? 0) + 1);
      }
    }
  }

  await Promise.all(Array.from({ length: options.connections }, () => worker()));
  agent.destroy();

  const elapsedSeconds = (performance.now() - startedAt) / 1000;
  latencies.sort((left, right) => left - right);

  const result = {
    target: target.toString(),
    durationSeconds: Number(elapsedSeconds.toFixed(2)),
    connections: options.connections,
    requests: completed,
    requestsPerSecond: Number((completed / elapsedSeconds).toFixed(2)),
    failures: failed,
    errorRatePercent: Number(((failed / Math.max(1, completed)) * 100).toFixed(3)),
    responseMegabytes: Number((bytes / 1024 / 1024).toFixed(2)),
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: latencies.length === 0 ? null : Number(latencies.at(-1).toFixed(2)),
    },
    statuses: Object.fromEntries([...statuses.entries()].sort()),
    errors: Object.fromEntries([...errors.entries()].sort()),
  };

  process.stdout.write(`${JSON.stringify(result)}\n`);
}

run().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
