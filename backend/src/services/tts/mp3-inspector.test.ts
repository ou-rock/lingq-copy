import { describe, expect, it } from 'vitest';
import {
  inspectMp3,
  Mp3InspectionError,
  Mp3Inspector,
  type MpegVersion,
} from './mp3-inspector';

const VERSION_BITS: Readonly<Record<MpegVersion, number>> = {
  '1': 0b11,
  '2': 0b10,
  '2.5': 0b00,
};

const SAMPLE_RATE_INDEX: Readonly<Record<MpegVersion, Readonly<Record<number, number>>>> = {
  '1': { 44_100: 0, 48_000: 1, 32_000: 2 },
  '2': { 22_050: 0, 24_000: 1, 16_000: 2 },
  '2.5': { 11_025: 0, 12_000: 1, 8_000: 2 },
};

const BITRATE_INDEX: Readonly<Record<'1' | '2', Readonly<Record<number, number>>>> = {
  '1': { 32: 1, 40: 2, 48: 3, 56: 4, 64: 5, 80: 6, 96: 7, 112: 8, 128: 9 },
  '2': { 8: 1, 16: 2, 24: 3, 32: 4, 40: 5, 48: 6, 56: 7, 64: 8 },
};

interface FrameOptions {
  readonly version: MpegVersion;
  readonly bitrateKbps: number;
  readonly sampleRateHz: number;
  readonly padding?: 0 | 1;
}

/** Creates an auditable synthetic frame: a valid header followed by zero payload. */
function makeFrame(options: FrameOptions): Buffer {
  const table = options.version === '1' ? BITRATE_INDEX['1'] : BITRATE_INDEX['2'];
  const bitrateIndex = table[options.bitrateKbps];
  const sampleRateIndex = SAMPLE_RATE_INDEX[options.version][options.sampleRateHz];
  if (bitrateIndex === undefined || sampleRateIndex === undefined) {
    throw new Error('unsupported synthetic frame parameters');
  }

  const padding = options.padding ?? 0;
  const coefficient = options.version === '1' ? 144 : 72;
  const length = Math.floor(
    (coefficient * options.bitrateKbps * 1000) / options.sampleRateHz + padding,
  );
  const frame = Buffer.alloc(length);
  frame[0] = 0xff;
  frame[1] = 0xe0 | (VERSION_BITS[options.version] << 3) | (0b01 << 1) | 0b1;
  frame[2] = (bitrateIndex << 4) | (sampleRateIndex << 2) | (padding << 1);
  frame[3] = 0;
  return frame;
}

function encodeSynchsafe(value: number): Buffer {
  return Buffer.from([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);
}

/** Creates a minimal ID3v2.4 prefix whose body is generated zero bytes. */
function makeId3v2(payloadBytes: number): Buffer {
  return Buffer.concat([
    Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]),
    encodeSynchsafe(payloadBytes),
    Buffer.alloc(payloadBytes),
  ]);
}

function makeId3v1(): Buffer {
  const tag = Buffer.alloc(128);
  tag.write('TAG', 0, 'ascii');
  return tag;
}

function expectInspectionCode(run: () => unknown, code: Mp3InspectionError['code']): void {
  try {
    run();
    throw new Error('expected MP3 inspection to fail');
  } catch (error) {
    expect(error).toBeInstanceOf(Mp3InspectionError);
    expect((error as Mp3InspectionError).code).toBe(code);
  }
}

describe('Mp3Inspector', () => {
  it.each([
    { version: '1' as const, bitrateKbps: 128, sampleRateHz: 44_100, samples: 1152 },
    { version: '2' as const, bitrateKbps: 64, sampleRateHz: 24_000, samples: 576 },
    { version: '2.5' as const, bitrateKbps: 32, sampleRateHz: 8_000, samples: 576 },
  ])('measures two generated MPEG-$version Layer III frames', (fixture) => {
    const frame = makeFrame(fixture);
    const result = inspectMp3(Buffer.concat([frame, frame]));

    expect(result.frameCount).toBe(2);
    expect(result.mpegVersion).toBe(fixture.version);
    expect(result.sampleRateHz).toBe(fixture.sampleRateHz);
    expect(result.durationMs).toBeCloseTo(
      (2 * fixture.samples * 1000) / fixture.sampleRateHz,
      8,
    );
  });

  it('accepts generated VBR frames plus bounded ID3v2 and ID3v1 tags', () => {
    const prefix = makeId3v2(12);
    const first = makeFrame({ version: '1', bitrateKbps: 128, sampleRateHz: 44_100 });
    const second = makeFrame({ version: '1', bitrateKbps: 96, sampleRateHz: 44_100 });
    const audio = Buffer.concat([prefix, first, second, makeId3v1()]);

    const result = inspectMp3(audio);

    expect(result).toMatchObject({
      frameCount: 2,
      variableBitrate: true,
      audioStart: prefix.length,
      audioEnd: prefix.length + first.length + second.length,
      hasId3v2: true,
      hasId3v1: true,
    });
    expect(result.durationMs).toBeCloseTo((2 * 1152 * 1000) / 44_100, 8);
  });

  it('rejects fewer than two frames and truncated frames', () => {
    const frame = makeFrame({ version: '1', bitrateKbps: 128, sampleRateHz: 44_100 });

    expectInspectionCode(() => inspectMp3(frame), 'too_few_frames');
    expectInspectionCode(
      () => inspectMp3(Buffer.concat([frame, frame.subarray(0, frame.length - 1)])),
      'truncated_frame',
    );
  });

  it('rejects discontinuities and non-Layer-III headers', () => {
    const frame = makeFrame({ version: '1', bitrateKbps: 128, sampleRateHz: 44_100 });
    const layerTwo = Buffer.from(frame);
    layerTwo[1] = (layerTwo[1] & ~0x06) | (0b10 << 1);

    expectInspectionCode(
      () => inspectMp3(Buffer.concat([frame, Buffer.from([0]), frame])),
      'discontinuous_stream',
    );
    expectInspectionCode(() => inspectMp3(Buffer.concat([layerTwo, layerTwo])), 'unsupported_layer');
  });

  it('enforces byte, ID3v2, frame, and duration bounds', () => {
    const frame = makeFrame({ version: '1', bitrateKbps: 128, sampleRateHz: 44_100 });
    const twoFrames = Buffer.concat([frame, frame]);

    expectInspectionCode(
      () => new Mp3Inspector({ maxBytes: twoFrames.length - 1 }).inspect(twoFrames),
      'audio_too_large',
    );
    expectInspectionCode(
      () => new Mp3Inspector({ maxId3v2Bytes: 10 }).inspect(
        Buffer.concat([makeId3v2(1), twoFrames]),
      ),
      'id3v2_too_large',
    );
    expectInspectionCode(
      () => new Mp3Inspector({ maxFrames: 1 }).inspect(twoFrames),
      'too_many_frames',
    );
    expectInspectionCode(
      () => new Mp3Inspector({ maxDurationMs: 50 }).inspect(twoFrames),
      'duration_out_of_bounds',
    );
  });

  it('rejects truncated ID3v2 and trailing non-frame bytes', () => {
    const frame = makeFrame({ version: '2', bitrateKbps: 64, sampleRateHz: 24_000 });
    const truncatedTag = Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]),
      encodeSynchsafe(20),
      Buffer.alloc(4),
    ]);

    expectInspectionCode(() => inspectMp3(truncatedTag), 'truncated_id3v2');
    expectInspectionCode(
      () => inspectMp3(Buffer.concat([frame, frame, Buffer.from([1, 2, 3, 4])])),
      'discontinuous_stream',
    );
  });
});
