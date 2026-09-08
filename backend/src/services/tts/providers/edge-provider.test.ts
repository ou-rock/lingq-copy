/**
 * Edge adapter behaviour, verified offline.
 *
 * The adapter took over MsEdgeTTS setup, SSML escaping, word-boundary parsing,
 * voice selection, timeout and stream cleanup from tts-service.ts. These tests
 * inject a fake MsEdgeTTS client so no real Edge socket is required.
 */

import { describe, it, expect } from 'vitest';
import { Readable } from 'stream';
import { EdgeProvider, escapeText, EDGE_VOICES } from './edge-provider';
import { ProviderFailure, type TargetLanguage } from '../tts-types';

interface FakeCall {
  voice: string;
  rate: string | undefined;
  input: string;
}

interface FakeOptions {
  /** Audio bytes pushed before the stream ends. */
  audio?: Buffer[];
  /** Raw metadata frames pushed before the audio ends. */
  metadata?: Buffer[];
  /** Destroy the audio stream with an error instead of ending it. */
  failWith?: Error;
  /** Never end the audio stream, so the timeout path is exercised. */
  hang?: boolean;
}

/** Minimal MsEdgeTTS stand-in recording what the adapter asked for. */
function fakeClient(options: FakeOptions) {
  const calls: FakeCall[] = [];
  let closes = 0;
  let pendingVoice = '';

  const factory = () => ({
    async setMetadata(voice: string): Promise<void> {
      pendingVoice = voice;
    },
    toStream(input: string, streamOptions?: { rate?: string }) {
      calls.push({ voice: pendingVoice, rate: streamOptions?.rate, input });
      const audioStream = new Readable({ read() {} });
      const metadataStream = new Readable({ read() {} });

      setImmediate(() => {
        for (const frame of options.metadata ?? []) metadataStream.push(frame);
        for (const chunk of options.audio ?? []) audioStream.push(chunk);
        if (options.hang) return;
        if (options.failWith) audioStream.destroy(options.failWith);
        else audioStream.push(null);
      });

      return { audioStream, metadataStream };
    },
    close(): void {
      closes += 1;
    },
  });

  return {
    factory,
    calls,
    get closes() {
      return closes;
    },
  };
}

/** Metadata frame in the shape the Edge service returns. */
function frame(text: string, offset: number, duration: number): Buffer {
  return Buffer.from(
    JSON.stringify({
      Metadata: [
        {
          Type: 'WordBoundary',
          Data: { Offset: offset, Duration: duration, text: { Text: text } },
        },
      ],
    }),
    'utf-8',
  );
}

function request(text: string, language: TargetLanguage = 'japanese', rate = 1) {
  return { text, language, rate, correlationId: 'test-correlation-id' };
}

describe('EdgeProvider.synthesize', () => {
  it('returns audio, timings and the fixed voice for the language', async () => {
    const fake = fakeClient({
      audio: [Buffer.from([0xff, 0xfb, 0x00]), Buffer.from([0x01])],
      metadata: [frame('今日は', 1_250_000, 4_250_000)],
    });
    const provider = new EdgeProvider({ ttsFactory: fake.factory });

    const artifact = await provider.synthesize(
      request('今日は', 'japanese'),
      new AbortController().signal,
    );

    expect(artifact.provider).toBe('edge');
    expect(artifact.voice).toBe(EDGE_VOICES.japanese);
    expect(artifact.audio).toEqual(Buffer.from([0xff, 0xfb, 0x00, 0x01]));
    expect(artifact.timings).toEqual([
      { text: '今日は', startMs: 125, durationMs: 425 },
    ]);
    expect(artifact.durationMs).toBe(550);
    // The socket is closed on the success path too.
    expect(fake.closes).toBeGreaterThan(0);
  });

  it('sends the language voice, escaped text and a signed rate', async () => {
    const fake = fakeClient({ audio: [Buffer.from([0xff])] });
    const provider = new EdgeProvider({ ttsFactory: fake.factory });

    await provider.synthesize(
      request('<b>Ciao</b> & "Buongiorno"', 'italian', 0.8),
      new AbortController().signal,
    );

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].voice).toBe(EDGE_VOICES.italian);
    expect(fake.calls[0].rate).toBe('-20%');
    expect(fake.calls[0].input).toBe(escapeText('<b>Ciao</b> & "Buongiorno"'));
  });

  it('fails with a bounded reason when no audio arrives', async () => {
    const fake = fakeClient({ audio: [] });
    const provider = new EdgeProvider({ ttsFactory: fake.factory });

    await expect(
      provider.synthesize(request('hallo', 'german'), new AbortController().signal),
    ).rejects.toMatchObject({ name: 'ProviderFailure', reason: 'edge_failure' });
  });

  it('maps a stream error to edge_failure and closes the client', async () => {
    const fake = fakeClient({ failWith: new Error('socket reset') });
    const provider = new EdgeProvider({ ttsFactory: fake.factory });

    const failure = await provider
      .synthesize(request('안녕하세요', 'korean'), new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderFailure);
    expect((failure as ProviderFailure).reason).toBe('edge_failure');
    expect(fake.closes).toBeGreaterThan(0);
  });

  it('times out a stream that never ends and releases the client', async () => {
    const fake = fakeClient({ hang: true, audio: [Buffer.from([0xff])] });
    const provider = new EdgeProvider({ ttsFactory: fake.factory, timeoutMs: 20 });

    await expect(
      provider.synthesize(request('唔好意思', 'cantonese'), new AbortController().signal),
    ).rejects.toMatchObject({ name: 'ProviderFailure', reason: 'timeout' });
    expect(fake.closes).toBeGreaterThan(0);
  });

  it('reports timeout when the caller aborts', async () => {
    const fake = fakeClient({ hang: true });
    const provider = new EdgeProvider({ ttsFactory: fake.factory });
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.synthesize(request('hallo', 'german'), controller.signal),
    ).rejects.toMatchObject({ name: 'ProviderFailure', reason: 'timeout' });
  });
});

describe('EdgeProvider.isAvailable', () => {
  it('covers all five target languages', () => {
    const provider = new EdgeProvider();
    for (const language of [
      'japanese',
      'cantonese',
      'german',
      'italian',
      'korean',
    ] as TargetLanguage[]) {
      expect(provider.isAvailable(language)).toEqual({ available: true });
    }
  });

  it('reports unavailable routing for an unsupported language', () => {
    const provider = new EdgeProvider();
    expect(provider.isAvailable('klingon' as TargetLanguage)).toEqual({
      available: false,
      reason: 'invalid_routing',
    });
  });
});

describe('escapeText', () => {
  it('escapes every SSML-significant character', () => {
    expect(escapeText(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&apos;');
  });
});
