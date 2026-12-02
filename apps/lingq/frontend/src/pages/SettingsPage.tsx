import { useEffect, useState } from 'react';
import {
  getImmersionSettings,
  updateImmersionSettings,
  ImmersionSettings,
  getAiConfig,
  updateAiProvider,
  testAiProvider,
  AiConfig,
  AiEgressStatus,
} from '../api/client';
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

/** AI 提供方面板状态。drafts 只装用户改过的字段，空串一律视为「保持原值」。 */
interface AiProviderPanelState {
  config: AiConfig | null;
  loading: boolean;
  savingId: string | null;
  testingId: string | null;
  error: string | null;
  drafts: Record<string, Record<string, string>>;
  testResults: Record<string, { ok: boolean; message: string }>;
}

const AI_FIELD_LABELS: Record<string, string> = {
  apiKey: 'API Key',
  baseUrl: '接口地址',
  models: '模型',
  ttsVoice: '音色',
  ttsModel: 'TTS 模型',
  asrModel: 'ASR 模型',
};

const aiFieldLabel = (field: string): string => AI_FIELD_LABELS[field] || field;

// 出站线路卡片（第二批）：展示统一出站层的模式与最近一次出站结果。
// 为什么露出真实错误码：网络层失败曾被上游守卫报成「不支持语言」，把排查方向
// 带偏（见后端 ai/egress.ts 头注）；这里直接给 ECONNRESET/ENOTFOUND 等真实原因。
const EGRESS_MODE_LABELS: Record<string, string> = {
  direct: '直连（默认）',
  proxy: '代理',
  auto: '自动（直连失败转代理）',
};

const EGRESS_ROUTE_LABELS: Record<string, string> = { direct: '直连', proxy: '代理' };

/** 卡片文案抽成纯函数导出，便于单测断言口径（模式/结果/错误码/时间）。 */
export function egressSummaryLines(egress: AiEgressStatus): string[] {
  const modeLabel = EGRESS_MODE_LABELS[egress.mode] || egress.mode;
  const lines = [`当前出口模式：${modeLabel}`];
  const last = egress.last;
  if (!last) {
    lines.push('最近一次出站：暂无记录');
    return lines;
  }
  const routeLabel = EGRESS_ROUTE_LABELS[last.route] || last.route;
  const time = new Date(last.at).toLocaleTimeString('zh-CN', { hour12: false });
  const outcome = last.ok
    ? '成功'
    : `失败${last.causeCode ? `，错误码 ${last.causeCode}` : ''}`;
  lines.push(`最近一次出站：${last.host}（出口 ${routeLabel}）${outcome}，${time}`);
  return lines;
}

export default function SettingsPage() {
  const minimalist = useMinimalist();
  const autoSpeakOn = useAutoSpeak();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [states, setStates] = useState<Record<string, LanguageImmersionState>>({});
  const [ai, setAi] = useState<AiProviderPanelState>({
    config: null,
    loading: true,
    savingId: null,
    testingId: null,
    error: null,
    drafts: {},
    testResults: {},
  });

  useEffect(() => {
    LANGUAGES.forEach((l) => loadSettings(l.value));
    loadAiConfig();
  }, []);

  async function loadAiConfig() {
    setAi((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const config = await getAiConfig();
      setAi((prev) => ({ ...prev, config, loading: false, error: null }));
    } catch (e) {
      const err = e as { message?: string };
      setAi((prev) => ({ ...prev, loading: false, error: err.message || '读取 AI 提供方配置失败' }));
    }
  }

  function handleAiDraftChange(id: string, field: string, value: string) {
    setAi((prev) => ({
      ...prev,
      drafts: { ...prev.drafts, [id]: { ...prev.drafts[id], [field]: value } },
    }));
  }

  /** 只提交非空草稿：空串表示保持原值（apiKey 口径），未填的字段不进 patch。 */
  async function handleAiSave(id: string) {
    const draft = ai.drafts[id] || {};
    const patch: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(draft)) {
      if (typeof value === 'string' && !value.trim()) continue;
      patch[field] = value;
    }
    if (Object.keys(patch).length === 0) return;

    setAi((prev) => ({ ...prev, savingId: id, error: null }));
    try {
      const provider = await updateAiProvider(id, patch);
      // 保存后不刷新页面：直接用响应替换本地状态里的这一个 provider。
      setAi((prev) => ({
        ...prev,
        savingId: null,
        config: prev.config
          ? { ...prev.config, providers: prev.config.providers.map((p) => (p.id === id ? provider : p)) }
          : prev.config,
        drafts: { ...prev.drafts, [id]: {} },
      }));
    } catch (e) {
      const err = e as { message?: string };
      setAi((prev) => ({ ...prev, savingId: null, error: err.message || '保存失败' }));
    }
  }

  async function handleAiToggle(id: string, enabled: boolean) {
    const provider = ai.config?.providers.find((p) => p.id === id);
    if (!provider) return;

    setAi((prev) => ({
      ...prev,
      savingId: id,
      error: null,
      config: prev.config
        ? { ...prev.config, providers: prev.config.providers.map((p) => (p.id === id ? { ...p, enabled } : p)) }
        : prev.config,
    }));

    try {
      const updated = await updateAiProvider(id, { enabled });
      setAi((prev) => ({
        ...prev,
        savingId: null,
        config: prev.config
          ? { ...prev.config, providers: prev.config.providers.map((p) => (p.id === id ? updated : p)) }
          : prev.config,
      }));
    } catch (e) {
      const err = e as { message?: string };
      // 失败回滚到服务端确认过的值，避免开关停在假状态上。
      setAi((prev) => ({
        ...prev,
        savingId: null,
        error: err.message || '保存失败',
        config: prev.config
          ? { ...prev.config, providers: prev.config.providers.map((p) => (p.id === id ? { ...p, enabled: provider.enabled } : p)) }
          : prev.config,
      }));
    }
  }

  async function handleAiTest(id: string) {
    setAi((prev) => ({ ...prev, testingId: id, error: null }));
    try {
      const result = await testAiProvider(id);
      setAi((prev) => ({ ...prev, testingId: null, testResults: { ...prev.testResults, [id]: result } }));
    } catch (e) {
      const err = e as { message?: string };
      setAi((prev) => ({
        ...prev,
        testingId: null,
        testResults: { ...prev.testResults, [id]: { ok: false, message: err.message || '测试失败' } },
      }));
    }
  }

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
      </div>

      {/* 极简模式 — global, applies everywhere */}
      <div className="settings-section" style={styles.section}>
        <div style={styles.sectionHeader}>
          <h2 style={{ ...styles.sectionTitle, color: c.textPrimary }}>极简模式</h2>
          <span style={{ ...styles.sectionBadge, backgroundColor: c.primaryLight, color: c.primary }}>全局</span>
        </div>
        <p style={{ ...styles.sectionDesc, color: c.textSecondary }}>
          隐藏部分工具，减淡词汇高亮。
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
        <p style={{ ...styles.minimalHint, color: c.textMuted }}>
          阅读器顶栏的 ◐ 也可以切换极简模式。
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
          关闭后仍可点喇叭朗读。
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
          首次使用时跟随系统设置。
        </p>
      </Card>

      {/* Immersion Mode Section */}
      <div className="settings-section" style={styles.section}>
        <div style={styles.sectionHeader}>
          <h2 style={{ ...styles.sectionTitle, color: c.textPrimary }}>沉浸式模式</h2>
          <span style={{ ...styles.sectionBadge, backgroundColor: c.primaryLight, color: c.primary }}>高级</span>
        </div>
        <p style={{ ...styles.sectionDesc, color: c.textSecondary }}>
          用正在学的语言解释词义。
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
          <li>释义使用你学过的词（3 级及以上）。</li>
          <li>需要翻译时，点「查看母语释义」。</li>
        </ul>
      </Card>

      {/* AI 提供方 Section */}
      <div className="settings-section" style={styles.section}>
        <div style={styles.sectionHeader}>
          <h2 style={{ ...styles.sectionTitle, color: c.textPrimary }}>AI 提供方</h2>
        </div>
        <p style={{ ...styles.sectionDesc, color: c.textSecondary }}>
          密钥保存在服务器上。留空会保留原密钥。
        </p>
      </div>

      {/* 能力状态：无可用 provider 时展示降级说明，是正常状态而非错误 */}
      {ai.config && ai.config.capabilities.length > 0 && (
        <Card className="settings-card" padding="md" style={{ marginBottom: spacing.xl }}>
          <h3 style={{ ...styles.infoTitle, color: c.textPrimary }}>能力状态</h3>
          <ul style={{ ...styles.infoList, color: c.textSecondary }}>
            {ai.config.capabilities.map((cs) => (
              <li key={cs.capability}>
                <span style={styles.aiCapabilityName}>{cs.capability}</span>
                {cs.availableProviders.length > 0
                  ? `可用（${cs.availableProviders.join('、')}）`
                  : cs.degradation.notice}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* 出站线路：出口模式 + 最近一次出站结果（真实错误码）。旧后端无 egress 字段时不渲染 */}
      {ai.config?.egress && (
        <Card className="settings-card" padding="md" style={{ marginBottom: spacing.xl }}>
          <h3 style={{ ...styles.infoTitle, color: c.textPrimary }}>出站线路</h3>
          <ul style={{ ...styles.infoList, color: c.textSecondary }}>
            {egressSummaryLines(ai.config.egress).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p style={{ ...styles.minimalHint, color: c.textMuted }}>
            出口模式由服务器环境变量 LANGROCK_EGRESS 决定。错误码是真实网络层原因，与 API Key 或语言支持无关。
          </p>
        </Card>
      )}

      {/* Provider Cards */}
      <div className="settings-language-list" style={styles.langCards}>
        {ai.loading && (
          <Card className="settings-language-card" padding="md">
            <div className="settings-card__header" style={styles.langCardHeader}>
              <div style={styles.langDot}>
                <span style={{ ...styles.langLabel, color: c.textPrimary }}>AI 提供方</span>
              </div>
              <span style={{ ...styles.loadingText, color: c.textMuted }}>加载中...</span>
            </div>
          </Card>
        )}
        {ai.error && <p style={{ ...styles.errorText, color: c.danger }}>{ai.error}</p>}

        {(ai.config?.providers ?? []).map((provider) => {
          const draft = ai.drafts[provider.id] || {};
          const hasDraft = Object.values(draft).some((v) => typeof v === 'string' && v.trim());
          const testResult = ai.testResults[provider.id];

          return (
            <Card className="settings-language-card" key={provider.id} padding="md">
              <div className="settings-card__header" style={styles.langCardHeader}>
                <div style={styles.langDot}>
                  <span style={styles.minimalGlyph}>✨</span>
                  <span style={{ ...styles.langLabel, color: c.textPrimary }}>{provider.label}</span>
                </div>
                {provider.serverManaged ? (
                  <span style={{ ...styles.toggleText, color: c.textMuted }}>
                    {provider.configured ? '由服务器配置' : '服务器配置不完整'}
                  </span>
                ) : (
                  <label className="settings-toggle-target" style={styles.toggleLabel}>
                    <div
                      style={{
                        ...styles.toggle,
                        backgroundColor: provider.enabled ? c.success : c.bgTertiary,
                      }}
                      onClick={() => handleAiToggle(provider.id, !provider.enabled)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          handleAiToggle(provider.id, !provider.enabled);
                        }
                      }}
                      tabIndex={0}
                      role="switch"
                      aria-checked={provider.enabled}
                      aria-label={`启用 ${provider.label}`}
                    >
                      <div
                        style={{
                          ...styles.toggleDot,
                          transform: provider.enabled ? 'translateX(16px)' : 'translateX(0)',
                        }}
                      />
                    </div>
                    <span style={{ ...styles.toggleText, color: c.textMuted }}>
                      {provider.enabled ? '已启用' : '未启用'}
                    </span>
                  </label>
                )}
              </div>

              {/* 能力徽标 */}
              <div style={styles.aiBadges}>
                {provider.capabilities.map((cap) => (
                  <span
                    key={cap}
                    style={{ ...styles.aiBadge, backgroundColor: c.primaryLight, color: c.primary }}
                  >
                    {cap}
                  </span>
                ))}
              </div>

              {/* 可编辑字段：由 ProviderStatus.fields 驱动，apiKey 用密码框 */}
              {provider.fields.map((field) => {
                const isKey = field === 'apiKey';
                return (
                  <div key={field} style={styles.aiFieldRow}>
                    <span style={{ ...styles.thresholdLabel, color: c.textMuted }}>
                      {aiFieldLabel(field)}:
                    </span>
                    <input
                      type={isKey ? 'password' : 'text'}
                      value={draft[field] ?? ''}
                      onChange={(e) => handleAiDraftChange(provider.id, field, e.target.value)}
                      placeholder={isKey && provider.configured ? provider.maskedKey : ''}
                      disabled={isKey && provider.fromEnv}
                      className="settings-threshold__input"
                      style={{
                        ...styles.thresholdInput,
                        width: '100%',
                        borderColor: c.border,
                        backgroundColor: c.bgPrimary,
                        color: c.textPrimary,
                      }}
                    />
                  </div>
                );
              })}

              {provider.fromEnv && (
                <p style={{ ...styles.minimalHint, color: c.warning }}>
                  来自环境变量，此处改动不生效
                </p>
              )}

              <div style={styles.aiActions}>
                {provider.fields.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleAiSave(provider.id)}
                    disabled={!hasDraft || ai.savingId === provider.id}
                    style={{
                      ...styles.aiButton,
                      backgroundColor: hasDraft && ai.savingId !== provider.id ? c.primary : c.bgTertiary,
                      color: hasDraft && ai.savingId !== provider.id ? c.primaryText : c.textMuted,
                      cursor: hasDraft && ai.savingId !== provider.id ? 'pointer' : 'not-allowed',
                    }}
                  >
                    {ai.savingId === provider.id ? '保存中...' : '保存'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleAiTest(provider.id)}
                  disabled={ai.testingId === provider.id}
                  style={{
                    ...styles.aiButton,
                    backgroundColor: c.bgSecondary,
                    color: c.textPrimary,
                    border: `1px solid ${c.border}`,
                    cursor: ai.testingId === provider.id ? 'not-allowed' : 'pointer',
                  }}
                >
                  {ai.testingId === provider.id ? '测试中...' : '测试连接'}
                </button>
              </div>

              {testResult && (
                <p style={{ ...styles.savingText, color: testResult.ok ? c.success : c.danger }}>
                  {testResult.message}
                </p>
              )}
            </Card>
          );
        })}
      </div>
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
  // AI 提供方
  aiCapabilityName: {
    fontWeight: typography.medium,
    marginRight: spacing.xs,
  },
  aiBadges: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  aiBadge: {
    fontSize: typography.xs,
    padding: `2px ${spacing.sm}`,
    borderRadius: radius.sm,
    fontWeight: typography.medium,
  },
  aiFieldRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  aiActions: {
    display: 'flex',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  aiButton: {
    padding: `${spacing.xs} ${spacing.md}`,
    borderRadius: radius.sm,
    fontSize: typography.sm,
    border: 'none',
    fontWeight: typography.medium,
  },
};
