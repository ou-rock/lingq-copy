import { lookup as dnsLookup } from 'dns/promises';
import type { ClientRequest, IncomingMessage } from 'http';
import { request as nodeHttpsRequest, type RequestOptions } from 'https';
import { isIP } from 'net';
import {
  SILICONFLOW_API_HOST,
  SILICONFLOW_SPEECH_PATH,
} from '../model-router';

export const SILICONFLOW_SPEECH_URL =
  `https://${SILICONFLOW_API_HOST}${SILICONFLOW_SPEECH_PATH}` as const;
export const SILICONFLOW_HTTPS_PORT = 443 as const;
export const SILICONFLOW_MIN_TLS_VERSION = 'TLSv1.2' as const;
export const MAX_SILICONFLOW_REQUEST_BYTES = 256 * 1024;

const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;
const MIN_RESPONSE_BYTES = 1;
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

export const SILICONFLOW_HTTP_ERROR_CODES = [
  'invalid_configuration',
  'invalid_endpoint',
  'invalid_request',
  'dns_failure',
  'forbidden_address',
  'timeout',
  'aborted',
  'redirect',
  'network_failure',
  'invalid_response',
  'response_too_large',
] as const;

export type SiliconFlowHttpErrorCode =
  (typeof SILICONFLOW_HTTP_ERROR_CODES)[number];

/** Bounded transport failure that never carries credentials, bodies, or URLs. */
export class SiliconFlowHttpError extends Error {
  readonly name = 'SiliconFlowHttpError';

  constructor(readonly code: SiliconFlowHttpErrorCode) {
    super(`SiliconFlow HTTPS transport failed: ${code}`);
  }

  toJSON(): Readonly<{ name: string; code: SiliconFlowHttpErrorCode }> {
    return { name: this.name, code: this.code };
  }
}

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

export type SiliconFlowHostResolver = (
  hostname: typeof SILICONFLOW_API_HOST,
) => Promise<readonly ResolvedAddress[]>;

export type SiliconFlowHttpsRequestFactory = (
  options: RequestOptions,
  onResponse: (response: IncomingMessage) => void,
) => ClientRequest;

export interface SiliconFlowHttpTransportOptions {
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  readonly resolveHost?: SiliconFlowHostResolver;
  readonly requestFactory?: SiliconFlowHttpsRequestFactory;
}

/**
 * The transport accepts serialized provider-owned JSON only. There is no URL,
 * provider, model, or voice override surface; task 2.2 owns payload creation.
 */
export interface SiliconFlowHttpRequest {
  readonly apiKey: string;
  readonly body: Buffer;
  readonly signal?: AbortSignal;
}

export interface SiliconFlowHttpResponse {
  readonly statusCode: number;
  readonly contentType: string | null;
  readonly body: Buffer;
}

const TRANSPORT_OPTION_KEYS = new Set([
  'timeoutMs',
  'maxResponseBytes',
  'resolveHost',
  'requestFactory',
]);
const TRANSPORT_REQUEST_KEYS = new Set(['apiKey', 'body', 'signal']);
const REDIRECT_STATUS_CODES = new Set([300, 301, 302, 303, 305, 307, 308]);

const defaultResolver: SiliconFlowHostResolver = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((record): ResolvedAddress => {
    if (record.family !== 4 && record.family !== 6) {
      throw new SiliconFlowHttpError('dns_failure');
    }
    return {
      address: record.address,
      family: record.family,
    };
  });
};

const defaultRequestFactory: SiliconFlowHttpsRequestFactory = (
  options,
  onResponse,
) => nodeHttpsRequest(options, onResponse);

/**
 * Validates an endpoint candidate against the single international endpoint.
 * Production transport never accepts a candidate; this guard also protects the
 * fixed module constant from future accidental broadening.
 */
export function assertExactSiliconFlowSpeechEndpoint(candidate: string | URL): void {
  let parsed: URL;
  try {
    parsed = new URL(candidate.toString());
  } catch {
    throw new SiliconFlowHttpError('invalid_endpoint');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== SILICONFLOW_API_HOST ||
    (parsed.port !== '' && parsed.port !== String(SILICONFLOW_HTTPS_PORT)) ||
    parsed.pathname !== SILICONFLOW_SPEECH_PATH ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new SiliconFlowHttpError('invalid_endpoint');
  }
}

assertExactSiliconFlowSpeechEndpoint(SILICONFLOW_SPEECH_URL);

/**
 * Fixed SiliconFlow international transport. DNS is resolved and validated
 * before request creation, then the HTTPS connection is pinned to one of those
 * validated public addresses while retaining hostname verification and SNI.
 */
export class SiliconFlowHttpTransport {
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly resolveHost: SiliconFlowHostResolver;
  private readonly requestFactory: SiliconFlowHttpsRequestFactory;

  constructor(options: SiliconFlowHttpTransportOptions) {
    assertPlainObjectWithAllowedKeys(
      options,
      TRANSPORT_OPTION_KEYS,
      'invalid_configuration',
    );
    assertIntegerInRange(options.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
    assertIntegerInRange(
      options.maxResponseBytes,
      MIN_RESPONSE_BYTES,
      MAX_RESPONSE_BYTES,
    );
    if (options.resolveHost !== undefined && typeof options.resolveHost !== 'function') {
      throw new SiliconFlowHttpError('invalid_configuration');
    }
    if (
      options.requestFactory !== undefined &&
      typeof options.requestFactory !== 'function'
    ) {
      throw new SiliconFlowHttpError('invalid_configuration');
    }

    this.timeoutMs = options.timeoutMs;
    this.maxResponseBytes = options.maxResponseBytes;
    this.resolveHost = options.resolveHost ?? defaultResolver;
    this.requestFactory = options.requestFactory ?? defaultRequestFactory;
  }

  async postSpeech(input: SiliconFlowHttpRequest): Promise<SiliconFlowHttpResponse> {
    const normalized = validateTransportRequest(input);
    const controller = new AbortController();
    let abortCode: 'timeout' | 'aborted' | null = null;

    const abort = (code: 'timeout' | 'aborted'): void => {
      if (controller.signal.aborted) return;
      abortCode = code;
      controller.abort();
    };

    const timeout = setTimeout(() => abort('timeout'), this.timeoutMs);
    timeout.unref?.();
    const onExternalAbort = (): void => abort('aborted');
    normalized.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      if (normalized.signal?.aborted) abort('aborted');
      throwIfAborted(controller.signal, abortCode);

      const resolved = await waitForAbort(
        this.resolveHost(SILICONFLOW_API_HOST),
        controller.signal,
        () => abortCode ?? 'aborted',
      );
      const pinnedAddress = validateResolvedAddresses(resolved);
      throwIfAborted(controller.signal, abortCode);

      return await this.performRequest(
        normalized.apiKey,
        normalized.body,
        pinnedAddress,
        controller.signal,
        () => abortCode ?? 'aborted',
      );
    } catch (error) {
      if (error instanceof SiliconFlowHttpError) throw error;
      if (controller.signal.aborted) {
        throw new SiliconFlowHttpError(abortCode ?? 'aborted');
      }
      throw new SiliconFlowHttpError('dns_failure');
    } finally {
      clearTimeout(timeout);
      normalized.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  private performRequest(
    apiKey: string,
    body: Buffer,
    pinnedAddress: ResolvedAddress,
    signal: AbortSignal,
    abortReason: () => 'timeout' | 'aborted',
  ): Promise<SiliconFlowHttpResponse> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let request: ClientRequest | undefined;
      let response: IncomingMessage | undefined;

      const cleanup = (): void => {
        signal.removeEventListener('abort', onAbort);
      };

      const rejectOnce = (
        code: SiliconFlowHttpErrorCode,
        destroyResources = true,
      ): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (destroyResources) {
          if (response !== undefined && !response.destroyed) response.destroy();
          if (request !== undefined && !request.destroyed) request.destroy();
        }
        reject(new SiliconFlowHttpError(code));
      };

      const resolveOnce = (value: SiliconFlowHttpResponse): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(Object.freeze(value));
      };

      const onAbort = (): void => rejectOnce(abortReason());
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) {
        rejectOnce(abortReason());
        return;
      }

      const options: RequestOptions = {
        protocol: 'https:',
        hostname: SILICONFLOW_API_HOST,
        port: SILICONFLOW_HTTPS_PORT,
        path: SILICONFLOW_SPEECH_PATH,
        method: 'POST',
        minVersion: SILICONFLOW_MIN_TLS_VERSION,
        servername: SILICONFLOW_API_HOST,
        rejectUnauthorized: true,
        agent: false,
        lookup: (hostname, lookupOptions, callback) => {
          if (hostname !== SILICONFLOW_API_HOST) {
            callback(new Error('fixed host mismatch'), '', 4);
            return;
          }
          if (typeof lookupOptions === 'object' && lookupOptions.all === true) {
            const allCallback = callback as unknown as (
              error: NodeJS.ErrnoException | null,
              addresses: ResolvedAddress[],
            ) => void;
            allCallback(null, [{ ...pinnedAddress }]);
            return;
          }
          callback(null, pinnedAddress.address, pinnedAddress.family);
        },
        headers: {
          Accept: 'audio/mpeg',
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        },
      };

      try {
        request = this.requestFactory(options, (incoming) => {
          if (settled) {
            incoming.destroy();
            return;
          }
          response = incoming;
          const statusCode = incoming.statusCode;
          if (
            statusCode === undefined ||
            !Number.isSafeInteger(statusCode) ||
            statusCode < 100 ||
            statusCode > 599
          ) {
            rejectOnce('invalid_response');
            return;
          }
          if (REDIRECT_STATUS_CODES.has(statusCode)) {
            rejectOnce('redirect');
            return;
          }

          const declaredLength = parseContentLength(incoming.headers['content-length']);
          if (declaredLength !== null && declaredLength > this.maxResponseBytes) {
            rejectOnce('response_too_large');
            return;
          }

          const chunks: Buffer[] = [];
          let receivedBytes = 0;
          incoming.on('data', (chunk: Buffer | string) => {
            if (settled) return;
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            receivedBytes += bytes.length;
            if (
              !Number.isSafeInteger(receivedBytes) ||
              receivedBytes > this.maxResponseBytes
            ) {
              rejectOnce('response_too_large');
              return;
            }
            chunks.push(bytes);
          });
          incoming.once('aborted', () => {
            rejectOnce(signal.aborted ? abortReason() : 'network_failure');
          });
          incoming.once('error', () => {
            rejectOnce(signal.aborted ? abortReason() : 'network_failure');
          });
          incoming.once('end', () => {
            if (settled) return;
            resolveOnce({
              statusCode,
              contentType: firstHeaderValue(incoming.headers['content-type']),
              body: Buffer.concat(chunks, receivedBytes),
            });
          });
        });

        request.once('error', () => {
          rejectOnce(
            signal.aborted ? abortReason() : 'network_failure',
            false,
          );
        });

        if (!settled) {
          request.write(body);
          request.end();
        }
      } catch {
        rejectOnce(signal.aborted ? abortReason() : 'network_failure');
      }
    });
  }
}

function validateTransportRequest(input: SiliconFlowHttpRequest): SiliconFlowHttpRequest {
  assertPlainObjectWithAllowedKeys(input, TRANSPORT_REQUEST_KEYS, 'invalid_request');
  if (
    typeof input.apiKey !== 'string' ||
    input.apiKey.length < 1 ||
    input.apiKey.length > 4_096 ||
    /[\u0000-\u001f\u007f]/u.test(input.apiKey)
  ) {
    throw new SiliconFlowHttpError('invalid_request');
  }
  if (
    !Buffer.isBuffer(input.body) ||
    input.body.length < 1 ||
    input.body.length > MAX_SILICONFLOW_REQUEST_BYTES
  ) {
    throw new SiliconFlowHttpError('invalid_request');
  }
  if (input.signal !== undefined && !isAbortSignal(input.signal)) {
    throw new SiliconFlowHttpError('invalid_request');
  }
  return input;
}

function assertPlainObjectWithAllowedKeys(
  value: unknown,
  allowedKeys: ReadonlySet<string>,
  errorCode: 'invalid_configuration' | 'invalid_request',
): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new SiliconFlowHttpError(errorCode);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new SiliconFlowHttpError(errorCode);
  }
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
    throw new SiliconFlowHttpError(errorCode);
  }
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as AbortSignal).aborted === 'boolean' &&
    typeof (value as AbortSignal).addEventListener === 'function' &&
    typeof (value as AbortSignal).removeEventListener === 'function'
  );
}

function assertIntegerInRange(value: number, minimum: number, maximum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new SiliconFlowHttpError('invalid_configuration');
  }
}

function throwIfAborted(
  signal: AbortSignal,
  code: 'timeout' | 'aborted' | null,
): void {
  if (signal.aborted) throw new SiliconFlowHttpError(code ?? 'aborted');
}

function waitForAbort<T>(
  operation: Promise<T>,
  signal: AbortSignal,
  abortReason: () => 'timeout' | 'aborted',
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new SiliconFlowHttpError(abortReason()));
  }

  return new Promise((resolve, reject) => {
    const cleanup = (): void => signal.removeEventListener('abort', onAbort);
    const onAbort = (): void => {
      cleanup();
      reject(new SiliconFlowHttpError(abortReason()));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    operation.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      () => {
        cleanup();
        reject(new SiliconFlowHttpError('dns_failure'));
      },
    );
  });
}

function validateResolvedAddresses(records: readonly ResolvedAddress[]): ResolvedAddress {
  if (!Array.isArray(records) || records.length === 0) {
    throw new SiliconFlowHttpError('dns_failure');
  }

  const validated: ResolvedAddress[] = [];
  for (const record of records) {
    if (
      record === null ||
      typeof record !== 'object' ||
      (record.family !== 4 && record.family !== 6) ||
      typeof record.address !== 'string' ||
      isIP(record.address) !== record.family
    ) {
      throw new SiliconFlowHttpError('dns_failure');
    }
    if (!isPublicAddress(record.address, record.family)) {
      throw new SiliconFlowHttpError('forbidden_address');
    }
    validated.push({ address: record.address, family: record.family });
  }

  return Object.freeze(validated[0]);
}

function isPublicAddress(address: string, family: 4 | 6): boolean {
  if (family === 4) {
    const octets = address.split('.').map(Number);
    if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet))) {
      return false;
    }
    const [a, b] = octets;
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51) ||
      (a === 203 && b === 0) ||
      a >= 224
    );
  }

  if (address.includes('%')) return false;
  const lower = address.toLowerCase();
  const firstSeparator = lower.indexOf(':');
  const firstHextet = Number.parseInt(
    firstSeparator === -1 ? lower : lower.slice(0, firstSeparator) || '0',
    16,
  );
  const hextets = lower.split(':');
  const secondHextet = Number.parseInt(hextets[1] || '0', 16);

  return !(
    lower === '::' ||
    lower === '::1' ||
    lower.startsWith('::ffff:') ||
    !Number.isFinite(firstHextet) ||
    firstHextet === 0 ||
    (firstHextet & 0xfe00) === 0xfc00 ||
    (firstHextet & 0xffc0) === 0xfe80 ||
    (firstHextet & 0xff00) === 0xff00 ||
    (firstHextet === 0x2001 && secondHextet === 0x0db8)
  );
}

function parseContentLength(value: string | string[] | undefined): number | null {
  const first = firstHeaderValue(value);
  if (first === null || !/^(?:0|[1-9]\d*)$/u.test(first)) return null;
  const parsed = Number(first);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return null;
}
