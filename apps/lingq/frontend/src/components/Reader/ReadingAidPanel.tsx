import React, { useState, useEffect, useCallback } from 'react';
import { ReadingAidType, saveToggleStates, loadToggleStates } from '../../utils/reading-aids-storage';
import { useDarkMode } from '../../hooks/useDarkMode';

export interface ReadingAidPanelProps {
  language: string;
  onAidsChange: (enabledAids: ReadingAidType[]) => void;
}

/** Aid availability mapping per language */
const LANGUAGE_AIDS: Record<string, ReadingAidType[]> = {
  japanese: ['furigana', 'posHighlight'],
  german: ['bionic', 'morpheme'],
  italian: ['bionic', 'morpheme'],
  cantonese: ['jyutping'],
  korean: ['romanization'],
};

const UNIVERSAL_AIDS: ReadingAidType[] = ['levelColor'];

/** Chinese labels for each aid type */
const AID_LABELS: Record<ReadingAidType, string> = {
  levelColor: '等级颜色',
  bionic: '仿生加粗',
  morpheme: '词根标注',
  furigana: '假名注音',
  posHighlight: '词性高亮',
  jyutping: '粤拼标注',
  romanization: '罗马音',
};

function getAvailableAids(language: string): { universal: ReadingAidType[]; languageSpecific: ReadingAidType[] } {
  const languageSpecific = LANGUAGE_AIDS[language] || [];
  return { universal: UNIVERSAL_AIDS, languageSpecific };
}

export default function ReadingAidPanel({ language, onAidsChange }: ReadingAidPanelProps) {
  const dark = useDarkMode();
  const sf = dark
    ? { bg: '#26262B', border: '#3A3A40', text: '#E8E8EA', label: '#9A9AA2', switchOff: '#4A4A52' }
    : { bg: '#FFFDF7', border: '#E0DCD4', text: '#3B3227', label: '#8B7E6A', switchOff: '#CFC7B8' };
  const { universal, languageSpecific } = getAvailableAids(language);
  const allAids = [...universal, ...languageSpecific];

  const [toggleStates, setToggleStates] = useState<Record<string, boolean>>(() => {
    const loaded = loadToggleStates(language, allAids);
    // POS_Highlight special case: default to disabled on first use for Japanese
    const posInitKey = `pos-highlight-init-${language}`;
    if (language === 'japanese' && !localStorage.getItem(posInitKey)) {
      loaded['posHighlight'] = false;
      localStorage.setItem(posInitKey, 'true');
      saveToggleStates(language, loaded);
    }
    return loaded;
  });

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    // Start collapsed if all toggles are off
    return allAids.every((aid) => !toggleStates[aid]);
  });

  // Notify parent of initial enabled aids
  useEffect(() => {
    const enabledAids = allAids.filter((aid) => toggleStates[aid]);
    onAidsChange(enabledAids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-initialize when language changes
  useEffect(() => {
    const newAids = [...UNIVERSAL_AIDS, ...(LANGUAGE_AIDS[language] || [])];
    const loaded = loadToggleStates(language, newAids);

    // POS_Highlight special case for Japanese first use
    const posInitKey = `pos-highlight-init-${language}`;
    if (language === 'japanese' && !localStorage.getItem(posInitKey)) {
      loaded['posHighlight'] = false;
      localStorage.setItem(posInitKey, 'true');
      saveToggleStates(language, loaded);
    }

    setToggleStates(loaded);
    const allOff = newAids.every((aid) => !loaded[aid]);
    setCollapsed(allOff);

    const enabledAids = newAids.filter((aid) => loaded[aid]);
    onAidsChange(enabledAids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  const handleToggle = useCallback((aid: ReadingAidType) => {
    setToggleStates((prev) => {
      const next = { ...prev, [aid]: !prev[aid] };

      // Persist
      saveToggleStates(language, next);

      // Notify parent
      const currentAids = [...UNIVERSAL_AIDS, ...(LANGUAGE_AIDS[language] || [])];
      const enabledAids = currentAids.filter((a) => next[a]);
      onAidsChange(enabledAids);

      // Auto-collapse if all off
      const allOff = currentAids.every((a) => !next[a]);
      if (allOff) {
        setCollapsed(true);
      }

      return next;
    });
  }, [language, onAidsChange]);

  const handleExpand = useCallback(() => {
    setCollapsed(false);
  }, []);

  // Collapsed state: show icon button
  if (collapsed) {
    return (
      <button
        className="reader-aids-collapsed"
        onClick={handleExpand}
        style={{ ...styles.collapsedButton, backgroundColor: sf.bg, borderColor: sf.border, color: sf.text }}
        title="展开阅读辅助面板"
        aria-label="展开阅读辅助面板"
      >
        📚
      </button>
    );
  }

  return (
    <div
      className="reader-aids-panel"
      style={{ ...styles.panel, backgroundColor: sf.bg, borderColor: sf.border }}
      role="dialog"
      aria-label="阅读辅助"
    >
      <div className="reader-aids-mobile-head">
        <span className="reader-sheet-handle" aria-hidden="true" />
        <strong>阅读辅助</strong>
        <button type="button" onClick={() => setCollapsed(true)} aria-label="收起阅读辅助">×</button>
      </div>
      {/* Universal aids section */}
      <div style={styles.section}>
        <div style={{ ...styles.sectionLabel, color: sf.label }}>通用辅助</div>
        {universal.map((aid) => (
          <ToggleRow
            key={aid}
            label={AID_LABELS[aid]}
            checked={!!toggleStates[aid]}
            onChange={() => handleToggle(aid)}
            sf={sf}
          />
        ))}
      </div>

      {/* Language-specific aids section */}
      {languageSpecific.length > 0 && (
        <div style={styles.section}>
          <div style={{ ...styles.sectionLabel, color: sf.label }}>语言专属辅助</div>
          {languageSpecific.map((aid) => (
            <ToggleRow
              key={aid}
              label={AID_LABELS[aid]}
              checked={!!toggleStates[aid]}
              onChange={() => handleToggle(aid)}
              sf={sf}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Small toggle switch row */
function ToggleRow({
  label,
  checked,
  onChange,
  sf,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  sf: { bg: string; border: string; text: string; label: string; switchOff: string };
}) {
  return (
    <div style={styles.toggleRow}>
      <span style={{ ...styles.toggleLabel, color: sf.text }}>{label}</span>
      <button
        onClick={onChange}
        style={{
          ...styles.toggleSwitch,
          backgroundColor: checked ? '#5B5BD6' : sf.switchOff,
        }}
        role="switch"
        aria-checked={checked}
        aria-label={label}
      >
        <span
          style={{
            ...styles.toggleKnob,
            transform: checked ? 'translateX(14px)' : 'translateX(0px)',
          }}
        />
      </button>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  // Positioned below the zen toolbar so it never covers the page-nav controls,
  // and themed in the same warm paper tones as zen mode.
  collapsedButton: {
    position: 'fixed',
    top: '64px',
    right: '16px',
    width: '36px',
    height: '36px',
    borderRadius: '8px',
    border: '1px solid #E0DCD4',
    backgroundColor: '#FFFDF7',
    color: '#5A5040',
    fontSize: '18px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)',
  },
  panel: {
    position: 'fixed',
    top: '64px',
    right: '16px',
    backgroundColor: '#FFFDF7',
    border: '1px solid #E0DCD4',
    borderRadius: '10px',
    padding: '12px 14px',
    minWidth: '180px',
    zIndex: 1000,
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.1)',
  },
  section: {
    marginBottom: '10px',
  },
  sectionLabel: {
    fontSize: '11px',
    color: '#8B7E6A',
    marginBottom: '6px',
    fontWeight: 600,
    letterSpacing: '0.5px',
  },
  toggleRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '3px 0',
  },
  toggleLabel: {
    fontSize: '12px',
    color: '#3B3227',
    userSelect: 'none',
  },
  toggleSwitch: {
    position: 'relative',
    width: '30px',
    height: '16px',
    borderRadius: '8px',
    border: 'none',
    cursor: 'pointer',
    padding: 0,
    transition: 'background-color 0.2s',
  },
  toggleKnob: {
    position: 'absolute',
    top: '2px',
    left: '2px',
    width: '12px',
    height: '12px',
    borderRadius: '50%',
    backgroundColor: '#fff',
    transition: 'transform 0.2s',
    display: 'block',
  },
};
