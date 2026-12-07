'use strict';
// langRock 统一设计令牌——体验层的唯一事实源。
// 基础色板取自 reader 模块的 tokens.ts（产品主色保持不变），
// course 模块的深色沉浸风皮肤在此之上叠加（见 theme.courseDark）。
// 消费方式：
//   - shell 门户：<script src="/shared/theme.js"> 后调用 applyTheme() 注入 CSS 变量
//   - 各模块前端：读同一组 CSS 变量（--lr-*），不再各自维护硬编码色值
const theme = {
  brand: 'langRock',
  colors: {
    primary: '#5B5BD6',
    primaryHover: '#4747C2',
    primaryLight: '#EDEDFC',
    bgPrimary: '#FFFFFF',
    bgSecondary: '#F8F9FA',
    textPrimary: '#1C2024',
    textSecondary: '#60646C',
    border: '#E4E4E7',
    success: '#30A46C',
    warning: '#E5A336',
    danger: '#E5484D',
    levelNew: '#6cb0ff',
    levelLearning: '#ffe100',
    levelNearMastery: '#c6ffc0',
    phrase: '#ffcdd2',
  },
  // 课程工作台淡紫（COURSE-DESIGN v2 §2.1）：仅 /course 壳消费，不改 reader 主色。
  course: {
    bg: '#F4F2FA',
    surface: '#FBFAFF',
    tint: '#EDE9F8',
    line: '#E4DFF0',
    accent: '#6B6BE0',
    accentHover: '#5757C9',
  },
  // Lesson 全屏沉浸：Lilac Dusk 暮紫，替代旧 Course Night 深蓝墨。
  courseDark: {
    bg: '#2A2440',
    surface: '#3D3560',
    text: '#F0ECFF',
    accent: '#6B6BE0',
  },
  fonts: {
    ui: "'Geist', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    mono: "'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace",
  },
  radius: { sm: '6px', md: '10px', lg: '16px' },
};

// 浏览器：把令牌注入为 :root CSS 变量（--lr-color-primary 等）
function applyTheme(root) {
  const el = root || (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el || typeof el.style === 'undefined' || !el.style.setProperty) return;
  const set = (name, value) => el.style.setProperty(name, value);
  for (const [key, value] of Object.entries(theme.colors)) {
    set(`--lr-color-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, value);
  }
  for (const [key, value] of Object.entries(theme.courseDark)) {
    set(`--lr-course-${key}`, value);
  }
  for (const [key, value] of Object.entries(theme.course)) {
    set(`--lr-course-lilac-${key}`, value);
  }
  for (const [key, value] of Object.entries(theme.radius)) {
    set(`--lr-radius-${key}`, value);
  }
  set('--lr-font-ui', theme.fonts.ui);
  set('--lr-font-mono', theme.fonts.mono);
  // Short aliases consumed by reader/course CSS (single source: theme.colors).
  set('--lr-ink', theme.colors.textPrimary);
  set('--lr-inverse', theme.colors.bgPrimary);
  set('--lr-muted', theme.colors.textSecondary);
  set('--lr-line', theme.colors.border);
  set('--lr-surface', theme.colors.bgPrimary);
  set('--lr-paper', theme.colors.bgSecondary);
  set('--lr-accent', theme.colors.primary);
  set('--lr-accent-hover', theme.colors.primaryHover);
  set('--lr-tint', theme.colors.primaryLight);
  set('--lr-gloss', theme.colors.primaryLight);
}

// 浏览器全局（theme.js 既被 node require 也被 <script> 直接加载——双模式导出，
// 裸 exports.* 在浏览器里会 ReferenceError，曾导致门户令牌静默失效，BUG-FA-01）
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { theme, applyTheme };
}
if (typeof window !== 'undefined') {
  window.langRockTheme = { theme, applyTheme };
}
