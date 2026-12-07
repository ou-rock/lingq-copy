import { useEffect, useState } from 'react';
import catalog from '../../../../../immerso/content/word-image-pilot.json';
import type { Screen } from '../types';
import { publicAsset } from '../api/api';

export interface WordImage {
  id: string;
  src: string;
  alt: string;
  title?: string;
  attribution?: string;
  creator: string;
  source: string;
  sourcePage: string;
  license: string;
  licenseVersion?: string;
  licenseUrl: string;
}

type ImagesBySense = Record<string, WordImage[]>;
const terms = new Map<string, string>();
for (const sense of catalog.senses) {
  for (const [lang, words] of Object.entries(sense.terms)) {
    for (const word of words) terms.set(`${lang}:${word.normalize('NFC')}`, sense.id);
  }
}

export function senseOf(lang: string, text?: string) {
  return text ? terms.get(`${lang}:${text.trim().normalize('NFC')}`) : undefined;
}

const glosses = new Map<string, string>();
for (const sense of catalog.senses) {
  if (sense.gloss) glosses.set(sense.id, sense.gloss);
}

/** 既有词义目录里的母语 gloss（无对应 sense 时返回 undefined，不编造译文）。 */
export function glossOf(id: string | undefined) {
  return id ? glosses.get(id) : undefined;
}

// 旧题库的四选一只存 scene。只从本课的单词教学页解析选项，句子题保留原场景。
export function choiceSenses(lang: string, screens: Screen[], choice: Screen) {
  const target = senseOf(lang, choice.prompt?.text);
  if (!target || typeof choice.answer !== 'number') return [];
  const options = (choice.options || []).map(option => {
    if (option.text) return senseOf(lang, option.text);
    const matches = new Set(screens
      .filter(s => s.type === 'intro' && s.scene === option.scene)
      .map(s => senseOf(lang, s.text))
      .filter(Boolean));
    return matches.size === 1 ? matches.values().next().value : undefined;
  });
  return options[choice.answer] === target && new Set(options).size === options.length ? options : [];
}

function isWordImage(value: unknown): value is WordImage {
  if (!value || typeof value !== 'object') return false;
  const image = value as WordImage;
  return typeof image.id === 'string' && typeof image.src === 'string'
    && /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.webp$/.test(image.src)
    && [image.creator, image.source, image.license].every(s => typeof s === 'string' && s.trim())
    && [image.sourcePage, image.licenseUrl].every(s => typeof s === 'string' && /^https?:\/\//i.test(s));
}

export function useWordImages() {
  const [manifest, setManifest] = useState<ImagesBySense>({});
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  // course.html 在网关将 /course 规范化为 /course/。同一相对路径也适用于独立部署与 Vite。
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      const url = 'word-images/manifest.json';
      const opts = { signal: controller.signal, cache: 'no-cache' as const };
      // Image moderation is published independently. Use the approved live
      // manifest online, and the verified package when it has never been visited.
      let res = await fetch(url, opts).catch(() => undefined);
      if (!res?.ok && !controller.signal.aborted) {
        const archived = publicAsset(url, '/' + url);
        if (archived !== url) res = await fetch(archived, { signal: controller.signal });
      }
      if (!res?.ok) return;
      const data = await res.json();
      if (!controller.signal.aborted && data?.version === 1 && data.senses && typeof data.senses === 'object') {
        setManifest(data.senses);
      }
    })().catch(() => { /* 清单缺失或离线时使用原课程 emoji。 */ });
    return () => controller.abort();
  }, []);

  const imageFor = (id: string | undefined, review = false) => {
    const rows = id ? manifest[id] : undefined;
    if (!Array.isArray(rows)) return undefined;
    const image = (review ? rows[1] : undefined) || rows[0];
    return isWordImage(image) && !failed.has(image.src) ? image : undefined;
  };
  const imageFailed = (src: string) => setFailed(prev => new Set(prev).add(src));
  return { imageFor, imageFailed };
}
