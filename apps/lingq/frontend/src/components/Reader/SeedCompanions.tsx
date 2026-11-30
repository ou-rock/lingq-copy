// 词友陪伴与啊哈时刻（Seed Companion & Aha Loop）—— Web 端词友子组件。
// 纯判定/文案函数与展示组件放在一起，与 iPad 端 shell/public/ipad/seed-aha.js
// 保持同一口径，避免双端漂移。
// 依据：PRD §3.3（秒懂五条）、§4.2/§4.3（动效与稀缺）、§5.3/§5.4（词友记与老熟人）、
//       §9（事件契约）；SRS SEED-REQ-16/22。

import { useMemo, useState } from 'react';
import type { CompanionItem, LessonSeedItem } from '../../api/client';

export type { LessonSeedItem };

export const AHA_CONFIRM_DELAY_MS = 600;
export const MIN_PAGE_DWELL_MS = 3000;
export const AHA_SILENT_COOLDOWN_MS = 90000;
/** 每页至多 1 次 toast 级兑付（PRD §4.3）。 */
export const TOASTS_PER_PAGE = 1;

export const AHA_ELIGIBLE_STATES = ['awaiting', 'consolidating', 'reunion'] as const;

/** 词友记「陪伴中」覆盖的状态（PRD §3.4）。 */
export const CARRYING_STATES = ['awaiting', 'reunion', 'consolidating'] as const;

/**
 * 秒懂判定五条（PRD §3.3 / SRS §4.2）。
 * 第 2 条的 `preloadedTranslation`（自动预加载译文）不否决，只有主动点译否决。
 */
export function evaluateAha(input: {
  seedState?: string;
  ripe?: boolean;
  sentenceTranslated?: boolean;
  preloadedTranslation?: boolean;
  lookedUp?: boolean;
  cardExpanded?: boolean;
  pageDwellMs?: number;
  pageHadInteraction?: boolean;
  alreadyCaptured?: boolean;
}): { ok: boolean; reason?: string } {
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

  if (alreadyCaptured || seedState === 'captured') return { ok: false, reason: 'already-captured' };
  if (!ripe) return { ok: false, reason: 'not-ripe' };
  if (!AHA_ELIGIBLE_STATES.includes(seedState as never)) {
    return { ok: false, reason: 'state-not-eligible' };
  }
  if (sentenceTranslated) return { ok: false, reason: 'sentence-translated' };
  if (lookedUp || cardExpanded) return { ok: false, reason: 'looked-up' };
  if (!(pageDwellMs >= MIN_PAGE_DWELL_MS || pageHadInteraction)) {
    return { ok: false, reason: 'dwell-too-short' };
  }
  void preloadedTranslation;
  return { ok: true };
}

/** 兑付频度与稀缺（PRD §4.3）：每页第 2 起、90s 内连击，降级 silent。 */
export function decideAhaChannel(input: {
  toastsOnPage?: number;
  lastAhaAt?: number;
  now?: number;
}): 'toast' | 'silent' {
  const { toastsOnPage = 0, lastAhaAt = 0, now = 0 } = input || {};
  if (toastsOnPage >= TOASTS_PER_PAGE) return 'silent';
  if (lastAhaAt > 0 && now - lastAhaAt < AHA_SILENT_COOLDOWN_MS) return 'silent';
  return 'toast';
}

/** data-seed 标记条件：仅 ripe 词友 + 未流畅/未认识。 */
export function shouldMarkSeed(
  seed: LessonSeedItem | null | undefined,
  wordState: { fluency?: string; level?: number },
): boolean {
  if (!seed) return false;
  const { fluency = 'blind', level = 1 } = wordState || {};
  if (fluency === 'fluent' || fluency === 'active') return false;
  if (level >= 3) return false;
  return true;
}

/** 「M月D日」展示（与 iPad 端同一口径）。 */
export function formatSeedDate(iso: string | null | undefined): string {
  const raw = String(iso || '').trim();
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!m) return '';
  return `${Number(m[2])}月${Number(m[3])}日`;
}

/** 「第 N 篇」= seed_met_count + 1（结识篇计第 1 篇，禁止差一）。 */
export function companionOrdinal(seedMetCount: number): number {
  return (Number(seedMetCount) || 0) + 1;
}

/**
 * tooltip 首行（PRD §5.4）：`老熟人 · M月D日 在《结识篇》`。
 * 同时接受 `carriedAt`（词友记条目）与 `seedCarriedAt`（本篇下发）两种字段名，
 * 与 iPad 端 seed-aha.js 保持同一口径。
 */
export function reunionBadgeText(
  seed: { carriedAt?: string; seedCarriedAt?: string; originLessonTitle?: string } | null | undefined,
): string {
  const date = formatSeedDate(seed?.carriedAt ?? seed?.seedCarriedAt);
  const title = String(seed?.originLessonTitle || '').trim();
  const datePart = date ? ` · ${date}` : '';
  const titlePart = title ? ` 在《${title}》` : '';
  return `老熟人${datePart}${titlePart}`;
}

/** 巩固态重逢 tooltip：温和、不惩罚。 */
export function consolidatingBadgeText(
  seed: { carriedAt?: string; seedCarriedAt?: string; originLessonTitle?: string } | null | undefined,
): string {
  const date = formatSeedDate(seed?.carriedAt ?? seed?.seedCarriedAt);
  const title = String(seed?.originLessonTitle || '').trim();
  return `这个词你${date ? ` ${date}` : ''}${title ? ` 在《${title}》` : ''}见过，再给它一次机会`;
}

/** 啊哈 toast 文案：始终指向「你和它的关系」，零外部积分句式。 */
export function ahaToastText(word: string, seedMetCount: number): string {
  return `✨ 秒懂『${word}』！这是你和它的第 ${companionOrdinal(seedMetCount)} 篇`;
}

/** 五件套埋点事件名（PRD §9；seed.retired 仅服务端）。 */
export const ANALYTICS_EVENTS = [
  'seed.carried',
  'seed.reunion_seen',
  'seed.aha_fired',
  'closure.committed',
  'closure.effective',
] as const;

/** 埋点本地缓冲（OQ-02 决策：不开 /reader/api/events，指标由既有表推导）。 */
const ANALYTICS_STORAGE_KEY = 'langrock.reader.seedAnalytics.v1';
const ANALYTICS_BUFFER_LIMIT = 200;

/** 发射失败静默，绝不阻塞阅读主流程（SEED-REQ-22 AC4）。 */
export function trackSeedEvent(event: { name: string; [key: string]: unknown }): boolean {
  try {
    const raw = window.localStorage.getItem(ANALYTICS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    list.push(event);
    while (list.length > ANALYTICS_BUFFER_LIMIT) list.shift();
    window.localStorage.setItem(ANALYTICS_STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** 词卡「它的轨迹」折叠区（PRD §5.3 / SEED-REQ-16）。 */
export function CompanionLineage({
  companion,
  dark,
}: {
  companion: CompanionItem;
  dark: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useMemo(
    () => ({
      backgroundColor: dark ? 'rgba(232,179,60,0.10)' : '#fdf6e6',
      borderColor: dark ? 'rgba(232,179,60,0.35)' : '#e8cf9a',
    }),
    [dark],
  );
  const textColor = dark ? '#fff2e9' : '#281c33';
  const mutedColor = dark ? '#d7c9d9' : '#58475a';

  return (
    <div style={{ display: 'grid', gap: '6px' }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{
          justifySelf: 'start',
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          color: '#b8860b',
          fontSize: '13px',
          fontWeight: 600,
        }}
      >
        {open ? '收起它的轨迹' : '它的轨迹'}
      </button>
      {open && (
        <div
          style={{
            ...box,
            border: '1px solid',
            borderRadius: '8px',
            padding: '10px 12px',
            display: 'grid',
            gap: '6px',
          }}
        >
          <div style={{ fontSize: '14px', lineHeight: 1.4, color: textColor }}>
            🌱 结识 {formatSeedDate(companion.carriedAt)} · 《{companion.originLessonTitle || '未知篇'}》
          </div>
          {companion.originSentence && (
            <div style={{ fontSize: '13px', lineHeight: 1.5, color: mutedColor }}>
              {companion.originSentence}
            </div>
          )}
          <div style={{ fontSize: '14px', lineHeight: 1.4, color: textColor }}>
            第 {companionOrdinal(companion.seedMetCount)} 篇
            {companion.state === 'captured' && companion.capturedAt
              ? ` · 收服 ${formatSeedDate(companion.capturedAt)}`
              : ''}
          </div>
          {companion.recentReunions.length > 0 && (
            <div style={{ fontSize: '13px', lineHeight: 1.5, color: textColor }}>
              重逢{' '}
              {companion.recentReunions
                .map((r) => `${formatSeedDate(r.firedAt)}《${r.lessonTitle || '未知篇'}》`)
                .join(' → ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 词友记空态文案（PRD §5.3）：不做图鉴恐吓。 */
export const COMPANION_EMPTY_TEXT = '读完第一篇并结案，就会收到第一批词友。';
