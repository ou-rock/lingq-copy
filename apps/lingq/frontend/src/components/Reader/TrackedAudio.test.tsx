// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrackedAudio from './TrackedAudio';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setPaused(audio: HTMLAudioElement, paused: boolean) {
  Object.defineProperty(audio, 'paused', { configurable: true, value: paused });
}

async function renderAudio() {
  await act(async () => root.render(
    <TrackedAudio src="/audio.mp3" language="japanese" />,
  ));
  return host.querySelector('audio')!;
}

function payloads(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

describe('TrackedAudio', () => {
  it('reports every 15 seconds and settles the remainder on pause', async () => {
    const fetchMock = vi.fn(async () => Response.json({ listenSeconds: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    const audio = await renderAudio();

    setPaused(audio, false);
    await act(async () => audio.dispatchEvent(new Event('play')));
    await act(async () => vi.advanceTimersByTime(15000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(payloads(fetchMock)[0]).toMatchObject({ language: 'japanese', deltaSec: 15 });
    expect(payloads(fetchMock)[0].eventId).toEqual(expect.any(String));

    setPaused(audio, true);
    await act(async () => {
      vi.advanceTimersByTime(5000);
      audio.dispatchEvent(new Event('pause'));
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(payloads(fetchMock)[1]).toMatchObject({ language: 'japanese', deltaSec: 5 });
  });

  it('settles before a seek and does not count the paused seek interval', async () => {
    const fetchMock = vi.fn(async () => Response.json({ listenSeconds: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    const audio = await renderAudio();

    setPaused(audio, false);
    await act(async () => audio.dispatchEvent(new Event('play')));
    await act(async () => vi.advanceTimersByTime(10000));
    setPaused(audio, true);
    await act(async () => audio.dispatchEvent(new Event('seeking')));
    expect(payloads(fetchMock)[0]).toMatchObject({ deltaSec: 10 });

    await act(async () => vi.advanceTimersByTime(5000));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setPaused(audio, false);
    await act(async () => audio.dispatchEvent(new Event('seeked')));
    await act(async () => {
      vi.advanceTimersByTime(5000);
      audio.dispatchEvent(new Event('pause'));
    });
    expect(payloads(fetchMock)[1]).toMatchObject({ deltaSec: 5 });
  });

  it('does not count time spent buffering', async () => {
    const fetchMock = vi.fn(async () => Response.json({ listenSeconds: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    const audio = await renderAudio();

    setPaused(audio, false);
    await act(async () => audio.dispatchEvent(new Event('play')));
    await act(async () => vi.advanceTimersByTime(10000));
    await act(async () => audio.dispatchEvent(new Event('waiting')));
    expect(payloads(fetchMock)[0]).toMatchObject({ deltaSec: 10 });

    await act(async () => vi.advanceTimersByTime(5000));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => audio.dispatchEvent(new Event('playing')));
    await act(async () => {
      vi.advanceTimersByTime(5000);
      audio.dispatchEvent(new Event('pause'));
    });
    expect(payloads(fetchMock)[1]).toMatchObject({ deltaSec: 5 });
  });
});
