import { useCallback, useEffect, useRef } from 'react';
import { recordListeningTime } from '../../api/client';
import { clientDegraded } from '../../utils/client-log';

interface TrackedAudioProps {
  src: string;
  language: string;
}

const REPORT_INTERVAL_MS = 15_000;
const MAX_EVENT_SECONDS = 300;

function createEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function TrackedAudio({ src, language }: TrackedAudioProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const languageRef = useRef(language);
  const lastTickRef = useRef<number | null>(null);
  const pendingMsRef = useRef(0);
  const seekingRef = useRef(false);
  languageRef.current = language;

  const settle = useCallback(() => {
    const now = Date.now();
    if (lastTickRef.current === null || seekingRef.current) return;
    pendingMsRef.current += Math.max(0, now - lastTickRef.current);
    lastTickRef.current = now;
  }, []);

  const flush = useCallback((keepalive = false) => {
    while (pendingMsRef.current >= 1000) {
      const deltaSec = Math.min(MAX_EVENT_SECONDS, Math.floor(pendingMsRef.current / 1000));
      pendingMsRef.current -= deltaSec * 1000;
      void recordListeningTime({
        eventId: createEventId(),
        language: languageRef.current,
        deltaSec,
      }, keepalive).catch(error => {
        clientDegraded('reader', 'record_listening_time', 'report_failed', error);
      });
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (lastTickRef.current === null) return;
      settle();
      flush();
    }, REPORT_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      settle();
      flush(true);
    };
  }, [flush, settle]);

  const handlePlay = () => {
    seekingRef.current = false;
    lastTickRef.current = Date.now();
  };

  const handlePause = () => {
    settle();
    flush();
    lastTickRef.current = null;
  };

  const handleEnded = () => {
    settle();
    flush();
    lastTickRef.current = null;
  };

  const handleSeeking = () => {
    settle();
    flush();
    lastTickRef.current = null;
    seekingRef.current = true;
  };

  const handleSeeked = () => {
    seekingRef.current = false;
    if (!audioRef.current?.paused) lastTickRef.current = Date.now();
  };

  return (
    <audio
      ref={audioRef}
      controls
      src={src}
      style={{ height: '32px' }}
      onPlay={handlePlay}
      onPlaying={handlePlay}
      onWaiting={handlePause}
      onPause={handlePause}
      onEnded={handleEnded}
      onSeeking={handleSeeking}
      onSeeked={handleSeeked}
    />
  );
}
