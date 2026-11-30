import { join } from 'node:path';
import { searchCandidates, downloadThumbnail } from './sources.mjs';
import { createVision, digest, makeCard, nearDuplicate } from './vision.mjs';
import { readPhoto, validRights, save, writeAtomic } from './store.mjs';

export function workFor(ctx, id) {
  return ctx.state.work[id] ??= { picks: [...(ctx.manifest.senses[id] || [])], excluded: [], failures: 0, offset: 0 };
}

export function weekOf(date) {
  const start = new Date(date);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  return start.toISOString().slice(0, 10);
}

function candidatePhoto(candidate, sense) {
  return {
    source: candidate.source, sourceId: candidate.sourceId,
    sourcePage: candidate.sourceUrl, originalUrl: candidate.originalUrl,
    title: candidate.title, alt: sense.gloss, creator: candidate.author,
    attribution: candidate.attribution || candidate.author,
    license: candidate.license, licenseVersion: candidate.licenseVersion, licenseUrl: candidate.licenseUrl,
    cropInputUrl: candidate.thumbnailUrl,
  };
}

function collides(photo, pool) {
  return pool.some(other => (photo.sourceId && photo.sourceId === other.sourceId && photo.source === other.source) ||
    photo.originalUrl === other.originalUrl || photo.sourcePage === other.sourcePage ||
    (photo.id && (other.id === photo.id || nearDuplicate(photo.hashes, other.hashes || []))));
}

export function dependencies() {
  let vision;
  return { search: searchCandidates, download: downloadThumbnail, crop: makeCard, vision: () => vision ??= createVision() };
}

export async function fillGaps(ctx, senses, week, services) {
  for (const sense of senses) {
    if (!ctx.state.work[sense.id] && ctx.manifest.senses[sense.id]?.length >= 2) continue;
    const work = workFor(ctx, sense.id);
    if (work.picks.length >= 2 || work.failures >= 2 || work.lastWeek === week) continue;
    const vision = services.vision();
    const pool = [
      ...Object.values(ctx.manifest.senses).flat(),
      ...(ctx.state.excluded || []),
      ...Object.values(ctx.state.work).flatMap(record => [...record.picks, ...record.excluded]),
    ];
    const items = await services.search(sense.query, { limit: 12, offset: work.offset });
    for (const candidate of items.slice(0, 12)) {
      const photo = candidatePhoto(candidate, sense);
      if (!validRights(photo) || collides(photo, pool)) continue;
      let downloaded;
      try { downloaded = await services.download(candidate); }
      catch (error) {
        if (error.retryable === false && (error.code === 'invalid-image' || [404, 410].includes(error.status))) continue;
        throw error;
      }
      const card = await services.crop(downloaded);
      if (!card) continue;
      photo.id = digest(card.data);
      photo.hashes = card.hashes;
      if (collides(photo, pool)) continue;
      pool.push(photo);
      if (!await vision.recognizes(card.data, sense)) continue;
      if (work.picks.length && !await vision.distinct(await readPhoto(ctx, work.picks[0]), card.data)) continue;
      photo.src = 'assets/' + photo.id + '.webp';
      photo.crop = { ...card.crop, inputSha256: digest(downloaded) };
      await writeAtomic(join(ctx.workDir, 'blobs', photo.id + '.webp'), card.data);
      work.picks.push(photo);
      await save(ctx);
      if (work.picks.length === 2) break;
    }
    work.offset += 12;
    work.lastWeek = week;
    work.failures = work.picks.length < 2 ? work.failures + 1 : 0;
    await save(ctx);
  }
}

export function reportFeedback(ctx, id, imageId) {
  if (!ctx.config.senses.some(s => s.id === id)) throw new Error('unknown-sense');
  const work = workFor(ctx, id);
  if (imageId && !work.picks.some(p => p.id === imageId)) throw new Error('unknown-active-image');
  const affected = work.picks.filter(p => !imageId || p.id === imageId);
  work.excluded.push(...affected);
  (ctx.state.excluded ??= []).push(...affected);
  work.picks = work.picks.filter(p => !affected.includes(p));
  work.failures = 0;
  delete work.lastWeek;
}
