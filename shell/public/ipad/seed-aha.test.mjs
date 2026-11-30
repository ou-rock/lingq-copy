import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AHA_CONFIRM_DELAY_MS,
  AHA_SILENT_COOLDOWN_MS,
  ANALYTICS_EVENTS,
  CARRYING_STATES,
  MIN_PAGE_DWELL_MS,
  TOASTS_PER_PAGE,
  ahaToastText,
  companionOrdinal,
  consolidatingBubbleText,
  createAhaQueue,
  decideAhaChannel,
  emitAnalytics,
  evaluateAha,
  formatCarriedDate,
  normalizeAhaEvent,
  reunionBadgeText,
  shouldMarkSeed,
  shouldShowAwaitingBanner,
  awaitingBannerText,
  UPGRADE_BADGE_TEXT,
} from './seed-aha.js';

// ─── SEED-REQ-17 秒懂判定五条 ────────────────────────────────────────────────

test('evaluateAha: all five conditions satisfied → ok', () => {
  const verdict = evaluateAha({
    seedState: 'awaiting',
    ripe: true,
    sentenceTranslated: false,
    lookedUp: false,
    cardExpanded: false,
    pageDwellMs: MIN_PAGE_DWELL_MS,
    alreadyCaptured: false,
  });
  assert.equal(verdict.ok, true);
});

test('evaluateAha: rejects non-ripe, ineligible state, translated sentence, lookup and short dwell', () => {
  const base = {
    seedState: 'awaiting',
    ripe: true,
    sentenceTranslated: false,
    lookedUp: false,
    cardExpanded: false,
    pageDwellMs: MIN_PAGE_DWELL_MS,
    alreadyCaptured: false,
  };
  assert.equal(evaluateAha({ ...base, ripe: false }).reason, 'not-ripe');
  assert.equal(evaluateAha({ ...base, seedState: 'carried' }).reason, 'state-not-eligible');
  assert.equal(evaluateAha({ ...base, seedState: 'captured' }).reason, 'already-captured');
  assert.equal(evaluateAha({ ...base, sentenceTranslated: true }).reason, 'sentence-translated');
  assert.equal(evaluateAha({ ...base, lookedUp: true }).reason, 'looked-up');
  assert.equal(evaluateAha({ ...base, cardExpanded: true }).reason, 'looked-up');
  assert.equal(evaluateAha({ ...base, pageDwellMs: MIN_PAGE_DWELL_MS - 1 }).reason, 'dwell-too-short');
  // consolidating 与 reunion 都在 eligible 集合内
  assert.equal(evaluateAha({ ...base, seedState: 'consolidating' }).ok, true);
  assert.equal(evaluateAha({ ...base, seedState: 'reunion' }).ok, true);
});

test('evaluateAha: preloaded sentence translation does NOT veto the aha (SEED-REQ-17 AC4)', () => {
  const verdict = evaluateAha({
    seedState: 'awaiting',
    ripe: true,
    sentenceTranslated: false,
    preloadedTranslation: true,
    lookedUp: false,
    cardExpanded: false,
    pageDwellMs: 4000,
    alreadyCaptured: false,
  });
  assert.equal(verdict.ok, true);
  // 主动点译仍然否决
  const active = evaluateAha({
    seedState: 'awaiting',
    ripe: true,
    sentenceTranslated: true,
    preloadedTranslation: true,
    lookedUp: false,
    cardExpanded: false,
    pageDwellMs: 4000,
  });
  assert.equal(active.reason, 'sentence-translated');
});

test('evaluateAha: real interaction on the page substitutes for the dwell gate', () => {
  const verdict = evaluateAha({
    seedState: 'reunion',
    ripe: true,
    sentenceTranslated: false,
    lookedUp: false,
    cardExpanded: false,
    pageDwellMs: 200,
    pageHadInteraction: true,
  });
  assert.equal(verdict.ok, true);
});

// ─── SEED-REQ-18 稀缺频控 ────────────────────────────────────────────────────

test('decideAhaChannel: one toast per page, silent afterwards', () => {
  assert.equal(decideAhaChannel({ toastsOnPage: 0, lastAhaAt: 0, now: 1000 }), 'toast');
  assert.equal(decideAhaChannel({ toastsOnPage: TOASTS_PER_PAGE, lastAhaAt: 0, now: 2000 }), 'silent');
  assert.equal(decideAhaChannel({ toastsOnPage: 3, lastAhaAt: 0, now: 3000 }), 'silent');
});

test('decideAhaChannel: second aha within 90s is downgraded to silent', () => {
  const first = 1_000_000;
  assert.equal(decideAhaChannel({ toastsOnPage: 0, lastAhaAt: first, now: first + AHA_SILENT_COOLDOWN_MS - 1 }), 'silent');
  assert.equal(decideAhaChannel({ toastsOnPage: 0, lastAhaAt: first, now: first + AHA_SILENT_COOLDOWN_MS }), 'toast');
  assert.equal(decideAhaChannel({ toastsOnPage: 0, lastAhaAt: 0, now: first + AHA_SILENT_COOLDOWN_MS }), 'toast');
});

// ─── SEED-REQ-15 纸面标记与文案 ──────────────────────────────────────────────

test('shouldMarkSeed: ripe companions only, never fluent/active/level>=3', () => {
  const seed = { word: '吊り革' };
  assert.equal(shouldMarkSeed(seed, { fluency: 'blind', level: 1 }), true);
  assert.equal(shouldMarkSeed(seed, { fluency: 'recognizable', level: 2 }), true);
  assert.equal(shouldMarkSeed(seed, { fluency: 'fluent', level: 3 }), false);
  assert.equal(shouldMarkSeed(seed, { fluency: 'active', level: 4 }), false);
  assert.equal(shouldMarkSeed(seed, { fluency: 'blind', level: 3 }), false);
  assert.equal(shouldMarkSeed(null, {}), false);
});

test('formatCarriedDate: ISO and SQL shapes both render M月D日', () => {
  assert.equal(formatCarriedDate('2026-11-01T09:00:00.000Z'), '11月1日');
  assert.equal(formatCarriedDate('2026-11-01 09:00:00'), '11月1日');
  assert.equal(formatCarriedDate('2026-01-05'), '1月5日');
  assert.equal(formatCarriedDate(''), '');
});

test('companionOrdinal: 结识篇计第 1 篇，禁止差一', () => {
  assert.equal(companionOrdinal(0), 1);
  assert.equal(companionOrdinal(1), 2);
  assert.equal(companionOrdinal(4), 5);
});

test('reunionBadgeText: first line carries M月D日 and the origin lesson', () => {
  assert.equal(
    reunionBadgeText({ carriedAt: '2026-11-29T00:00:00Z', originLessonTitle: '朝の満員電車' }),
    '🌱 老熟人 · 11月29日 在《朝の満員電車》',
  );
  assert.equal(reunionBadgeText({ carriedAt: '', originLessonTitle: '' }), '🌱 老熟人');
});

test('consolidatingBubbleText: gentle, no punishment wording', () => {
  assert.equal(
    consolidatingBubbleText({ carriedAt: '2026-11-29T00:00:00Z', originLessonTitle: '朝の満員電車' }),
    '这个词你 11月29日 在《朝の満員電車》见过，再给它一次机会',
  );
});

test('ahaToastText: points at the relationship, never at external points', () => {
  assert.equal(ahaToastText('吊り革', 1), '✨ 秒懂『吊り革』！这是你和它的第 2 篇');
  assert.match(ahaToastText('吊り革', 0), /你和它的第 1 篇/);
  assert.doesNotMatch(ahaToastText('吊り革', 3), /分|积分|奖励/);
});

// ─── SEED-REQ-20 触发体系 ────────────────────────────────────────────────────

test('shouldShowAwaitingBanner: needs companions AND >=3 idle days', () => {
  assert.equal(shouldShowAwaitingBanner({ awaitingSeeds: 3, daysSinceLastRead: 3 }), true);
  assert.equal(shouldShowAwaitingBanner({ awaitingSeeds: 3, daysSinceLastRead: 2 }), false);
  assert.equal(shouldShowAwaitingBanner({ awaitingSeeds: 0, daysSinceLastRead: 9 }), false);
  assert.equal(awaitingBannerText(3), '3 个词友正在下一篇文章里等你');
  assert.equal(UPGRADE_BADGE_TEXT, '✨ 你变强了 · 这篇现在能读得更通');
  assert.doesNotMatch(UPGRADE_BADGE_TEXT, /断签|失去|清零|惩罚/);
});

// ─── SEED-REQ-11 离线队列 ────────────────────────────────────────────────────

test('createAhaQueue: persists through localStorage and drains after replay', () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };
  const queue = createAhaQueue(storage);
  assert.equal(queue.size(), 0);
  queue.push({ word: '吊り革', lessonId: 'l-2', pageIndex: 0, metCount: 1, channel: 'toast' });
  queue.push({ word: '傘', lessonId: 'l-2', pageIndex: 1, metCount: 0, channel: 'silent' });
  assert.equal(queue.size(), 2);
  assert.equal(queue.degraded, false);

  // 新实例（模拟杀进程后重启）仍能读到队列
  const revived = createAhaQueue(storage);
  assert.equal(revived.size(), 2);

  const drained = revived.drain();
  assert.equal(drained.length, 2);
  assert.equal(drained[0].word, '吊り革');
  assert.equal(revived.size(), 0);
  assert.equal(createAhaQueue(storage).size(), 0);
});

test('createAhaQueue: privacy-mode storage failure degrades to memory without throwing', () => {
  const storage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('SecurityError'); },
  };
  const queue = createAhaQueue(storage);
  assert.equal(queue.size(), 0);
  assert.equal(queue.push({ word: '吊り革', lessonId: 'l-2', pageIndex: 0, metCount: 0 }), 1);
  assert.equal(queue.degraded, true);
  assert.equal(queue.size(), 1);
  assert.equal(queue.drain().length, 1);
  assert.equal(queue.size(), 0);
});

test('normalizeAhaEvent: fills defaults and drops broken entries', () => {
  assert.deepEqual(
    normalizeAhaEvent({ word: ' 吊り革 ', lessonId: ' l-2 ', pageIndex: '2', metCount: '3', channel: 'silent' }),
    { word: '吊り革', lessonId: 'l-2', pageIndex: 2, metCount: 3, channel: 'silent' },
  );
  assert.deepEqual(
    normalizeAhaEvent({ word: 'x', lessonId: 'y' }),
    { word: 'x', lessonId: 'y', pageIndex: 0, metCount: 0, channel: 'toast' },
  );
  assert.equal(normalizeAhaEvent({ word: '', lessonId: 'y' }), null);
  assert.equal(normalizeAhaEvent(null), null);
});

// ─── SEED-REQ-22 埋点 ────────────────────────────────────────────────────────

test('analytics: five client events, seed.retired is server-only, failures stay silent', () => {
  assert.deepEqual([...ANALYTICS_EVENTS], [
    'seed.carried', 'seed.reunion_seen', 'seed.aha_fired', 'closure.committed', 'closure.effective',
  ]);
  assert.equal(ANALYTICS_EVENTS.includes('seed.retired'), false);
  assert.deepEqual(CARRYING_STATES, ['awaiting', 'reunion', 'consolidating']);

  const seen = [];
  assert.equal(emitAnalytics((e) => seen.push(e), { name: 'seed.aha_fired', word: '吊り革', channel: 'toast' }), true);
  assert.equal(seen.length, 1);
  assert.equal(emitAnalytics(() => { throw new Error('blocked'); }, { name: 'seed.aha_fired' }), false);
  assert.equal(emitAnalytics(null, { name: 'seed.aha_fired' }), false);
});

test('constants match the SRS appendix', () => {
  assert.equal(AHA_CONFIRM_DELAY_MS, 600);
  assert.equal(MIN_PAGE_DWELL_MS, 3000);
  assert.equal(AHA_SILENT_COOLDOWN_MS, 90000);
  assert.equal(TOASTS_PER_PAGE, 1);
});
