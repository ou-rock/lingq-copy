import { useEffect, useRef } from 'react';
import { spacing, radius, shadows, darkShadows, fontSizes, fontWeights, transitions } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';
import {
  ReaderAppearance,
  ReaderTheme,
  HighlightStyle,
  THEME_PAPERS,
  HIGHLIGHT_STYLE_LABELS,
  getPalette,
  APPEARANCE_DEFAULTS,
} from '../../styles/reader-theme';
import {
  TypographySettings,
  TYPOGRAPHY_DEFAULTS,
  FONT_SIZE_RANGE,
  LINE_HEIGHT_RANGE,
  FONT_OPTIONS,
  resolveFontStack,
} from './TypographyPanel';

const LIGHT_STYLES: HighlightStyle[] = ['block', 'underline', 'off'];
const DARK_STYLES: HighlightStyle[] = ['block', 'underline', 'off'];

interface AppearancePanelProps {
  appearance: ReaderAppearance;
  onAppearanceChange: (next: ReaderAppearance) => void;
  typography: TypographySettings;
  onTypographyChange: (next: TypographySettings) => void;
  onClose: () => void;
}

export default function AppearancePanel({
  appearance,
  onAppearanceChange,
  typography,
  onTypographyChange,
  onClose,
}: AppearancePanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const paper = THEME_PAPERS[appearance.theme];
  const palette = getPalette(appearance.theme);
  // This popover sits on the app chrome, not the reader paper, so it follows
  // the global 黑夜模式 toggle rather than the (possibly different) paper colour.
  const sf = dark
    ? { panel: '#26262B', border: '#35353A', text: '#E8E8EA', textMuted: '#9A9AA2', inputBg: '#1E1E22', hover: '#2E2E33' }
    : { panel: '#FFFFFF', border: '#E4E4E7', text: '#1C2024', textMuted: '#60646C', inputBg: '#FFFFFF', hover: '#FAFAFB' };

  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  function patchType(part: Partial<TypographySettings>) {
    onTypographyChange({ ...typography, ...part });
  }

  function resetAll() {
    onAppearanceChange({ ...APPEARANCE_DEFAULTS });
    onTypographyChange({ ...TYPOGRAPHY_DEFAULTS });
  }

  return (
    <div className="reader-appearance-panel" ref={ref} style={{ ...styles.panel, backgroundColor: sf.panel, borderColor: sf.border, boxShadow: dark ? darkShadows.lg : shadows.lg }} role="dialog" aria-label="外观设置">
      <div style={styles.header}>
        <span style={{ ...styles.headerTitle, color: sf.text }}>外观设置</span>
        <button onClick={resetAll} style={{ ...styles.resetBtn, borderColor: sf.border, backgroundColor: sf.panel, color: sf.textMuted }} title="恢复默认外观">重置</button>
      </div>

      {/* ── Background theme ── */}
      <section style={styles.section}>
        <span style={{ ...styles.sectionLabel, color: sf.textMuted }}>背景主题</span>
        <div style={styles.swatchRow}>
          {(Object.keys(THEME_PAPERS) as ReaderTheme[]).map((key) => {
            const p = THEME_PAPERS[key];
            const isActive = appearance.theme === key;
            return (
              <button
                key={key}
                onClick={() => onAppearanceChange({ ...appearance, theme: key })}
                style={{
                  ...styles.swatch,
                  backgroundColor: p.swatch,
                  borderColor: isActive ? '#5B5BD6' : p.border,
                  boxShadow: isActive ? '0 0 0 2px rgba(91,91,214,0.28)' : 'none',
                }}
                title={p.label}
                aria-label={p.label}
                aria-pressed={isActive}
              />
            );
          })}
        </div>
        <span style={{ ...styles.hint, color: sf.textMuted }}>当前：{paper.label}（{paper.isDark ? '深色' : '浅色'}）</span>
      </section>

      <hr style={{ ...styles.rule, borderTopColor: sf.border }} />

      {/* ── Text settings ── */}
      <section style={styles.section}>
        <span style={{ ...styles.sectionLabel, color: sf.textMuted }}>文本设置</span>

        <Stepper
          label="尺寸"
          value={`${typography.fontSize}px`}
          onDec={() => patchType({ fontSize: clamp(typography.fontSize - FONT_SIZE_RANGE.step, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max) })}
          onInc={() => patchType({ fontSize: clamp(typography.fontSize + FONT_SIZE_RANGE.step, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max) })}
          decDisabled={typography.fontSize <= FONT_SIZE_RANGE.min}
          incDisabled={typography.fontSize >= FONT_SIZE_RANGE.max}
          sf={sf}
        />

        <Stepper
          label="行距"
          value={typography.lineHeight.toFixed(2)}
          onDec={() => patchType({ lineHeight: round2(clamp(typography.lineHeight - LINE_HEIGHT_RANGE.step, LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max)) })}
          onInc={() => patchType({ lineHeight: round2(clamp(typography.lineHeight + LINE_HEIGHT_RANGE.step, LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max)) })}
          decDisabled={typography.lineHeight <= LINE_HEIGHT_RANGE.min}
          incDisabled={typography.lineHeight >= LINE_HEIGHT_RANGE.max}
          sf={sf}
        />

        <div style={styles.row}>
          <span style={{ ...styles.rowLabel, color: sf.text }}>字体</span>
          <select
            value={typography.fontFamily}
            onChange={(e) => patchType({ fontFamily: e.target.value })}
            style={{ ...styles.select, borderColor: sf.border, backgroundColor: sf.inputBg, color: sf.text }}
            aria-label="字体"
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
        </div>
      </section>

      <hr style={{ ...styles.rule, borderTopColor: sf.border }} />

      {/* ── Highlight style, split by theme family ── */}
      <section style={styles.section}>
        <span style={{ ...styles.sectionLabel, color: sf.textMuted }}>高亮显示的样式</span>

        <RadioGroup
          label="浅色主题"
          options={LIGHT_STYLES}
          value={appearance.highlightLight}
          active={!paper.isDark}
          onSelect={(v) => onAppearanceChange({ ...appearance, highlightLight: v })}
          sf={sf}
        />

        <RadioGroup
          label="深色主题"
          options={DARK_STYLES}
          value={appearance.highlightDark}
          active={paper.isDark}
          onSelect={(v) => onAppearanceChange({ ...appearance, highlightDark: v })}
          sf={sf}
        />
      </section>

      <hr style={{ ...styles.rule, borderTopColor: sf.border }} />

      {/* ── Live preview on the real paper colour ── */}
      <section style={styles.section}>
        <span style={{ ...styles.sectionLabel, color: sf.textMuted }}>预览</span>
        <div
          style={{
            ...styles.preview,
            backgroundColor: paper.bg,
            borderColor: paper.border,
            fontSize: `${typography.fontSize}px`,
            lineHeight: typography.lineHeight,
            fontFamily: resolveFontStack(typography.fontFamily),
            color: paper.text,
          }}
        >
          <span style={styles.previewMarker(paper.marker)}>–</span>
          <PreviewToken text="Vorrei" level={1} appearance={appearance} />
          <PreviewToken text="cambiare" level={2} appearance={appearance} />
          <PreviewToken text="dei" level={3} appearance={appearance} />
          <PreviewToken text="soldi" level={4} appearance={appearance} />
          <span>.</span>
        </div>
        <div style={styles.legend}>
          {([1, 2, 3] as const).map((lv) => (
            <span key={lv} style={{ ...styles.legendItem, color: sf.textMuted }}>
              <span style={{ ...styles.legendDot, backgroundColor: palette.levels[lv].line }} />
              {lv === 1 ? '新词' : lv === 2 ? '学习中' : '接近掌握'}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}

/** A single highlighted token in the preview, using the real theme resolution. */
function PreviewToken({
  text,
  level,
  appearance,
}: {
  text: string;
  level: number;
  appearance: ReaderAppearance;
}) {
  const paper = THEME_PAPERS[appearance.theme];
  const palette = getPalette(appearance.theme);
  const style = paper.isDark ? appearance.highlightDark : appearance.highlightLight;

  // Level 4 (known) never carries a highlight in any theme
  if (level >= 4 || style === 'off') {
    return <span style={{ marginRight: '4px' }}>{text}</span>;
  }

  const visual = palette.levels[level as 1 | 2 | 3];
  if (style === 'underline') {
    return (
      <span style={{ marginRight: '4px', borderBottom: `2px solid ${visual.line}`, paddingBottom: '1px' }}>
        {text}
      </span>
    );
  }
  return (
    <span
      style={{
        marginRight: '4px',
        padding: '0 4px',
        borderRadius: '3px',
        backgroundColor: visual.bg,
        color: visual.text,
      }}
    >
      {text}
    </span>
  );
}

interface SurfaceColors {
  panel: string; border: string; text: string; textMuted: string; inputBg: string; hover: string;
}

function Stepper({
  label,
  value,
  onDec,
  onInc,
  decDisabled,
  incDisabled,
  sf,
}: {
  label: string;
  value: string;
  onDec: () => void;
  onInc: () => void;
  decDisabled: boolean;
  incDisabled: boolean;
  sf: SurfaceColors;
}) {
  return (
    <div style={styles.row}>
      <span style={{ ...styles.rowLabel, color: sf.text }}>{label}</span>
      <div style={{ ...styles.stepperBox, borderColor: sf.border, backgroundColor: sf.inputBg }}>
        <span style={{ ...styles.stepperValue, color: sf.text }}>{value}</span>
        <button
          onClick={onDec}
          disabled={decDisabled}
          style={{ ...styles.stepBtn, borderColor: sf.border, backgroundColor: sf.hover, color: sf.text, ...(decDisabled ? styles.stepBtnDisabled : {}) }}
          aria-label={`减小${label}`}
        >
          −
        </button>
        <button
          onClick={onInc}
          disabled={incDisabled}
          style={{ ...styles.stepBtn, borderColor: sf.border, backgroundColor: sf.hover, color: sf.text, ...(incDisabled ? styles.stepBtnDisabled : {}) }}
          aria-label={`增大${label}`}
        >
          +
        </button>
      </div>
    </div>
  );
}

function RadioGroup({
  label,
  options,
  value,
  active,
  onSelect,
  sf,
}: {
  label: string;
  options: HighlightStyle[];
  value: HighlightStyle;
  active: boolean;
  onSelect: (v: HighlightStyle) => void;
  sf: SurfaceColors;
}) {
  return (
    <div style={styles.radioBlock}>
      <span style={{ ...styles.rowLabel, color: sf.text, opacity: active ? 1 : 0.6 }}>
        {label}
        {active && <span style={styles.activeTag}>使用中</span>}
      </span>
      <div style={styles.radioList} role="radiogroup" aria-label={label}>
        {options.map((opt) => (
          <label key={opt} style={styles.radioRow}>
            <input
              type="radio"
              checked={value === opt}
              onChange={() => onSelect(opt)}
              style={styles.radio}
            />
            <span style={{ ...styles.radioText, color: sf.textMuted }}>{HIGHLIGHT_STYLE_LABELS[opt]}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

const styles: Record<string, any> = {
  panel: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    right: 0,
    zIndex: 200,
    width: '306px',
    maxHeight: '78vh',
    overflowY: 'auto',
    padding: spacing.lg,
    borderRadius: radius.lg,
    border: '1px solid #E4E4E7',
    backgroundColor: '#FFFFFF',
    boxShadow: shadows.lg,
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.md,
    textAlign: 'left',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.semibold,
    color: '#1C2024',
  },
  resetBtn: {
    padding: '3px 9px',
    borderRadius: radius.sm,
    border: '1px solid #E4E4E7',
    backgroundColor: '#FFFFFF',
    color: '#60646C',
    fontSize: fontSizes.xs,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.sm,
  },
  sectionLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#60646C',
  },
  rule: {
    border: 'none',
    borderTop: '1px solid #EFEFF1',
    margin: 0,
  },
  swatchRow: {
    display: 'flex',
    gap: spacing.sm,
  },
  swatch: {
    width: '38px',
    height: '38px',
    borderRadius: '50%',
    border: '2px solid',
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
    padding: 0,
  },
  hint: {
    fontSize: '10px',
    color: '#8B8D98',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  rowLabel: {
    fontSize: fontSizes.sm,
    color: '#1C2024',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
  },
  stepperBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    padding: '2px 2px 2px 10px',
    borderRadius: radius.md,
    border: '1px solid #E4E4E7',
    backgroundColor: '#FFFFFF',
  },
  stepperValue: {
    fontSize: fontSizes.sm,
    color: '#1C2024',
    minWidth: '44px',
    fontVariantNumeric: 'tabular-nums',
  },
  stepBtn: {
    width: '26px',
    height: '24px',
    borderRadius: radius.sm,
    border: '1px solid #E4E4E7',
    backgroundColor: '#FAFAFB',
    color: '#1C2024',
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  stepBtnDisabled: {
    opacity: 0.4,
    cursor: 'not-allowed',
  },
  select: {
    flex: 1,
    maxWidth: '150px',
    padding: '6px 8px',
    borderRadius: radius.md,
    border: '1px solid #E4E4E7',
    backgroundColor: '#FFFFFF',
    fontSize: fontSizes.sm,
    color: '#1C2024',
    cursor: 'pointer',
  },
  radioBlock: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  activeTag: {
    fontSize: '9px',
    padding: '1px 5px',
    borderRadius: '999px',
    backgroundColor: '#EDEDFC',
    color: '#5B5BD6',
    fontWeight: fontWeights.semibold,
  },
  radioList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    paddingLeft: '2px',
  },
  radioRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    cursor: 'pointer',
    padding: '2px 0',
  },
  radio: {
    accentColor: '#5B5BD6',
    cursor: 'pointer',
    margin: 0,
  },
  radioText: {
    fontSize: fontSizes.sm,
    color: '#60646C',
  },
  preview: {
    padding: spacing.md,
    borderRadius: radius.md,
    border: '1px solid',
    transition: `all ${transitions.normal}`,
    overflow: 'hidden',
  },
  previewMarker: (color: string) => ({
    color,
    marginRight: '8px',
    userSelect: 'none' as const,
  }),
  legend: {
    display: 'flex',
    gap: spacing.md,
    flexWrap: 'wrap',
  },
  legendItem: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: '10px',
    color: '#8B8D98',
  },
  legendDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
  },
};
