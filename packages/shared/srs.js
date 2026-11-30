'use strict';
// langRock 统一 SRS 规范（F-33：Leitner → FSRS，Round 33 创造性改进）。
//
// 引擎：ts-fsrs（FSRS 默认参数）——packages/shared 的唯一运行时依赖（dual CJS，
// Node ≥20；本内核其余部分仍为零依赖纯逻辑）。
//
// 评分口径：课程跟读是二元评分 —— correct → FSRS Good，incorrect → Again。
//
// 数据兼容（无批处理、无停机的惰性迁移）：
//   存量进度条目是 Leitner 形态 { box, due, seen, lapsed }；首次对该条目复习时
//   播种为 FSRS 卡（stability = box 对应间隔天数，reps/lapses 继承，state 粗映射），
//   之后完全由 FSRS 调度。due 一律为 epoch ms 数字（isDue/merge 的既有口径）。
//
// 熟练度口径统一为「稳定度天数」：FSRS 卡取 stability；存量 Leitner 条目取
// box 对应间隔。历史阈值换算：box2（3 天）= 已掌握线；box4（21 天）= 熟练掌握线。
const { fsrs, createEmptyCard, Rating } = require('ts-fsrs');

const scheduler = fsrs();

// Leitner 历史间隔（box → 天数）：仅用于存量迁移播种与 mastery 换算，不再是调度算法。
const BOX_INTERVALS_DAYS = [0, 1, 3, 7, 21];

function intervalForBox(box) {
  const b = Math.min(Math.max(Number(box) || 1, 1), BOX_INTERVALS_DAYS.length);
  return BOX_INTERVALS_DAYS[b - 1];
}

// 原 REVIEW_MASTERED_BOX = 2（盒位间隔 1 天）/ summarize 的 box >= 4（盒位间隔 7 天）
const MASTERY_KNOWN_DAYS = 1;
const MASTERY_MASTERED_DAYS = 7;

// ts-fsrs 的 State：New=0 / Learning=1 / Review=2
const STATE = { NEW: 0, LEARNING: 1, REVIEW: 2 };

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// 熟练度（稳定度天数）：FSRS 卡取 stability，存量 Leitner 取 box 对应间隔。
function masteryOf(item) {
  if (!item) return 0;
  if (Number.isFinite(item.stability)) return item.stability;
  return intervalForBox(item.box || 0);
}

const isLegacyEntry = (item) => !!item
  && !Number.isFinite(item.stability)
  && (item.box !== undefined || item.seen !== undefined || item.lapsed !== undefined);

// 任意历史形态 → FSRS 卡（ts-fsrs 接受普通对象；时间字段用 Date）。
// 注意 ts-fsrs 的字段是 snake_case（last_review），且 elapsed_days 仅当
// state !== New 且有 last_review 时才会计算——播种必须把这两个字段放对。
function toFsrsCard(item, now) {
  if (item && Number.isFinite(item.stability)) {
    // 已是 FSRS 卡：补齐缺失字段，交回引擎
    const card = createEmptyCard();
    return {
      ...card,
      ...item,
      due: new Date(Number.isFinite(item.due) ? item.due : now),
      last_review: new Date(Number.isFinite(item.last_review) ? item.last_review : (Number.isFinite(item.due) ? item.due : now)),
      stability: item.stability || 0,
      difficulty: item.difficulty || 0,
    };
  }
  const card = createEmptyCard();
  card.due = new Date(now);
  if (isLegacyEntry(item)) {
    // 存量 Leitner 播种：stability 按 box 对应间隔；reps/lapses 继承；state 粗映射。
    // last_review 近似为「due - 本盒间隔」——逾期条目因此获得更低的初始可提取性，
    // 重排出的新间隔相应缩短（FSRS 对逾期卡的正确处理）。
    const intervalDays = Math.max(0.5, intervalForBox(item.box || 0)); // FSRS 要求 stability >= S_MIN，盒位 1 的 0 天取 0.5 天地板
    card.stability = intervalDays;
    card.difficulty = Math.min(10, Math.max(1, 3 + (item.lapsed || 0))); // FSRS 合法域 [1,10]；按历史滑落数上浮
    card.reps = item.seen || 0;
    card.lapses = item.lapsed || 0;
    const box = item.box || 0;
    card.state = box >= 2 ? STATE.REVIEW : (item.seen ? STATE.LEARNING : STATE.NEW);
    if (Number.isFinite(item.due)) {
      card.due = new Date(item.due);
      card.last_review = new Date(item.due - intervalDays * 86400000);
    }
  }
  return card;
}

// 评分档归一：true/'good' → Good；'hard' → Hard；false/'again'/其他 → Again。
// （课程跟读的 UI 是三档：记住了/有点模糊/忘记了——「有点模糊」对应 FSRS 的 Hard，
//  不再和「忘记了」一起被压成 Again。）
function normalizeRating(rating) {
  if (rating === true || rating === 'good') return Rating.Good;
  if (rating === 'hard') return Rating.Hard;
  return Rating.Again;
}

// 判定一次复习结果，返回新的复习状态（FSRS 卡，due 为 epoch ms）。
// item：null（新词）/ 存量 Leitner 条目 / 既有 FSRS 卡。
// rating：boolean（旧调用方向兼容）或 'good' | 'hard' | 'again'。
function grade(item, rating, now = Date.now()) {
  const card = toFsrsCard(item, now);
  const r = normalizeRating(rating);
  const scheduled = scheduler.repeat(card, new Date(now))[r];
  const next = scheduled.card;
  return {
    due: next.due.getTime(),
    // last_review 持久化：下次复习时 FSRS 据此计算 elapsed_days（逾期卡的
    // 可提取性更低 → 新间隔更短）。缺了它，每张卡都按「刚复习过」处理。
    last_review: next.last_review ? next.last_review.getTime() : now,
    stability: round2(next.stability),
    difficulty: round2(next.difficulty),
    reps: next.reps,
    lapses: next.lapses,
    state: next.state,
    // learning_steps 是「学习态步数索引」：不持久化它，每轮复习都从第一步重来、
    // 卡永远毕不了业（停留 learning 态、间隔恒为分钟级）——必须随卡存储。
    learning_steps: next.learning_steps ?? 0,
  };
}

function isDue(item, now = Date.now()) {
  if (!item) return true;
  return (Number(item.due) || 0) <= now;
}

exports.BOX_INTERVALS_DAYS = BOX_INTERVALS_DAYS;
exports.intervalForBox = intervalForBox;
exports.MASTERY_KNOWN_DAYS = MASTERY_KNOWN_DAYS;
exports.MASTERY_MASTERED_DAYS = MASTERY_MASTERED_DAYS;
exports.STATE = STATE;
exports.masteryOf = masteryOf;
exports.grade = grade;
exports.isDue = isDue;
