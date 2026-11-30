import { useEffect, useRef } from 'react';
import { notifyDesktopAppearance } from '../../utils/desktop-appearance';
import { colors, spacing, radius, shadows, fontSizes, fontWeights, transitions } from '../../styles/tokens';

export interface TypographySettings {
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
}

export const TYPOGRAPHY_DEFAULTS: TypographySettings = {
  fontSize: 18,
  lineHeight: 1.75,
  fontFamily: 'system',
};

export const FONT_SIZE_RANGE = { min: 14, max: 32, step: 1 };
export const LINE_HEIGHT_RANGE = { min: 1.2, max: 3.0, step: 0.05 };

export const FONT_OPTIONS: { value: string; label: string; stack: string }[] = [
  { value: 'system', label: '系统默认', stack: '-apple-system, "Segoe UI", "Microsoft YaHei", sans-serif' },
  { value: 'serif', label: '衬线宋体', stack: 'Georgia, "Songti SC", "SimSun", serif' },
  { value: 'sans', label: '无衬线', stack: '"Helvetica Neue", Arial, "Microsoft YaHei", sans-serif' },
  { value: 'mono', label: '等宽', stack: '"SF Mono", Consolas, "Courier New", monospace' },
];

/** Resolve a font option key to an actual CSS font-family stack. */
export function resolveFontStack(value: string): string {
  return FONT_OPTIONS.find((f) => f.value === value)?.stack || FONT_OPTIONS[0].stack;
}

const STORAGE_KEY = 'reader-typography';

export function loadTypography(): TypographySettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return TYPOGRAPHY_DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<TypographySettings>;
    return {
      fontSize: clamp(parsed.fontSize ?? TYPOGRAPHY_DEFAULTS.fontSize, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max),
      lineHeight: clamp(parsed.lineHeight ?? TYPOGRAPHY_DEFAULTS.lineHeight, LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max),
      fontFamily: FONT_OPTIONS.some((f) => f.value === parsed.fontFamily)
        ? (parsed.fontFamily as string)
        : TYPOGRAPHY_DEFAULTS.fontFamily,
    };
  } catch {
    return TYPOGRAPHY_DEFAULTS;
  }
}

export function saveTypography(settings: TypographySettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    notifyDesktopAppearance();
  } catch { /* storage unavailable */ }
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

interface TypographyPanelProps {
  settings: TypographySettings;
  onChange: (next: TypographySettings) => void;
  onClose: () => void;
}

export default function TypographyPanel({ settings, onChange, onClose }: TypographyPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  // Close on outside click or Escape
  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) onClose();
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

  function patch(part: Partial<TypographySettings>) {
    onChange({ ...settings, ...part });
  }

  const atMinSize = settings.fontSize <= FONT_SIZE_RANGE.min;
  const atMaxSize = settings.fontSize >= FONT_SIZE_RANGE.max;
  const atMinLine = settings.lineHeight <= LINE_HEIGHT_RANGE.min;
  const atMaxLine = settings.lineHeight >= LINE_HEIGHT_RANGE.max;

  return (
    <div className="reader-typography-panel" ref={panelRef} style={styles.panel} role="dialog" aria-label="排版设置">
      <div style={styles.header}>
        <span style={styles.headerTitle}>排版设置</span>
        <button
          onClick={() => onChange({ ...TYPOGRAPHY_DEFAULTS })}
          style={styles.resetBtn}
          title="恢复默认排版"
        >
          重置
        </button>
      </div>

      {/* Font size */}
      <section style={styles.section}>
        <div style={styles.sectionHead}>
          <span style={styles.sectionLabel}>文字大小</span>
          <span style={styles.value}>{settings.fontSize}px</span>
        </div>
        <div style={styles.controlRow}>
          <button
            onClick={() => patch({ fontSize: clamp(settings.fontSize - FONT_SIZE_RANGE.step, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max) })}
            disabled={atMinSize}
            style={{ ...styles.stepBtn, ...(atMinSize ? styles.stepBtnDisabled : {}) }}
            aria-label="减小字号"
          >
            A−
          </button>
          <input
            type="range"
            min={FONT_SIZE_RANGE.min}
            max={FONT_SIZE_RANGE.max}
            step={FONT_SIZE_RANGE.step}
            value={settings.fontSize}
            onChange={(e) => patch({ fontSize: parseInt(e.target.value, 10) })}
            style={styles.slider}
            aria-label="文字大小"
          />
          <button
            onClick={() => patch({ fontSize: clamp(settings.fontSize + FONT_SIZE_RANGE.step, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max) })}
            disabled={atMaxSize}
            style={{ ...styles.stepBtn, ...(atMaxSize ? styles.stepBtnDisabled : {}) }}
            aria-label="增大字号"
          >
            A+
          </button>
        </div>
      </section>

      {/* Line height */}
      <section style={styles.section}>
        <div style={styles.sectionHead}>
          <span style={styles.sectionLabel}>行间距</span>
          <span style={styles.value}>{settings.lineHeight.toFixed(2)}</span>
        </div>
        <div style={styles.controlRow}>
          <button
            onClick={() => patch({ lineHeight: round2(clamp(settings.lineHeight - LINE_HEIGHT_RANGE.step, LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max)) })}
            disabled={atMinLine}
            style={{ ...styles.stepBtn, ...(atMinLine ? styles.stepBtnDisabled : {}) }}
            aria-label="减小行间距"
          >
            −
          </button>
          <input
            type="range"
            min={LINE_HEIGHT_RANGE.min}
            max={LINE_HEIGHT_RANGE.max}
            step={LINE_HEIGHT_RANGE.step}
            value={settings.lineHeight}
            onChange={(e) => patch({ lineHeight: round2(parseFloat(e.target.value)) })}
            style={styles.slider}
            aria-label="行间距"
          />
          <button
            onClick={() => patch({ lineHeight: round2(clamp(settings.lineHeight + LINE_HEIGHT_RANGE.step, LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max)) })}
            disabled={atMaxLine}
            style={{ ...styles.stepBtn, ...(atMaxLine ? styles.stepBtnDisabled : {}) }}
            aria-label="增大行间距"
          >
            +
          </button>
        </div>
      </section>

      {/* Font family */}
      <section style={styles.section}>
        <div style={styles.sectionHead}>
          <span style={styles.sectionLabel}>字体</span>
        </div>
        <div style={styles.fontGrid}>
          {FONT_OPTIONS.map((font) => {
            const isActive = settings.fontFamily === font.value;
            return (
              <button
                key={font.value}
                onClick={() => patch({ fontFamily: font.value })}
                style={{ ...styles.fontCard, ...(isActive ? styles.fontCardActive : {}) }}
                aria-pressed={isActive}
              >
                <span style={{ ...styles.fontSample, fontFamily: font.stack }}>Aa</span>
                <span style={styles.fontName}>{font.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Live preview */}
      <section style={styles.section}>
        <div style={styles.sectionHead}>
          <span style={styles.sectionLabel}>预览</span>
        </div>
        <p
          style={{
            ...styles.preview,
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            fontFamily: resolveFontStack(settings.fontFamily),
          }}
        >
          Buongiorno, vorrei cambiare dei soldi.
        </p>
      </section>
    </div>
  );
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

const styles: Record<string, React.CSSProperties> = {
  panel: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    right: 0,
    zIndex: 200,
    width: '292px',
    padding: spacing.lg,
    borderRadius: radius.lg,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    boxShadow: shadows.lg,
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.lg,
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
    color: colors.textPrimary,
  },
  resetBtn: {
    padding: '3px 9px',
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    color: colors.textSecondary,
    fontSize: fontSizes.xs,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.sm,
  },
  sectionHead: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.textSecondary,
  },
  value: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    fontVariantNumeric: 'tabular-nums',
  },
  controlRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stepBtn: {
    width: '30px',
    height: '28px',
    flexShrink: 0,
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    color: colors.textPrimary,
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  stepBtnDisabled: {
    opacity: 0.4,
    cursor: 'not-allowed',
  },
  slider: {
    flex: 1,
    height: '4px',
    cursor: 'pointer',
    accentColor: colors.primary,
  },
  fontGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, 1fr)',
    gap: spacing.sm,
  },
  fontCard: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '2px',
    padding: `${spacing.sm} ${spacing.xs}`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  fontCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  fontSample: {
    fontSize: '20px',
    fontWeight: fontWeights.semibold,
    color: colors.primary,
    lineHeight: 1.1,
  },
  fontName: {
    fontSize: '10px',
    color: colors.textSecondary,
  },
  preview: {
    margin: 0,
    padding: spacing.md,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgSecondary,
    color: colors.textPrimary,
    maxHeight: '110px',
    overflow: 'hidden',
  },
};
