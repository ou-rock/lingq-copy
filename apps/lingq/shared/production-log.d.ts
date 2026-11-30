type DebugCode = 'OPERATION_TRACE' | 'SQL_COMPLETED' | 'EXTERNAL_COMPLETED';
type InfoCode = 'HTTP_COMPLETED' | 'SERVICE_STARTED' | 'SERVICE_STOPPED' | 'OPERATION_COMPLETED' | 'DESKTOP_READY';
type WarnCode = 'HTTP_REJECTED' | 'HTTP_ABORTED' | 'SERVICE_DEGRADED' | 'OPERATION_DEGRADED' | 'CLIENT_DEGRADED' | 'SQL_SLOW' | 'EXTERNAL_SLOW';
type FailCode = 'HTTP_FAILED' | 'SERVICE_FAILED' | 'OPERATION_FAILED' | 'CLIENT_FAILED' | 'SQL_FAILED' | 'EXTERNAL_FAILED';
type Level = 'debug' | 'info' | 'warn' | 'fail';

interface Fields {
  method?: string;
  route?: string;
  status?: number;
  durationMs?: number;
  sqlCount?: number;
  sqlDurationMs?: number;
  externalCount?: number;
  externalDurationMs?: number;
  requestId?: string;
  component?: string;
  operation?: string;
  reason?: string;
  count?: number;
  port?: number;
  statusCode?: number;
  attempt?: number;
}
interface Logger {
  debug(code: DebugCode, fields?: Fields): void;
  info(code: InfoCode, fields?: Fields): void;
  warn(code: WarnCode, fields?: Fields): void;
  fail(code: FailCode, fields?: Fields): void;
}
interface DictionaryEntry {
  readonly level: Level;
  readonly message: string;
  readonly action: string;
  readonly fields: readonly (keyof Fields)[];
}
interface RosettaLogApi {
  isRequestId(value: unknown): value is string;
  dependencyLabels(kind: 'sql' | 'external', component: unknown, operation: unknown): { component?: string; operation: string };
  createLogger(service: string, options?: { sink: (line: string, level: Level) => void }): Logger;
  readonly dictionary: Readonly<Record<DebugCode | InfoCode | WarnCode | FailCode, DictionaryEntry>>;
  parseLine(line: string): (Fields & {
    time: string;
    level: Level;
    service: string;
    code: DebugCode | InfoCode | WarnCode | FailCode;
    message: string;
  }) | null;
}

declare const api: RosettaLogApi;
declare global {
  var RosettaLog: RosettaLogApi;
}
export = api;
