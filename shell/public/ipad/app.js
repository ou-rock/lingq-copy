// langRock · iPad 轻阅读主控制器
// 架构：零构建原生 ES Module，100% 共享 /reader/api/* 后端词库、课程与电脑端语音合成。

import {
  getAuthMe,
  login,
  registerFirstAdmin,
  logout,
  getLessonCounts,
  getLessonSummaries,
  getLesson,
  getRecentLessons,
  listFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  assignLessonFolder,
  getLessonWords,
  getLessonPhrases,
  getReadingAids,
  lookupDictionary,
  translateSentence,
  updateWordStatus,
  markWordKnown,
  batchUpdateWordStatus,
  addWordDefinition,
  createPhrase,
  deletePhrase,
  importWebUrl,
  importPasteText,
  importYoutube,
  preloadPageMinimalSet,
  getLessonFocusBlockers,
  getLessonClosureLatest,
  previewLessonClosure,
  commitLessonClosure,
  generateMicroActivation,
  getClosureGistQuiz,
  answerClosureGistQuiz,
  getLessonSeeds,
  captureSeed,
  getSeedCompanions,
} from './api.js';
import {
  unlockAudioGesture,
  stopAudio,
  speakText,
  startContinuousReadAlong,
  primeTtsCache,
} from './audio.js';
import {
  AHA_CONFIRM_DELAY_MS,
  MIN_PAGE_DWELL_MS,
  ANALYTICS_EVENTS,
  CARRYING_STATES,
  UPGRADE_BADGE_TEXT,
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
} from './seed-aha.js';

// ─── 常量与工具函数 ──────────────────────────────────────────────────────────

const LANG_META = {
  japanese: { label: '日语', short: '日', courseId: 'ja', hasRuby: true, rubyAid: 'furigana' },
  german: { label: '德语', short: 'DE', courseId: 'de', hasRuby: false, rubyAid: null },
  cantonese: { label: '粤语', short: '粤', courseId: 'zh', hasRuby: true, rubyAid: 'jyutping' },
  italian: { label: '意语', short: 'IT', courseId: null, hasRuby: false, rubyAid: null },
  korean: { label: '韩语', short: '韓', courseId: null, hasRuby: false, rubyAid: null },
};

const PAPER_THEME_COLORS = {
  warm: '#fbf7f0',
  light: '#ffffff',
  sepia: '#f3ead8',
  dark: '#17161c',
};

const LINE_HEIGHT_MAP = {
  compact: '1.8',
  cozy: '2.08',
  airy: '2.38',
};

const FONT_STACK_MAP = {
  serif: '"Hiragino Mincho ProN", "Yu Mincho", "Songti SC", "Noto Serif CJK JP", Georgia, serif',
  sans: '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "PingFang SC", "Noto Sans CJK JP", sans-serif',
};

const SENTENCES_PER_PAGE = 16;
const SENTENCES_PER_PARAGRAPH = 4;

const PUNCT_ONLY = /^[\s\p{P}\p{S}]+$/u;
const DIGIT_RE = /[0-9\uFF10-\uFF19]/u;
const NUMERIC_LIKE =
  /^[\p{Sc}\p{P}]*[0-9\uFF10-\uFF19][0-9\uFF10-\uFF19\s,.'\u00A0]*[\p{Sc}\p{P}]*(?:st|nd|rd|th|%|°|℃|℉|[a-z]{1,3})?$/iu;

function isNonWordToken(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return true;
  if (PUNCT_ONLY.test(trimmed)) return true;
  if (!DIGIT_RE.test(trimmed)) return false;
  return NUMERIC_LIKE.test(trimmed);
}

function wordKey(word) {
  return String(word || '').trim();
}

function isSpacedLanguage(language) {
  return language === 'german' || language === 'italian' || language === 'korean';
}

function joinSentenceTokens(tokens, language) {
  const spaced = isSpacedLanguage(language);
  return tokens
    .map((t, i) => (spaced && i > 0 && !PUNCT_ONLY.test(t.text) ? ` ${t.text}` : t.text))
    .join('');
}

function katakanaToHiragana(str) {
  if (!str) return '';
  return String(str).replace(/[\u30A1-\u30F6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60),
  );
}

function hasKanji(str) {
  return /[\u4E00-\u9FFF\u3400-\u4DBF]/u.test(String(str || ''));
}

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略隐私模式写入限制
  }
}

// ─── 应用状态 ────────────────────────────────────────────────────────────────

const prefs = {
  paper: 'warm',
  fontSize: 22,
  fontFamily: 'serif',
  lineHeight: 'cozy',
  markStyle: 'tint',
  speechRate: 0.9,
  autoSpeak: true,
  rubyEnabled: false,
  dockCollapsed: false,
  focusMode: true,
  adaptiveRuby: true,
  ...readStorage('langrock.ipad.prefs', {}),
};

const state = {
  user: null,
  setupRequired: false,

  // 书架状态
  counts: {},
  selectedLang: readStorage('langrock.ipad.lang', 'japanese'),
  sort: 'date',
  level: '',
  closureStage: 'all',
  search: '',
  lessons: [],
  nextCursor: null,
  loadingLessons: false,

  // 阅读器状态
  lesson: null, // { id, title, language, tokens }
  sentences: [], // [{ sentenceIndex, tokens, text }]
  pages: [], // [sentenceObj[]]
  currentPage: 0,
  wordLevels: new Map(), // wordKey -> 1..5
  wordFluency: new Map(), // wordKey -> 'blind'|'recognizable'|'fluent'|'active'
  wordDefs: new Map(), // wordKey -> string[]
  phrases: [], // [{ id, text, startPosition, endPosition, level }]
  phraseRangeByPos: new Map(), // token.position -> phraseObj
  readingAidsByPos: new Map(), // token.position -> aids
  focusBlockersByPage: new Map(), // pageIndex -> Set<string>
  blockerComputedAt: null,
  blockerSource: 'heuristic',
  blockerPollTimer: null,
  reencounterSeeds: new Map(), // wordKey -> { word, seedContext, seedLessonId }
  latestClosure: null,

  // 隐式阅读轨迹
  trajectory: {
    visitedPages: new Set(),
    dwellMsPerPage: new Map(),
    lookedUpWords: new Map(), // wordKey -> { word, baseForm, count, expandedDetail, sentenceIndex }
    translatedSentences: new Set(),
    readAlongUsed: false,
    playbackRate: 0.9,
    activePageStartedAt: 0,
    silentToastedSeeds: new Set(),
  },

  // 选中词/轻气泡/词组与连读状态
  bubbleTarget: null, // { word, token, sentenceObj, anchorEl }
  bubbleReqSeq: 0,
  selection: null, // { word, token, sentenceObj, phraseObj, draftRange }
  phraseMode: false,
  phraseAnchorToken: null,
  focusCursor: -1, // 键盘跳转聚焦词的游标（记住上次跳到的词 position）
  isReadingAlong: false,
  speakingPosition: null,
  stopReadAlongFn: null,
  sentenceTranslations: new Map(),
  preloadedWordDefs: new Map(), // wordKey -> string[] (后端预加载/缓存的 AI 释义)
  preloadedPages: new Set(), // 已预加载完成的页码
  preloadAbort: null,
  preloadRunning: false,
  dictRequestSeq: 0,

  // 结案抽屉状态
  closurePreview: null,
  closureSelectedStage: 1,
  closureSelfRating: null,
  closureSelectedSeeds: new Set(),
  closureGistQuizCorrect: null,

  // 词友陪伴与啊哈时刻（Seed Companion & Aha Loop）
  seedCompanions: new Map(), // wordKey -> { word, seedState, seedCarriedAt, seedMetCount, seedContext?, seedLessonId, originLessonTitle? }
  capturedSeeds: new Set(), // wordKey —— 每词一生一次
  awaitingSeedCount: 0, // 来自 lessons/summary 的 awaitingSeeds
  folderFilter: '', // ''=全部 / 'unfiled'=未归类 / folderId
  folders: [], // [{ id, name, lessonCount }]
  lastReadAt: 0, // 最近一次阅读时间（用于「≥3 天未读」横幅条件）
  aha: {
    toastsOnPage: 0,
    lastAhaAt: 0,
    pendingTimers: new Map(), // wordKey -> timeoutId
    queue: createAhaQueue(safeLocalStorage()),
  },
  journalTab: 'carrying',
  analyticsLog: [], // 五件套本地缓冲（PRD §9 / SEED-REQ-22），不引外部 SDK
  noddedSeeds: new Set(), // 已播放过「点头」动效的词（每词每页仅一次）

  // 导入弹窗
  importTab: 'url',
};

function safeLocalStorage() {
  try {
    const probe = '__langrock_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2400);
}

// ─── 外观与偏好应用 ──────────────────────────────────────────────────────────

function applyPrefs() {
  const root = document.documentElement;
  root.dataset.paper = prefs.paper;
  root.dataset.mark = prefs.markStyle;
  root.dataset.focus = prefs.focusMode ? '1' : '0';
  root.style.setProperty('--reader-font-size', `${prefs.fontSize}px`);
  root.style.setProperty('--reader-line-height', LINE_HEIGHT_MAP[prefs.lineHeight] || '2.08');
  root.style.setProperty('--reader-font-family', FONT_STACK_MAP[prefs.fontFamily] || FONT_STACK_MAP.serif);

  const metaTheme = $('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', PAPER_THEME_COLORS[prefs.paper] || '#fbf7f0');
  }

  $('font-size-val').textContent = `${prefs.fontSize}px`;
  $('chk-autospeak').checked = !!prefs.autoSpeak;
  $('chk-focus-mode').checked = !!prefs.focusMode;
  $('chk-adaptive-ruby').checked = !!prefs.adaptiveRuby;
  $('btn-focus-mode').setAttribute('aria-pressed', String(!!prefs.focusMode));
  $('btn-lib-theme').textContent = prefs.paper === 'dark' ? '🌙' : '☀️';

  document.querySelectorAll('[data-paper-opt]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.paperOpt === prefs.paper);
  });
  document.querySelectorAll('[data-font-opt]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.fontOpt === prefs.fontFamily);
  });
  document.querySelectorAll('[data-lh-opt]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.lhOpt === prefs.lineHeight);
  });
  document.querySelectorAll('[data-mark-opt]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.markOpt === prefs.markStyle);
  });
  document.querySelectorAll('[data-rate-opt]').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.rateOpt) === Number(prefs.speechRate));
  });

  $('reader-workspace').classList.toggle('is-dock-collapsed', !!prefs.dockCollapsed);
  $('btn-toggle-ruby').setAttribute('aria-pressed', String(!!prefs.rubyEnabled));

  writeStorage('langrock.ipad.prefs', prefs);
}

// ─── 视图路由切换 ────────────────────────────────────────────────────────────

function showScreen(screen) {
  $('view-auth').hidden = screen !== 'auth';
  $('view-library').hidden = screen !== 'library';
  $('view-reader').hidden = screen !== 'reader';
  $('view-journal').hidden = screen !== 'journal';
  if (screen !== 'reader') {
    flushPageDwell();
    hideQuickBubble();
    $('closure-modal').hidden = true;
    stopReadAlongIfActive();
    cancelPreload();
    $('appearance-popover').hidden = true;
    $('btn-appearance').setAttribute('aria-expanded', 'false');
  }
  if (screen !== 'reader') {
    cancelAllAhaConfirms();
  }
}

// ─── 身份认证流程 ────────────────────────────────────────────────────────────

async function boot() {
  applyPrefs();
  bindEvents();

  try {
    const auth = await getAuthMe();
    state.setupRequired = auth.setupRequired;
    if (auth.ok && auth.user) {
      state.user = auth.user;
      await enterAfterAuth();
    } else {
      renderAuthScreen();
    }
  } catch {
    renderAuthScreen('无法连接电脑后端，请确认电脑端 langRock 正在运行。');
  }
}

function renderAuthScreen(errorMsg = '') {
  showScreen('auth');
  $('auth-title').textContent = state.setupRequired ? '创建管理员账号' : '登录本地书库';
  $('auth-subtitle').textContent = state.setupRequired
    ? '首次启动：创建管理员账号并认领本机现有课程数据。'
    : '使用你在电脑端的账号（如 rock）登录，词库与电脑发音实时同步。';
  $('auth-submit').textContent = state.setupRequired ? '初始化并进入' : '进入书架';
  const errEl = $('auth-error');
  errEl.textContent = errorMsg;
  errEl.hidden = !errorMsg;
}

async function enterAfterAuth() {
  $('btn-logout').textContent = `${state.user.username} · 退出`;
  const hashMatch = location.hash.match(/^#\/lesson\/([^/?]+)/);
  if (hashMatch) {
    await loadLibraryCounts();
    await openLessonById(decodeURIComponent(hashMatch[1]));
  } else {
    await openLibrary();
  }
}

// ─── 书架逻辑 ────────────────────────────────────────────────────────────────

async function loadLibraryCounts() {
  try {
    state.counts = (await getLessonCounts()) || {};
    // 若当前所选语种无课程，自动切换到课程最多的语种
    if (state.selectedLang && !state.counts[state.selectedLang]) {
      const top = Object.entries(state.counts).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] > 0) {
        state.selectedLang = top[0];
        writeStorage('langrock.ipad.lang', state.selectedLang);
      }
    }
  } catch {
    state.counts = {};
  }
  renderLanguageTabs();
}

function renderLanguageTabs() {
  const wrap = $('lang-tabs');
  wrap.innerHTML = '';

  const langs = ['japanese', 'german', 'cantonese', 'italian', 'korean'].filter(
    (l) => (state.counts[l] || 0) > 0 || ['japanese', 'german', 'cantonese'].includes(l),
  );
  const total = Object.values(state.counts).reduce((sum, n) => sum + (Number(n) || 0), 0);

  const items = [
    ...langs.map((l) => ({ key: l, label: LANG_META[l]?.label || l, count: state.counts[l] || 0 })),
    { key: '', label: '全部', count: total },
  ];

  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lang-tab';
    btn.role = 'tab';
    btn.setAttribute('aria-selected', String(state.selectedLang === item.key));
    const small = document.createElement('small');
    small.textContent = String(item.count);
    btn.append(document.createTextNode(item.label + ' '), small);
    btn.addEventListener('click', () => {
      state.selectedLang = item.key;
      writeStorage('langrock.ipad.lang', item.key);
      renderLanguageTabs();
      void reloadLessons();
    });
    wrap.appendChild(btn);
  }
}

function renderContinueBanner() {
  const saved = readStorage('langrock.ipad.lastRead', null);
  const banner = $('continue-banner');
  if (!saved || !saved.lessonId || !saved.title) {
    banner.hidden = true;
    return;
  }
  const langLabel = LANG_META[saved.language]?.label || saved.language || '';
  $('continue-title').textContent = saved.title;
  $('continue-sub').textContent = `${langLabel} · 第 ${(saved.page || 0) + 1} / ${saved.totalPages || 1} 页`;
  banner.hidden = false;
  $('btn-continue').onclick = () => {
    unlockAudioGesture();
    void openLessonById(saved.lessonId, saved.page || 0);
  };
}

function stopBlockerPoll() {
  if (state.blockerPollTimer) {
    clearInterval(state.blockerPollTimer);
    state.blockerPollTimer = null;
  }
}

function applyFocusBlockersResponse(blockersRes) {
  state.focusBlockersByPage = new Map();
  if (blockersRes?.pages) {
    for (const p of blockersRes.pages) {
      state.focusBlockersByPage.set(p.pageIndex, new Set(p.blockers || []));
    }
  }
  state.blockerComputedAt = blockersRes?.computedAt || null;
  state.blockerSource = blockersRes?.source || 'heuristic';
}

function startBlockerPoll(lessonId) {
  stopBlockerPoll();
  let attempts = 0;
  state.blockerPollTimer = setInterval(async () => {
    if (state.lesson?.id !== lessonId) {
      stopBlockerPoll();
      return;
    }
    attempts += 1;
    try {
      const nextRes = await getLessonFocusBlockers(lessonId, SENTENCES_PER_PAGE);
      if (state.lesson?.id !== lessonId) {
        stopBlockerPoll();
        return;
      }
      const nextComputedAt = nextRes?.computedAt || null;
      const nextSource = nextRes?.source || 'heuristic';
      const swapped =
        (Boolean(nextComputedAt) && nextComputedAt !== state.blockerComputedAt) ||
        (state.blockerSource === 'heuristic' && nextSource !== 'heuristic');
      if (swapped) {
        applyFocusBlockersResponse(nextRes);
        refreshTokenDecorations();
        showToast('卡点已按当前词库更新');
      }
      if (!nextRes?.recomputing || attempts >= 24) {
        stopBlockerPoll();
      }
    } catch {
      if (attempts >= 24) stopBlockerPoll();
    }
  }, 2500);
}

async function openLibrary() {
  stopAhaDwellScan();
  stopBlockerPoll();
  if (location.hash.startsWith('#/lesson/')) {
    history.replaceState(null, '', '/ipad/');
  }
  showScreen('library');
  initLibraryOrg();
  renderContinueBanner();
  await loadLibraryCounts();
  await reloadLessons();
}

// ─── 词友在等你横幅 + 词友记二级页（SEED-REQ-19/20） ────────────────────────

function renderAwaitingSeedsBanner() {
  const banner = $('awaiting-seeds-banner');
  if (!banner) return;
  const lastRead = readStorage('langrock.ipad.lastRead', null);
  const daysSince = lastRead?.updatedAt
    ? (Date.now() - Number(lastRead.updatedAt)) / 86_400_000
    : 99;
  if (!shouldShowAwaitingBanner({ awaitingSeeds: state.awaitingSeedCount, daysSinceLastRead: daysSince })) {
    banner.hidden = true;
    return;
  }
  $('awaiting-seeds-title').textContent = awaitingBannerText(state.awaitingSeedCount);
  banner.hidden = false;
}

async function openJournal(tab = 'carrying') {
  state.journalTab = tab === 'captured' ? 'captured' : 'carrying';
  document.querySelectorAll('[data-journal-tab]').forEach((b) =>
    b.classList.toggle('is-active', b.dataset.journalTab === state.journalTab),
  );
  showScreen('journal');
  const listEl = $('journal-list');
  const emptyEl = $('journal-empty');
  listEl.innerHTML = '<p class="journal-empty">正在整理词友记…</p>';
  emptyEl.hidden = true;
  try {
    const res = await getSeedCompanions({ state: state.journalTab });
    renderJournalItems(res?.items || []);
  } catch (err) {
    listEl.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'journal-empty';
    p.textContent = `词友记暂时打不开：${err.message}`;
    listEl.appendChild(p);
  }
}

function renderJournalItems(items) {
  const listEl = $('journal-list');
  const emptyEl = $('journal-empty');
  listEl.innerHTML = '';
  if (!items.length) {
    emptyEl.hidden = false;
    emptyEl.textContent = state.journalTab === 'captured'
      ? '还没有收服的词友。重逢时无摩擦秒懂，就会来到这里。'
      : '读完第一篇并结案，就会收到第一批词友。';
    return;
  }
  emptyEl.hidden = true;

  const frag = document.createDocumentFragment();
  for (const item of items) {
    const card = document.createElement('article');
    card.className = 'journal-card';

    const head = document.createElement('div');
    head.className = 'journal-card-head';
    const wordEl = document.createElement('h3');
    wordEl.className = 'journal-word';
    wordEl.textContent = item.word;
    const metaEl = document.createElement('span');
    metaEl.className = 'journal-meta';
    metaEl.textContent = `结识 ${formatCarriedDate(item.carriedAt)} · 《${item.originLessonTitle || '未知篇'}》`;
    head.append(wordEl, metaEl);

    const sentEl = document.createElement('p');
    sentEl.className = 'journal-sentence';
    sentEl.textContent = item.originSentence || '';

    const ordEl = document.createElement('p');
    ordEl.className = 'journal-ordinal';
    ordEl.textContent = `第 ${companionOrdinal(item.seedMetCount)} 篇`;

    card.append(head, sentEl, ordEl);

    if (state.journalTab === 'captured') {
      const lineage = document.createElement('p');
      lineage.className = 'journal-lineage';
      const reunions = (item.recentReunions || [])
        .map((r) => `${formatCarriedDate(r.firedAt)}《${r.lessonTitle || '未知篇'}》`)
        .join(' → ');
      lineage.textContent = [
        reunions ? `重逢 ${reunions}` : '',
        item.capturedAt ? `收服 ${formatCarriedDate(item.capturedAt)}` : '',
      ].filter(Boolean).join(' · ') || '啊哈时刻 ✓';
      card.appendChild(lineage);
    }

    frag.appendChild(card);
  }
  listEl.appendChild(frag);
}

let listAbort = null;
async function reloadLessons(append = false) {
  if (listAbort) listAbort.abort();
  listAbort = new AbortController();
  const signal = listAbort.signal;

  if (!append) {
    state.lessons = [];
    state.nextCursor = null;
    $('lesson-grid').innerHTML = '';
  }

  state.loadingLessons = true;
  const statusEl = $('lib-status');
  if (!append) {
    statusEl.textContent = '正在加载书架…';
    statusEl.hidden = false;
  }

  try {
    const page = await getLessonSummaries(
      {
        language: state.selectedLang || undefined,
        sort: state.sort,
        level: state.level || undefined,
        closureStage: state.closureStage !== 'all' ? state.closureStage : undefined,
        q: state.search || undefined,
        folderId: state.folderFilter || undefined,
        cursor: append ? state.nextCursor : undefined,
        limit: 24,
      },
      signal,
    );
    if (signal.aborted) return;

    const items = Array.isArray(page?.items) ? page.items : [];
    state.lessons = append ? [...state.lessons, ...items] : items;
    state.nextCursor = page?.nextCursor || null;
    // SEED-REQ-13：书架横幅数据源（批量单次聚合，无 N+1）
    const awaiting = items.reduce((max, it) => Math.max(max, Number(it?.awaitingSeeds) || 0), 0);
    if (!append && awaiting > 0) state.awaitingSeedCount = awaiting;
    else if (!append) state.awaitingSeedCount = 0;
    renderAwaitingSeedsBanner();
    renderLessonCards(items, append);
    $('btn-load-more').hidden = !state.nextCursor;
    if (state.lessons.length === 0) {
      statusEl.textContent = state.search ? '没有找到匹配的文章' : '该分类下暂无文章，可点击右上角「+ 导入」';
      statusEl.hidden = false;
    } else {
      statusEl.hidden = true;
    }
  } catch (err) {
    if (signal.aborted) return;
    statusEl.textContent = `加载失败：${err.message}`;
    statusEl.hidden = false;
  } finally {
    if (!signal.aborted) state.loadingLessons = false;
  }
}

function renderLessonCards(items, append) {
  const grid = $('lesson-grid');
  if (!append) grid.innerHTML = '';

  const frag = document.createDocumentFragment();
  for (const item of items) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'book-card';

    const spine = document.createElement('div');
    spine.className = 'book-spine';
    spine.dataset.lang = item.language;
    spine.textContent = LANG_META[item.language]?.short || '书';

    const body = document.createElement('div');
    body.className = 'book-body';

    const title = document.createElement('h3');
    title.className = 'book-title';
    title.textContent = item.title;

    const meta = document.createElement('div');
    meta.className = 'book-meta';

    if (item.level && item.level !== 'unknown') {
      const lvl = document.createElement('span');
      lvl.className = 'meta-pill';
      lvl.textContent = item.level;
      meta.appendChild(lvl);
    }
    if (item.closure) {
      const stageBadge = document.createElement('span');
      stageBadge.className = 'stage-badge';
      const stageNames = { 1: 'Stage 1 · 懂大意', 2: 'Stage 2 · 读通畅', 3: 'Stage 3 · 已内化' };
      stageBadge.textContent = stageNames[item.closure.stage] || `Stage ${item.closure.stage}`;
      meta.appendChild(stageBadge);

      if (item.closure.revisitReady) {
        const revBadge = document.createElement('span');
        revBadge.className = 'revisit-badge';
        // 徽章只显示系统重算的可升级信号（PRD §7.3 / SEED-REQ-21）
        revBadge.textContent = `✨ 可升级 Stage ${item.closure.suggestedNextStage || 2}`;
        meta.appendChild(revBadge);
      }
    } else if (typeof item.new_word_count === 'number') {
      const nw = document.createElement('span');
      nw.textContent = item.new_word_count > 0 ? `${item.new_word_count} 新词` : '已读透';
      meta.appendChild(nw);
    }
    if (item.importedAt) {
      const dateSpan = document.createElement('span');
      dateSpan.textContent = String(item.importedAt).slice(0, 10);
      meta.appendChild(dateSpan);
    }

    body.append(title, meta);

    const progress = document.createElement('div');
    progress.className = 'book-progress';
    const pct = item.closure
      ? Math.round(Number(item.closure.currentUnderstanding || item.closure.estimatedUnderstanding || 0) * 100)
      : Math.round(Number(item.progress) || 0);
    progress.textContent = item.closure ? `理解 ${pct}%` : `${pct}%`;

    card.append(spine, body, progress);
    card.addEventListener('click', () => {
      unlockAudioGesture();
      const saved = readStorage(`langrock.ipad.page.${item.id}`, 0);
      void openLessonById(item.id, saved);
    });
    frag.appendChild(card);
  }
  grid.appendChild(frag);
}

// 书架整理：文件夹筛选 + 新建 + 继续阅读行（幂等注入，打开书架时调用）
function initLibraryOrg() {
  const filters = document.querySelector('#view-library .lib-filters');
  if (filters && !document.getElementById('lib-folder-filter')) {
    const wrap = document.createElement('div');
    wrap.className = 'seg-group';
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', '文件夹筛选');
    wrap.style.cssText = 'display:inline-flex;align-items:center;gap:8px;';
    const sel = document.createElement('select');
    sel.id = 'lib-folder-filter';
    sel.className = 'level-select';
    sel.setAttribute('aria-label', '文件夹筛选');
    sel.addEventListener('change', () => { state.folderFilter = sel.value; void reloadLessons(false); });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn btn-tonal';
    add.textContent = '+ 文件夹';
    add.addEventListener('click', () => {
      const name = window.prompt('新文件夹名称：');
      if (!name || !name.trim()) return;
      createFolder(name.trim()).then(refreshFolders).catch((err) => showToast(`新建文件夹失败：${err.message}`));
    });
    wrap.append(sel, add);
    filters.appendChild(wrap);
  }
  refreshFolders();

  const grid = document.getElementById('lesson-grid');
  if (grid && !document.getElementById('lib-recent')) {
    const sec = document.createElement('section');
    sec.id = 'lib-recent';
    sec.hidden = true;
    sec.style.cssText = 'margin:0 0 14px;';
    grid.parentNode.insertBefore(sec, grid);
    getRecentLessons(8).then((res) => {
      const items = (res && res.items) || [];
      if (!items.length) { sec.hidden = true; return; }
      const h = document.createElement('h2');
      h.textContent = '继续阅读';
      h.style.cssText = 'font-size:15px;font-weight:700;margin:0 0 8px;';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:10px;overflow-x:auto;padding-bottom:4px;';
      for (const r of items) {
        const c = document.createElement('button');
        c.type = 'button';
        c.style.cssText = 'flex:0 0 auto;min-width:150px;max-width:150px;padding:10px 12px;border:1px solid rgba(44,42,38,0.12);border-radius:10px;background:#fff;text-align:left;cursor:pointer;';
        const t = document.createElement('div');
        t.textContent = r.title;
        t.style.cssText = 'font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        const p = document.createElement('div');
        p.textContent = r.progress > 0 ? `${Math.round(r.progress)}% 已掌握` : '未开始';
        p.style.cssText = 'font-size:12px;opacity:0.65;margin-top:4px;';
        c.append(t, p);
        c.addEventListener('click', () => { unlockAudioGesture(); void openLessonById(r.id, 0); });
        row.appendChild(c);
      }
      sec.append(h, row);
      sec.hidden = false;
    }).catch(() => { sec.hidden = true; });
  }
}

function refreshFolders() {
  listFolders().then((res) => {
    state.folders = (res && res.items) || [];
    const sel = document.getElementById('lib-folder-filter');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">全部课程</option><option value="unfiled">未归类</option>'
      + state.folders.map((f) => `<option value="${f.id}">${f.name}（${f.lessonCount}）</option>`).join('');
    sel.value = cur;
  }).catch(() => {});
}

// ─── 阅读器核心逻辑 ──────────────────────────────────────────────────────────

function rebuildPhraseMap() {
  state.phraseRangeByPos.clear();
  if (!state.lesson) return;

  // 将已存词组文本在当前全文 token 序列中全部标出（与桌面端一致）
  const tokens = state.lesson.tokens || [];
  for (const phrase of state.phrases) {
    // 1) 精确区间标记
    if (typeof phrase.startPosition === 'number' && typeof phrase.endPosition === 'number') {
      for (const tok of tokens) {
        if (tok.position >= phrase.startPosition && tok.position <= phrase.endPosition) {
          state.phraseRangeByPos.set(tok.position, phrase);
        }
      }
    }
  }
}

function buildSentencesAndPages(tokens, language) {
  const byIndex = new Map();
  for (const tok of tokens) {
    let list = byIndex.get(tok.sentenceIndex);
    if (!list) {
      list = [];
      byIndex.set(tok.sentenceIndex, list);
    }
    list.push(tok);
  }

  const sentences = [...byIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([sentenceIndex, sTokens]) => ({
      sentenceIndex,
      tokens: sTokens,
      text: joinSentenceTokens(sTokens, language),
    }));

  const pages = [];
  for (let i = 0; i < sentences.length; i += SENTENCES_PER_PAGE) {
    pages.push(sentences.slice(i, i + SENTENCES_PER_PAGE));
  }
  if (pages.length === 0) pages.push([]);

  return { sentences, pages };
}

async function openLessonById(lessonId, initialPage = 0) {
  showScreen('reader');
  stopReadAlongIfActive();
  clearSelection();
  state.phraseMode = false;
  state.phraseAnchorToken = null;
  $('phrase-banner').hidden = true;
  $('btn-phrase-mode').setAttribute('aria-pressed', 'false');

  $('reader-title').textContent = '正在加载课文…';
  $('article-heading').textContent = '正在加载…';
  $('article-body').innerHTML = '';
  $('reader-page-badge').textContent = '';

  try {
    const lesson = await getLesson(lessonId);
    const [words, phrases, blockersRes, closureLatestRes] = await Promise.all([
      getLessonWords(lesson.language, lessonId).catch(() => []),
      getLessonPhrases(lessonId).catch(() => []),
      getLessonFocusBlockers(lessonId, SENTENCES_PER_PAGE).catch(() => null),
      getLessonClosureLatest(lessonId).catch(() => null),
    ]);

    state.lesson = lesson;
    state.wordLevels = new Map();
    state.wordFluency = new Map();
    state.wordDefs = new Map();
    for (const w of words || []) {
      const k = wordKey(w.text);
      state.wordLevels.set(k, w.level);
      if (w.fluencyStage) state.wordFluency.set(k, w.fluencyStage);
      if (Array.isArray(w.definitions) && w.definitions.length > 0) {
        state.wordDefs.set(k, w.definitions);
      }
    }

    stopBlockerPoll();
    applyFocusBlockersResponse(blockersRes);
    state.reencounterSeeds = new Map();
    if (blockersRes?.pages) {
      for (const s of blockersRes.allReencounterSeeds || []) {
        state.reencounterSeeds.set(wordKey(s.word), s);
      }
    }
    if (blockersRes?.recomputing) {
      startBlockerPoll(lesson.id);
    }
    state.latestClosure = closureLatestRes?.closure || null;
    // 词友下发（SEED-REQ-08）：失败时静默为空，保留 focus-blockers 的既有来源
    state.seedCompanions = new Map();
    const seedsRes = await getLessonSeeds(lesson.id).catch(() => null);
    for (const s of seedsRes?.seeds || []) {
      state.seedCompanions.set(wordKey(s.word), s);
      state.reencounterSeeds.set(wordKey(s.word), s);
    }
    state.capturedSeeds = new Set();
    state.aha.toastsOnPage = 0;
    state.aha.lastAhaAt = 0;
    resetTrajectory();

    state.phrases = Array.isArray(phrases) ? phrases : [];
    state.readingAidsByPos.clear();
    state.sentenceTranslations.clear();
    state.preloadedWordDefs.clear();
    state.preloadedPages.clear();
    cancelPreload();
    rebuildPhraseMap();

    const { sentences, pages } = buildSentencesAndPages(lesson.tokens || [], lesson.language);
    state.sentences = sentences;
    state.pages = pages;
    state.currentPage = Math.max(0, Math.min(Number(initialPage) || 0, pages.length - 1));
    enterPageDwell(state.currentPage);
    startAhaDwellScan();
    renderRevisitBanner();

    const langInfo = LANG_META[lesson.language];
    const rubyBtn = $('btn-toggle-ruby');
    if (langInfo?.hasRuby) {
      rubyBtn.hidden = false;
      rubyBtn.textContent = lesson.language === 'cantonese' ? '粤拼' : '振假名';
      rubyBtn.setAttribute('aria-pressed', String(!!prefs.rubyEnabled));
      if (prefs.rubyEnabled) {
        void loadLessonRubyAids();
      }
    } else {
      rubyBtn.hidden = true;
    }

    history.replaceState(null, '', `/ipad/#/lesson/${encodeURIComponent(lesson.id)}`);
    renderReaderPage();
    saveReadingBookmark();
    void autoPreloadCurrentAndNext();
  } catch (err) {
    showToast(`打开文章失败：${err.message}`);
    await openLibrary();
  }
}

async function loadLessonRubyAids() {
  if (!state.lesson) return;
  const aid = LANG_META[state.lesson.language]?.rubyAid;
  if (!aid) return;
  try {
    const list = await getReadingAids(state.lesson.id, [aid]);
    state.readingAidsByPos.clear();
    for (const item of list || []) {
      if (item.aids) state.readingAidsByPos.set(item.position, item.aids);
    }
    renderReaderPage();
  } catch {
    // 即使接口不可用，日语仍可走本地 token.reading 假名转换兜底
    renderReaderPage();
  }
}

function saveReadingBookmark() {
  if (!state.lesson) return;
  writeStorage(`langrock.ipad.page.${state.lesson.id}`, state.currentPage);
  writeStorage('langrock.ipad.lastRead', {
    lessonId: state.lesson.id,
    title: state.lesson.title,
    language: state.lesson.language,
    page: state.currentPage,
    totalPages: state.pages.length,
    updatedAt: Date.now(),
  });
}

function getTokenLevel(text) {
  return state.wordLevels.get(wordKey(text)) ?? 1;
}

function levelToFluency(level) {
  if (level >= 4) return 'active'; // 4=已认识 / 5=忽略，都按"不再提示"处理
  if (level === 3) return 'fluent';
  if (level === 2) return 'recognizable';
  return 'blind';
}

function getTokenFluency(text) {
  const k = wordKey(text);
  const f = state.wordFluency.get(k);
  if (f) return f;
  return levelToFluency(getTokenLevel(text));
}

function getRubyTextForToken(tok, language) {
  if (!prefs.rubyEnabled) return '';
  if (prefs.adaptiveRuby) {
    const fluency = getTokenFluency(tok.text);
    const lv = getTokenLevel(tok.text);
    if (lv >= 3 || fluency === 'fluent' || fluency === 'active') return '';
  }
  const aids = state.readingAidsByPos.get(tok.position);
  if (language === 'japanese') {
    if (aids?.furigana?.reading) return aids.furigana.reading;
    if (tok.reading && hasKanji(tok.text)) {
      const hira = katakanaToHiragana(tok.reading);
      if (hira && hira !== tok.text) return hira;
    }
  } else if (language === 'cantonese' && Array.isArray(aids?.jyutping?.syllables)) {
    return aids.jyutping.syllables.map((s) => s.text).join(' ');
  }
  return '';
}

function getNewWordsOnCurrentPage() {
  const pageSentences = state.pages[state.currentPage] || [];
  const seen = new Set();
  const result = [];
  for (const s of pageSentences) {
    for (const tok of s.tokens) {
      if (isNonWordToken(tok.text)) continue;
      const k = wordKey(tok.text);
      if (!seen.has(k) && getTokenLevel(tok.text) === 1) {
        seen.add(k);
        result.push(k);
      }
    }
  }
  return result;
}

function renderReaderPage() {
  if (!state.lesson) return;
  const { lesson, pages, currentPage } = state;
  const totalPages = pages.length;
  const pageSentences = pages[currentPage] || [];
  const spaced = isSpacedLanguage(lesson.language);

  $('reader-title').textContent = lesson.title;
  $('article-heading').textContent = lesson.title;
  $('article-head')?.classList.toggle('is-subpage', currentPage > 0);
  $('article-heading').parentElement.hidden = currentPage > 0;
  $('reader-page-badge').textContent = `${currentPage + 1} / ${totalPages}`;
  $('page-indicator').textContent = `第 ${currentPage + 1} / ${totalPages} 页`;
  $('btn-prev-page').disabled = currentPage <= 0;
  $('btn-next-page').disabled = currentPage >= totalPages - 1;

  const body = $('article-body');
  body.innerHTML = '';

  const frag = document.createDocumentFragment();
  for (let i = 0; i < pageSentences.length; i += SENTENCES_PER_PARAGRAPH) {
    const paraSentences = pageSentences.slice(i, i + SENTENCES_PER_PARAGRAPH);
    const p = document.createElement('p');
    p.className = 'article-para';

    paraSentences.forEach((sentObj, sIdx) => {
      if (sIdx > 0 && spaced) {
        p.appendChild(document.createTextNode(' '));
      }
      sentObj.tokens.forEach((tok, tIdx) => {
        if (spaced && tIdx > 0 && !PUNCT_ONLY.test(tok.text)) {
          p.appendChild(document.createTextNode(' '));
        }

        if (isNonWordToken(tok.text)) {
          const span = document.createElement('span');
          span.className = 'r-plain';
          span.dataset.pos = String(tok.position);
          span.textContent = tok.text;
          p.appendChild(span);
          return;
        }

        const rubyText = getRubyTextForToken(tok, lesson.language);
        const el = document.createElement(rubyText ? 'ruby' : 'span');
        const k = wordKey(tok.text);
        const lv = getTokenLevel(tok.text);
        const fluency = getTokenFluency(tok.text);
        const pageBlockers = state.focusBlockersByPage.get(currentPage);
        el.className = 'r-tok';
        el.dataset.pos = String(tok.position);
        el.dataset.word = k;
        el.dataset.lvl = String(lv);
        el.dataset.fluency = fluency;
        if (pageBlockers?.has(k) && lv < 4) el.dataset.blocker = '1';
        if (shouldMarkSeed(state.seedCompanions.get(k), { fluency, level: lv })) {
          el.dataset.seed = '1';
        } else {
          delete el.dataset.seed;
        }
        if (state.phraseRangeByPos.has(tok.position)) {
          el.classList.add('is-phrase');
        }
        if (state.selection?.token?.position === tok.position) {
          el.classList.add('is-selected');
        }
        if (state.phraseAnchorToken?.position === tok.position) {
          el.classList.add('is-phrase-anchor');
        }
        if (state.speakingPosition === tok.position) {
          el.classList.add('is-speaking');
        }

        if (rubyText) {
          el.appendChild(document.createTextNode(tok.text));
          const rt = document.createElement('rt');
          rt.textContent = rubyText;
          el.appendChild(rt);
        } else {
          el.textContent = tok.text;
        }

        el.addEventListener('pointerdown', (ev) => {
          if (state.phraseMode || state.phraseRangeByPos.has(tok.position)) return;
          if (ev.pointerType === 'mouse' && ev.button !== 0) return;
          delete el.dataset.longPressUntil;
          const startX = ev.clientX;
          const startY = ev.clientY;
          let longPressFired = false;
          const timer = setTimeout(() => {
            longPressFired = true;
            el.dataset.longPressUntil = String(Date.now() + 800);
            expandTokenDirectToInspector(tok, sentObj);
          }, 480);
          const cleanup = () => {
            clearTimeout(timer);
            el.removeEventListener('pointermove', onMove);
            el.removeEventListener('pointerup', onRelease);
            el.removeEventListener('pointercancel', onRelease);
          };
          const onRelease = () => {
            if (longPressFired) {
              el.dataset.longPressUntil = String(Date.now() + 500);
            }
            cleanup();
          };
          const onMove = (mv) => {
            if (Math.abs(mv.clientX - startX) > 10 || Math.abs(mv.clientY - startY) > 10) {
              cleanup();
            }
          };
          el.addEventListener('pointermove', onMove);
          el.addEventListener('pointerup', onRelease, { once: true });
          el.addEventListener('pointercancel', onRelease, { once: true });
        });
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const until = Number(el.dataset.longPressUntil || 0);
          if (until > Date.now()) {
            delete el.dataset.longPressUntil;
            return;
          }
          handleTokenTap(tok, sentObj, el);
        });
        p.appendChild(el);
      });
    });

    frag.appendChild(p);
  }
  body.appendChild(frag);
  refreshMarkPageKnownButton();
  // 新渲染的词元若已在视口内，立即进入 600ms 静默确认窗口
  requestAnimationFrame(() => onReaderScroll());
}

/** 词友首次进入视口的 400ms「点头」微动效（每词每页仅一次，SEED-REQ-15 AC4）。 */
function playSeedNodOnce(k) {
  if (!k || state.noddedSeeds.has(k)) return;
  state.noddedSeeds.add(k);
  const el = document.querySelector(`#article-body .r-tok[data-word="${CSS.escape(k)}"]`);
  if (!el) return;
  el.dataset.nod = '1';
  setTimeout(() => {
    delete el.dataset.nod;
  }, 400);
}

function refreshMarkPageKnownButton() {
  const newWords = getNewWordsOnCurrentPage();
  const btn = $('btn-mark-page-known');
  if (newWords.length > 0) {
    btn.hidden = false;
    btn.disabled = false;
    btn.textContent = `✓ 将本页 ${newWords.length} 个新词标为已认识`;
  } else {
    btn.hidden = true;
  }
}

function refreshTokenDecorations() {
  const pageBlockers = state.focusBlockersByPage.get(state.currentPage);
  document.querySelectorAll('#article-body .r-tok').forEach((el) => {
    const pos = Number(el.dataset.pos);
    const w = el.dataset.word || '';
    const lv = getTokenLevel(w);
    const fluency = getTokenFluency(w);
    el.dataset.lvl = String(lv);
    el.dataset.fluency = fluency;
    if (pageBlockers?.has(w) && lv < 4) el.dataset.blocker = '1';
    else delete el.dataset.blocker;
    if (shouldMarkSeed(state.seedCompanions.get(w), { fluency, level: lv })) {
      el.dataset.seed = '1';
    } else {
      delete el.dataset.seed;
    }
    el.classList.toggle('is-phrase', state.phraseRangeByPos.has(pos));
    const activeTokenPos = state.bubbleTarget?.token?.position ?? state.selection?.token?.position;
    el.classList.toggle(
      'is-selected',
      Boolean(
        activeTokenPos === pos ||
          (state.selection?.draftRange &&
            pos >= state.selection.draftRange.startPosition &&
            pos <= state.selection.draftRange.endPosition),
      ),
    );
    el.classList.toggle('is-phrase-anchor', state.phraseAnchorToken?.position === pos);
    el.classList.toggle('is-speaking', state.speakingPosition === pos);
  });
  refreshMarkPageKnownButton();
}

// ─── 点词查词、词组与句译交互 ────────────────────────────────────────────────

function clearSelection() {
  state.selection = null;
  $('inspector').classList.add('is-empty');
  $('inspector-empty').hidden = false;
  $('inspector-content').hidden = true;
  refreshTokenDecorations();
}

// ─── 隐式轨迹采集、轻气泡与成长对比条 ──────────────────────────────────────

function resetTrajectory() {
  state.trajectory = {
    visitedPages: new Set(),
    dwellMsPerPage: new Map(),
    lookedUpWords: new Map(),
    translatedSentences: new Set(),
    readAlongUsed: false,
    playbackRate: Number(prefs.speechRate) || 0.9,
    activePageStartedAt: 0,
    silentToastedSeeds: new Set(),
  };
}

function enterPageDwell(pageIndex) {
  state.trajectory.visitedPages.add(pageIndex);
  if (document.visibilityState !== 'hidden') {
    state.trajectory.activePageStartedAt = Date.now();
  } else {
    state.trajectory.activePageStartedAt = 0;
  }
}

function flushPageDwell() {
  const started = state.trajectory.activePageStartedAt;
  if (!started || !state.lesson) return;
  const elapsed = Math.max(0, Date.now() - started);
  const p = state.currentPage;
  const prev = state.trajectory.dwellMsPerPage.get(p) || 0;
  state.trajectory.dwellMsPerPage.set(p, prev + elapsed);
  state.trajectory.activePageStartedAt = 0;
}

function recordLookupSignal(word, tok, sentenceObj, expanded = false) {
  const k = wordKey(word);
  if (!k) return;
  const prev = state.trajectory.lookedUpWords.get(k) || {
    word: k,
    ...(tok?.baseForm && tok.baseForm !== '*' ? { baseForm: tok.baseForm } : {}),
    count: 0,
    expandedDetail: false,
    ...(sentenceObj?.sentenceIndex !== undefined ? { sentenceIndex: sentenceObj.sentenceIndex } : {}),
  };
  if (!expanded) {
    prev.count += 1;
  } else {
    if (prev.count === 0) prev.count = 1;
    prev.expandedDetail = true;
  }
  state.trajectory.lookedUpWords.set(k, prev);
  // 查词/展开词卡即反向操作：取消该词待确认的啊哈（PRD §3.3）
  cancelAhaConfirm(k);
}

function checkSilentSeedOnPageLeave(pageIndex) {
  const dwell = state.trajectory.dwellMsPerPage.get(pageIndex) || 0;
  if (dwell < 3000) return;
  const pageSentences = state.pages[pageIndex] || [];
  for (const s of pageSentences) {
    if (state.trajectory.translatedSentences.has(s.sentenceIndex)) continue;
    for (const tok of s.tokens) {
      const k = wordKey(tok.text);
      if (!state.reencounterSeeds.has(k)) continue;
      if (state.trajectory.lookedUpWords.has(k)) continue;
      if (state.trajectory.silentToastedSeeds.has(k)) continue;
      const lv = getTokenLevel(k);
      const fl = getTokenFluency(k);
      if (lv >= 3 || fl === 'fluent' || fl === 'active') continue;
      state.trajectory.silentToastedSeeds.add(k);
      showToast(`✨ 语境秒懂「${k}」，将自动晋升流畅态`);
      return;
    }
  }
}

// ─── 啊哈时刻：视线掠过 + 600ms 静默确认（PRD §3.3 / SEED-REQ-17） ──────────

function isTokenInViewport(el) {
  const rect = el.getBoundingClientRect();
  return rect.top < window.innerHeight && rect.bottom > 0;
}

/**
 * 视线掠过 ripe 词友：词元进入视口后等 AHA_CONFIRM_DELAY_MS，
 * 期间任何反向操作（点词/查词/译句/回滚/翻页）都会取消。
 */
function scheduleAhaConfirm(k, el) {
  if (!state.lesson || !state.seedCompanions.has(k)) return;
  if (state.capturedSeeds.has(k)) return;
  if (state.aha.pendingTimers.has(k)) return;
  const seed = state.seedCompanions.get(k);
  if (seed?.seedState === 'consolidating') return; // 巩固态重逢无动效

  const timer = setTimeout(() => {
    state.aha.pendingTimers.delete(k);
    void fireAha(k, seed);
  }, AHA_CONFIRM_DELAY_MS);
  state.aha.pendingTimers.set(k, timer);
}

function cancelAhaConfirm(k) {
  const timer = state.aha.pendingTimers.get(k);
  if (timer) {
    clearTimeout(timer);
    state.aha.pendingTimers.delete(k);
  }
}

function cancelAllAhaConfirms() {
  for (const timer of state.aha.pendingTimers.values()) clearTimeout(timer);
  state.aha.pendingTimers.clear();
}

/** 主动点译某句后，取消该句内所有待确认的啊哈。 */
function cancelAhaConfirmForSentence(sentenceIndex) {
  if (!Number.isInteger(sentenceIndex)) return;
  const pageSentences = state.pages[state.currentPage] || [];
  for (const s of pageSentences) {
    if (s.sentenceIndex !== sentenceIndex) continue;
    for (const tok of s.tokens) cancelAhaConfirm(wordKey(tok.text));
  }
}

/** 滚动信号：passive + rAF 节流，避免旧 iPad 掉帧（SEED-REQ-17 AC6）。 */
let ahaScrollRaf = 0;
let ahaReunionSeen = new Set();
let ahaDwellTimer = 0;

/** 当前页实时驻留：已 flush 的累积 + 本次连续观看尚未 flush 的时长（PRD §3.3-4 门控）。 */
function currentPageDwellMs() {
  const base = state.trajectory.dwellMsPerPage.get(state.currentPage) || 0;
  const started = state.trajectory.activePageStartedAt;
  return base + (started ? Date.now() - started : 0);
}

/**
 * 视口内驻留自动扫描（SEED-REQ-17 / PRD §3.3）：单页无滚动条时仅靠 scroll 事件无法触发
 * 秒懂，故以 setInterval 周期复扫；仅在当前页驻留 ≥ MIN_PAGE_DWELL_MS 后才排 600ms 静默确认，
 * 无需手动滚动也能在「驻留≥3000ms + 600ms」后触发并离线入队。翻篇/离开阅读器时 stop。
 */
function startAhaDwellScan() {
  stopAhaDwellScan();
  ahaDwellTimer = setInterval(() => {
    if (!state.lesson) return;
    if (currentPageDwellMs() < MIN_PAGE_DWELL_MS) return;
    onReaderScroll();
  }, 500);
}
function stopAhaDwellScan() {
  if (ahaDwellTimer) { clearInterval(ahaDwellTimer); ahaDwellTimer = 0; }
}

function onReaderScroll() {
  if (ahaScrollRaf) return;
  ahaScrollRaf = requestAnimationFrame(() => {
    ahaScrollRaf = 0;
    if (!state.lesson) return;
    document.querySelectorAll('#article-body .r-tok[data-seed="1"]').forEach((el) => {
      const k = el.dataset.word;
      if (!k || state.capturedSeeds.has(k) || state.aha.pendingTimers.has(k)) return;
      if (isTokenInViewport(el)) {
        // 巩固态重逢无动效（PRD §4.2）
        playSeedNodOnce(k);
        scheduleAhaConfirm(k, el);
        // seed.reunion_seen：学习者真的在纸面上认出了这个词（每词每页仅一次，避免周期扫描重复埋点）
        if (!ahaReunionSeen.has(k)) {
          ahaReunionSeen.add(k);
          const seed = state.seedCompanions.get(k);
          emitAnalytics(trackEvent, {
            name: 'seed.reunion_seen',
            word: k,
            lessonId: state.lesson.id,
            reunionCount: Number(seed?.seedMetCount || 0),
            timestamp: Date.now(),
          });
        }
      }
    });
  });
}

/** 翻页/切篇时重置每页 toast 计数与待确认计时器。 */
function resetAhaPageState() {
  cancelAllAhaConfirms();
  state.aha.toastsOnPage = 0;
  ahaReunionSeen = new Set();
}

async function fireAha(k, seed) {
  if (!state.lesson || state.capturedSeeds.has(k)) return;
  const verdict = evaluateAha({
    seedState: seed?.seedState,
    ripe: true, // 只有服务端判定 ripe 的词才会进入 seedCompanions
    sentenceTranslated: isSeedSentenceActivelyTranslated(k),
    preloadedTranslation: isSeedSentencePreloaded(k),
    lookedUp: state.trajectory.lookedUpWords.has(k),
    cardExpanded: Boolean(state.trajectory.lookedUpWords.get(k)?.expandedDetail),
    pageDwellMs: currentPageDwellMs(),
    pageHadInteraction: state.trajectory.visitedPages.size > 1 || state.trajectory.lookedUpWords.size > 0,
    alreadyCaptured: state.capturedSeeds.has(k),
  });
  if (!verdict.ok) return;

  const channel = decideAhaChannel({
    toastsOnPage: state.aha.toastsOnPage,
    lastAhaAt: state.aha.lastAhaAt,
    now: Date.now(),
  });
  if (channel === 'toast') state.aha.toastsOnPage += 1;
  state.aha.lastAhaAt = Date.now();

  const metCount = Number(seed?.seedMetCount || 0);
  const payload = {
    word: k,
    lessonId: state.lesson.id,
    pageIndex: state.currentPage,
    metCount,
    channel,
  };

  let captured = false;
  try {
    const res = await captureSeed(payload);
    captured = Boolean(res?.captured);
  } catch {
    captured = false;
  }

  if (captured) {
    state.capturedSeeds.add(k);
    state.seedCompanions.delete(k);
    playAhaCaptureAnimation(k, metCount);
    if (channel === 'toast') showToast(ahaToastText(k, metCount));
    refreshTokenDecorations();
  } else {
    // 双轨制（PRD §13-1）：失败/离线入待发队列，下次结案 commit 补账
    state.aha.queue.push(normalizeAhaEvent(payload) || payload);
  }
  emitAnalytics(trackEvent, {
    name: 'seed.aha_fired',
    word: k,
    lessonId: state.lesson.id,
    channel,
    reunionCount: metCount,
    timestamp: Date.now(),
    captured,
  });
}

/** 该词所在句是否被「主动点译」（预加载译文不算否决，见 seed-aha.js）。 */
function isSeedSentenceActivelyTranslated(k) {
  const pageSentences = state.pages[state.currentPage] || [];
  for (const s of pageSentences) {
    if (!s.tokens.some((t) => wordKey(t.text) === k)) continue;
    return state.trajectory.translatedSentences.has(s.sentenceIndex);
  }
  return false;
}

/** 该词所在句是否只有预加载译文（不否决秒懂，仅作记录）。 */
function isSeedSentencePreloaded(k) {
  const pageSentences = state.pages[state.currentPage] || [];
  for (const s of pageSentences) {
    if (!s.tokens.some((t) => wordKey(t.text) === k)) continue;
    return state.sentenceTranslations.has(s.text) && !state.trajectory.translatedSentences.has(s.sentenceIndex);
  }
  return false;
}

/** 600ms「点亮→淡出」：种子淡黄 → 收服金 → 退场为普通文本（PRD §4.2）。 */
function playAhaCaptureAnimation(k, metCount = 0) {
  const el = document.querySelector(`#article-body .r-tok[data-word="${CSS.escape(k)}"]`);
  if (!el) return;
  el.dataset.capture = '1';
  showAhaNearTag(el, `+1 词友 · 第 ${(Number(metCount) || 0) + 1} 篇`);
  setTimeout(() => {
    delete el.dataset.capture;
    refreshTokenDecorations();
  }, 600);
}

/** 近场金色微标签：fixed 定位于词元正上方，1350ms 上浮淡出后移除（REVIEW E-03/D-06）。 */
function showAhaNearTag(anchorEl, text) {
  const tag = document.createElement('div');
  tag.className = 'aha-near-tag';
  tag.textContent = text;
  document.body.appendChild(tag);
  const r = anchorEl.getBoundingClientRect();
  tag.style.left = `${Math.round(r.left + r.width / 2)}px`;
  tag.style.top = `${Math.round(r.top - 34)}px`;
  requestAnimationFrame(() => tag.classList.add('show'));
  setTimeout(() => tag.remove(), 1400);
}

/** 五件套埋点（PRD §9 / SEED-REQ-22）：本地缓冲，失败静默。 */
function trackEvent(event) {
  state.analyticsLog.push(event);
  if (state.analyticsLog.length > 200) state.analyticsLog.shift();
}

function buildTrajectoryPayload() {
  flushPageDwell();
  const dwellObj = {};
  for (const [p, ms] of state.trajectory.dwellMsPerPage.entries()) {
    dwellObj[String(p)] = Math.round(ms);
  }
  return {
    sentencesPerPage: SENTENCES_PER_PAGE,
    visitedPages: [...state.trajectory.visitedPages],
    dwellMsPerPage: dwellObj,
    lookedUpWords: [...state.trajectory.lookedUpWords.values()],
    translatedSentences: [...state.trajectory.translatedSentences],
    readAlongUsed: state.trajectory.readAlongUsed,
    playbackRate: state.trajectory.playbackRate,
  };
}

function renderRevisitBanner() {
  const banner = $('revisit-banner');
  const c = state.latestClosure;
  if (!c) {
    banner.hidden = true;
    return;
  }
  const stageNames = { 1: 'Stage 1 · 懂大意', 2: 'Stage 2 · 读通畅', 3: 'Stage 3 · 已内化' };
  const dateStr = String(c.closedAt || '').slice(5, 10).replace('-', '/');
  const prevPct = Math.round((c.estimatedUnderstanding || 0) * 100);
  const curPct = Math.round((c.currentUnderstanding || c.estimatedUnderstanding || 0) * 100);
  const leftText = `上次结案（${dateStr || '此前'}）：${stageNames[c.stage] || 'Stage ' + c.stage}（理解 ${prevPct}%，卡点 ${c.previousBlockerCount} 词）`;
  const rightText = c.revisitReady
    ? `✨ 今天重看：仅剩 ${c.currentBlockerCount} 个卡点词（理解 ${curPct}%），适合升级到 Stage ${c.suggestedNextStage || 2}`
    : `今天重看：剩余卡点 ${c.currentBlockerCount} 词（理解 ${curPct}%）`;
  banner.innerHTML = '';
  const txt = document.createElement('span');
  txt.textContent = `${leftText} → ${rightText}`;
  banner.appendChild(txt);
  if (c.revisitReady) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn chip-accent';
    // PRD §6.3：徽章文案更新为零负向措辞（SEED-REQ-20）
    btn.textContent = UPGRADE_BADGE_TEXT;
    btn.addEventListener('click', () => void openClosureDrawer());
    banner.appendChild(btn);
  }
  banner.hidden = false;
}

function hideQuickBubble() {
  const hadBubble = Boolean(state.bubbleTarget);
  state.bubbleTarget = null;
  $('quick-bubble').hidden = true;
  if (hadBubble && state.lesson) {
    refreshTokenDecorations();
  }
}

// 键盘跳转：滚动到本页下一个/上一个聚焦词汇（卡点词）并弹出其轻气泡，便于连续标记
function jumpToFocusWord(dir = 1) {
  if (!state.lesson) return;
  const tokens = [...document.querySelectorAll('#article-body .r-tok[data-blocker="1"]')]
    .filter((t) => Number(t.dataset.lvl) < 4) // 跳过已秒懂(4)/忽略(5)的词
    .sort((a, b) => Number(a.dataset.pos) - Number(b.dataset.pos));
  if (!tokens.length) { showToast('本页没有聚焦词汇'); return; }
  const cur = state.selection?.token?.position ?? state.focusCursor ?? -1;
  let idx;
  if (dir > 0) {
    idx = tokens.findIndex((t) => Number(t.dataset.pos) > cur);
    if (idx < 0) idx = 0; // 到头则回到第一个
  } else {
    idx = -1;
    for (let i = tokens.length - 1; i >= 0; i--) { if (Number(tokens[i].dataset.pos) < cur) { idx = i; break; } }
    if (idx < 0) idx = tokens.length - 1;
  }
  const el = tokens[idx];
  state.focusCursor = Number(el.dataset.pos);
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => el.click(), 300); // 滚动落定后选中该词（弹出轻气泡）
}

function positionQuickBubble(anchorEl) {
  const bubble = $('quick-bubble');
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const bw = Math.min(320, vw - 24);
  if (!anchorEl) {
    bubble.style.left = `${Math.round((vw - bw) / 2)}px`;
    bubble.style.top = `${Math.max(76, Math.round(vh - 200))}px`;
    return;
  }
  const rect = anchorEl.getBoundingClientRect();
  const left = Math.max(12, Math.min(vw - bw - 12, rect.left + rect.width / 2 - bw / 2));
  const preferBelow = rect.bottom + 170 < vh;
  const top = preferBelow ? rect.bottom + 10 : Math.max(66, rect.top - 160);
  bubble.style.left = `${Math.round(left)}px`;
  bubble.style.top = `${Math.round(top)}px`;
}

async function showQuickBubble(tok, sentObj, anchorEl) {
  if (!state.lesson) return;
  const w = wordKey(tok.text);
  const seq = ++state.bubbleReqSeq;
  state.bubbleTarget = { word: w, token: tok, sentenceObj: sentObj, anchorEl };

  $('qb-word').textContent = w;
  const reading = state.lesson.language === 'japanese' && tok.reading
    ? katakanaToHiragana(tok.reading)
    : tok.reading || '';
  $('qb-reading').textContent = reading && reading !== w ? reading : '';

  const badgeEl = $('qb-badge');
  const fluency = getTokenFluency(w);
  const seed = state.seedCompanions.get(w);
  if (seed) {
    // PRD §5.4：气泡首行溯源「🌱 老熟人 · M月D日 在《结识篇》」；
    // 巩固态重逢用温和文案，且不触发点头动效（见 scheduleAhaConfirm）。
    badgeEl.textContent = seed.seedState === 'consolidating'
      ? consolidatingBubbleText(seed)
      : reunionBadgeText(seed);
    badgeEl.hidden = false;
  } else if (fluency === 'recognizable') {
    badgeEl.textContent = '半熟待激活';
    badgeEl.hidden = false;
  } else if (fluency === 'fluent' || fluency === 'active') {
    badgeEl.textContent = '已流畅';
    badgeEl.hidden = false;
  } else {
    badgeEl.hidden = true;
  }

  const saved = state.wordDefs.get(w);
  const preloaded = state.preloadedWordDefs.get(w);
  const immediate = saved?.[0] || preloaded?.[0];
  const glossEl = $('qb-gloss');
  glossEl.textContent = immediate || '正在速查核心义项…';

  const bubble = $('quick-bubble');
  bubble.hidden = false;
  positionQuickBubble(anchorEl);

  if (immediate) return;

  try {
    const results = await lookupDictionary(w, state.lesson.language, false);
    if (seq !== state.bubbleReqSeq || state.bubbleTarget?.word !== w) return;
    const apiCard = Array.isArray(results)
      ? results.find((r) => r.type === 'api' && !r.error && Array.isArray(r.definitions) && r.definitions.length > 0)
      : null;
    if (apiCard) {
      state.preloadedWordDefs.set(w, apiCard.definitions);
      glossEl.textContent = apiCard.definitions[0];
    } else {
      glossEl.textContent = '暂无简明释义，可点下方展开词典';
    }
  } catch {
    if (seq === state.bubbleReqSeq) {
      glossEl.textContent = '速查暂不可用，可展开查看完整词卡';
    }
  }
}

function expandBubbleToInspector() {
  const bt = state.bubbleTarget;
  if (!bt || !state.lesson) return;
  recordLookupSignal(bt.word, bt.token, bt.sentenceObj, true);
  hideQuickBubble();
  state.selection = {
    word: bt.word,
    token: bt.token,
    sentenceObj: bt.sentenceObj,
    phraseObj: null,
    draftRange: null,
  };
  renderInspector();
  refreshTokenDecorations();
}

function expandTokenDirectToInspector(tok, sentObj) {
  if (!state.lesson) return;
  unlockAudioGesture();
  const w = wordKey(tok.text);
  recordLookupSignal(w, tok, sentObj, true);
  hideQuickBubble();
  if (prefs.autoSpeak) {
    const spoken = getWordPronunciationText(w, tok, state.lesson.language);
    void speakText(spoken, state.lesson.language, prefs.speechRate);
  }
  state.selection = {
    word: w,
    token: tok,
    sentenceObj: sentObj,
    phraseObj: null,
    draftRange: null,
  };
  renderInspector();
  refreshTokenDecorations();
}

function handleTokenTap(tok, sentObj, anchorEl = null) {
  unlockAudioGesture();
  // 反向操作：取消该词待确认的啊哈计时器（600ms 静默确认窗口）
  cancelAhaConfirm(wordKey(tok.text));

  // 两步点选词组模式
  if (state.phraseMode) {
    if (!state.phraseAnchorToken) {
      state.phraseAnchorToken = tok;
      $('phrase-banner-text').textContent = `起点「${tok.text}」已选，请轻触词组最后一个词`;
      refreshTokenDecorations();
      return;
    }

    const startPos = Math.min(state.phraseAnchorToken.position, tok.position);
    const endPos = Math.max(state.phraseAnchorToken.position, tok.position);
    state.phraseAnchorToken = null;
    state.phraseMode = false;
    $('phrase-banner').hidden = true;
    $('btn-phrase-mode').setAttribute('aria-pressed', 'false');

    if (startPos === endPos) {
      selectSingleToken(tok, sentObj, anchorEl);
      return;
    }

    const rangeTokens = (state.lesson?.tokens || []).filter(
      (t) => t.position >= startPos && t.position <= endPos,
    );
    const phraseText = joinSentenceTokens(rangeTokens, state.lesson.language);
    state.selection = {
      word: phraseText,
      token: tok,
      sentenceObj: sentObj,
      phraseObj: null,
      draftRange: { startPosition: startPos, endPosition: endPos, text: phraseText },
    };
    if (prefs.autoSpeak) {
      void speakText(phraseText, state.lesson.language, prefs.speechRate);
    }
    renderInspector();
    refreshTokenDecorations();
    return;
  }

  // 若该位置属于已保存词组，直接展示该词组卡片
  const existingPhrase = state.phraseRangeByPos.get(tok.position);
  if (existingPhrase) {
    hideQuickBubble();
    recordLookupSignal(existingPhrase.text, tok, sentObj, true);
    state.selection = {
      word: existingPhrase.text,
      token: tok,
      sentenceObj: sentObj,
      phraseObj: existingPhrase,
      draftRange: null,
    };
    if (prefs.autoSpeak) {
      void speakText(existingPhrase.text, state.lesson.language, prefs.speechRate);
    }
    renderInspector();
    refreshTokenDecorations();
    return;
  }

  selectSingleToken(tok, sentObj, anchorEl);
}

function getWordPronunciationText(word, tok, language) {
  if (language === 'japanese' && tok?.reading) {
    return katakanaToHiragana(tok.reading);
  }
  return word;
}

function selectSingleToken(tok, sentObj, anchorEl = null) {
  const w = wordKey(tok.text);
  recordLookupSignal(w, tok, sentObj, false);

  if (prefs.autoSpeak && state.lesson) {
    const spoken = getWordPronunciationText(w, tok, state.lesson.language);
    void speakText(spoken, state.lesson.language, prefs.speechRate);
  }

  // 保持 state.selection 与已打开的 #inspector 同步，仅在用户点「展开」/左滑/长按时再切换 #inspector
  void showQuickBubble(tok, sentObj, anchorEl);
  refreshTokenDecorations();
}

function renderInspector() {
  const sel = state.selection;
  if (!sel || !state.lesson) {
    clearSelection();
    return;
  }

  const language = state.lesson.language;
  const key = wordKey(sel.word);
  const level = state.wordLevels.get(key) ?? (sel.phraseObj?.level || 1);
  const savedDefs = state.wordDefs.get(key) || [];

  $('inspector').classList.remove('is-empty');
  $('inspector-empty').hidden = true;
  $('inspector-content').hidden = false;

  $('insp-word').textContent = sel.word;

  // 读音、词性、原形标签
  const metaEl = $('insp-meta');
  metaEl.innerHTML = '';
  if (!sel.draftRange && !sel.phraseObj && sel.token) {
    if (sel.token.reading) {
      const rSpan = document.createElement('span');
      rSpan.textContent =
        language === 'japanese' ? katakanaToHiragana(sel.token.reading) : sel.token.reading;
      metaEl.appendChild(rSpan);
    }
    if (sel.token.partOfSpeech) {
      const pos = document.createElement('span');
      pos.className = 'pos-badge';
      pos.textContent = sel.token.partOfSpeech;
      metaEl.appendChild(pos);
    }
    if (sel.token.baseForm && sel.token.baseForm !== '*' && sel.token.baseForm !== sel.word) {
      const base = document.createElement('span');
      base.textContent = `原形: ${sel.token.baseForm}`;
      metaEl.appendChild(base);
    }
  } else {
    const tag = document.createElement('span');
    tag.className = 'pos-badge';
    tag.textContent = sel.phraseObj ? '已存词组' : '所选词组';
    metaEl.appendChild(tag);
  }

  $('insp-phrase-create-wrap').hidden = !sel.draftRange;
  $('btn-delete-phrase').hidden = !sel.phraseObj;
  $('insp-levels').hidden = !!sel.draftRange;

  document.querySelectorAll('#insp-levels .lvl-btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.lvl) === level);
  });

  // 已存释义
  const defsWrap = $('insp-saved-defs');
  defsWrap.innerHTML = '';
  for (const def of savedDefs) {
    const pill = document.createElement('span');
    pill.className = 'saved-def-pill';
    pill.textContent = def;
    defsWrap.appendChild(pill);
  }
  $('input-custom-def').value = '';
  $('insp-save-msg').hidden = true;

  // 所在原句与缓存译文
  const sentText = sel.sentenceObj?.text || '';
  $('insp-sentence-section').hidden = !sentText;
  $('insp-sentence-text').textContent = sentText;
  const cachedTrans = state.sentenceTranslations.get(sentText);
  const transEl = $('insp-sentence-trans');
  if (cachedTrans) {
    transEl.textContent = cachedTrans;
    transEl.hidden = false;
  } else {
    transEl.hidden = true;
    transEl.textContent = '';
  }

  // 自动查询电脑词典
  void loadDictionaryForWord(sel.word, language, false);
}

async function loadDictionaryForWord(word, language, retry = false) {
  const seq = ++state.dictRequestSeq;
  const listEl = $('insp-dict-list');
  const retryBtn = $('btn-retry-dict');
  retryBtn.hidden = true;

  // 若预加载已备好该词的 AI 释义，立即 0ms 渲染，不再让用户干等网络
  const preloaded = !retry ? state.preloadedWordDefs.get(wordKey(word)) : null;
  if (preloaded && preloaded.length > 0) {
    renderDictionaryCards(listEl, [
      { source: 'AI翻译 (已预加载)', type: 'api', definitions: preloaded },
    ]);
    return;
  }

  listEl.innerHTML = '<div class="dict-source">正在由电脑查询词典…</div>';

  try {
    const results = await lookupDictionary(word, language, retry);
    if (seq !== state.dictRequestSeq) return;

    if (!Array.isArray(results) || results.length === 0) {
      listEl.innerHTML = '<div class="dict-source">暂无词典条目</div>';
      return;
    }

    // 顺手把查到的 AI 释义写入当前会话缓存，二次点词 0ms
    const aiItem = results.find((r) => r.type === 'api' && !r.error && Array.isArray(r.definitions) && r.definitions.length > 0 && /AI/i.test(r.source || ''));
    if (aiItem) {
      state.preloadedWordDefs.set(wordKey(word), aiItem.definitions);
    }

    const hasError = renderDictionaryCards(listEl, results);
    retryBtn.hidden = !hasError;
  } catch {
    if (seq !== state.dictRequestSeq) return;
    listEl.innerHTML = '<div class="dict-source">词典查询失败</div>';
    retryBtn.hidden = false;
  }
}

function renderDictionaryCards(listEl, results) {
  listEl.innerHTML = '';
  let hasError = false;
  for (const item of results) {
    if (item.error) hasError = true;
    const card = document.createElement('div');
    card.className = 'dict-card';

    const src = document.createElement('div');
    src.className = 'dict-source';
    src.textContent = item.source || '词典';
    card.appendChild(src);

    if (item.error) {
      const errP = document.createElement('div');
      errP.className = 'dict-row';
      errP.textContent = item.error;
      card.appendChild(errP);
    } else if (item.type === 'api' && Array.isArray(item.definitions) && item.definitions.length > 0) {
      for (const def of item.definitions) {
        const row = document.createElement('div');
        row.className = 'dict-row';
        const txt = document.createElement('span');
        txt.textContent = def;
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'dict-use-btn';
        useBtn.textContent = '+ 采纳';
        useBtn.addEventListener('click', () => {
          void handleSaveDefinition(def);
        });
        row.append(txt, useBtn);
        card.appendChild(row);
      }
    } else if (item.type === 'link' && item.url) {
      const a = document.createElement('a');
      a.className = 'dict-ext-link';
      a.href = item.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `在 ${item.source} 中打开 →`;
      card.appendChild(a);
    }
    listEl.appendChild(card);
  }
  return hasError;
}

// 标记某个词的掌握状态（乐观更新 + 落库 + 失败回滚）。openCard=true 时同步刷新完整词卡。
async function applyWordLevel(word, token, newLevel, { openCard = false } = {}) {
  if (!state.lesson) return;
  const w = wordKey(word);
  const prev = state.wordLevels.get(w) ?? 1;
  const prevFluency = state.wordFluency.get(w);

  // 乐观更新，触控/键盘零延迟反馈
  state.wordLevels.set(w, newLevel);
  state.wordFluency.set(w, levelToFluency(newLevel));
  if (openCard) renderInspector();
  refreshTokenDecorations();

  try {
    const origin = token ? { lessonId: state.lesson.id, position: token.position } : undefined;
    if (newLevel === 4) {
      await markWordKnown(w, state.lesson.language);
      if (!openCard) showToast(`「${w}」已标为秒懂掌握`);
    } else if (newLevel === 5) {
      await updateWordStatus(w, 5, state.lesson.language, origin);
      if (!openCard) showToast(`「${w}」已忽略，不再提示`);
    } else {
      await updateWordStatus(w, newLevel, state.lesson.language, origin);
    }
  } catch (err) {
    state.wordLevels.set(w, prev);
    if (prevFluency !== undefined) state.wordFluency.set(w, prevFluency);
    else state.wordFluency.delete(w);
    if (openCard) renderInspector();
    refreshTokenDecorations();
    showToast(`保存状态失败：${err.message}`);
  }
}

async function handleSetWordLevel(newLevel) {
  const sel = state.selection;
  if (!sel || !state.lesson) return;
  await applyWordLevel(sel.word, sel.token, newLevel, { openCard: true });
}

async function handleSaveDefinition(defText) {
  const sel = state.selection;
  if (!sel || !state.lesson || !defText.trim()) return;
  const clean = defText.trim();
  const w = wordKey(sel.word);
  const origin = sel.token ? { lessonId: state.lesson.id, position: sel.token.position } : undefined;

  try {
    await addWordDefinition(w, clean, state.lesson.language, origin);
    const existing = state.wordDefs.get(w) || [];
    if (!existing.includes(clean)) {
      state.wordDefs.set(w, [...existing, clean]);
    }
    if ((state.wordLevels.get(w) ?? 1) < 2) {
      state.wordLevels.set(w, 2);
      state.wordFluency.set(w, 'recognizable');
    }
    renderInspector();
    refreshTokenDecorations();
    const msgEl = $('insp-save-msg');
    msgEl.textContent = '已同步到你的生词本';
    msgEl.hidden = false;
  } catch (err) {
    showToast(`保存释义失败：${err.message}`);
  }
}

// ─── 连读与翻页控制 ──────────────────────────────────────────────────────────

function stopReadAlongIfActive() {
  if (state.stopReadAlongFn) {
    state.stopReadAlongFn();
    state.stopReadAlongFn = null;
  } else {
    stopAudio();
  }
  state.isReadingAlong = false;
  state.speakingPosition = null;
  updateReadAlongButtonUI();
  refreshTokenDecorations();
}

function updateReadAlongButtonUI() {
  const btn = $('btn-read-along');
  btn.classList.toggle('is-playing', state.isReadingAlong);
  $('read-along-icon').textContent = state.isReadingAlong ? '⏹' : '🎧';
  $('read-along-label').textContent = state.isReadingAlong ? '停止' : '连读';
}

function beginPageReadAlong(fromSentenceIndex = null) {
  if (!state.lesson) return;
  state.trajectory.readAlongUsed = true;
  state.trajectory.playbackRate = Number(prefs.speechRate) || 0.9;
  const pageSentences = state.pages[state.currentPage] || [];
  let queue = pageSentences;
  if (fromSentenceIndex !== null) {
    const idx = pageSentences.findIndex((s) => s.sentenceIndex === fromSentenceIndex);
    if (idx >= 0) queue = pageSentences.slice(idx);
  }

  state.stopReadAlongFn = startContinuousReadAlong(queue, state.lesson.language, prefs.speechRate, {
    onTokenHighlight(pos) {
      state.speakingPosition = pos;
      refreshTokenDecorations();
      if (pos !== null) {
        const tokEl = document.querySelector(`#article-body .r-tok[data-pos="${pos}"]`);
        tokEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    },
    onStateChange(playing) {
      state.isReadingAlong = playing;
      if (!playing) state.speakingPosition = null;
      updateReadAlongButtonUI();
      refreshTokenDecorations();
    },
    onError(msg) {
      showToast(msg);
    },
  });
}

// ─── 最小集预加载（生词释义 + 整句翻译 + 电脑 TTS） ─────────────────────────

function collectMinimalSetForPage(pageIndex) {
  if (!state.lesson) return { words: [], sentences: [] };
  const pageSentences = state.pages[pageIndex] || [];
  const language = state.lesson.language;
  const wordMap = new Map();
  const pageBlockers = state.focusBlockersByPage.get(pageIndex);

  for (const s of pageSentences) {
    for (const tok of s.tokens) {
      if (isNonWordToken(tok.text)) continue;
      const k = wordKey(tok.text);
      const lv = getTokenLevel(tok.text);
      const fl = getTokenFluency(tok.text);
      // 最小集原则：跳过已流畅/已认识(level>=3)和已忽略(level=5)的词
      if (lv >= 3 || fl === 'fluent' || fl === 'active') continue;
      if (wordMap.has(k)) continue;
      wordMap.set(k, {
        text: k,
        spokenText: getWordPronunciationText(k, tok, language),
        priority: (pageBlockers?.has(k) ? 2 : 0) + (state.reencounterSeeds.has(k) ? 1 : 0),
      });
    }
  }

  let words = [...wordMap.values()];
  if (prefs.focusMode && pageBlockers && pageBlockers.size > 0) {
    words.sort((a, b) => b.priority - a.priority);
    const prioritized = words.filter((w) => w.priority > 0);
    words = prioritized.length > 0 ? prioritized.slice(0, 12) : words.slice(0, 8);
  }
  const cleanWords = words.map(({ text, spokenText }) => ({ text, spokenText }));
  const sentences = pageSentences.map((s) => s.text).filter(Boolean);
  return { words: cleanWords, sentences };
}

function updatePreloadPill(mode, labelText) {
  const btn = $('btn-preload');
  const icon = $('preload-icon');
  const label = $('preload-label');
  btn.classList.toggle('is-loading', mode === 'loading');
  btn.classList.toggle('is-ready', mode === 'ready');
  icon.textContent = mode === 'ready' ? '✓' : '⚡';
  label.textContent = labelText;
}

function cancelPreload() {
  if (state.preloadAbort) {
    state.preloadAbort.abort();
    state.preloadAbort = null;
  }
  state.preloadRunning = false;
}

async function preloadSinglePage(pageIndex, signal) {
  if (!state.lesson || pageIndex < 0 || pageIndex >= state.pages.length) return false;
  if (state.preloadedPages.has(pageIndex)) return true;

  const { words, sentences } = collectMinimalSetForPage(pageIndex);
  if (words.length === 0 && sentences.length === 0) {
    state.preloadedPages.add(pageIndex);
    return true;
  }

  const language = state.lesson.language;
  const rate = prefs.speechRate;
  const res = await preloadPageMinimalSet(
    { language, rate, words, sentences, includeTranslate: true, includeTts: true },
    signal,
  );
  if (signal?.aborted) return false;

  for (const [w, defs] of Object.entries(res?.words || {})) {
    if (Array.isArray(defs) && defs.length > 0) {
      state.preloadedWordDefs.set(wordKey(w), defs);
    }
  }
  for (const [sent, trans] of Object.entries(res?.sentences || {})) {
    if (trans) state.sentenceTranslations.set(sent, trans);
  }
  primeTtsCache(language, rate, res?.tts);
  state.preloadedPages.add(pageIndex);

  // 如果用户此刻正开着某个词卡，且刚预热出该句译文或该词释义，立刻无感刷新显示
  if (state.selection) {
    const curSent = state.selection.sentenceObj?.text;
    if (curSent && state.sentenceTranslations.has(curSent)) {
      const transEl = $('insp-sentence-trans');
      if (transEl.hidden) {
        transEl.textContent = state.sentenceTranslations.get(curSent);
        transEl.hidden = false;
      }
    }
  }
  return true;
}

async function autoPreloadCurrentAndNext() {
  if (!state.lesson) return;
  cancelPreload();
  const controller = new AbortController();
  state.preloadAbort = controller;
  state.preloadRunning = true;

  const cur = state.currentPage;
  const total = state.pages.length;

  try {
    if (!state.preloadedPages.has(cur)) {
      updatePreloadPill('loading', '备课中…');
      await preloadSinglePage(cur, controller.signal);
    }
    if (controller.signal.aborted) return;
    updatePreloadPill('ready', state.preloadedPages.size >= total ? '全篇就绪' : '本页就绪');

    // 静默预热下一页，翻页即开即用
    if (cur + 1 < total && !state.preloadedPages.has(cur + 1)) {
      await preloadSinglePage(cur + 1, controller.signal);
      if (!controller.signal.aborted && state.preloadedPages.size >= total) {
        updatePreloadPill('ready', '全篇就绪');
      }
    }
  } catch {
    if (!controller.signal.aborted) {
      updatePreloadPill('idle', '预加载');
    }
  } finally {
    if (state.preloadAbort === controller) {
      state.preloadAbort = null;
      state.preloadRunning = false;
    }
  }
}

async function preloadWholeLesson() {
  if (!state.lesson) return;
  if (state.preloadRunning) {
    cancelPreload();
    updatePreloadPill(
      state.preloadedPages.has(state.currentPage) ? 'ready' : 'idle',
      state.preloadedPages.has(state.currentPage) ? '本页就绪' : '预加载',
    );
    showToast('已停止后台预加载');
    return;
  }

  const total = state.pages.length;
  if (state.preloadedPages.size >= total) {
    showToast('全篇生词释义、句译与语音均已就绪');
    return;
  }

  const controller = new AbortController();
  state.preloadAbort = controller;
  state.preloadRunning = true;

  // 从当前页开始向后逐页预加载，再补前面的页
  const order = [];
  for (let i = state.currentPage; i < total; i++) order.push(i);
  for (let i = 0; i < state.currentPage; i++) order.push(i);

  try {
    for (const pIdx of order) {
      if (controller.signal.aborted) return;
      if (state.preloadedPages.has(pIdx)) continue;
      updatePreloadPill('loading', `预加载 ${state.preloadedPages.size + 1}/${total}`);
      await preloadSinglePage(pIdx, controller.signal);
    }
    if (!controller.signal.aborted) {
      updatePreloadPill('ready', '全篇就绪');
      showToast(`全篇 ${total} 页最小集已预热完成`);
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      updatePreloadPill('idle', '重试预加载');
      showToast(`预加载中断：${err.message}`);
    }
  } finally {
    if (state.preloadAbort === controller) {
      state.preloadAbort = null;
      state.preloadRunning = false;
    }
  }
}

function goToPage(nextPage) {
  if (!state.lesson) return;
  const clamped = Math.max(0, Math.min(nextPage, state.pages.length - 1));
  if (clamped === state.currentPage) return;
  const leavingPage = state.currentPage;
  flushPageDwell();
  checkSilentSeedOnPageLeave(leavingPage);
  // 翻页即反向操作：取消上一页所有待确认的啊哈，并重置每页 toast 计数
  resetAhaPageState();
  hideQuickBubble();
  stopReadAlongIfActive();
  state.currentPage = clamped;
  enterPageDwell(clamped);
  $('mark-known-notice').textContent = '';
  renderReaderPage();
  $('reader-scroll').scrollTo({ top: 0, behavior: 'instant' });
  saveReadingBookmark();
  void autoPreloadCurrentAndNext();
}

// ─── AI 阶段性结案半屏抽屉 ─────────────────────────────────────────────────

function renderClosureSeedList() {
  const listEl = $('closure-seed-list');
  const preview = state.closurePreview;
  listEl.innerHTML = '';
  if (!preview || !preview.carryOver?.length) {
    $('closure-seed-count').textContent = '0 个';
    const empty = document.createElement('p');
    empty.className = 'closure-meta';
    empty.textContent = '本篇没有额外需要带走的半熟词，保持零负担归档即可。';
    listEl.appendChild(empty);
    return;
  }

  $('closure-seed-count').textContent = `已选 ${state.closureSelectedSeeds.size} / ${preview.maxCarryOver || 5}`;
  // 上限文案动态化（SEED-REQ-12 AC6）：默认 3 颗、硬顶 5，不再硬编码
  const capEl = $('closure-seed-cap');
  if (capEl) {
    const defaultCount = preview.carryOver.length;
    capEl.textContent = `（默认 ${Math.min(defaultCount, preview.maxCarryOver || 5)} 颗 / 上限 ${preview.maxCarryOver || 5}）`;
  }
  for (const seed of preview.carryOver) {
    const selected = state.closureSelectedSeeds.has(seed.word);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `seed-chip-row${selected ? ' is-selected' : ''}`;

    const main = document.createElement('div');
    main.className = 'seed-chip-main';
    const wEl = document.createElement('span');
    wEl.className = 'seed-chip-word';
    wEl.textContent = `${seed.word}${seed.reading ? `（${katakanaToHiragana(seed.reading)}）` : ''}${seed.definition ? ` · ${seed.definition}` : ''}`;
    const ctxEl = document.createElement('span');
    ctxEl.className = 'seed-chip-ctx';
    ctxEl.textContent = seed.sentence || seed.reason;
    main.append(wEl, ctxEl);

    const tag = document.createElement('span');
    tag.className = 'seed-chip-tag';
    tag.textContent = selected ? '✓ 带走' : '+ 选择';

    btn.append(main, tag);
    btn.addEventListener('click', () => {
      if (state.closureSelectedSeeds.has(seed.word)) {
        state.closureSelectedSeeds.delete(seed.word);
      } else {
        if (state.closureSelectedSeeds.size >= (preview.maxCarryOver || 5)) {
          showToast(`每篇最多带走 ${preview.maxCarryOver || 5} 个核心概念`);
          return;
        }
        state.closureSelectedSeeds.add(seed.word);
      }
      renderClosureSeedList();
    });
    listEl.appendChild(btn);
  }
}

function updateClosureStageSummary() {
  const base = state.closureSummaryBase || '';
  const stage = state.closureSelectedStage;
  const stageNames = { 1: 'Stage 1 · 懂大意', 2: 'Stage 2 · 读通畅', 3: 'Stage 3 · 已内化' };
  const name = stageNames[stage] || `Stage ${stage}`;
  // 后端 aiSummary 按推荐阶段生成、内嵌阶段名；切阶段时同步重写（REVIEW 04 修复）
  const rewritten = /Stage \d[^」]*/.test(base) ? base.replace(/Stage \d[^」]*/g, name) : base;
  $('closure-summary').textContent = rewritten;
  // 升高于推荐阶段 → 提示 BOSS 主旨微测门槛（PRD §7.2）
  const recommended = state.closurePreview?.recommendedStage || 1;
  const hint = $('closure-boss-hint');
  if (hint) {
    const needBoss = stage > recommended;
    hint.hidden = !needBoss;
    if (needBoss) hint.textContent = `升到 ${name} 需先通过「1 题中文主旨」微测（答错不惩罚，过两天再来）`;
  }
}

function renderClosureDrawer(preview) {
  state.closurePreview = preview;
  state.closureSelectedStage = preview.recommendedStage || 1;
  state.closureSelfRating = null;
  state.closureGistQuizCorrect = null;
  state.closureSelectedSeeds = new Set((preview.carryOver || []).map((s) => s.word));

  const pct = Math.round((preview.estimatedUnderstanding || 0) * 100);
  $('closure-meta').textContent = `已有效阅读 ${preview.pagesRead} / ${preview.totalPages} 页 · 理解估计 ${pct}% · 查词摩擦 ${preview.frictionRate}/百词`;
  state.closureSummaryBase = preview.aiSummary || '';
  $('closure-summary').textContent = preview.aiSummary;

  const silentList = preview.silentPass || [];
  const promoteCount = silentList.filter((s) => s.willPromoteToFluent).length;
  $('closure-silent-count').textContent = `${silentList.length} 词`;
  $('closure-promote-note').textContent = promoteCount > 0 ? `含 ${promoteCount} 词直接晋升流畅态` : '累计跨篇自动流畅';
  $('closure-parked-count').textContent = `${(preview.parked || []).length} 词`;

  document.querySelectorAll('[data-closure-stage]').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.closureStage) === state.closureSelectedStage);
  });
  document.querySelectorAll('[data-self-rating]').forEach((btn) => {
    btn.classList.remove('is-active');
  });
  $('closure-micro-act-box').hidden = true;
  $('closure-micro-act-box').innerHTML = '';
  $('closure-gist-quiz-box').hidden = true;
  $('closure-gist-quiz-box').innerHTML = '';
  $('btn-load-micro-act').classList.remove('is-active');
  $('btn-load-gist-quiz').classList.remove('is-active');

  renderClosureSeedList();
  updateClosureStageSummary();
}

async function openClosureDrawer() {
  if (!state.lesson) return;
  hideQuickBubble();
  const modal = $('closure-modal');
  modal.hidden = false;
  $('closure-meta').textContent = 'AI 正在汇总本篇阅读轨迹…';
  $('closure-summary').textContent = '正在整理无摩擦放行与精选带走词汇…';
  $('closure-seed-list').innerHTML = '';
  $('btn-commit-closure').disabled = true;

  try {
    const trajectory = buildTrajectoryPayload();
    const preview = await previewLessonClosure(state.lesson.id, trajectory);
    renderClosureDrawer(preview);
  } catch (err) {
    modal.hidden = true;
    showToast(`生成结案预览失败：${err.message}`);
  } finally {
    $('btn-commit-closure').disabled = false;
  }
}

async function handleCommitClosure() {
  if (!state.lesson || !state.closurePreview) return;
  const btn = $('btn-commit-closure');
  btn.disabled = true;
  btn.textContent = '正在归档快照…';
  try {
    const sameStage = state.closureSelectedStage === state.closurePreview.recommendedStage;
    // 双轨制（PRD §13-1 / SEED-REQ-11）：待发啊哈事件随结案轨迹补账
    const pendingAha = state.aha.queue.drain();
    const res = await commitLessonClosure(state.lesson.id, {
      stage: state.closureSelectedStage,
      trajectory: buildTrajectoryPayload(),
      selfRating: state.closureSelfRating,
      carryOverWords: [...state.closureSelectedSeeds],
      gistQuizCorrect: state.closureGistQuizCorrect,
      ...(sameStage && state.closurePreview.aiSummary ? { aiSummary: state.closurePreview.aiSummary } : {}),
      ...(pendingAha.length > 0 ? { pendingAhaEvents: pendingAha } : {}),
    });

    const lastRead = readStorage('langrock.ipad.lastRead', null);
    if (lastRead?.lessonId === state.lesson.id) {
      writeStorage('langrock.ipad.lastRead', null);
    }

    $('closure-modal').hidden = true;
    const promotedN = res?.promotedWords?.length || 0;
    const seedN = res?.seedWords?.length || 0;
    const msg = promotedN > 0
      ? `✓ 已按 Stage ${res.closure.stage} 结案：${promotedN} 词晋升流畅态，带走 ${seedN} 词`
      : `✓ 已按 Stage ${res.closure.stage} 体面结案，封存 ${res.parkedCount} 词（零复习压力）`;
    showToast(msg);
    // seed.carried：每个被带走的词友各记一条（PRD §9 五件套）
    for (const w of res?.seedWords || []) {
      emitAnalytics(trackEvent, {
        name: 'seed.carried',
        word: w,
        lessonId: state.lesson.id,
        timestamp: Date.now(),
      });
    }
    emitAnalytics(trackEvent, {
      name: 'closure.committed',
      lessonId: state.lesson.id,
      stage: res?.closure?.stage,
      promotedWords: promotedN,
      seedWords: seedN,
      timestamp: Date.now(),
    });
    emitAnalytics(trackEvent, {
      name: 'closure.effective',
      lessonId: state.lesson.id,
      effectiveClosure: Boolean(res?.effectiveClosure),
      timestamp: Date.now(),
    });
    if (res?.bossGate && res.bossGate.passed === false) {
      showToast(res.bossGate.message || '主线还没完全抓住，过两天再来');
    }
    await openLibrary();
  } catch (err) {
    showToast(`结案保存失败：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '确认结案，交给 AI 收尾';
  }
}

async function handleLoadMicroActivation() {
  if (!state.lesson || !state.closurePreview) return;
  const box = $('closure-micro-act-box');
  const toggleBtn = $('btn-load-micro-act');
  if (!box.hidden) {
    box.hidden = true;
    toggleBtn.classList.remove('is-active');
    return;
  }
  const seeds = (state.closurePreview.carryOver || [])
    .filter((s) => state.closureSelectedSeeds.has(s.word))
    .slice(0, 2)
    .map((s) => ({
      word: s.word,
      reading: s.reading,
      gloss: s.definition,
      sentence: s.sentence,
    }));
  if (seeds.length === 0) {
    showToast('请先在上方保留至少 1 个带走词');
    return;
  }

  toggleBtn.classList.add('is-active');
  box.hidden = false;
  box.innerHTML = '<div>正在生成 10 秒换场景微活用卡…</div>';
  try {
    const res = await generateMicroActivation(state.lesson.id, seeds);
    const cards = res?.cards || [];
    if (cards.length === 0) {
      box.innerHTML = '<div>暂无可用微活用卡</div>';
      return;
    }
    box.innerHTML = '';
    for (const card of cards) {
      const wrap = document.createElement('div');
      wrap.style.display = 'grid';
      wrap.style.gap = '6px';
      const clozeEl = document.createElement('div');
      clozeEl.style.fontWeight = '700';
      clozeEl.textContent = card.clozeSentence;
      const hintEl = document.createElement('div');
      hintEl.className = 'closure-meta';
      hintEl.textContent = `提示：${card.gloss}`;
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.gap = '8px';
      const speakBtn = document.createElement('button');
      speakBtn.type = 'button';
      speakBtn.className = 'chip-btn';
      speakBtn.textContent = '🔊 听整句';
      speakBtn.addEventListener('click', () => void speakText(card.freshSentence, state.lesson.language, prefs.speechRate));
      const revealBtn = document.createElement('button');
      revealBtn.type = 'button';
      revealBtn.className = 'chip-btn chip-accent';
      revealBtn.textContent = '轻触揭晓';
      const ansEl = document.createElement('div');
      ansEl.hidden = true;
      const ansStrong = document.createElement('strong');
      ansStrong.textContent = card.freshSentence;
      const ansTrans = document.createElement('div');
      ansTrans.className = 'closure-meta';
      ansTrans.textContent = card.freshTranslation;
      ansEl.append(ansStrong, ansTrans);
      revealBtn.addEventListener('click', () => {
        ansEl.hidden = false;
        clozeEl.textContent = card.freshSentence;
      });
      row.append(speakBtn, revealBtn);
      wrap.append(clozeEl, hintEl, row, ansEl);
      box.appendChild(wrap);
    }
  } catch (err) {
    box.innerHTML = '';
    const errEl = document.createElement('div');
    errEl.textContent = `生成失败：${err.message}`;
    box.appendChild(errEl);
  }
}

async function handleLoadGistQuiz() {
  if (!state.lesson) return;
  const box = $('closure-gist-quiz-box');
  const toggleBtn = $('btn-load-gist-quiz');
  if (!box.hidden) {
    box.hidden = true;
    toggleBtn.classList.remove('is-active');
    return;
  }
  toggleBtn.classList.add('is-active');
  box.hidden = false;
  box.innerHTML = '<div>正在生成 1 题中文主旨微测…</div>';
  try {
    const res = await getClosureGistQuiz(state.lesson.id);
    const quiz = res?.quiz;
    if (!quiz) {
      box.innerHTML = '<div>暂无法生成主旨微测</div>';
      return;
    }
    box.innerHTML = '';
    const qEl = document.createElement('div');
    qEl.style.fontWeight = '700';
    qEl.textContent = quiz.question;
    box.appendChild(qEl);

    const expEl = document.createElement('div');
    expEl.className = 'closure-meta';
    expEl.hidden = true;

    const btns = [];
    quiz.options.forEach((opt, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quiz-opt-btn';
      b.textContent = opt;
      b.addEventListener('click', async () => {
        btns.forEach((x) => { x.disabled = true; });
        try {
          const ans = await answerClosureGistQuiz(state.lesson.id, idx);
          state.closureGistQuizCorrect = !!ans.correct;
          b.classList.add(ans.correct ? 'is-correct' : 'is-wrong');
          if (!ans.correct && btns[ans.answerIndex]) {
            btns[ans.answerIndex].classList.add('is-correct');
          }
          expEl.textContent = `${ans.correct ? '✓ 理解准确！' : '参考解析：'}${ans.explanation}`;
          expEl.hidden = false;
        } catch (err) {
          btns.forEach((x) => { x.disabled = false; });
          expEl.textContent = `判分失败：${err.message}`;
          expEl.hidden = false;
        }
      });
      btns.push(b);
      box.appendChild(b);
    });
    box.appendChild(expEl);
  } catch (err) {
    box.innerHTML = '';
    const errEl = document.createElement('div');
    errEl.textContent = `生成失败：${err.message}`;
    box.appendChild(errEl);
  }
}

// ─── 事件绑定 ────────────────────────────────────────────────────────────────

function bindEvents() {
  // 全局首次指针交互即解锁 WebKit 单例音频
  document.addEventListener('pointerdown', () => unlockAudioGesture(), { passive: true, once: true });

  // 登录表单
  $('auth-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    unlockAudioGesture();
    const username = $('auth-username').value.trim();
    const password = $('auth-password').value;
    if (!username || !password) return;
    $('auth-submit').disabled = true;
    $('auth-error').hidden = true;
    try {
      const res = state.setupRequired
        ? await registerFirstAdmin(username, password)
        : await login(username, password);
      state.user = res.user;
      state.setupRequired = false;
      await enterAfterAuth();
    } catch (err) {
      renderAuthScreen(err.message);
    } finally {
      $('auth-submit').disabled = false;
    }
  });

  // 退出登录
  $('btn-logout').addEventListener('click', async () => {
    await logout().catch(() => {});
    state.user = null;
    const auth = await getAuthMe().catch(() => ({ setupRequired: false }));
    state.setupRequired = !!auth.setupRequired;
    renderAuthScreen();
  });

  // 书架日夜快速切换
  $('btn-lib-theme').addEventListener('click', () => {
    prefs.paper = prefs.paper === 'dark' ? 'warm' : 'dark';
    applyPrefs();
  });

  // 书架搜索与筛选
  let searchDebounce = null;
  $('lib-search').addEventListener('input', (ev) => {
    const val = ev.target.value.trim();
    $('btn-clear-search').hidden = !val;
    if (searchDebounce) clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      state.search = val;
      void reloadLessons(false);
    }, 260);
  });

  $('btn-clear-search').addEventListener('click', () => {
    $('lib-search').value = '';
    $('btn-clear-search').hidden = true;
    state.search = '';
    void reloadLessons(false);
  });

  document.querySelectorAll('#lib-stage-tabs [data-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.closureStage = btn.dataset.stage;
      document.querySelectorAll('#lib-stage-tabs [data-stage]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.stage === state.closureStage),
      );
      void reloadLessons(false);
    });
  });

  document.querySelectorAll('[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sort = btn.dataset.sort;
      document.querySelectorAll('[data-sort]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.sort === state.sort),
      );
      void reloadLessons(false);
    });
  });

  $('lib-level').addEventListener('change', (ev) => {
    state.level = ev.target.value;
    void reloadLessons(false);
  });

  $('btn-load-more').addEventListener('click', () => {
    if (!state.loadingLessons && state.nextCursor) {
      void reloadLessons(true);
    }
  });

  // 阅读器顶栏动作
  $('btn-back-library').addEventListener('click', () => {
    void openLibrary();
  });

  $('btn-preload').addEventListener('click', () => {
    unlockAudioGesture();
    void preloadWholeLesson();
  });

  $('btn-open-closure').addEventListener('click', () => {
    unlockAudioGesture();
    void openClosureDrawer();
  });

  $('btn-footer-closure').addEventListener('click', () => {
    unlockAudioGesture();
    void openClosureDrawer();
  });

  $('btn-focus-mode').addEventListener('click', () => {
    prefs.focusMode = !prefs.focusMode;
    applyPrefs();
    renderReaderPage();
  });

  $('btn-close-closure').addEventListener('click', () => {
    $('closure-modal').hidden = true;
  });

  document.querySelectorAll('[data-closure-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.closureSelectedStage = Number(btn.dataset.closureStage) || 1;
      document.querySelectorAll('[data-closure-stage]').forEach((b) =>
        b.classList.toggle('is-active', Number(b.dataset.closureStage) === state.closureSelectedStage),
      );
      updateClosureStageSummary();
    });
  });

  document.querySelectorAll('[data-self-rating]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.selfRating;
      state.closureSelfRating = state.closureSelfRating === val ? null : val;
      document.querySelectorAll('[data-self-rating]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.selfRating === state.closureSelfRating),
      );
    });
  });

  $('btn-load-micro-act').addEventListener('click', () => void handleLoadMicroActivation());
  $('btn-load-gist-quiz').addEventListener('click', () => void handleLoadGistQuiz());
  $('btn-commit-closure').addEventListener('click', () => void handleCommitClosure());

  // 轻气泡交互
  $('btn-qb-close').addEventListener('click', () => hideQuickBubble());
  $('btn-qb-ignore').addEventListener('click', () => {
    const bt = state.bubbleTarget;
    if (!bt || !state.lesson) return;
    hideQuickBubble();
    void applyWordLevel(bt.word, bt.token, 5, { openCard: false });
  });
  $('btn-qb-speak').addEventListener('click', () => {
    const bt = state.bubbleTarget;
    if (!bt || !state.lesson) return;
    const spoken = getWordPronunciationText(bt.word, bt.token, state.lesson.language);
    void speakText(spoken, state.lesson.language, prefs.speechRate);
  });
  $('btn-qb-expand').addEventListener('click', () => expandBubbleToInspector());
  $('btn-qb-known').addEventListener('click', async () => {
    const bt = state.bubbleTarget;
    if (!bt || !state.lesson) return;
    const w = bt.word;
    const prevLevel = state.wordLevels.get(w);
    const prevFluency = state.wordFluency.get(w);
    state.wordLevels.set(w, 4);
    state.wordFluency.set(w, 'active');
    hideQuickBubble();
    refreshTokenDecorations();
    try {
      await markWordKnown(w, state.lesson.language);
      // 秒懂掌握不计入本次查词摩擦
      const entry = state.trajectory.lookedUpWords.get(w);
      if (entry) {
        if (entry.count <= 1 && !entry.expandedDetail) {
          state.trajectory.lookedUpWords.delete(w);
        } else if (entry.count > 1) {
          entry.count -= 1;
        }
      }
      showToast(`「${w}」已标为秒懂掌握`);
    } catch (err) {
      if (prevLevel !== undefined) state.wordLevels.set(w, prevLevel);
      else state.wordLevels.delete(w);
      if (prevFluency !== undefined) state.wordFluency.set(w, prevFluency);
      else state.wordFluency.delete(w);
      refreshTokenDecorations();
      showToast(`保存失败：${err.message}`);
    }
  });

  // 轻气泡向左滑直接展开完整词卡（PRD 6 #2）
  let qbTouchX = 0;
  let qbTouchY = 0;
  $('quick-bubble').addEventListener(
    'touchstart',
    (ev) => {
      if (ev.touches.length !== 1) return;
      qbTouchX = ev.touches[0].clientX;
      qbTouchY = ev.touches[0].clientY;
    },
    { passive: true },
  );
  $('quick-bubble').addEventListener(
    'touchend',
    (ev) => {
      if (ev.changedTouches.length !== 1) return;
      const dx = ev.changedTouches[0].clientX - qbTouchX;
      const dy = ev.changedTouches[0].clientY - qbTouchY;
      if (dx < -48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        expandBubbleToInspector();
      }
    },
    { passive: true },
  );

  document.addEventListener('visibilitychange', () => {
    if (!$('view-reader').hidden && state.lesson) {
      if (document.visibilityState === 'hidden') {
        flushPageDwell();
      } else {
        enterPageDwell(state.currentPage);
      }
    }
  });

  $('btn-read-along').addEventListener('click', () => {
    unlockAudioGesture();
    if (state.isReadingAlong) {
      stopReadAlongIfActive();
    } else {
      beginPageReadAlong(state.selection?.sentenceObj?.sentenceIndex ?? null);
    }
  });

  $('btn-toggle-ruby').addEventListener('click', () => {
    prefs.rubyEnabled = !prefs.rubyEnabled;
    applyPrefs();
    if (prefs.rubyEnabled && state.readingAidsByPos.size === 0) {
      void loadLessonRubyAids();
    } else {
      renderReaderPage();
    }
  });

  $('btn-phrase-mode').addEventListener('click', () => {
    state.phraseMode = !state.phraseMode;
    state.phraseAnchorToken = null;
    $('btn-phrase-mode').setAttribute('aria-pressed', String(state.phraseMode));
    $('phrase-banner').hidden = !state.phraseMode;
    $('phrase-banner-text').textContent = '请轻触词组的第一个词';
    refreshTokenDecorations();
  });

  $('btn-cancel-phrase').addEventListener('click', () => {
    state.phraseMode = false;
    state.phraseAnchorToken = null;
    $('btn-phrase-mode').setAttribute('aria-pressed', 'false');
    $('phrase-banner').hidden = true;
    refreshTokenDecorations();
  });

  $('btn-appearance').addEventListener('click', (ev) => {
    ev.stopPropagation();
    const pop = $('appearance-popover');
    const nextOpen = pop.hidden;
    pop.hidden = !nextOpen;
    $('btn-appearance').setAttribute('aria-expanded', String(nextOpen));
  });

  $('appearance-popover').addEventListener('click', (ev) => ev.stopPropagation());

  $('btn-toggle-dock').addEventListener('click', () => {
    prefs.dockCollapsed = !prefs.dockCollapsed;
    applyPrefs();
  });

  // Aa 面板内各项设置
  document.querySelectorAll('[data-paper-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.paper = btn.dataset.paperOpt;
      applyPrefs();
    });
  });

  $('btn-font-dec').addEventListener('click', () => {
    prefs.fontSize = Math.max(17, prefs.fontSize - 2);
    applyPrefs();
  });

  $('btn-font-inc').addEventListener('click', () => {
    prefs.fontSize = Math.min(34, prefs.fontSize + 2);
    applyPrefs();
  });

  document.querySelectorAll('[data-font-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.fontFamily = btn.dataset.fontOpt;
      applyPrefs();
    });
  });

  document.querySelectorAll('[data-lh-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.lineHeight = btn.dataset.lhOpt;
      applyPrefs();
    });
  });

  document.querySelectorAll('[data-mark-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.markStyle = btn.dataset.markOpt;
      applyPrefs();
    });
  });

  document.querySelectorAll('[data-rate-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.speechRate = Number(btn.dataset.rateOpt);
      applyPrefs();
    });
  });

  $('chk-autospeak').addEventListener('change', (ev) => {
    prefs.autoSpeak = ev.target.checked;
    applyPrefs();
  });

  $('chk-focus-mode').addEventListener('change', (ev) => {
    prefs.focusMode = ev.target.checked;
    applyPrefs();
    renderReaderPage();
  });

  $('chk-adaptive-ruby').addEventListener('change', (ev) => {
    prefs.adaptiveRuby = ev.target.checked;
    applyPrefs();
    renderReaderPage();
  });

  // 点击空白处收起 Aa 面板、轻气泡或取消竖屏词卡
  $('reader-scroll').addEventListener('click', () => {
    if (!$('appearance-popover').hidden) {
      $('appearance-popover').hidden = true;
      $('btn-appearance').setAttribute('aria-expanded', 'false');
      return;
    }
    if (!$('quick-bubble').hidden) {
      hideQuickBubble();
      return;
    }
    if (window.innerWidth < 960 && state.selection) {
      clearSelection();
    }
  });

  // 左右轻扫翻页（iPad 手势）
  let touchStartX = 0;
  let touchStartY = 0;
  $('reader-scroll').addEventListener(
    'touchstart',
    (ev) => {
      if (ev.touches.length !== 1) return;
      touchStartX = ev.touches[0].clientX;
      touchStartY = ev.touches[0].clientY;
    },
    { passive: true },
  );
  $('reader-scroll').addEventListener(
    'touchend',
    (ev) => {
      if (ev.changedTouches.length !== 1) return;
      const dx = ev.changedTouches[0].clientX - touchStartX;
      const dy = ev.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 72 && Math.abs(dx) > Math.abs(dy) * 1.8) {
        if (dx < 0) goToPage(state.currentPage + 1);
        else goToPage(state.currentPage - 1);
      }
    },
    { passive: true },
  );

  // 啊哈「视线掠过」信号：passive + rAF 节流（SEED-REQ-17 AC6）
  $('reader-scroll').addEventListener('scroll', onReaderScroll, { passive: true });

  // 翻页与批量标为已认识
  $('btn-prev-page').addEventListener('click', () => goToPage(state.currentPage - 1));
  $('btn-next-page').addEventListener('click', () => goToPage(state.currentPage + 1));

  $('btn-mark-page-known').addEventListener('click', async () => {
    if (!state.lesson) return;
    const words = getNewWordsOnCurrentPage();
    if (words.length === 0) return;
    const btn = $('btn-mark-page-known');
    btn.disabled = true;
    btn.textContent = '正在保存…';
    try {
      await batchUpdateWordStatus(words, 4, state.lesson.language);
      for (const w of words) {
        state.wordLevels.set(w, 4);
        state.wordFluency.set(w, 'active');
      }
      refreshTokenDecorations();
      $('mark-known-notice').textContent = `已将本页 ${words.length} 个词标为已认识`;
    } catch (err) {
      btn.disabled = false;
      refreshMarkPageKnownButton();
      showToast(`批量保存失败：${err.message}`);
    }
  });

  // 词卡检视面板内交互
  $('btn-close-inspector').addEventListener('click', () => clearSelection());

  $('btn-speak-word').addEventListener('click', () => {
    const sel = state.selection;
    if (!sel || !state.lesson) return;
    const spoken =
      sel.draftRange || sel.phraseObj
        ? sel.word
        : getWordPronunciationText(sel.word, sel.token, state.lesson.language);
    void speakText(spoken, state.lesson.language, prefs.speechRate);
  });

  document.querySelectorAll('#insp-levels .lvl-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      void handleSetWordLevel(Number(btn.dataset.lvl));
    });
  });
  $('btn-insp-ignore').addEventListener('click', () => {
    void handleSetWordLevel(5);
  });

  $('form-custom-def').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const val = $('input-custom-def').value;
    if (val.trim()) void handleSaveDefinition(val);
  });

  $('btn-create-phrase').addEventListener('click', async () => {
    const sel = state.selection;
    if (!sel?.draftRange || !state.lesson) return;
    try {
      const created = await createPhrase({
        lessonId: state.lesson.id,
        startPosition: sel.draftRange.startPosition,
        endPosition: sel.draftRange.endPosition,
        language: state.lesson.language,
      });
      state.phrases.push(created);
      rebuildPhraseMap();
      state.selection = {
        ...sel,
        word: created.text,
        phraseObj: created,
        draftRange: null,
      };
      renderInspector();
      refreshTokenDecorations();
      showToast('已保存词组');
    } catch (err) {
      showToast(`创建词组失败：${err.message}`);
    }
  });

  $('btn-delete-phrase').addEventListener('click', async () => {
    const sel = state.selection;
    if (!sel?.phraseObj) return;
    try {
      await deletePhrase(sel.phraseObj.id);
      state.phrases = state.phrases.filter((p) => p.id !== sel.phraseObj.id);
      rebuildPhraseMap();
      clearSelection();
      showToast('已移除词组');
    } catch (err) {
      showToast(`删除失败：${err.message}`);
    }
  });

  $('btn-speak-sentence').addEventListener('click', () => {
    const sent = state.selection?.sentenceObj?.text;
    if (sent && state.lesson) {
      void speakText(sent, state.lesson.language, prefs.speechRate);
    }
  });

  $('btn-readalong-from-here').addEventListener('click', () => {
    const sIdx = state.selection?.sentenceObj?.sentenceIndex;
    if (sIdx !== undefined) {
      if (prefs.dockCollapsed === false && window.innerWidth < 960) {
        clearSelection();
      }
      beginPageReadAlong(sIdx);
    }
  });

  $('btn-translate-sentence').addEventListener('click', async () => {
    const sent = state.selection?.sentenceObj?.text;
    const sIdx = state.selection?.sentenceObj?.sentenceIndex;
    if (!sent || !state.lesson) return;
    if (Number.isInteger(sIdx)) state.trajectory.translatedSentences.add(sIdx);
    // 主动点句译是秒懂否决项：取消该句内所有待确认的啊哈
    cancelAhaConfirmForSentence(sIdx);
    const transEl = $('insp-sentence-trans');
    if (state.sentenceTranslations.has(sent)) {
      transEl.textContent = state.sentenceTranslations.get(sent);
      transEl.hidden = false;
      return;
    }
    transEl.textContent = '电脑正在翻译整句…';
    transEl.hidden = false;
    try {
      const res = await translateSentence(sent, state.lesson.language);
      state.sentenceTranslations.set(sent, res.translation);
      if (state.selection?.sentenceObj?.text === sent) {
        transEl.textContent = res.translation;
      }
    } catch (err) {
      transEl.textContent = `翻译失败：${err.message}`;
    }
  });

  $('btn-retry-dict').addEventListener('click', () => {
    if (state.selection && state.lesson) {
      void loadDictionaryForWord(state.selection.word, state.lesson.language, true);
    }
  });

  // 快捷导入弹窗
  $('btn-open-import').addEventListener('click', () => {
    if (state.selectedLang && LANG_META[state.selectedLang]) {
      $('import-lang').value = state.selectedLang;
    }
    $('import-error').hidden = true;
    $('import-modal').hidden = false;
  });

  // 词友记入口：书架横幅 + 返回书架
  $('btn-open-journal').addEventListener('click', () => void openJournal('carrying'));
  $('btn-back-library-from-journal').addEventListener('click', () => void openLibrary());
  document.querySelectorAll('[data-journal-tab]').forEach((btn) => {
    btn.addEventListener('click', () => void openJournal(btn.dataset.journalTab));
  });

  const closeImport = () => {
    $('import-modal').hidden = true;
  };
  $('btn-close-import').addEventListener('click', closeImport);
  $('btn-cancel-import').addEventListener('click', closeImport);

  document.querySelectorAll('[data-import-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.importTab = btn.dataset.importTab;
      document.querySelectorAll('[data-import-tab]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.importTab === state.importTab),
      );
      const isText = state.importTab === 'text';
      const isYt = state.importTab === 'youtube';
      $('import-url-wrap').hidden = isText;
      $('import-text-wrap').hidden = !isText;
      $('import-title-wrap').hidden = isYt;
      $('import-url-label').textContent = isYt ? 'YouTube 视频链接或 ID' : '网页文章地址';
      $('import-url').type = isYt ? 'text' : 'url';
      $('import-url').placeholder = isYt
        ? 'https://www.youtube.com/watch?v=...'
        : 'https://...';
    });
  });

  $('import-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    unlockAudioGesture();
    const language = $('import-lang').value;
    const title = $('import-title').value.trim();
    const urlVal = $('import-url').value.trim();
    const textVal = $('import-text').value.trim();
    const errEl = $('import-error');
    const submitBtn = $('btn-submit-import');

    errEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '电脑正在抓取与分词…';

    try {
      let lessonId = null;
      if (state.importTab === 'url') {
        if (!urlVal) throw new Error('请输入网页链接');
        const created = await importWebUrl({ url: urlVal, language, title });
        lessonId = created.id;
      } else if (state.importTab === 'youtube') {
        if (!urlVal) throw new Error('请输入 YouTube 视频链接或 ID');
        const courseId = LANG_META[language]?.courseId || 'ja';
        const res = await importYoutube({ video: urlVal, courseId });
        lessonId = res.lesson?.id;
      } else {
        if (!textVal) throw new Error('请粘贴文章正文');
        const created = await importPasteText({ text: textVal, language, title });
        lessonId = created.id;
      }

      $('import-url').value = '';
      $('import-text').value = '';
      $('import-title').value = '';
      closeImport();

      if (lessonId) {
        await openLessonById(lessonId, 0);
      } else {
        await openLibrary();
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '由电脑抓取并打开';
    }
  });

  // 妙控键盘 / 外接键盘快捷键适配
  document.addEventListener('keydown', (ev) => {
    if ($('view-reader').hidden) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      goToPage(state.currentPage + 1);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      goToPage(state.currentPage - 1);
    } else if (ev.key === 'Escape') {
      if (!$('closure-modal').hidden) {
        $('closure-modal').hidden = true;
      } else if (!$('quick-bubble').hidden) {
        hideQuickBubble();
      } else if (!$('appearance-popover').hidden) {
        $('appearance-popover').hidden = true;
      } else if (state.selection) {
        clearSelection();
      }
    } else if (['1', '2', '3', '4', '5', 'k', 'K'].includes(ev.key)) {
      // 数字键 1–4 = 定级；5 = 忽略；K = 秒懂（等级4）。作用于当前选中词；若只弹了轻气泡，则标记气泡里的词（无需展开完整词卡）。
      const level = (ev.key === 'k' || ev.key === 'K') ? 4 : Number(ev.key);
      const sel = state.selection;
      if (sel && !sel.draftRange) {
        ev.preventDefault();
        void handleSetWordLevel(level);
      } else if (state.bubbleTarget) {
        ev.preventDefault();
        const bt = state.bubbleTarget;
        hideQuickBubble();
        void applyWordLevel(bt.word, bt.token, level, { openCard: false });
      }
    } else if (ev.key === 'n' || ev.key === 'N') {
      ev.preventDefault();
      jumpToFocusWord(ev.key === 'n' ? 1 : -1);
    }
  });
}

void boot();
