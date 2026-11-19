import { useEffect, useState } from 'react';
import { getImmersionSettings, updateImmersionSettings, ImmersionSettings } from '../api/client';
import Card from '../components/ui/Card';
import { useMinimalist } from '../hooks/useMinimalist';
import { setMinimalist } from '../utils/minimalist-mode';
import { useDarkMode } from '../hooks/useDarkMode';
import { setDarkMode } from '../utils/dark-mode';
import { useAutoSpeak } from '../hooks/useAutoSpeak';
import { setAutoSpeak } from '../utils/auto-speak';

import { colors, darkColors, spacing, radius, typography, transitions } from '../styles/tokens';

const LANGUAGES = [
  { value: 'cantonese', label: '粤语', color: colors.langCantonese },
  { value: 'japanese', label: '日语', color: colors.langJapanese },
  { value: 'german', label: '德语', color: colors.langGerman },
  { value: 'italian', label: '意大利语', color: colors.langItalian },
  { value: 'korean', label: '韩语', color: colors.langKorean },
];

interface LanguageImmersionState {
  settings: ImmersionSettings | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
}

export default function SettingsPage() {
  const minimalist = useMinimalist();
  const autoSpeakOn = useAutoSpeak();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [states, setStates] = useState<Record<string, LanguageImmersionState>>({});

  useEffect(() => {
    LANGUAGES.forEach((l) => loadSettings(l.value));
  }, []);

  async function loadSettings(lang: string) {
    setStates((prev) => ({
      ...prev,
      [lang]: { settings: null, loading: true, saving: false, error: null },
    }));

    try {
      const settings = await getImmersionSettings(lang);
      setStates((prev) => ({
        ...prev,
        [lang]: { settings, loading: false, saving: false, error: null },
      }));
    } catch {
      setStates((prev) => ({
        ...prev,
        [lang]: { settings: { enabled: false, threshold: 100 }, loading: false, saving: false, error: null },
      }));
    }
  }

  async function handleToggle(lang: string, enabled: boolean) {
    const state = states[lang];
    if (!state?.settings) return;

    const newSettings = { ...state.settings, enabled };
    setStates((prev) => ({
      ...prev,
      [lang]: { ...prev[lang], settings: newSettings, saving: true, error: null },
    }));

    try {
      await updateImmersionSettings(lang, { enabled, threshold: state.settings.threshold });
      await loadSettings(lang);
    } catch (e) {
      const err = e as { message?: string };
      setStates((prev) => ({
        ...prev,
        [lang]: { ...prev[lang], saving: false, error: err.message || '保存失败' },
      }));
    }
  }

  async function handleThresholdChange(lang: string, threshold: number) {
    const state = states[lang];
    if (!state?.settings) return;

    const newSettings = { ...state.settings, threshold };
    setStates((prev) => ({
      ...prev,
      [lang]: { ...prev[lang], settings: newSettings },
    }));
  }

  async function handleThresholdSave(lang: string) {
    const state = states[lang];
    if (!state?.settings) return;

    setStates((prev) => ({
      ...prev,
      [lang]: { ...prev[lang], saving: true, error: null },
    }));

    try {
      await updateImmersionSettings(lang, {
        enabled: state.settings.enabled,
        threshold: state.settings.threshold,
      });
      await loadSettings(lang);
    } catch (e) {
      const err = e as { message?: string };
      setStates((prev) => ({
        ...prev,
        [lang]: { ...prev[lang], saving: false, error: err.message || '保存失败' },
      }));
    }
  }

  return (
    <div className="mobile-page settings-page" style={styles.page}>
      {/* Page Header */}
      <div className="mobile-page__header" style={styles.pageHeader}>
        <h1 style={{ ...styles.pageTitle, color: c.textPrimary }}>设置</h1>
        <p style={{ ...styles.pageSubtitle, color: c.textMuted }}>管理你的学习偏好</p>
      </div>

      {/* 极简模式 — global, applies everywhere */}
      <div className="settings-section" style={styles.section}>
        <div style={styles.sectionHeader}>
          <h2 style={{ ...styles.sectionTitle, color: c.textPrimary }}>极简模式</h2>
          <span style={{ ...styles.sectionBadge, backgroundColor: c.primaryLight, color: c.primary }}>全局</span>
        </div>
        <p style={{ ...styles.sectionDesc, color: c.textSecondary }}>
          做减法：移除重复的颜色指示与冗余控件，词汇高亮转为柔和的莫兰迪色。
          蓝/ 黄 / 绿的等级含义保持不变，只是不再刺眼。
        </p>
      </div>

      <Card className="settings-card" padding="md" style={{ marginBottom: spacing.xl }}>
        <div className="settings-card__header" style={styles.langCardHeader}>
          <div style={styles.langDot}>
            <span style={styles.minimalGlyph}>◐</span>
            <span style={{ ...styles.langLabel, color: c.textPrimary }}>启用极简模式</span>
          </div>
          <label className="settings-toggle-target" style={styles.toggleLabel}>
            <div
              style={{
                ...styles.toggle,
                backgroundColor: minimalist ? c.textSecondary : c.bgTertiary,
              }}
              onClick={() => setMinimalist(!minimalist)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setMinimalist(!minimalist);
                }
              }}
              tabIndex={0}
              role="switch"
              aria-checked={minimalist}
              aria-label="启用极简模式"
            >
              <div
                style={{
                  ...styles.toggleDot,
                  transform: minimalist ? 'translateX(16px)' : 'translateX(0)',
                }}
              />
            </div>
            <span style={{ ...styles.toggleText, color: c.textMuted }}>{minimalist ? '已开启' : '未开启'}</span>
          </label>
        </div>
        <ul style={{ ...styles.minimalList, color: c.textSecondary }}>
          <li>课程卡片：移除语言侧边彩条与徽章色点，进度环转为中性灰</li>
          <li>过滤栏：彩色下划线改为淡色药丸底</li>
          <li>阅读器：视图模式收敛为「文章」与「沉浸」两种</li>
          <li>高亮：仅使用色块风格，颜色降低饱和度</li>
        </ul>
        <p style={{ ...styles.minimalHint, color: c.textMuted }}>
          阅读器顶栏的 ◐ 按钮可以随时切换，设置立即生效。
        </p>
      </Card>

      {/* Auto-speak — read aloud on click */}
      <Card className="settings-card" padding="md" style={{ marginBottom: spacing.xl }}>
        <div className="settings-card__header" style={styles.langCardHeader}>
          <div style={styles.langDot}>
            <span style={styles.minimalGlyph}>🔊</span>
            <span style={{ ...styles.langLabel, color: c.textPrimary }}>点击词汇自动发音</span>
          </div>
          <label className="settings-toggle-target" style={styles.toggleLabel}>
            <div
              style={{
                ...styles.toggle,
                backgroundColor: autoSpeakOn ? c.success : c.bgTertiary,
              }}
              onClick={() => setAutoSpeak(!autoSpeakOn)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setAutoSpeak(!autoSpeakOn);
                }
              }}
              tabIndex={0}
              role="switch"
              aria-checked={autoSpeakOn}
              aria-label="点击词汇自动发音"
            >
              <div
                style={{
                  ...styles.toggleDot,
                  transform: autoSpeakOn ? 'translateX(16px)' : 'translateX(0)',
                }}
              />
            </div>
            <span style={{ ...styles.toggleText, color: c.textMuted }}>{autoSpeakOn ? '已开启' : '已关闭'}</span>
          </label>
        </div>
        <p style={{ ...styles.minimalHint, color: c.textMuted }}>
          开启后，在阅读器中点击任意词汇即刻发音，无需额外点击喇叭图标。
          关闭后需手动点击喇叭。
        </p>
      </Card>

      {/* 黑夜模式 — global dark theme */}
      <Card className="settings-card" padding="md" style={{ marginBottom: spacing.xl }}>
        <div className="settings-card__header" style={styles.langCardHeader}>
          <div style={styles.langDot}>
            <span style={styles.minimalGlyph}>🌙</span>
            <span style={{ ...styles.langLabel, color: c.textPrimary }}>黑夜模式</span>
          </div>
          <label className="settings-toggle-target" style={styles.toggleLabel}>
            <div
              style={{
                ...styles.toggle,
                backgroundColor: dark ? c.primary : c.bgTertiary,
              }}
              onClick={() => setDarkMode(!dark)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setDarkMode(!dark);
                }
              }}
              tabIndex={0}
              role="switch"
              aria-checked={dark}
              aria-label="黑夜模式"
            >
              <div
                style={{
                  ...styles.toggleDot,
                  transform: dark ? 'translateX(16px)' : 'translateX(0)',
                }}
              />
            </div>
            <span style={{ ...styles.toggleText, color: c.textMuted }}>{dark ? '已开启' : '未开启'}</span>
          </label>
        </div>
        <p style={{ ...styles.minimalHint, color: c.textMuted }}>
          切换深色界面，保护眼睛。首次使用时跟随系统设置，之后记住你的选择。
        </p>
      </Card>

      {/* Immersion Mode Section */}
      <div className="settings-section" style={styles.section}>
        <div style={styles.sectionHeader}>
          <h2 style={{ ...styles.sectionTitle, color: c.textPrimary }}>沉浸式模式</h2>
          <span style={{ ...styles.sectionBadge, backgroundColor: c.primaryLight, color: c.primary }}>高级</span>
        </div>
        <p style={{ ...styles.sectionDesc, color: c.textSecondary }}>
          开启后，词汇释义将仅使用目标语言显示，帮助你完全脱离母语思维。
          需要达到一定词汇量门槛才能开启。
        </p>
      </div>

      {/* Language Cards */}
      <div className="settings-language-list" style={styles.langCards}>
        {LANGUAGES.map((lang) => {
          const state = states[lang.value];
          const settings = state?.settings;

          if (state?.loading) {
            return (
              <Card className="settings-language-card" key={lang.value} padding="md">
                <div className="settings-card__header" style={styles.langCardHeader}>
                  <div style={styles.langDot}>
                    <span style={{ ...styles.dot, backgroundColor: lang.color }} />
                    <span style={{ ...styles.langLabel, color: c.textPrimary }}>{lang.label}</span>
                  </div>
                  <span style={{ ...styles.loadingText, color: c.textMuted }}>加载中...</span>
                </div>
              </Card>
            );
          }

          const currentCount = settings?.currentCount ?? 0;
          const threshold = settings?.threshold ?? 100;
          const gap = threshold - currentCount;
          const canEnable = gap <= 0;
          const progressPct = Math.min(100, Math.round((currentCount / Math.max(threshold, 1)) * 100));

          return (
            <Card className="settings-language-card" key={lang.value} padding="md">
              <div className="settings-card__header" style={styles.langCardHeader}>
                <div style={styles.langDot}>
                  <span style={{ ...styles.dot, backgroundColor: lang.color }} />
                  <span style={{ ...styles.langLabel, color: c.textPrimary }}>{lang.label}</span>
                </div>
                <label className="settings-toggle-target" style={styles.toggleLabel}>
                  <div
                    style={{
                      ...styles.toggle,
                      backgroundColor: settings?.enabled ? c.success : c.bgTertiary,
                    }}
                    onClick={() => {
                      if (canEnable || settings?.enabled) {
                        handleToggle(lang.value, !settings?.enabled);
                      }
                    }}
                    onKeyDown={(event) => {
                      if ((event.key === 'Enter' || event.key === ' ') && (canEnable || settings?.enabled)) {
                        event.preventDefault();
                        handleToggle(lang.value, !settings?.enabled);
                      }
                    }}
                    tabIndex={0}
                    role="switch"
                    aria-checked={Boolean(settings?.enabled)}
                    aria-disabled={!canEnable && !settings?.enabled}
                    aria-label={`${lang.label} 沉浸式模式`}
                  >
                    <div
                      style={{
                        ...styles.toggleDot,
                        transform: settings?.enabled ? 'translateX(16px)' : 'translateX(0)',
                      }}
                    />
                  </div>
                  <span style={{ ...styles.toggleText, color: c.textMuted }}>
                    {settings?.enabled ? '已开启' : '未开启'}
                  </span>
                </label>
              </div>

              {/* Progress bar */}
              <div style={styles.progressSection}>
                <div style={styles.progressHeader}>
                  <span style={{ ...styles.progressLabel, color: c.textSecondary }}>
                    Level 3+ 词汇: {currentCount} / {threshold}
                  </span>
                  <span style={{ ...styles.progressPct, color: c.textMuted }}>{progressPct}%</span>
                </div>
                <div style={{ ...styles.progressTrack, backgroundColor: c.bgTertiary }}>
                  <div
                    style={{
                      ...styles.progressFill,
                      width: `${progressPct}%`,
                      backgroundColor: canEnable ? c.success : c.primary,
                    }}
                  />
                </div>
                {gap > 0 && !settings?.enabled && (
                  <span style={{ ...styles.gapMessage, color: c.warning }}>还需学习 {gap} 个词汇才能开启</span>
                )}
              </div>

              {/* Threshold config */}
              <div className="settings-threshold" style={styles.thresholdRow}>
                <span style={{ ...styles.thresholdLabel, color: c.textMuted }}>门槛:</span>
                <input
                  type="number"
                  value={threshold}
                  onChange={(e) => handleThresholdChange(lang.value, parseInt(e.target.value) || 0)}
                  onBlur={() => handleThresholdSave(lang.value)}
                  className="settings-threshold__input"
                  style={{ ...styles.thresholdInput, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
                  min={0}
                />
              </div>

              {/* Error / Saving */}
              {state?.error && <p style={{ ...styles.errorText, color: c.danger }}>{state.error}</p>}
              {state?.saving && <p style={{ ...styles.savingText, color: c.textMuted }}>保存中...</p>}
            </Card>
          );
        })}
      </div>

      {/* Info card */}
      <Card className="settings-info-card" padding="md" style={{ marginTop: spacing.xl, backgroundColor: c.bgSecondary }}>
        <h3 style={{ ...styles.infoTitle, color: c.textPrimary }}>关于沉浸式模式</h3>
        <ul style={{ ...styles.infoList, color: c.textSecondary }}>
          <li>开启后，卡片区释义仅使用目标语言</li>
          <li>系统仅用你已掌握的词汇（Level 3+）组织释义</li>
          <li>无法生成沉浸式释义时会提示"暂无沉浸式释义"</li>
          <li>复习卡片中提供"查看母语释义"折叠按钮作为备用</li>
        </ul>
      </Card>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    padding: `${spacing['2xl']} ${spacing['3xl']}`,
    maxWidth: '720px',
  },
  pageHeader: {
    marginBottom: spacing['2xl'],
  },
  pageTitle: {
    fontSize: typography.xl,
    fontWeight: typography.bold,
    color: colors.textPrimary,
    margin: 0,
    letterSpacing: '-0.5px',
  },
  pageSubtitle: {
    fontSize: typography.base,
    color: colors.textMuted,
    margin: `${spacing.xs} 0 0`,
  },
  section: {
    marginBottom: spacing.xl,
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    fontSize: typography.lg,
    fontWeight: typography.semibold,
    color: colors.textPrimary,
    margin: 0,
  },
  sectionBadge: {
    fontSize: typography.xs,
    padding: `2px ${spacing.sm}`,
    backgroundColor: colors.primaryLight,
    color: colors.primary,
    borderRadius: radius.sm,
    fontWeight: typography.medium,
  },
  sectionDesc: {
    fontSize: typography.base,
    color: colors.textSecondary,
    lineHeight: typography.relaxed,
    margin: 0,
  },
  // 极简模式
  minimalGlyph: {
    fontSize: typography.md,
    color: colors.textSecondary,
    width: '10px',
    display: 'inline-block',
  },
  minimalList: {
    margin: `0 0 ${spacing.md}`,
    padding: `0 0 0 ${spacing.xl}`,
    fontSize: typography.sm,
    color: colors.textSecondary,
    lineHeight: '1.8',
  },
  minimalHint: {
    margin: 0,
    fontSize: typography.xs,
    color: colors.textMuted,
  },
  // Language cards
  langCards: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.md,
  },
  langCardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  langDot: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dot: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    display: 'inline-block',
  },
  langLabel: {
    fontSize: typography.md,
    fontWeight: typography.semibold,
    color: colors.textPrimary,
  },
  loadingText: {
    fontSize: typography.sm,
    color: colors.textMuted,
  },
  // Toggle
  toggleLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    cursor: 'pointer',
  },
  toggle: {
    width: '36px',
    height: '20px',
    borderRadius: '10px',
    position: 'relative',
    cursor: 'pointer',
    transition: `background-color ${transitions.fast}`,
  },
  toggleDot: {
    width: '16px',
    height: '16px',
    borderRadius: '50%',
    backgroundColor: '#fff',
    position: 'absolute',
    top: '2px',
    left: '2px',
    transition: `transform ${transitions.fast}`,
    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
  },
  toggleText: {
    fontSize: typography.sm,
    color: colors.textMuted,
  },
  // Progress
  progressSection: {
    marginBottom: spacing.md,
  },
  progressHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  progressLabel: {
    fontSize: typography.sm,
    color: colors.textSecondary,
  },
  progressPct: {
    fontSize: typography.sm,
    color: colors.textMuted,
    fontWeight: typography.medium,
  },
  progressTrack: {
    width: '100%',
    height: '6px',
    backgroundColor: colors.bgTertiary,
    borderRadius: '3px',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: '3px',
    transition: `width ${transitions.slow}`,
  },
  gapMessage: {
    fontSize: typography.xs,
    color: colors.warning,
    fontWeight: typography.medium,
    marginTop: spacing.xs,
    display: 'block',
  },
  // Threshold
  thresholdRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
  },
  thresholdLabel: {
    fontSize: typography.sm,
    color: colors.textMuted,
  },
  thresholdInput: {
    width: '72px',
    padding: `${spacing.xs} ${spacing.sm}`,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.sm,
    fontSize: typography.sm,
    outline: 'none',
  },
  errorText: {
    fontSize: typography.sm,
    color: colors.danger,
    margin: `${spacing.sm} 0 0`,
  },
  savingText: {
    fontSize: typography.xs,
    color: colors.textMuted,
    margin: `${spacing.xs} 0 0`,
  },
  // Info
  infoTitle: {
    fontSize: typography.md,
    fontWeight: typography.semibold,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.sm}`,
  },
  infoList: {
    margin: 0,
    padding: `0 0 0 ${spacing.xl}`,
    fontSize: typography.sm,
    color: colors.textSecondary,
    lineHeight: '1.8',
  },
};
