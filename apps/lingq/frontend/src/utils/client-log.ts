import '../../../shared/production-log.js';

export const clientLog = globalThis.RosettaLog.createLogger('lingq-web');

// The request helper attaches the two response attributes that can be used
// to find the server event. Error messages can include imported content.
function failureFields(component: string, operation: string, error: unknown) {
  if (!error || typeof error !== 'object') return { component, operation };
  return {
    component,
    operation,
    statusCode: Object.getOwnPropertyDescriptor(error, 'status')?.value,
    requestId: Object.getOwnPropertyDescriptor(error, 'requestId')?.value,
  };
}

export function clientFailed(component: string, operation: string, error?: unknown) {
  clientLog.fail('CLIENT_FAILED', failureFields(component, operation, error));
}

export function clientDegraded(component: string, operation: string, reason: string, error?: unknown) {
  clientLog.warn('CLIENT_DEGRADED', { ...failureFields(component, operation, error), reason });
}
