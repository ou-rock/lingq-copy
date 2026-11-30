/* iPad 阅读器原型组件库：复刻 /ipad/ 真实视觉语言，用于设计验收 GIF 渲染 */
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

GlobalFonts.registerFromPath('/tmp/pdfgen/fonts/NotoSansSC-Regular.otf', 'Noto SC');
GlobalFonts.registerFromPath('/tmp/pdfgen/fonts/NotoSansSC-Bold.otf', 'Noto SC Bold');

export const W = 768, H = 1024;
const F = '"Noto SC"';
const FB = 'bold 20px "Noto SC"';

// 与 ipad.css 对齐的色板（暖纸主题）
export const C = {
  paper: '#fbf7f0', paperDeep: '#f3ecdf', ink: '#2c2a26', inkSoft: '#6b6455',
  newBg: 'rgba(74,148,236,0.22)', newLine: '#3b82f6',
  learnBg: 'rgba(245,194,66,0.30)', learnLine: '#d99b07',
  seedBg: 'rgba(245,194,66,0.45)', gold: '#e8a33d',
  blockerBg: 'rgba(249,115,22,0.30)',
  accent: '#8b5cf6', accentDeep: '#7c3aed',
  card: '#ffffff', line: '#e6ddcb', modalMask: 'rgba(30,25,15,0.45)',
  toast: 'rgba(30,28,24,0.92)', green: '#1e7a4f',
};

export function canvas() {
  const c = createCanvas(W, H);
  return { c, ctx: c.getContext('2d') };
}
export function toPNG(c) { return c.toBuffer('image/png'); }

// ─── 基础绘制 ────────────────────────────────────────────────
export function paper(ctx, color = C.paper) {
  ctx.fillStyle = color; ctx.fillRect(0, 0, W, H);
}
export function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}
export function text(ctx, s, x, y, { size = 20, bold = false, color = C.ink, align = 'left' } = {}) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${F}`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  ctx.fillText(s, x, y);
}
export function measure(ctx, s, size = 20, bold = false) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${F}`;
  return ctx.measureText(s).width;
}
/** 按像素宽度换行绘制，返回结束 y */
export function wrapText(ctx, s, x, y, maxWidth, size = 14, { bold = false, color = C.ink, lineHeight = 20 } = {}) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${F}`;
  ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  let line = '', ly = y;
  for (const ch of s) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      ctx.fillText(line, x, ly); line = ch; ly += lineHeight;
    } else line += ch;
  }
  if (line) ctx.fillText(line, x, ly);
  return ly + lineHeight;
}

// ─── 设备框（iPad） ─────────────────────────────────────────
export function device(ctx) {
  paper(ctx);
  // 外框
  ctx.fillStyle = '#d8d2c6'; rr(ctx, 6, 6, W - 12, H - 12, 42); ctx.fill();
  ctx.fillStyle = C.paper; rr(ctx, 14, 14, W - 28, H - 28, 34); ctx.fill();
}

// ─── 阅读器顶栏（复刻 index.html） ──────────────────────────
export function readerTopBar(ctx, { title = '週末のカフェ', page = '1 / 1', preload = null } = {}) {
  const y = 14;
  ctx.fillStyle = C.paper; rr(ctx, 14, y, W - 28, 58, { tl: 34, tr: 34, bl: 0, br: 0 }); ctx.fill();
  // 返回 + 标题 + 页码
  text(ctx, '←', 34, y + 38, { size: 24, color: C.inkSoft });
  text(ctx, title, 66, y + 37, { size: 21, bold: true });
  text(ctx, page, 66 + measure(ctx, title, 21, true) + 12, y + 37, { size: 15, color: C.inkSoft });
  // 右侧工具按钮
  let x = W - 40;
  const btn = (label, w = 44, active = false) => {
    x -= w;
    ctx.fillStyle = active ? 'rgba(139,92,246,0.16)' : 'rgba(44,42,38,0.06)';
    rr(ctx, x, y + 12, w, 34, 8); ctx.fill();
    text(ctx, label, x + w / 2, y + 35, { size: 14, color: active ? C.accentDeep : C.ink, align: 'center' });
  };
  btn('Aa'); btn('选词组', 56); btn('假名', 40); btn('连读', 40); btn('聚焦', 40, true);
  if (preload) {
    const label = preload.label, w = measure(ctx, label, 14) + 34;
    x -= w + 6;
    ctx.fillStyle = preload.mode === 'loading' ? 'rgba(59,130,246,0.14)' : 'rgba(30,122,79,0.14)';
    rr(ctx, x, y + 12, w, 34, 8); ctx.fill();
    text(ctx, (preload.mode === 'loading' ? '⚡' : '✓') + ' ' + label, x + w / 2, y + 35,
      { size: 14, color: preload.mode === 'loading' ? '#2563eb' : C.green, align: 'center' });
  }
  btn('✓ 结案', 62);
  return y + 58;
}

// ─── 正文词元流 ─────────────────────────────────────────────
// tokens: [[text, state]]；state: plain|new|learn|known|seed|blocker|seedFade(0..1 收服动效进度)
export function article(ctx, opts) {
  const { title, paragraphs, x = 44, y = 96, width = W - 88, size = 21, lineH = 44, gap = 26 } = opts;
  let cy = y;
  if (title) {
    ctx.fillStyle = C.accent; rr(ctx, x, cy - 24, 5, 30, 2); ctx.fill();
    text(ctx, title, x + 14, cy, { size: 26, bold: true });
    cy += 46;
  }
  for (const para of paragraphs) {
    let cx = x;
    for (const [t, st] of para) {
      const w = measure(ctx, t, size);
      if (cx + w > x + width) { cx = x; cy += lineH; }
      let bg = null, dash = null, ink = C.ink, scale = 1;
      if (st === 'new') bg = C.newBg;
      else if (st === 'learn') bg = C.learnBg;
      else if (st === 'known') { /* 无标记 */ }
      else if (st === 'seed') { bg = C.seedBg; dash = C.learnLine; }
      else if (st === 'blocker') { bg = C.blockerBg; }
      else if (typeof st === 'object' && st.capture !== undefined) {
        // 收服动效：seed 淡黄 → 金 → 退场
        const k = st.capture;
        if (k < 0.5) { bg = C.seedBg; dash = C.learnLine; }
        else if (k < 0.85) { bg = `rgba(232,163,61,${0.45 * (1 - (k - 0.5) / 0.35)})`; dash = C.gold; }
        else { bg = null; dash = null; }
        if (k > 0.4 && k < 0.9) scale = 1 + 0.06 * Math.sin((k - 0.4) / 0.5 * Math.PI);
      }
      if (st === 'seedNod') { bg = C.seedBg; dash = C.learnLine; scale = st.scale; }
      if (bg) {
        ctx.fillStyle = bg;
        rr(ctx, cx - 2, cy - size + 4, w + 5, size + 8, 3); ctx.fill();
      }
      if (dash) {
        ctx.strokeStyle = dash; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(cx, cy + 6); ctx.lineTo(cx + w, cy + 6); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.save();
      if (scale !== 1) { ctx.translate(cx + w / 2, cy - size / 2); ctx.scale(scale, scale); ctx.translate(-(cx + w / 2), -(cy - size / 2)); }
      text(ctx, t, cx, cy, { size, color: ink });
      ctx.restore();
      cx += w;
    }
    cy += lineH + gap;
  }
  return cy;
}

// ─── 轻气泡（第一层） ───────────────────────────────────────
export function quickBubble(ctx, { x, y, word, reading, gloss, badge = null, origin = null, opacity = 1 } = {}) {
  ctx.save(); ctx.globalAlpha = opacity;
  const w = 300, h = origin ? 150 : 128;
  ctx.shadowColor = 'rgba(30,25,15,0.25)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
  ctx.fillStyle = C.card; rr(ctx, x, y, w, h, 14); ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 小三角
  ctx.fillStyle = C.card; ctx.beginPath(); ctx.moveTo(x + 40, y); ctx.lineTo(x + 52, y - 10); ctx.lineTo(x + 64, y); ctx.fill();
  text(ctx, word, x + 18, y + 34, { size: 24, bold: true });
  if (reading) text(ctx, reading, x + 18 + measure(ctx, word, 24, true) + 10, y + 32, { size: 14, color: C.inkSoft });
  if (badge) {
    const bw = measure(ctx, badge, 12) + 16;
    ctx.fillStyle = 'rgba(139,92,246,0.14)'; rr(ctx, x + w - bw - 14, y + 14, bw, 22, 11); ctx.fill();
    text(ctx, badge, x + w - bw / 2 - 14, y + 29, { size: 12, color: C.accentDeep, align: 'center' });
  }
  text(ctx, gloss, x + 18, y + 62, { size: 15, color: '#4a463d' });
  if (origin) text(ctx, origin, x + 18, y + 86, { size: 12.5, color: C.accentDeep });
  // 按钮行
  const by = origin ? y + 104 : y + 78;
  ctx.fillStyle = 'rgba(30,122,79,0.12)'; rr(ctx, x + 14, by, 108, 34, 8); ctx.fill();
  text(ctx, '✓ 我已秒懂', x + 68, by + 22, { size: 14, color: C.green, align: 'center' });
  ctx.fillStyle = 'rgba(44,42,38,0.06)'; rr(ctx, x + 132, by, 152, 34, 8); ctx.fill();
  text(ctx, '展开详情 / 整句 →', x + 208, by + 22, { size: 14, color: C.ink, align: 'center' });
  ctx.restore();
}

// ─── Toast ──────────────────────────────────────────────────
export function toast(ctx, { msg, opacity = 1, y = H - 130 } = {}) {
  ctx.save(); ctx.globalAlpha = opacity;
  ctx.font = `16px ${F}`;
  const w = measure(ctx, msg, 16) + 44;
  const x = (W - w) / 2;
  ctx.fillStyle = C.toast; rr(ctx, x, y, w, 46, 23); ctx.fill();
  text(ctx, msg, W / 2, y + 29, { size: 16, color: '#fff', align: 'center' });
  ctx.restore();
}

// ─── 结案抽屉（模态） ───────────────────────────────────────
export function closureModal(ctx, { opacity = 1, slide = 0, seeds = [], stats = null, rating = null } = {}) {
  ctx.save(); ctx.globalAlpha = opacity;
  ctx.fillStyle = C.modalMask; ctx.fillRect(0, 0, W, H);
  const mx = 28, mw = W - 56, mh = 660, my = H - mh - 30 + slide;
  ctx.fillStyle = C.card; rr(ctx, mx, my, mw, mh, 26); ctx.fill();
  ctx.fillStyle = '#8e8a80'; rr(ctx, W / 2 - 22, my + 12, 44, 5, 2); ctx.fill();
  text(ctx, '现阶段先学到这里 · AI 结案', W / 2, my + 52, { size: 20, bold: true, align: 'center' });
  text(ctx, '已有效阅读 1 / 1 页 · 理解估计 55% · 查词摩擦 0/百词', W / 2, my + 78, { size: 13, color: C.inkSoft, align: 'center' });
  // 阶段选择
  const stages = ['Stage 1 · 懂大意', 'Stage 2 · 读通畅', 'Stage 3 · 已内化'];
  let sx = mx + 20; const sw = (mw - 40) / 3;
  stages.forEach((s, i) => {
    ctx.fillStyle = i === 0 ? 'rgba(139,92,246,0.14)' : 'rgba(44,42,38,0.05)';
    rr(ctx, sx, my + 96, sw - 8, 40, 10); ctx.fill();
    text(ctx, s, sx + (sw - 8) / 2, my + 121, { size: 13.5, bold: i === 0, color: i === 0 ? C.accentDeep : C.inkSoft, align: 'center' });
    sx += sw;
  });
  wrapText(ctx, '已吸收「週末のカフェ」前 1/1 页核心脉络，按「Stage 1 · 懂大意」结案归档。其中 3 词已跨篇流畅晋升，精选 2 个重点词带往后续阅读自然激活。', mx + 24, my + 160, mw - 48, 13.5, { color: '#4a463d', lineHeight: 21 });
  // 三路分流胶囊
  const caps = stats || [
    { icon: '☘', n: '43 词', sub: '含 3 词直接晋升流畅态' },
    { icon: '❄', n: '0 词', sub: '不进复习队列' },
    { icon: '🌱', n: '2 个', sub: '上限 5 个' },
  ];
  caps.forEach((cp, i) => {
    const cx = mx + 20 + i * ((mw - 40) / 3);
    ctx.fillStyle = 'rgba(44,42,38,0.04)'; rr(ctx, cx, my + 218, (mw - 40) / 3 - 8, 86, 12); ctx.fill();
    text(ctx, `${cp.icon} ${cp.n}`, cx + 14, my + 246, { size: 16, bold: true });
    text(ctx, cp.sub, cx + 14, my + 270, { size: 11.5, color: C.inkSoft });
  });
  // 带走芯片
  text(ctx, '精选带走（轻击可微调，上限 5 个）', mx + 24, my + 336, { size: 13, color: C.inkSoft });
  seeds.forEach((s, i) => {
    const cy2 = my + 352 + i * 56;
    ctx.fillStyle = i === 0 ? 'rgba(139,92,246,0.10)' : 'rgba(44,42,38,0.04)';
    rr(ctx, mx + 20, cy2, mw - 40, 48, 12); ctx.fill();
    text(ctx, s.word, mx + 36, cy2 + 24, { size: 16, bold: true });
    text(ctx, s.sentence, mx + 36, cy2 + 41, { size: 11.5, color: C.inkSoft });
    const bw = 52;
    ctx.fillStyle = 'rgba(139,92,246,0.16)'; rr(ctx, mx + mw - 20 - bw, cy2 + 9, bw, 30, 8); ctx.fill();
    text(ctx, '带走', mx + mw - 20 - bw / 2, cy2 + 29, { size: 13, color: C.accentDeep, align: 'center' });
  });
  // 体感 + 加餐
  text(ctx, '可选 3 秒体感：', mx + 24, my + 500, { size: 13, color: C.inkSoft });
  ['懂大意', '读得顺', '偏难'].forEach((r, i) => {
    const rx = mx + 128 + i * 74;
    ctx.fillStyle = rating === r ? 'rgba(139,92,246,0.16)' : 'rgba(44,42,38,0.05)';
    rr(ctx, rx, my + 484, 66, 30, 8); ctx.fill();
    text(ctx, r, rx + 33, my + 504, { size: 13, color: rating === r ? C.accentDeep : C.inkSoft, align: 'center' });
  });
  text(ctx, '☘ 10秒活学卡      🧠 1题中文主旨', mx + 24, my + 546, { size: 13.5, color: C.accentDeep });
  // 主按钮
  ctx.fillStyle = C.accentDeep; rr(ctx, mx + 20, my + 578, mw - 40, 56, 14); ctx.fill();
  text(ctx, '确认结案，交给 AI 收尾', W / 2, my + 613, { size: 18, bold: true, color: '#fff', align: 'center' });
  ctx.restore();
}

// ─── 书架 ───────────────────────────────────────────────────
export function library(ctx, { banner = null, lessons = [] } = {}) {
  device(ctx);
  // 头部
  text(ctx, 'langRock.', 44, 66, { size: 26, bold: true });
  text(ctx, 'iPad 阅读', 44 + measure(ctx, 'langRock.', 26, true) + 10, 66, { size: 15, color: C.inkSoft });
  // 语种 tab
  let tx = W - 40;
  [['全部', 3], ['粤语', 0], ['德语', 2], ['日语', 7]].forEach(([n, c2], i) => {
    const w = 58 + (i === 0 ? 8 : 0);
    tx -= w;
    ctx.fillStyle = i === 3 ? C.ink : 'rgba(44,42,38,0.06)';
    rr(ctx, tx, 40, w - 6, 34, 17); ctx.fill();
    text(ctx, `${n} ${c2}`, tx + (w - 6) / 2, 63, { size: 13.5, color: i === 3 ? '#fff' : C.ink, align: 'center' });
  });
  // + 导入 / theme / demo
  ctx.fillStyle = 'rgba(44,42,38,0.06)'; rr(ctx, 44, 84, 92, 34, 8); ctx.fill();
  text(ctx, '+ 导入', 90, 106, { size: 14, color: C.ink });
  text(ctx, '☀', 152, 107, { size: 18, color: C.inkSoft });
  text(ctx, 'demo · 退出', W - 130, 107, { size: 14, color: C.inkSoft });
  // 搜索
  ctx.fillStyle = 'rgba(44,42,38,0.05)'; rr(ctx, 44, 130, W - 88, 40, 12); ctx.fill();
  text(ctx, '🔍  搜索文章标题…', 62, 156, { size: 14, color: '#a39c8c' });
  // 阶段胶囊
  const tabs = ['全部', '待开启', '已结案', 'Stage 1', 'Stage 2', 'Stage 3', '✨ 可升级'];
  let px = 44;
  tabs.forEach((t, i) => {
    const w = measure(ctx, t, 13.5) + 26;
    ctx.fillStyle = i === 0 ? C.ink : 'rgba(44,42,38,0.06)';
    rr(ctx, px, 184, w, 34, 9); ctx.fill();
    text(ctx, t, px + w / 2, 206, { size: 13.5, color: i === 0 ? '#fff' : C.ink, align: 'center' });
    px += w + 8;
  });
  // 词友在等你横幅
  let gy = 238;
  if (banner) {
    ctx.fillStyle = 'rgba(139,92,246,0.12)'; rr(ctx, 44, gy, W - 88, 52, 12); ctx.fill();
    text(ctx, '🌱 ' + banner, 66, gy + 32, { size: 15.5, bold: true, color: C.accentDeep });
    text(ctx, '→', W - 76, gy + 33, { size: 18, color: C.accentDeep });
    gy += 66;
  }
  // 课程卡
  const cols = 2, cw = (W - 88 - 20) / cols, ch = 132;
  lessons.forEach((l, i) => {
    const cx = 44 + (i % cols) * (cw + 20), cy = gy + Math.floor(i / cols) * (ch + 18);
    ctx.fillStyle = C.card; rr(ctx, cx, cy, cw, ch, 16); ctx.fill();
    // 书脊
    ctx.fillStyle = '#f4b183'; rr(ctx, cx + 12, cy + 14, 46, 62, 6); ctx.fill();
    text(ctx, '日', cx + 35, cy + 52, { size: 22, color: '#9c4a12', align: 'center' });
    text(ctx, 'B1', cx + 12, cy + 96, { size: 11.5, color: C.inkSoft });
    // 标题（两行截断）
    wrapText(ctx, l.title, cx + 68, cy + 32, cw - 84, 15.5, { bold: true, lineHeight: 21 });
    // 徽章
    let by = cy + 50;
    if (l.stage) {
      const bw2 = measure(ctx, l.stage, 12) + 20;
      ctx.fillStyle = l.revisit ? 'rgba(139,92,246,0.14)' : 'rgba(30,122,79,0.12)';
      rr(ctx, cx + 68, by - 14, bw2, 22, 11); ctx.fill();
      text(ctx, l.stage, cx + 68 + bw2 / 2, by + 2, { size: 12, color: l.revisit ? C.accentDeep : C.green, align: 'center' });
      by += 28;
    }
    if (l.revisit) {
      const bw2 = measure(ctx, l.revisit, 12) + 20;
      ctx.fillStyle = 'rgba(139,92,246,0.14)'; rr(ctx, cx + 68, by - 14, bw2, 22, 11); ctx.fill();
      text(ctx, l.revisit, cx + 68 + bw2 / 2, by + 2, { size: 12, color: C.accentDeep, align: 'center' });
    }
    // 进度
    text(ctx, l.progress, cx + cw - 16, cy + 96, { size: 13, color: C.inkSoft, align: 'right' });
    text(ctx, '2026-11-29', cx + 12, cy + 120, { size: 11, color: '#b3ac9c' });
  });
}

// ─── 词友记 ──────────────────────────────────────────────────
export function journal(ctx, { entries = [] } = {}) {
  device(ctx);
  text(ctx, '←', 44, 70, { size: 24, color: C.inkSoft });
  text(ctx, '词友记', 82, 70, { size: 24, bold: true });
  text(ctx, '你和每一个词的朋友录', 82 + measure(ctx, '词友记', 24, true) + 12, 70, { size: 13, color: C.inkSoft });
  let y = 108;
  const groups = [
    { name: '已收服', list: entries.filter(e => e.captured) },
    { name: '陪伴中', list: entries.filter(e => !e.captured) },
  ];
  for (const g of groups) {
    if (!g.list.length) continue;
    text(ctx, `${g.name}（${g.list.length}）`, 44, y + 4, { size: 15, bold: true, color: g.name === '已收服' ? C.green : C.accentDeep });
    y += 14;
    for (const e of g.list) {
      const h = 118;
      ctx.fillStyle = C.card; rr(ctx, 44, y + 8, W - 88, h, 14); ctx.fill();
      text(ctx, e.word, 64, y + 40, { size: 20, bold: true });
      if (e.captured) {
        ctx.fillStyle = 'rgba(30,122,79,0.12)'; rr(ctx, 64 + measure(ctx, e.word, 20, true) + 10, y + 22, 64, 22, 11); ctx.fill();
        text(ctx, '✓ 已收服', 64 + measure(ctx, e.word, 20, true) + 42, y + 38, { size: 12, color: C.green, align: 'center' });
      } else {
        ctx.fillStyle = 'rgba(139,92,246,0.12)'; rr(ctx, 64 + measure(ctx, e.word, 20, true) + 10, y + 22, 64, 22, 11); ctx.fill();
        text(ctx, '陪伴中', 64 + measure(ctx, e.word, 20, true) + 42, y + 38, { size: 12, color: C.accentDeep, align: 'center' });
      }
      text(ctx, `结识  ${e.originDate} 《${e.origin}》`, 64, y + 64, { size: 12.5, color: C.inkSoft });
      text(ctx, `「${e.sentence}」`, 64, y + 84, { size: 12.5, color: '#8a8375' }); // 句长受演示数据控制
      if (e.captured) {
        text(ctx, `重逢  ${e.reunionDate} 《${e.reunion}》  第 ${e.n} 篇 · 无摩擦扫过`, 64, y + 104, { size: 12.5, color: C.inkSoft });
      } else {
        text(ctx, `正在下一篇里等你…`, 64, y + 104, { size: 12.5, color: C.accentDeep });
      }
      y += h + 14;
    }
    y += 10;
  }
  if (!entries.length) {
    text(ctx, '读完第一篇并结案，', W / 2, 500, { size: 16, color: '#a39c8c', align: 'center' });
    text(ctx, '就会收到第一批词友。', W / 2, 530, { size: 16, color: '#a39c8c', align: 'center' });
  }
}

// ─── 动画辅助 ────────────────────────────────────────────────
export const clamp01 = v => Math.min(1, Math.max(0, v));
export const ease = t => 1 - Math.pow(1 - t, 3);
export function fade(t) { return clamp01(t / 0.3); }
