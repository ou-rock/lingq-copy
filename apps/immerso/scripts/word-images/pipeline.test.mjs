import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContext, readJson, writeJson } from './store.mjs';
import { execute } from './cli.mjs';
import { fillGaps } from './selection.mjs';
import { createReview } from './review.mjs';
import { createVision, digest, makeCard, nearDuplicate } from './vision.mjs';

const configFile = new URL('../../content/word-image-pilot.json', import.meta.url);
const initialDate = '2026-11-23T00:00:00Z';

async function fixture(t) {
  const base = fileURLToPath(new URL('../../../../var', import.meta.url));
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, 'word-image-test-'));
  t.after(() => { assert.equal(dirname(dir), base); return rm(dir, { force: true, recursive: true }); });
  const ctx = await loadContext(configFile, join(dir, 'public'), join(dir, 'work'));
  ctx.servedDir = join(dir, 'gateway');
  const calls = [];
  const services = {
    async search(query, { limit, offset }) {
      calls.push([query, offset]);
      assert.equal(limit, 12);
      return Array.from({ length: 12 }, (_, i) => {
        const sourceId = digest(query + (i + offset));
        const page = 'https://example.test/' + sourceId;
        return { sourceId, source: 'wikimedia', originalUrl: page + '.jpg', sourceUrl: page, title: 'identifier ' + query,
          thumbnailUrl: page + '.png', author: 'Fixture Creator', license: 'CC BY', licenseVersion: '4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
      });
    },
    async download(candidate) { return Buffer.from(candidate.sourceId); },
    async crop(data) { return { data, hashes: [digest(data).slice(0, 16)], crop: { left: 10, top: 0 } }; },
    vision: () => ({ recognizes: async () => true, distinct: async () => true }),
  };
  const run = (args, date = initialDate) => execute(ctx, args, { services, date });
  const restore = async () => Object.assign(ctx, await loadContext(configFile, ctx.publicDir, ctx.workDir));
  return { ctx, services, calls, run, restore };
}

async function decisions(ctx, { ambiguous = 0, rights = true } = {}) {
  const pending = ctx.state.pending;
  const path = join(ctx.workDir, 'reviews', pending.id, 'decisions.json');
  const sheet = await readJson(path);
  assert.equal(sheet.rows.length, pending.kind === 'weekly' ? 10 : 40);
  for (const [i, row] of sheet.rows.entries()) {
    const item = pending.rows.find(item => item.token === row.token);
    Object.assign(row, { plausible: [item.answer], uncertain: i < ambiguous, licenseVerified: i > 0 || rights });
  }
  await writeJson(path, sheet);
  return path;
}

test('real card codec produces a 320 x 240 WebP with documented input coordinates and rejects malformed input', async () => {
  const bytes = await readFile(new URL('../../static/icons/icon-512.png', import.meta.url));
  const card = await makeCard(bytes);
  assert.equal(card.data.toString('ascii', 8, 12), 'WEBP');
  assert.deepEqual([card.crop.left, card.crop.top, card.crop.width, card.crop.height], [0, 64, 512, 384]);
  assert.deepEqual([card.crop.outputWidth, card.crop.outputHeight], [320, 240]);
  assert.equal(await makeCard(Buffer.from('invalid image')), null);
  assert(nearDuplicate(['0000000000000000'], ['000000000000000f']));
  assert(!nearDuplicate(['0000000000000000'], ['ffffffffffffffff']));
});

test('blind vision sends only pixels and shuffled options, rejects ambiguity, wrong answer, nonphoto and uncertain specimens', async () => {
  const sense = { gloss: '苹果', distractors: ['梨','橙子','桃子'], query: 'secret search', id: 'hidden-file' };
  const card = Buffer.from('card');
  let answer, fenced = false;
  const vision = createVision({ WORD_IMAGES_VISION_URL: 'https://example.test/chat/completions', WORD_IMAGES_VISION_API_KEY: 'fixture',
    WORD_IMAGES_VISION_MODEL: 'fixture-vision' }, async (_url, init) => {
    const json = JSON.parse(init.body);
    assert(!init.body.includes(sense.query) && !init.body.includes(sense.id));
    assert.equal(json.messages.length, 1);
    const content = json.messages[0].content;
    for (const item of content.slice(1)) assert.equal(item.image_url.url, 'data:image/webp;base64,' + card.toString('base64'));
    if (content.length === 2) for (const word of [sense.gloss, ...sense.distractors]) assert(content[0].text.includes(word));
    const text = JSON.stringify(answer);
    return Response.json({ choices: [{ message: { content: fenced ? '```json\n' + text + '\n```' : text } }] });
  });
  for (const [plausible, uncertain, photo, accepted] of [
    [['苹果'], false, true, true], [['苹果','梨'], false, true, false], [['梨'], false, true, false],
    [['苹果'], true, true, false], [['苹果'], false, false, false],
  ]) {
    answer = { plausible, uncertain, photo };
    assert.equal(await vision.recognizes(card, sense), accepted);
  }
  answer = { plausible: ['苹果'], uncertain: false, photo: true };
  fenced = true;
  assert.equal(await vision.recognizes(card, sense), true);
  fenced = false;
  answer = { specimens: 'uncertain' };
  assert.equal(await vision.distinct(card, card), false);
  answer = {};
  await assert.rejects(vision.recognizes(card, sense), /invalid-vision-verdict/);
});

test('CLI lifecycle enforces 38 of 40, withdraws reported images, blocks weekly batches with two ambiguous results and resumes safely', async t => {
  const { ctx, calls, run, restore } = await fixture(t);
  assert.equal((await run(['weekly'])).status, 'pilot-required');
  assert.equal((await run(['pilot'])).status, 'awaiting-review');
  const first = ctx.state.pending.id;
  assert.equal(calls.length, 20);
  await restore();
  assert.equal((await run(['pilot'])).pendingBatch.id, first);
  assert.equal(calls.length, 20);
  await assert.rejects(access(join(ctx.publicDir, 'manifest.json')));
  const dir = join(ctx.workDir, 'reviews', first);
  const blind = await readFile(join(dir, 'blind.html'), 'utf8');
  assert(!blind.includes('Fixture Creator') && !blind.includes(ctx.state.pending.rows[0].photo.id));
  await assert.rejects(run(['review', join(dir, 'decisions.json')]), /incomplete-review/);
  const firstSheet = await decisions(ctx, { ambiguous: 2 });
  const result = await run(['review', firstSheet]);
  assert.equal(result.status, 'approved');
  assert.equal((await run(['review', firstSheet])).status, 'approved');
  assert.equal(result.weeklyEnabled, true);
  assert.equal(result.ambiguityRate, 0.05);
  assert(result.twoImageSenses >= 18 && result.twoImageSenses <= 19);
  const [senseId, [bad, keep]] = Object.entries(ctx.manifest.senses)[0];
  await run(['feedback', senseId, bad.id]);
  for (const dir of [ctx.publicDir, ctx.servedDir]) {
    assert.deepEqual((await readJson(join(dir, 'manifest.json'))).senses[senseId].map(p => p.id), [keep.id]);
    assert.equal(digest(await readFile(join(dir, keep.src))), keep.id);
  }
  const weeklyDate = '2026-11-30T12:00:00Z';
  const before = await readFile(join(ctx.publicDir, 'manifest.json'));
  assert.equal((await run(['weekly'], weeklyDate)).status, 'awaiting-review');
  const pausedId = ctx.state.pending.id;
  assert.equal((await run(['review', await decisions(ctx, { ambiguous: 2 })], weeklyDate)).status, 'paused');
  assert.deepEqual(await readFile(join(ctx.publicDir, 'manifest.json')), before);
  assert.equal((await run(['weekly'], weeklyDate)).status, 'paused');
  await restore();
  await run(['resume', pausedId]);
  await run(['weekly'], weeklyDate);
  assert.equal((await run(['review', await decisions(ctx)], weeklyDate)).status, 'approved');
  assert.equal((await run(['weekly'], weeklyDate)).status, 'already-reviewed-this-week');
  assert(!JSON.stringify(ctx.manifest).includes(bad.id));
});

for (const [name, decision] of [['only 37 clear', { ambiguous: 3 }], ['one unverified license', { rights: false }]]) {
  test('pilot stays paused with ' + name, async t => {
    const { ctx, run } = await fixture(t);
    await run(['pilot']);
    assert.equal((await run(['review', await decisions(ctx, decision)])).status, 'paused');
    assert.equal(ctx.state.enabled, false);
    await assert.rejects(access(join(ctx.publicDir, 'manifest.json')));
  });
}

test('outages consume no round; two completed unsuccessful weeks defer a sense until feedback or retry', async t => {
  const { ctx, services, run } = await fixture(t);
  const first = ctx.config.senses[0];
  services.search = async () => { throw new Error('offline'); };
  await assert.rejects(run(['pilot']), /offline/);
  assert.equal(ctx.state.work[first.id].failures, 0);
  services.search = async () => [];
  await run(['pilot']);
  await run(['pilot']);
  assert.equal(ctx.state.work[first.id].failures, 1);
  assert.equal((await run(['pilot'], '2026-12-01')).deferred.length, 20);
  const offset = ctx.state.work[first.id].offset;
  await run(['pilot'], '2026-12-09');
  assert.equal(ctx.state.work[first.id].offset, offset);
  await run(['retry', first.id]);
  assert.equal(ctx.state.work[first.id].failures, 0);
});

test('selection skips visual duplicates and rejects a second view of the same physical specimen', async t => {
  const { ctx, services } = await fixture(t);
  const sense = ctx.config.senses[0];
  const files = await services.search(sense.query, { limit: 12, offset: 0 });
  services.search = async () => files.slice(0, 4);
  const hashes = ['0000000000000000', '0000000000000001', 'ffffffffffffffff', 'ffffffff00000000'];
  services.crop = data => ({ data, hashes: [hashes[files.findIndex(file => file.sourceId === data.toString())]], crop: {} });
  let compared = 0, judged = 0;
  services.vision = () => ({ recognizes: async () => { judged++; return true; }, distinct: async () => ++compared === 2 });
  await fillGaps(ctx, [sense], initialDate, services);
  assert.deepEqual(ctx.state.work[sense.id].picks.map(p => p.sourceId), [files[0].sourceId, files[3].sourceId]);
  assert.equal(judged, 3);
  assert.equal(compared, 2);
});

test('a paused weekly audit withdraws only the two known-bad live cards from both manifests', async t => {
  const { ctx, services, run } = await fixture(t);
  const senses = ctx.config.senses.slice(0, 5);
  await fillGaps(ctx, senses, initialDate, services);
  for (const sense of senses) ctx.manifest.senses[sense.id] = ctx.state.work[sense.id].picks;
  ctx.state.work = {};
  ctx.state.enabled = true;
  await createReview(ctx, 'weekly', senses, initialDate);
  const bad = new Set(ctx.state.pending.rows.slice(0, 2).map(r => r.photo.id));
  assert.equal((await run(['review', await decisions(ctx, { ambiguous: 2 })])).status, 'paused');
  for (const dir of [ctx.publicDir, ctx.servedDir]) {
    const live = Object.values((await readJson(join(dir, 'manifest.json'))).senses).flat();
    assert.equal(live.length, 8);
    assert(live.every(p => !bad.has(p.id)));
  }
});
