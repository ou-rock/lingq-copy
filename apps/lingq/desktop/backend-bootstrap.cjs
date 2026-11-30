'use strict';

const path = require('node:path');
const { createLogger } = require('../shared/production-log.js');
const log = createLogger('lingq-api');

function notify(message) {
  process.parentPort?.postMessage(message);
}

notify({ type: 'progress', stage: 'bootstrap-started' });

try {
  // utilityProcess.fork needs a real filesystem entry point in packaged
  // builds. Business code stays addressed through app.asar so CommonJS keeps
  // its normal relative and node_modules resolution.
  const expectedEntry = path.join(
    process.resourcesPath,
    'app.asar',
    'backend',
    'dist',
    'desktop.js'
  );
  const configuredEntry = process.env.LINGQ_PACKAGED_BACKEND_ENTRY
    ? path.resolve(process.env.LINGQ_PACKAGED_BACKEND_ENTRY)
    : expectedEntry;

  if (configuredEntry !== expectedEntry) {
    throw new Error('Refusing to load a desktop backend outside the packaged application.');
  }
  require(expectedEntry);
} catch (error) {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  notify({ type: 'error', message });
  log.fail('SERVICE_FAILED', { component: 'desktop', operation: 'bootstrap' });
  process.exitCode = 1;
}
