import type { ErrorRequestHandler, RequestHandler } from 'express';
import { createLogger } from '../../shared/production-log';

type Logger = ReturnType<typeof createLogger>;
const baseLog: Logger = createLogger('lingq-api');
const http = require('../../shared/http-logging.cjs') as {
  currentRequestId: () => string | undefined;
  measureExternal: <T>(
    component: string,
    operation: string,
    callback: (noteStatus: (status: number) => void, noteFailure: () => void) => Promise<T>
  ) => Promise<T>;
  measureSql: <T>(operation: string, callback: () => T) => T;
  requestLogging: (logger: Logger, options: { mounts: string[]; quietRoutes: string[] }) => RequestHandler;
  httpErrorResponse: ErrorRequestHandler;
};
export const { requestLogging, httpErrorResponse, measureExternal, measureSql } = http;

// Service calls can span several awaits or run outside HTTP (CLI, startup).
// Capture the caller's server-generated ID without passing Express into them.
function context(fields: Parameters<Logger['info']>[1]) {
  return { requestId: http.currentRequestId(), ...fields };
}
export const log: Logger = {
  debug: (code, fields) => baseLog.debug(code, context(fields)),
  info: (code, fields) => baseLog.info(code, context(fields)),
  warn: (code, fields) => baseLog.warn(code, context(fields)),
  fail: (code, fields) => baseLog.fail(code, context(fields)),
};
