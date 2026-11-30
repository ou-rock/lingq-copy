// iPad 词友/啊哈纯函数模块（无 DOM、无网络、无构建，原生 ESM）
// 所有判定逻辑集中在此以便单测；app.js 只负责接线与渲染。
// 依据：PRD §3.3（秒懂五条）、§4.2/§4.3（动效与稀缺）、§5.4（老熟人）、
//       §6.3（触发体系）、§13-1（离线补账）；SRS SEED-REQ-11/15/17/18/20/22。

export const AHA_CONFIRM_DELAY_MS = 600;
export const MIN_PAGE_DWELL_MS = 3000;
export const AHA_SILENT_COOLDOWN_MS = 90000;
/** 每页至多 1 次 toast 级兑付（PRD §4.3）。 */
export const TOASTS_PER_PAGE = 1;
export const AHA_QUEUE_STORAGE_KEY = 'langrock.ipad.ahaQueue.v1';

export const SEED_STATES = Object.freeze([
  'carried', 'awaiting', 'reunion', 'consolidating', 'captured', 'retired',
]);

/** 仍可能触发秒懂的陪伴态（awaiting/consolidating/reunion）。 */
export const AHA_ELIGIBLE_STATES = Object.freeze(['awaiting', 'consolidating', 'reunion']);

/** 词友记「陪伴中」覆盖的状态（PRD §3.4）。 */
export const CARRYING_STATES = Object.freeze(['awaiting', 'reunion', 'consolidating']);

/**
 * 秒懂判定五条（PRD §3.3 / SRS §4.2 / SEED-REQ-17）。
 * 全部满足才返回 { ok: true }；否则给出被否决的理由（供调试与手测）。
 *
 * 注意第 2 条：`preloadedTranslation`（preloadSinglePage 自动预加载的译文）
 * **不**计入否决，只有学习者主动点句译才否决。
 */
export function evaluateAha(input) {
  const {
    seedState,
    ripe,
    sentenceTranslated,
    preloadedTranslation = false,
    lookedUp = false,
    cardExpanded = false,
    pageDwellMs = 0,
    pageHadInteraction = false,
    alreadyCaptured = false,
  } = input || {};

  // 每词一生一次：已收服的词永不再次兑付（第 5 条，先于其它判定）。
  if (alreadyCaptured || seedState === 'captured') return { ok: false, reason: 'already-captured' };
  if (!ripe) return { ok: false, reason: 'not-ripe' };
  if (!AHA_ELIGIBLE_STATES.includes(seedState)) {
    return { ok: false, reason: 'state-not-eligible' };
  }
  if (sentenceTranslated) return { ok: false, reason: 'sentence-translated' };
  if (lookedUp || cardExpanded) return { ok: false, reason: 'looked-up' };
  if (!(pageDwellMs >= MIN_PAGE_DWELL_MS || pageHadInteraction)) {
    return { ok: false, reason: 'dwell-too-short' };
  }
  // 预加载译文只作为信息保留，不作为否决项。
  void preloadedTranslation;
  return { ok: true };
}

/**
 * 兑付频度与稀缺（PRD §4.3 / SEED-REQ-18）：
 * 每页第 2 起、以及会话内 90s 内连击，都降级为 silent（只记词友记，不连放 toast）。
 */
export function decideAhaChannel(input) {
  const {
    toastsOnPage = 0,
    lastAhaAt = 0,
    now = 0,
  } = input || {};
  if (toastsOnPage >= TOASTS_PER_PAGE) return 'silent';
  if (lastAhaAt > 0 && now - lastAhaAt < AHA_SILENT_COOLDOWN_MS) return 'silent';
  return 'toast';
}

/** data-seed 标记条件（SEED-REQ-15）：仅 ripe 词友 + 未流畅/未认识。 */
export function shouldMarkSeed(seed, wordState) {
  if (!seed) return false;
  const { fluency = 'blind', level = 1 } = wordState || {};
  if (fluency === 'fluent' || fluency === 'active') return false;
  if (level >= 3) return false;
  return true;
}

/** 「M月D日」展示（结识篇计第 1 篇，与 toast 口径一致）。 */
export function formatCarriedDate(iso) {
  const raw = String(iso || '').trim();
  const m = /(?:^|[T\s])(\d{4})-(\d{2})-(\d{2})/.exec(raw) || /^\d{4}-\d{2}-\d{2}/.exec(raw);
  if (!m) return '';
  const month = String(Number(m[2]));
  const day = String(Number(m[3]));
  return `${month}月${day}日`;
}

/** 「第 N 篇」= seed_met_count + 1（结识篇计第 1 篇，禁止差一）。 */
export function companionOrdinal(seedMetCount) {
  return (Number(seedMetCount) || 0) + 1;
}

/** 气泡/悬停首行（PRD §5.4）：`🌱 老熟人 · M月D日 在《结识篇》`。 */
export function reunionBadgeText({ carriedAt, originLessonTitle }) {
  const date = formatCarriedDate(carriedAt);
  const title = String(originLessonTitle || '').trim();
  const datePart = date ? ` · ${date}` : '';
  const titlePart = title ? ` 在《${title}》` : '';
  return `🌱 老熟人${datePart}${titlePart}`;
}

/** 巩固态重逢气泡文案（PRD §4.2 / SEED-REQ-15）：无动效、不惩罚。 */
export function consolidatingBubbleText({ carriedAt, originLessonTitle }) {
  const date = formatCarriedDate(carriedAt);
  const title = String(originLessonTitle || '').trim();
  return `这个词你${date ? ` ${date}` : ''}${title ? ` 在《${title}》` : ''}见过，再给它一次机会`;
}

/** 啊哈 toast 文案（PRD §4.2）：始终指向「你和它的关系」，零外部积分句式。 */
export function ahaToastText(word, seedMetCount) {
  return `✨ 秒懂『${word}』！这是你和它的第 ${companionOrdinal(seedMetCount)} 篇`;
}

/** 书架顶栏横幅条件（PRD §6.3 / SEED-REQ-20）。 */
export function shouldShowAwaitingBanner({ awaitingSeeds = 0, daysSinceLastRead = 0 }) {
  return Number(awaitingSeeds) > 0 && Number(daysSinceLastRead) >= 3;
}

export function awaitingBannerText(awaitingSeeds) {
  const n = Number(awaitingSeeds) || 0;
  return `${n} 个词友正在下一篇文章里等你`;
}

/** 可升级徽章文案（PRD §6.3）：零负向措辞。 */
export const UPGRADE_BADGE_TEXT = '✨ 你变强了 · 这篇现在能读得更通';

/**
 * 离线待发事件队列（SEED-REQ-11 / PRD §13-1）。
 * localStorage 持久化；写入抛错（隐私模式）时静默降级为内存队列，绝不崩溃。
 * `storage` 传入 { getItem, setItem }，便于单测注入。
 */
export function createAhaQueue(storage) {
  let memory = [];
  let degraded = false;

  const read = () => {
    if (degraded || !storage) return memory;
    try {
      const raw = storage.getItem(AHA_QUEUE_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      degraded = true;
      return memory;
    }
  };

  const write = (list) => {
    memory = list;
    if (degraded || !storage) return;
    try {
      storage.setItem(AHA_QUEUE_STORAGE_KEY, JSON.stringify(list));
    } catch {
      degraded = true;
    }
  };

  return {
    get degraded() {
      return degraded;
    },
    size() {
      return read().length;
    },
    peek() {
      return read();
    },
    push(event) {
      const list = read();
      list.push(event);
      write(list);
      return list.length;
    },
    /** 取出全部待发事件并清空（补账成功后调用）。 */
    drain() {
      const list = read();
      write([]);
      return list;
    },
    clear() {
      write([]);
    },
  };
}

/** 待发事件的归一化（缺字段补默认值，坏数据丢弃）。 */
export function normalizeAhaEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const word = String(raw.word || '').trim();
  const lessonId = String(raw.lessonId || '').trim();
  if (!word || !lessonId) return null;
  const pageIndex = Number(raw.pageIndex);
  const metCount = Number(raw.metCount);
  const channel = raw.channel === 'silent' ? 'silent' : 'toast';
  return {
    word,
    lessonId,
    pageIndex: Number.isInteger(pageIndex) && pageIndex >= 0 ? pageIndex : 0,
    metCount: Number.isInteger(metCount) && metCount >= 0 ? metCount : 0,
    channel,
  };
}

/** 五件套埋点事件名（PRD §9 / SEED-REQ-22；seed.retired 仅服务端）。 */
export const ANALYTICS_EVENTS = Object.freeze([
  'seed.carried',
  'seed.reunion_seen',
  'seed.aha_fired',
  'closure.committed',
  'closure.effective',
]);

/** 埋点发射：失败静默，绝不阻塞阅读/结案主流程。 */
export function emitAnalytics(sink, event) {
  try {
    if (typeof sink !== 'function') return false;
    sink(event);
    return true;
  } catch {
    return false;
  }
}
