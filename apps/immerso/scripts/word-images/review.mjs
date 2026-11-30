import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { publish, readPhoto, save, validRights, writeAtomic, writeJson } from './store.mjs';
import { optionsFor, shuffle } from './vision.mjs';
import { workFor } from './selection.mjs';

const escape = text => String(text).replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[ch]);

function reviewPool(ctx, senses) {
  const proposed = {};
  const fresh = [], existing = [];
  for (const sense of senses) {
    const published = ctx.manifest.senses[sense.id] || [];
    const picks = ctx.state.work[sense.id]?.picks ?? published;
    if (picks.length === 2 && picks.some(p => !published.some(other => other.id === p.id))) proposed[sense.id] = picks;
    for (const photo of picks) {
      const live = published.some(other => photo.id === other.id);
      if (!live && !proposed[sense.id]) continue;
      (live ? existing : fresh).push({ senseId: sense.id, photo });
    }
  }
  return { proposed, fresh, existing };
}

export async function createReview(ctx, kind, senses, week) {
  const { proposed, fresh, existing } = reviewPool(ctx, senses);
  let sample;
  if (kind === 'pilot') {
    if (senses.length !== 20 || fresh.length + existing.length !== 40) return 'pilot-incomplete';
    sample = shuffle([...fresh, ...existing]);
  } else {
    sample = shuffle(fresh).slice(0, 10);
    sample.push(...shuffle(existing).slice(0, 10 - sample.length));
    if (sample.length !== 10) return 'insufficient-sample';
    sample = shuffle(sample);
  }
  const id = randomUUID();
  const dir = join(ctx.workDir, 'reviews', id);
  const rows = [], blind = [], credits = [], decisions = [];
  for (const { senseId, photo } of sample) {
    if (!validRights(photo)) throw new Error('missing-rights: ' + photo.id);
    const token = randomUUID();
    const sense = senses.find(item => item.id === senseId);
    const choices = optionsFor(sense);
    await writeAtomic(join(dir, 'cards', token + '.webp'), await readPhoto(ctx, photo));
    rows.push({ token, senseId, photo, choices, answer: sense.gloss });
    decisions.push({ token, plausible: null, uncertain: null, licenseVerified: null });
    blind.push('<article><h2>' + token + '</h2><img width="320" height="240" src="cards/' + token +
      '.webp" alt=""><p>' + choices.map(escape).join('　／　') + '</p></article>');
    credits.push('<article><h2>' + token + '</h2><p>' + escape(photo.title) + ' · ' + escape(photo.attribution || photo.creator) +
      '</p><a href="' + escape(photo.sourcePage) + '">原始作品页</a> · <a href="' + escape(photo.licenseUrl) + '">' +
      escape(photo.license + ' ' + (photo.licenseVersion || '')) + '</a><p>裁切像素 ' + escape(JSON.stringify(photo.crop)) + '</p></article>');
  }
  const html = (title, entries) => '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' + title +
    '</title><style>body{font:16px system-ui;margin:2rem}h2{font:14px monospace}article{break-inside:avoid;padding:1rem 0;border-top:1px solid #aaa}</style><h1>' +
    title + '</h1>' + entries.join('\n') + '</html>';
  await writeAtomic(join(dir, 'blind.html'), html('盲评 · 在 decisions.json 填写所有合理选项。看不清或另有同样合理的解释时勾记 uncertain 为 true。', blind));
  await writeAtomic(join(dir, 'credits.html'), html('完成盲评后，对照原始作品页核查许可与署名', credits));
  await writeJson(join(dir, 'decisions.json'), { batchId: id, rows: decisions });
  ctx.state.pending = { id, kind, week, status: 'awaiting-review', proposed, rows };
  await save(ctx);
  return 'awaiting-review';
}

function verifyDecisions(batch, sheet) {
  if (sheet?.batchId !== batch.id || !Array.isArray(sheet.rows) || sheet.rows.length !== batch.rows.length ||
      new Set(sheet.rows.map(row => row?.token)).size !== sheet.rows.length) throw new Error('invalid-review-sheet');
  return batch.rows.map(row => {
    const decision = sheet.rows.find(d => d?.token === row.token);
    if (!decision || typeof decision.uncertain !== 'boolean' || typeof decision.licenseVerified !== 'boolean' ||
      !Array.isArray(decision.plausible) || !decision.plausible.every(option => row.choices.includes(option)) ||
      new Set(decision.plausible).size !== decision.plausible.length) throw new Error('incomplete-review: ' + row.token);
    const clear = !decision.uncertain && decision.plausible.length === 1 && decision.plausible[0] === row.answer;
    return { ...row, clear, rights: validRights(row.photo) && decision.licenseVerified };
  });
}

function exclude(ctx, verdict) {
  const work = workFor(ctx, verdict.senseId);
  if (!work.excluded.some(p => p.id === verdict.photo.id)) work.excluded.push(verdict.photo);
  const excluded = ctx.state.excluded ??= [];
  if (!excluded.some(p => p.id === verdict.photo.id)) excluded.push(verdict.photo);
  work.picks = work.picks.filter(p => p.id !== verdict.photo.id);
  work.failures = 0;
  delete work.lastWeek;
}

export async function applyReview(ctx, sheet) {
  const batch = ctx.state.pending;
  if (!batch || batch.id !== sheet?.batchId) {
    const done = ctx.state.history.find(item => item.id === sheet?.batchId);
    if (done) return done.status;
    throw new Error('unknown-review-batch');
  }
  if (batch.status === 'paused') return 'paused';
  const verdicts = verifyDecisions(batch, sheet);
  const ambiguous = verdicts.filter(v => !v.clear).length;
  const rightsComplete = verdicts.every(v => v.rights);
  const passed = rightsComplete && (batch.kind === 'pilot' ? verdicts.length === 40 && ambiguous <= 2 : verdicts.length === 10 && ambiguous < 2);
  // Journal the completed human decisions before replacing any public files.
  // Recovery replays this sheet if the process stops between the two JSON writes.
  if (batch.status !== 'committing') {
    batch.status = 'committing';
    batch.sheet = sheet;
    batch.withdrawLive = verdicts.some(v => (!v.clear || !v.rights) &&
      ctx.manifest.senses[v.senseId]?.some(p => p.id === v.photo.id));
    await save(ctx);
  }
  const failed = verdicts.filter(v => !v.clear || !v.rights);
  const badIds = new Set(failed.map(v => v.photo.id));
  const next = structuredClone(ctx.manifest);
  if (passed) {
    for (const [id, photos] of Object.entries(batch.proposed)) {
      if (photos.some(p => badIds.has(p.id))) continue;
      if (photos.length !== 2 || !photos.every(validRights)) throw new Error('invalid-proposed-pair');
      next.senses[id] = photos;
    }
  }
  for (const row of failed) {
    const live = next.senses[row.senseId];
    if (!live?.some(p => p.id === row.photo.id)) continue;
    next.senses[row.senseId] = live.filter(p => p.id !== row.photo.id);
    if (next.senses[row.senseId].length === 0) delete next.senses[row.senseId];
  }
  if (passed || batch.withdrawLive) await publish(ctx, next);
  if (passed) {
    ctx.state.enabled = true;
    ctx.state.lastApprovedWeek = batch.week;
    for (const [id, photos] of Object.entries(batch.proposed)) {
      if (photos.every(p => !badIds.has(p.id))) delete ctx.state.work[id];
    }
  }
  for (const row of failed) exclude(ctx, row);
  const status = passed ? 'approved' : 'paused';
  ctx.state.history.push({ id: batch.id, week: batch.week, kind: batch.kind, status,
    sampleSize: verdicts.length, ambiguous, rightsComplete, ambiguityRate: ambiguous / verdicts.length });
  await writeJson(join(ctx.workDir, 'reviews', batch.id, 'submitted.json'), sheet);
  if (passed) ctx.state.pending = null;
  else { batch.status = status; delete batch.sheet; }
  await save(ctx);
  return status;
}
