import { EventEmitter } from 'events';
import type { ClientRequest, IncomingMessage } from 'http';
import type { RequestOptions } from 'https';
import { PassThrough } from 'stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SILICONFLOW_API_HOST,
  SILICONFLOW_SPEECH_PATH,
} from '../model-router';
import {
  SILICONFLOW_HTTPS_PORT,
  SILICONFLOW_MIN_TLS_VERSION,
  SILICONFLOW_SPEECH_URL,
  SiliconFlowHttpError,
  SiliconFlowHttpTransport,
  assertExactSiliconFlowSpeechEndpoint,
  type SiliconFlowHostResolver,
  type SiliconFlowHttpsRequestFactory,
} from './siliconflow-http';

const PUBLIC_DNS: SiliconFlowHostResolver = async () => [
  { address: '93.184.216.34', family: 4 },
];
const SYNTHETIC_KEY = 'synthetic-test-key';
const SYNTHETIC_BODY = Buffer.from('{"fixture":true}', 'utf8');

class FakeClientRequest extends EventEmitter {
  readonly writes: Buffer[] = [];
  endCalls = 0;
  destroyCalls = 0;
  destroyed = false;

  write(chunk: Buffer): boolean {
    this.writes.push(Buffer.from(chunk));
    return true;
  }

  end(): this {
    this.endCalls += 1;
    return this;
  }

  destroy(): this {
    if (!this.destroyed) {
      this.destroyed = true;
      this.destroyCalls += 1;
    }
    return this;
  }
}

interface FakeResponseSpec {
  readonly statusCode?: number;
  readonly headers?: IncomingMessage['headers'];
  readonly chunks?: readonly Buffer[];
  readonly holdOpen?: boolean;
}

function createRequestFactory(spec: FakeResponseSpec = {}): {
  readonly factory: SiliconFlowHttpsRequestFactory;
  readonly request: FakeClientRequest;
  readonly options: RequestOptions[];
  readonly responses: PassThrough[];
} {
  const request = new FakeClientRequest();
  const options: RequestOptions[] = [];
  const responses: PassThrough[] = [];
  const factory: SiliconFlowHttpsRequestFactory = (requestOptions, onResponse) => {
    options.push(requestOptions);
    queueMicrotask(() => {
      const response = new PassThrough();
      Object.assign(response, {
        statusCode: spec.statusCode ?? 200,
        headers: spec.headers ?? { 'content-type': 'audio/mpeg' },
      });
      responses.push(response);
      onResponse(response as unknown as IncomingMessage);
      for (const chunk of spec.chunks ?? [Buffer.from('synthetic-audio')]) {
        response.write(chunk);
      }
      if (!spec.holdOpen) response.end();
    });
    return request as unknown as ClientRequest;
  };
  return { factory, request, options, responses };
}

function expectCode(
  promise: Promise<unknown>,
  code: SiliconFlowHttpError['code'],
): Promise<void> {
  return expect(promise).rejects.toMatchObject({
    name: 'SiliconFlowHttpError',
    code,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('fixed SiliconFlow international HTTPS transport', () => {
  it('accepts only the exact international HTTPS host and speech path', () => {
    expect(() => assertExactSiliconFlowSpeechEndpoint(SILICONFLOW_SPEECH_URL)).not.toThrow();
    expect(() =>
      assertExactSiliconFlowSpeechEndpoint(
        `https://${SILICONFLOW_API_HOST}:${SILICONFLOW_HTTPS_PORT}${SILICONFLOW_SPEECH_PATH}`,
      ),
    ).not.toThrow();

    for (const candidate of [
      'http://api.siliconflow.com/v1/audio/speech',
      'https://api.siliconflow.cn/v1/audio/speech',
      'https://api.siliconflow.com.attacker.invalid/v1/audio/speech',
      'https://127.0.0.1/v1/audio/speech',
      'https://user@api.siliconflow.com/v1/audio/speech',
      'https://api.siliconflow.com:444/v1/audio/speech',
      'https://api.siliconflow.com/v1/audio/other',
      'https://api.siliconflow.com/v1/audio/speech?redirect=true',
      'https://api.siliconflow.com/v1/audio/speech#fragment',
    ]) {
      expect(() => assertExactSiliconFlowSpeechEndpoint(candidate)).toThrowError(
        expect.objectContaining({ code: 'invalid_endpoint' }),
      );
    }
  });

  it('rejects URL, model, and voice override fields before DNS or request creation', async () => {
    const resolveHost = vi.fn(PUBLIC_DNS);
    const factory = vi.fn(createRequestFactory().factory);
    const transport = new SiliconFlowHttpTransport({
      timeoutMs: 1_000,
      maxResponseBytes: 1_024,
      resolveHost,
      requestFactory: factory,
    });

    for (const override of [
      { url: 'https://api.siliconflow.cn/v1/audio/speech' },
      { model: 'client-model' },
      { voice: 'client-voice' },
    ]) {
      await expectCode(
        transport.postSpeech({
          apiKey: SYNTHETIC_KEY,
          body: SYNTHETIC_BODY,
          ...override,
        } as never),
        'invalid_request',
      );
    }

    expect(resolveHost).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it.each([
    ['loopback IPv4', '127.0.0.1', 4],
    ['private IPv4', '10.20.30.40', 4],
    ['link-local IPv4', '169.254.10.20', 4],
    ['loopback IPv6', '::1', 6],
    ['unique-local IPv6', 'fd00::1', 6],
    ['link-local IPv6', 'fe80::1', 6],
  ] as const)('rejects %s DNS before creating an HTTPS request', async (_name, address, family) => {
    const requestFactory = vi.fn(createRequestFactory().factory);
    const transport = new SiliconFlowHttpTransport({
      timeoutMs: 1_000,
      maxResponseBytes: 1_024,
      resolveHost: async () => [{ address, family }],
      requestFactory,
    });

    await expectCode(
      transport.postSpeech({ apiKey: SYNTHETIC_KEY, body: SYNTHETIC_BODY }),
      'forbidden_address',
    );
    expect(requestFactory).not.toHaveBeenCalled();
  });

  it('pins public DNS while preserving fixed host, SNI, TLS, path, and headers', async () => {
    const fake = createRequestFactory({ chunks: [Buffer.from('mp3-bytes')] });
    const transport = new SiliconFlowHttpTransport({
      timeoutMs: 1_000,
      maxResponseBytes: 1_024,
      resolveHost: PUBLIC_DNS,
      requestFactory: fake.factory,
    });

    const result = await transport.postSpeech({
      apiKey: SYNTHETIC_KEY,
      body: SYNTHETIC_BODY,
    });

    expect(result).toEqual({
      statusCode: 200,
      contentType: 'audio/mpeg',
      body: Buffer.from('mp3-bytes'),
    });
    expect(fake.options).toHaveLength(1);
    const options = fake.options[0];
    expect(options).toMatchObject({
      protocol: 'https:',
      hostname: SILICONFLOW_API_HOST,
      port: SILICONFLOW_HTTPS_PORT,
      path: SILICONFLOW_SPEECH_PATH,
      method: 'POST',
      minVersion: SILICONFLOW_MIN_TLS_VERSION,
      servername: SILICONFLOW_API_HOST,
      rejectUnauthorized: true,
      agent: false,
    });
    expect(options.headers).toMatchObject({
      Accept: 'audio/mpeg',
      Authorization: `Bearer ${SYNTHETIC_KEY}`,
      'Content-Type': 'application/json',
      'Content-Length': SYNTHETIC_BODY.length,
    });
    expect(fake.request.writes).toEqual([SYNTHETIC_BODY]);
    expect(fake.request.endCalls).toBe(1);

    const lookup = options.lookup;
    expect(lookup).toBeTypeOf('function');
    await new Promise<void>((resolve, reject) => {
      (lookup as NonNullable<typeof lookup>)(
        SILICONFLOW_API_HOST,
        { family: 0, hints: 0, all: false },
        ((error: Error | null, address: string, family: number) => {
          if (error) {
            reject(error);
            return;
          }
          expect(address).toBe('93.184.216.34');
          expect(family).toBe(4);
          resolve();
        }) as never,
      );
    });
  });

  it('rejects redirects without following or exposing the Location value', async () => {
    const fake = createRequestFactory({
      statusCode: 302,
      headers: {
        location: 'https://api.siliconflow.cn/v1/audio/speech',
        'content-type': 'text/plain',
      },
      chunks: [Buffer.from('untrusted redirect body')],
    });
    const transport = new SiliconFlowHttpTransport({
      timeoutMs: 1_000,
      maxResponseBytes: 1_024,
      resolveHost: PUBLIC_DNS,
      requestFactory: fake.factory,
    });

    const operation = transport.postSpeech({
      apiKey: SYNTHETIC_KEY,
      body: SYNTHETIC_BODY,
    });
    await expectCode(operation, 'redirect');

    expect(fake.options).toHaveLength(1);
    expect(fake.request.destroyCalls).toBe(1);
    await expect(operation.catch((error) => JSON.stringify(error))).resolves.not.toContain(
      'siliconflow.cn',
    );
  });

  it('aborts a response immediately after the streaming byte limit is crossed', async () => {
    const fake = createRequestFactory({
      headers: { 'content-type': 'audio/mpeg' },
      chunks: [Buffer.alloc(6), Buffer.alloc(6), Buffer.alloc(6)],
    });
    const transport = new SiliconFlowHttpTransport({
      timeoutMs: 1_000,
      maxResponseBytes: 10,
      resolveHost: PUBLIC_DNS,
      requestFactory: fake.factory,
    });

    await expectCode(
      transport.postSpeech({ apiKey: SYNTHETIC_KEY, body: SYNTHETIC_BODY }),
      'response_too_large',
    );
    expect(fake.request.destroyCalls).toBe(1);
    expect(fake.responses[0].destroyed).toBe(true);
  });

  it('times out during DNS without creating a request and serializes no Secret', async () => {
    vi.useFakeTimers();
    const requestFactory = vi.fn(createRequestFactory().factory);
    const neverResolvingDns: SiliconFlowHostResolver = () => new Promise(() => undefined);
    const transport = new SiliconFlowHttpTransport({
      timeoutMs: 1_000,
      maxResponseBytes: 1_024,
      resolveHost: neverResolvingDns,
      requestFactory,
    });

    const operation = transport.postSpeech({
      apiKey: SYNTHETIC_KEY,
      body: SYNTHETIC_BODY,
    });
    const observed = operation.then(
      () => ({ error: null, serialized: '' }),
      (error: unknown) => ({ error, serialized: JSON.stringify(error) }),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    const { error, serialized } = await observed;
    expect(error).toMatchObject({
      name: 'SiliconFlowHttpError',
      code: 'timeout',
    });
    expect(requestFactory).not.toHaveBeenCalled();
    expect(serialized).not.toContain(SYNTHETIC_KEY);
    expect(serialized).not.toContain(SYNTHETIC_BODY.toString('utf8'));
  });

  it('handles repeated abort and terminal events with idempotent cleanup', async () => {
    const fake = createRequestFactory({ holdOpen: true, chunks: [] });
    const transport = new SiliconFlowHttpTransport({
      timeoutMs: 1_000,
      maxResponseBytes: 1_024,
      resolveHost: PUBLIC_DNS,
      requestFactory: fake.factory,
    });
    const controller = new AbortController();
    const operation = transport.postSpeech({
      apiKey: SYNTHETIC_KEY,
      body: SYNTHETIC_BODY,
      signal: controller.signal,
    });

    await vi.waitFor(() => expect(fake.responses).toHaveLength(1));
    controller.abort();
    controller.abort();
    fake.responses[0].emit('aborted');
    fake.responses[0].emit('error', new Error('synthetic terminal event'));

    await expectCode(operation, 'aborted');
    expect(fake.request.destroyCalls).toBe(1);
    expect(fake.responses[0].destroyed).toBe(true);
  });
});
