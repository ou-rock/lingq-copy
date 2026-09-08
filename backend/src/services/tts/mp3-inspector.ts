const KIBIBYTE = 1024;
const MEBIBYTE = 1024 * KIBIBYTE;

/** Conservative hard bounds for untrusted provider audio. */
export const DEFAULT_MP3_INSPECTION_LIMITS = Object.freeze({
  maxBytes: 64 * MEBIBYTE,
  maxId3v2Bytes: 1 * MEBIBYTE,
  maxFrames: 1_000_000,
  maxDurationMs: 24 * 60 * 60 * 1000,
} as const);

export interface Mp3InspectionLimits {
  readonly maxBytes?: number;
  /** Maximum complete ID3v2 prefix, including its header and optional footer. */
  readonly maxId3v2Bytes?: number;
  readonly maxFrames?: number;
  readonly maxDurationMs?: number;
}

interface NormalizedMp3InspectionLimits {
  readonly maxBytes: number;
  readonly maxId3v2Bytes: number;
  readonly maxFrames: number;
  readonly maxDurationMs: number;
}

export type MpegVersion = '1' | '2' | '2.5';

export interface Mp3InspectionResult {
  readonly durationMs: number;
  readonly frameCount: number;
  readonly mpegVersion: MpegVersion;
  readonly sampleRateHz: number;
  readonly variableBitrate: boolean;
  readonly audioStart: number;
  readonly audioEnd: number;
  readonly hasId3v2: boolean;
  readonly hasId3v1: boolean;
}

export const MP3_INSPECTION_ERROR_CODES = [
  'empty_audio',
  'audio_too_large',
  'invalid_id3v2',
  'truncated_id3v2',
  'id3v2_too_large',
  'invalid_header',
  'unsupported_mpeg_version',
  'unsupported_layer',
  'invalid_bitrate',
  'invalid_sample_rate',
  'truncated_frame',
  'discontinuous_stream',
  'too_few_frames',
  'too_many_frames',
  'invalid_duration',
  'duration_out_of_bounds',
] as const;

export type Mp3InspectionErrorCode = (typeof MP3_INSPECTION_ERROR_CODES)[number];

/** Bounded parse failure that never includes audio bytes or upstream content. */
export class Mp3InspectionError extends Error {
  readonly name = 'Mp3InspectionError';

  constructor(readonly code: Mp3InspectionErrorCode) {
    super(`MP3 inspection failed: ${code}`);
  }

  toJSON(): Readonly<{ name: string; code: Mp3InspectionErrorCode }> {
    return { name: this.name, code: this.code };
  }
}

interface FrameHeader {
  readonly version: MpegVersion;
  readonly bitrateKbps: number;
  readonly sampleRateHz: number;
  readonly samplesPerFrame: 576 | 1152;
  readonly frameLength: number;
}

interface Id3v2Prefix {
  readonly audioStart: number;
  readonly present: boolean;
}

const MPEG1_LAYER_III_BITRATES = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
] as const;

const MPEG2_LAYER_III_BITRATES = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
] as const;

const SAMPLE_RATES: Readonly<Record<MpegVersion, readonly [number, number, number]>> = {
  '1': [44_100, 48_000, 32_000],
  '2': [22_050, 24_000, 16_000],
  '2.5': [11_025, 12_000, 8_000],
};

/**
 * Validates a bounded, contiguous MPEG Layer III stream and measures it from
 * frame sample counts. It does not decode payload data and performs no I/O.
 */
export class Mp3Inspector {
  private readonly limits: NormalizedMp3InspectionLimits;

  constructor(limits: Mp3InspectionLimits = {}) {
    this.limits = normalizeLimits(limits);
  }

  inspect(audio: Buffer): Mp3InspectionResult {
    if (!Buffer.isBuffer(audio) || audio.length === 0) {
      throw new Mp3InspectionError('empty_audio');
    }
    if (audio.length > this.limits.maxBytes) {
      throw new Mp3InspectionError('audio_too_large');
    }

    const id3v2 = inspectId3v2Prefix(audio, this.limits.maxId3v2Bytes);
    const audioStart = id3v2.audioStart;
    let offset = audioStart;
    let frameCount = 0;
    let durationMs = 0;
    let streamVersion: MpegVersion | undefined;
    let streamSampleRateHz: number | undefined;
    let firstBitrateKbps: number | undefined;
    let variableBitrate = false;
    let hasId3v1 = false;

    while (offset < audio.length) {
      const remaining = audio.length - offset;
      if (remaining === 128 && isId3v1At(audio, offset)) {
        hasId3v1 = true;
        break;
      }
      if (remaining < 4) {
        throw new Mp3InspectionError('truncated_frame');
      }

      let frame: FrameHeader;
      try {
        frame = parseFrameHeader(audio, offset);
      } catch (error) {
        if (
          frameCount > 0 &&
          error instanceof Mp3InspectionError &&
          error.code === 'invalid_header'
        ) {
          throw new Mp3InspectionError('discontinuous_stream');
        }
        throw error;
      }

      if (
        streamVersion !== undefined &&
        (frame.version !== streamVersion || frame.sampleRateHz !== streamSampleRateHz)
      ) {
        throw new Mp3InspectionError('discontinuous_stream');
      }

      const frameEnd = offset + frame.frameLength;
      if (!Number.isSafeInteger(frameEnd) || frameEnd > audio.length) {
        throw new Mp3InspectionError('truncated_frame');
      }

      if (streamVersion === undefined) {
        streamVersion = frame.version;
        streamSampleRateHz = frame.sampleRateHz;
        firstBitrateKbps = frame.bitrateKbps;
      } else if (frame.bitrateKbps !== firstBitrateKbps) {
        variableBitrate = true;
      }

      frameCount += 1;
      if (frameCount > this.limits.maxFrames) {
        throw new Mp3InspectionError('too_many_frames');
      }

      durationMs += (frame.samplesPerFrame / frame.sampleRateHz) * 1000;
      if (!Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Mp3InspectionError('invalid_duration');
      }
      if (durationMs > this.limits.maxDurationMs) {
        throw new Mp3InspectionError('duration_out_of_bounds');
      }

      offset = frameEnd;
    }

    if (frameCount < 2 || streamVersion === undefined || streamSampleRateHz === undefined) {
      throw new Mp3InspectionError('too_few_frames');
    }
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      throw new Mp3InspectionError('invalid_duration');
    }

    return Object.freeze({
      durationMs,
      frameCount,
      mpegVersion: streamVersion,
      sampleRateHz: streamSampleRateHz,
      variableBitrate,
      audioStart,
      audioEnd: offset,
      hasId3v2: id3v2.present,
      hasId3v1,
    });
  }
}

/** Convenience function for consumers that do not need a reusable inspector. */
export function inspectMp3(
  audio: Buffer,
  limits: Mp3InspectionLimits = {},
): Mp3InspectionResult {
  return new Mp3Inspector(limits).inspect(audio);
}

function normalizeLimits(limits: Mp3InspectionLimits): NormalizedMp3InspectionLimits {
  const normalized = {
    maxBytes: limits.maxBytes ?? DEFAULT_MP3_INSPECTION_LIMITS.maxBytes,
    maxId3v2Bytes:
      limits.maxId3v2Bytes ?? DEFAULT_MP3_INSPECTION_LIMITS.maxId3v2Bytes,
    maxFrames: limits.maxFrames ?? DEFAULT_MP3_INSPECTION_LIMITS.maxFrames,
    maxDurationMs:
      limits.maxDurationMs ?? DEFAULT_MP3_INSPECTION_LIMITS.maxDurationMs,
  };

  assertPositiveSafeInteger(normalized.maxBytes, 'maxBytes');
  assertPositiveSafeInteger(normalized.maxId3v2Bytes, 'maxId3v2Bytes');
  assertPositiveSafeInteger(normalized.maxFrames, 'maxFrames');
  if (!Number.isFinite(normalized.maxDurationMs) || normalized.maxDurationMs <= 0) {
    throw new TypeError('maxDurationMs must be a finite positive number');
  }

  return Object.freeze(normalized);
}

function assertPositiveSafeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive safe integer`);
  }
}

function inspectId3v2Prefix(audio: Buffer, maxId3v2Bytes: number): Id3v2Prefix {
  if (audio.length < 3 || audio.toString('ascii', 0, 3) !== 'ID3') {
    return { audioStart: 0, present: false };
  }
  if (audio.length < 10) {
    throw new Mp3InspectionError('truncated_id3v2');
  }

  const majorVersion = audio[3];
  const revision = audio[4];
  const flags = audio[5];
  const allowedFlags = majorVersion === 2 ? 0xc0 : majorVersion === 3 ? 0xe0 : 0xf0;

  if (
    (majorVersion !== 2 && majorVersion !== 3 && majorVersion !== 4) ||
    revision === 0xff ||
    (flags & ~allowedFlags) !== 0
  ) {
    throw new Mp3InspectionError('invalid_id3v2');
  }

  const sizeBytes = [audio[6], audio[7], audio[8], audio[9]];
  if (sizeBytes.some((value) => (value & 0x80) !== 0)) {
    throw new Mp3InspectionError('invalid_id3v2');
  }

  const payloadBytes =
    sizeBytes[0] * 0x20_0000 +
    sizeBytes[1] * 0x4000 +
    sizeBytes[2] * 0x80 +
    sizeBytes[3];
  const hasFooter = majorVersion === 4 && (flags & 0x10) !== 0;
  const totalBytes = 10 + payloadBytes + (hasFooter ? 10 : 0);

  if (!Number.isSafeInteger(totalBytes) || totalBytes > maxId3v2Bytes) {
    throw new Mp3InspectionError('id3v2_too_large');
  }
  if (totalBytes > audio.length) {
    throw new Mp3InspectionError('truncated_id3v2');
  }

  if (hasFooter) {
    const footerOffset = totalBytes - 10;
    if (
      audio.toString('ascii', footerOffset, footerOffset + 3) !== '3DI' ||
      audio[footerOffset + 3] !== majorVersion ||
      audio[footerOffset + 4] !== revision ||
      audio[footerOffset + 5] !== flags ||
      !sizeBytes.every((value, index) => audio[footerOffset + 6 + index] === value)
    ) {
      throw new Mp3InspectionError('invalid_id3v2');
    }
  }

  return { audioStart: totalBytes, present: true };
}

function isId3v1At(audio: Buffer, offset: number): boolean {
  return audio.toString('ascii', offset, offset + 3) === 'TAG';
}

function parseFrameHeader(audio: Buffer, offset: number): FrameHeader {
  const byte0 = audio[offset];
  const byte1 = audio[offset + 1];
  const byte2 = audio[offset + 2];
  const byte3 = audio[offset + 3];

  if (byte0 !== 0xff || (byte1 & 0xe0) !== 0xe0) {
    throw new Mp3InspectionError('invalid_header');
  }

  const versionBits = (byte1 >> 3) & 0x03;
  const version: MpegVersion =
    versionBits === 0x03 ? '1' : versionBits === 0x02 ? '2' : '2.5';
  if (versionBits === 0x01) {
    throw new Mp3InspectionError('unsupported_mpeg_version');
  }

  const layerBits = (byte1 >> 1) & 0x03;
  if (layerBits !== 0x01) {
    throw new Mp3InspectionError('unsupported_layer');
  }

  const bitrateIndex = (byte2 >> 4) & 0x0f;
  const bitrateKbps =
    (version === '1' ? MPEG1_LAYER_III_BITRATES : MPEG2_LAYER_III_BITRATES)[
      bitrateIndex
    ];
  if (bitrateKbps === 0) {
    throw new Mp3InspectionError('invalid_bitrate');
  }

  const sampleRateIndex = (byte2 >> 2) & 0x03;
  if (sampleRateIndex === 0x03) {
    throw new Mp3InspectionError('invalid_sample_rate');
  }
  const sampleRateHz = SAMPLE_RATES[version][sampleRateIndex];
  const padding = (byte2 >> 1) & 0x01;

  // Emphasis value 2 is reserved by the MPEG audio header specification.
  if ((byte3 & 0x03) === 0x02) {
    throw new Mp3InspectionError('invalid_header');
  }

  const samplesPerFrame = version === '1' ? 1152 : 576;
  const coefficient = version === '1' ? 144 : 72;
  const frameLength = Math.floor(
    (coefficient * bitrateKbps * 1000) / sampleRateHz + padding,
  );
  if (!Number.isSafeInteger(frameLength) || frameLength < 4) {
    throw new Mp3InspectionError('invalid_header');
  }

  return {
    version,
    bitrateKbps,
    sampleRateHz,
    samplesPerFrame,
    frameLength,
  };
}
