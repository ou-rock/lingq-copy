import type {
  ProviderArtifact,
  ProviderAvailability,
  ProviderRequest,
  TargetLanguage,
  TtsProvider,
} from '../tts-types';

/**
 * Injectable server-provider boundary used by the provider chain and tests.
 * Implementations own their transport dependencies and must translate every
 * failure into the bounded TTS error model before rejecting.
 */
export interface TtsProviderAdapter {
  readonly id: TtsProvider;

  isAvailable(language: TargetLanguage): ProviderAvailability;

  synthesize(
    request: ProviderRequest,
    signal: AbortSignal,
  ): Promise<ProviderArtifact>;
}

/** Read-only registry shape for dependency-injected provider chains. */
export type TtsProviderRegistry = Readonly<
  Partial<Record<TtsProvider, TtsProviderAdapter>>
>;
