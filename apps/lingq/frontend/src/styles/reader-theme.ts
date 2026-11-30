import { notifyDesktopAppearance } from '../utils/desktop-appearance';

/**
 * Reader theme system.
 *
 * Two independent concerns:
 *   1. `ReaderTheme`  — the page background/paper (light, sepia, mint, navy, dark)
 *   2. `HighlightStyle` — how word levels are marked (block, underline, off)
 *
 * Highlight palettes are defined SEPARATELY for light and dark themes because
 * a colour that reads well on white becomes muddy or glaring on a dark paper.
 * Light themes use soft pastel fills with darker text; dark themes use
 * low-saturation translucent fills with bright text so contrast stays readable.
 */

export type ReaderTheme = 'light' | 'sepia' | 'mint' | 'navy' | 'dark';
export type HighlightStyle = 'block' | 'underline' | 'off';

/** Word levels that actually get a highlight (4 = known, 5 = ignored are handled separately). */
export type HighlightableLevel = 1 | 2 | 3;

export interface ThemePaper {
  label: string;
  /** Swatch colour shown in the theme picker. */
  swatch: string;
  isDark: boolean;
  bg: string;
  /** Slightly raised surface, used for toolbars and panels. */
  surface: string;
  text: string;
  textMuted: string;
  border: string;
  /** Colour of the leading dash before each sentence. */
  marker: string;
}

export const THEME_PAPERS: Record<ReaderTheme, ThemePaper> = {
  light: {
    label: '白纸',
    swatch: '#FFFFFF',
    isDark: false,
    bg: '#FFFFFF',
    surface: '#FAFAFB',
    text: '#1C2024',
    textMuted: '#8B8D98',
    border: '#E4E4E7',
    marker: '#C8CAD0',
  },
  sepia: {
    label: '米黄',
    swatch: '#F6EEDC',
    isDark: false,
    bg: '#FBF4E4',
    surface: '#F5EBD6',
    text: '#3B3227',
    textMuted: '#9A8B72',
    border: '#E6D9BE',
    marker: '#C9B893',
  },
  mint: {
    label: '青绿',
    swatch: '#DCEEE2',
    isDark: false,
    bg: '#EAF5EE',
    surface: '#E0EFE6',
    text: '#1F3229',
    textMuted: '#6E8C7B',
    border: '#C9E2D3',
    marker: '#A6C9B5',
  },
  navy: {
    label: '深蓝',
    swatch: '#39457A',
    isDark: true,
    bg: '#232B4D',
    surface: '#2C3559',
    text: '#E6E9F5',
    textMuted: '#9BA5C8',
    border: '#3C476E',
    marker: '#6B76A0',
  },
  dark: {
    label: '深灰',
    swatch: '#2A2A2E',
    isDark: true,
    bg: '#1C1C1F',
    surface: '#26262A',
    text: '#E8E8EA',
    textMuted: '#8E8E96',
    border: '#35353A',
    marker: '#5C5C64',
  },
};

interface LevelVisual {
  /** Background fill for block style. */
  bg: string;
  /** Text colour to pair with that fill (keeps contrast on both papers). */
  text: string;
  /** Line colour for underline style. */
  line: string;
}

interface HighlightPalette {
  levels: Record<HighlightableLevel, LevelVisual>;
  /** Level 5 — ignored words: a faint neutral trace. */
  ignored: { bg: string; text: string };
  /** Currently spoken token during read-along. */
  readAlong: { bg: string; text: string; glow: string };
  /** Dashed marker under multi-word phrases. */
  phrase: string;
  /** Outline of the selected token. */
  selectionOutline: string;
  /** Dashed border while shift-selecting a range. */
  rangeBorder: string;
}

/**
 * 极简模式 LIGHT palette — Morandi shift.
 *
 * Same hue relationships as LIGHT_PALETTE (blue = new, yellow = learning,
 * green = near mastery), just desaturated. Keeping the hue order intact matters:
 * users have built muscle memory around it, so we soften the colours rather than
 * remap them. A fully highlighted page reads as tinted paper, not a colour chart.
 */
const LIGHT_PALETTE_MINIMAL: HighlightPalette = {
  levels: {
    1: { bg: '#DFE7EF', text: '#354A5E', line: '#A7BACB' },
    2: { bg: '#F0E9D6', text: '#5A5136', line: '#CBBB90' },
    3: { bg: '#E0E9DE', text: '#3D4F3D', line: '#A3BBA2' },
  },
  ignored: { bg: 'rgba(120,120,120,0.10)', text: '#7A7A80' },
  readAlong: { bg: '#C2D9E4', text: '#2A4450', glow: 'rgba(120,160,180,0.30)' },
  phrase: '#B39292',
  selectionOutline: '#54595C',
  rangeBorder: '#93A9BD',
};

/** 极简模式 DARK palette — same desaturation applied to translucent fills. */
const DARK_PALETTE_MINIMAL: HighlightPalette = {
  levels: {
    1: { bg: 'rgba(150,175,200,0.20)', text: '#C2D2E2', line: '#8FA6BC' },
    2: { bg: 'rgba(205,190,150,0.18)', text: '#DED2AE', line: '#BCAC80' },
    3: { bg: 'rgba(150,190,160,0.17)', text: '#BCD4C0', line: '#8FB295' },
  },
  ignored: { bg: 'rgba(255,255,255,0.06)', text: '#85858C' },
  readAlong: { bg: 'rgba(150,185,205,0.26)', text: '#D2E2EC', glow: 'rgba(150,185,205,0.34)' },
  phrase: '#C09E9E',
  selectionOutline: '#D8D8DA',
  rangeBorder: '#9DB3C4',
};

/**
 * LIGHT papers: pastel fills, dark text. Saturation kept low so a page full of
 * highlights still reads as text rather than a colour chart.
 */
const LIGHT_PALETTE: HighlightPalette = {
  levels: {
    1: { bg: '#D6E8FF', text: '#123A66', line: '#5B9BE0' },
    2: { bg: '#FFF0B8', text: '#5C4600', line: '#DDB200' },
    3: { bg: '#D6F2D3', text: '#1C4A1C', line: '#5FAE5F' },
  },
  ignored: { bg: 'rgba(120,120,120,0.12)', text: '#6B6B72' },
  readAlong: { bg: '#A8DDF5', text: '#0A3547', glow: 'rgba(3,169,244,0.35)' },
  phrase: '#E06B6B',
  selectionOutline: '#2F3437',
  rangeBorder: '#4A9EFF',
};

/**
 * DARK papers: translucent fills that let the paper show through, paired with
 * bright text. Solid pastels would glare, so opacity stays low and the text
 * carries the colour signal instead.
 */
const DARK_PALETTE: HighlightPalette = {
  levels: {
    1: { bg: 'rgba(96,165,250,0.22)', text: '#B6D5FF', line: '#60A5FA' },
    2: { bg: 'rgba(250,204,21,0.20)', text: '#F5DE8A', line: '#FACC15' },
    3: { bg: 'rgba(74,222,128,0.18)', text: '#A7E8B8', line: '#4ADE80' },
  },
  ignored: { bg: 'rgba(255,255,255,0.07)', text: '#8E8E96' },
  readAlong: { bg: 'rgba(56,189,248,0.30)', text: '#CDEBFF', glow: 'rgba(56,189,248,0.45)' },
  phrase: '#F08A8A',
  selectionOutline: '#E8E8EA',
  rangeBorder: '#7CB8FF',
};

export function getPalette(theme: ReaderTheme, minimalist = false): HighlightPalette {
  const isDark = THEME_PAPERS[theme].isDark;
  if (minimalist) return isDark ? DARK_PALETTE_MINIMAL : LIGHT_PALETTE_MINIMAL;
  return isDark ? DARK_PALETTE : LIGHT_PALETTE;
}

export const HIGHLIGHT_STYLE_LABELS: Record<HighlightStyle, string> = {
  block: '色块',
  underline: '下划线',
  off: '关闭',
};

// ─── Persistence ────────────────────────────────────────────────────────────

const THEME_KEY = 'reader-theme';
/** Highlight style is remembered per light/dark family, like the reference UI. */
const HL_LIGHT_KEY = 'reader-highlight-light';
const HL_DARK_KEY = 'reader-highlight-dark';

export interface ReaderAppearance {
  theme: ReaderTheme;
  highlightLight: HighlightStyle;
  highlightDark: HighlightStyle;
}

export const APPEARANCE_DEFAULTS: ReaderAppearance = {
  theme: 'light',
  highlightLight: 'block',
  highlightDark: 'block',
};

function readEnum<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return allowed.includes(raw as T) ? (raw as T) : fallback;
  } catch {
    return fallback;
  }
}

function isGlobalDarkModeOn(): boolean {
  try {
    const stored = localStorage.getItem('dark-mode');
    if (stored !== null) return stored === 'true';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function loadAppearance(): ReaderAppearance {
  const themes = Object.keys(THEME_PAPERS) as ReaderTheme[];
  const styles: HighlightStyle[] = ['block', 'underline', 'off'];
  let theme = readEnum(THEME_KEY, themes, APPEARANCE_DEFAULTS.theme);

  // The reader's paper theme (light/sepia/mint/navy/dark) is a separate
  // preference from the app-wide 黑夜模式 toggle — a reader might want a sepia
  // page while the rest of the chrome is dark. But 'light' is this setting's
  // default, indistinguishable from "never touched it", and with 黑夜模式 on
  // it becomes the one glaring white surface left in an otherwise dark app.
  // So: only the neutral 'light' default gets swapped for 'dark'; a
  // deliberate colour choice (sepia/mint/navy) is left alone.
  if (theme === 'light' && isGlobalDarkModeOn()) {
    theme = 'dark';
  }

  return {
    theme,
    highlightLight: readEnum(HL_LIGHT_KEY, styles, APPEARANCE_DEFAULTS.highlightLight),
    highlightDark: readEnum(HL_DARK_KEY, styles, APPEARANCE_DEFAULTS.highlightDark),
  };
}

export function saveAppearance(a: ReaderAppearance): void {
  try {
    localStorage.setItem(THEME_KEY, a.theme);
    localStorage.setItem(HL_LIGHT_KEY, a.highlightLight);
    localStorage.setItem(HL_DARK_KEY, a.highlightDark);
    notifyDesktopAppearance();
  } catch {
    /* storage unavailable */
  }
}

/**
 * The highlight style that applies to the currently selected paper.
 *
 * 极简模式 collapses the choice to `block`: mixing underlines and fills across a
 * page is exactly the visual clutter the mode exists to remove. `off` is still
 * honoured, since turning highlights off is itself a subtraction.
 */
export function activeHighlightStyle(a: ReaderAppearance, minimalist = false): HighlightStyle {
  const style = THEME_PAPERS[a.theme].isDark ? a.highlightDark : a.highlightLight;
  if (minimalist && style === 'underline') return 'block';
  return style;
}
