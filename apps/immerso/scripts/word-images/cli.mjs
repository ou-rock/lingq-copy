import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dependencies, fillGaps, reportFeedback, weekOf, workFor } from './selection.mjs';
import { applyReview, createReview } from './review.mjs';
import { loadContext, publish, readJson, save, withLock } from './store.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const workDir = process.env.WORD_IMAGES_STATE_DIR || join(root, 'var', 'word-images');
const help = `node apps/immerso/scripts/word-images/cli.mjs <command>
  pilot                      Fill the first 20 senses and prepare 40-card review
  weekly                     Fill open senses and prepare a random 10-card review
  status                     Show published coverage, review status and ambiguity rate
  review <decisions.json>    Apply completed blind answers and rights checks
  resume <batchId>           Reopen selection after the specified batch was paused
  feedback <senseId> [id]    Flag an ambiguous sense or one image for replacement
  retry <senseId>            Reopen a deferred sense while retaining approved candidates
Review files: var/word-images/reviews/<batchId>/{blind.html,credits.html,decisions.json}
Fill plausible with every matching choice (possibly []), uncertain and licenseVerified with booleans.
The same UTC week is processed once. Network or vision errors can be retried.
Environment: WORD_IMAGES_VISION_URL (chat/completions), WORD_IMAGES_VISION_MODEL,
WORD_IMAGES_VISION_API_KEY, optional WORD_IMAGES_STATE_DIR and WORD_IMAGES_PYTHON.`;

export function status(ctx, outcome) {
  const { state, config, manifest } = ctx;
  const scope = state.enabled ? config.senses : config.senses.slice(0, config.pilotSize);
  function covered(sense) {
    const live = manifest.senses[sense.id] || [];
    const work = state.work[sense.id];
    return live.filter(p => !work || work.picks.some(kept => kept.id === p.id)).length >= 2;
  }
  const complete = scope.filter(covered).length;
  const last = state.history.filter(h => h.sampleSize).at(-1);
  return { status: outcome || state.pending?.status || (state.enabled ? 'weekly-enabled' : 'pilot-required'),
    weeklyEnabled: state.enabled, twoImageSenses: complete, totalSenses: scope.length, coverage: complete / scope.length,
    latestReview: last || null, ambiguityRate: last?.ambiguityRate ?? null,
    deferred: Object.entries(state.work).filter(([,s]) => s.failures >= 2).map(([id]) => id),
    pendingBatch: state.pending ? { id: state.pending.id, kind: state.pending.kind, status: state.pending.status,
      directory: join(ctx.workDir, 'reviews', state.pending.id) } : null };
}

async function finishWithdrawal(ctx) {
  const { senseId, ids } = ctx.state.withdrawal;
  const manifest = structuredClone(ctx.manifest);
  if (manifest.senses[senseId]) {
    manifest.senses[senseId] = manifest.senses[senseId].filter(photo => !ids.includes(photo.id));
    if (!manifest.senses[senseId].length) delete manifest.senses[senseId];
  }
  await publish(ctx, manifest);
  delete ctx.state.withdrawal;
  await save(ctx);
}

export async function execute(ctx, args, { services = dependencies(), date = new Date() } = {}) {
  const [cmd = 'status', arg, image] = args;
  if (cmd === 'status') return status(ctx);
  if (ctx.state.pending?.status === 'committing') await applyReview(ctx, ctx.state.pending.sheet);
  if (ctx.state.withdrawal) await finishWithdrawal(ctx);
  const pending = ctx.state.pending;
  if (cmd === 'review') return status(ctx, await applyReview(ctx, await readJson(arg)));
  if (cmd === 'resume') {
    if (!pending || pending.status !== 'paused' || pending.id !== arg) throw new Error('expected-paused-batch-id');
    ctx.state.pending = null;
    // Allow an immediate repaired batch, including after a same-week pilot.
    delete ctx.state.lastApprovedWeek;
    await save(ctx);
    return status(ctx, 'resumed');
  }
  if (cmd === 'feedback' || cmd === 'retry') {
    if (!ctx.config.senses.some(s => s.id === arg)) throw new Error('unknown-sense');
    if (pending?.status === 'paused' && cmd === 'retry') throw new Error('resume-paused-batch-first');
    if (cmd === 'feedback') {
      reportFeedback(ctx, arg, image);
      ctx.state.withdrawal = { senseId: arg, ids: (ctx.manifest.senses[arg] || []).filter(p => !image || p.id === image).map(p => p.id) };
    }
    else {
      const work = workFor(ctx, arg);
      if (work.failures < 2) throw new Error('sense-is-not-deferred');
      work.failures = 0;
      delete work.lastWeek;
    }
    // Feedback supersedes an outstanding sample. A submitted old sheet cannot publish it.
    if (pending && pending.status !== 'paused') {
      ctx.state.history.push({ id: pending.id, kind: pending.kind, week: pending.week, status: 'superseded' });
      ctx.state.pending = null;
    }
    delete ctx.state.lastApprovedWeek;
    await save(ctx);
    if (ctx.state.withdrawal) await finishWithdrawal(ctx);
    return status(ctx, cmd === 'retry' ? 'reopened' : 'feedback-recorded');
  }
  if (!['pilot', 'weekly'].includes(cmd)) throw new Error('unknown-command');
  if (pending) return status(ctx);
  if (cmd === 'weekly' && !ctx.state.enabled) return status(ctx, 'pilot-required');
  if (cmd === 'pilot' && ctx.state.enabled) return status(ctx, 'pilot-already-approved');
  const week = weekOf(date);
  if (ctx.state.lastApprovedWeek === week) return status(ctx, 'already-reviewed-this-week');
  const senses = cmd === 'pilot' ? ctx.config.senses.slice(0, ctx.config.pilotSize) : ctx.config.senses;
  await fillGaps(ctx, senses, week, services);
  return status(ctx, await createReview(ctx, cmd, senses, week));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.some(arg => ['--help', '-h', 'help'].includes(arg))) console.log(help);
  else {
    try {
      const run = async () => {
        const ctx = await loadContext(join(app, 'content', 'word-image-pilot.json'), join(app, 'static', 'word-images'), workDir);
        ctx.servedDir = join(app, 'public', 'word-images');
        return execute(ctx, args);
      };
      const result = args.length && args[0] !== 'status' ? await withLock(workDir, run) : await run();
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(JSON.stringify({ status: 'error', message: error.message }));
      process.exitCode = 1;
    }
  }
}
