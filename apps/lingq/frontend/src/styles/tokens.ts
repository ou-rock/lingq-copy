// Design Tokens - 统一设计变量
export const colors = {
  // Primary — Rock Indigo (langRock design system, DESIGN.md)
  primary: '#5B5BD6',
  primaryLight: '#EDEDFC',
  primaryHover: '#4747C2',
  primaryText: '#ffffff',

  // Backgrounds
  bgPrimary: '#ffffff',
  bgSecondary: '#F8F9FA',
  bgTertiary: '#F1F1F4',
  bgSidebar: '#F8F9FA',

  // Text
  textPrimary: '#1C2024',
  textSecondary: '#60646C',
  textMuted: '#60646C',
  textInverse: '#ffffff',

  // Borders
  border: '#E4E4E7',
  borderHover: '#C9C9CF',
  borderFocus: '#5B5BD6',

  // Status
  success: '#30A46C',
  successLight: '#D9F2E3',
  warning: '#E5A336',
  warningLight: '#FBF0DA',
  danger: '#E5484D',
  dangerLight: '#FDE3E4',

  // Word levels (核心学习功能，保持不变)
  levelNew: '#6cb0ff',
  levelLearning: '#ffe100',
  levelNearMastery: '#c6ffc0',
  levelKnown: 'transparent',
  phrase: '#ffcdd2',

  // Language accent colors
  langCantonese: '#a13837',
  langJapanese: '#E54666',
  langGerman: '#F0C000',
  langItalian: '#28613c',
  langKorean: '#524484',

  // 极简模式: a single neutral accent replaces the five language colours.
  // Five saturated hues competing on one screen is the noise we're removing;
  // the language is already stated in text next to every one of these dots.
  langNeutral: '#9AA0A6',
};

/**
 * Resolve a language accent colour, honouring 极简模式.
 * Pass the flag in rather than reading the store here so this stays pure
 * and usable from non-React code.
 */
export function langAccent(color: string, minimalist: boolean): string {
  return minimalist ? colors.langNeutral : color;
}

export const spacing = {
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '24px',
  '2xl': '32px',
  '3xl': '48px',
};

export const radius = {
  sm: '9px',
  md: '13px',
  lg: '19px',
  xl: '24px',
};

export const shadows = {
  sm: '0 1px 2px rgba(0,0,0,0.05)',
  md: '0 2px 8px rgba(0,0,0,0.08)',
  lg: '0 4px 16px rgba(0,0,0,0.1)',
  hover: '0 4px 12px rgba(91,91,214,0.12)',
};

export const fontSizes = {
  xs: '12px',
  sm: '13px',
  base: '14px',
  md: '15px',
  lg: '18px',
  xl: '24px',
  '2xl': '32px',
  '3xl': '48px',
};

export const fontWeights = {
  normal: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
};

export const lineHeights = {
  tight: '1.2',
  normal: '1.5',
  relaxed: '1.6',
};

// Combined for backward compatibility
export const typography = {
  ...fontSizes,
  ...fontWeights,
  ...lineHeights,
  // Explicit overrides to avoid ambiguity
  tight: '1.2',
  relaxed: '1.6',
};

export const transitions = {
  fast: '120ms ease',
  normal: '200ms ease',
  slow: '300ms ease',
};

export const layout = {
  sidebarWidth: '220px',
  maxContentWidth: '960px',
  headerHeight: '56px',
};

// ─── Dark Mode Colors ───────────────────────────────────────────────────────

export const darkColors = {
  // Course Night surfaces (immersive/zen only per DESIGN.md)
  primary: '#8B7CF6',
  primaryLight: '#232A52',
  primaryHover: '#A79BFF',
  primaryText: '#0B1026',

  // Backgrounds
  bgPrimary: '#151B3A',
  bgSecondary: '#0B1026',
  bgTertiary: '#232A52',
  bgSidebar: '#10142E',

  // Text
  textPrimary: '#EEF1FF',
  textSecondary: '#B9C0E8',
  textMuted: '#8E97C4',
  textInverse: '#0B1026',

  // Borders
  border: '#2A335E',
  borderHover: '#46539A',
  borderFocus: '#8B7CF6',

  // Status
  success: '#3DBF7E',
  successLight: '#14382A',
  warning: '#F0B44E',
  warningLight: '#3D3018',
  danger: '#F06B6E',
  dangerLight: '#3D1E1E',

  // Word levels — same as light (they read well on dark too)
  levelNew: '#6cb0ff',
  levelLearning: '#ffe100',
  levelNearMastery: '#c6ffc0',
  levelKnown: 'transparent',
  phrase: '#ffcdd2',

  // Language accent colors — keep same for recognition
  langCantonese: '#F06B6E',
  langJapanese: '#F06B88',
  langGerman: '#F5D030',
  langItalian: '#3DBF7E',
  langKorean: '#cfbcff',

  langNeutral: '#9AA0A6',
};

export const darkShadows = {
  sm: '0 1px 2px rgba(0,0,0,0.3)',
  md: '0 2px 8px rgba(0,0,0,0.4)',
  lg: '0 4px 16px rgba(0,0,0,0.5)',
  hover: '0 4px 12px rgba(124,124,232,0.2)',
};

/**
 * Resolve colors based on dark mode flag.
 * Pass the flag in to keep this pure.
 */
export function themeColors(dark: boolean) {
  return dark ? darkColors : colors;
}

/**
 * Resolve shadows based on dark mode flag.
 */
export function themeShadows(dark: boolean) {
  return dark ? darkShadows : shadows;
}
