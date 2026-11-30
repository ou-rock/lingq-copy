// 高频词汇库（主题音频闪卡）：从 public/js/views/vocab.js 的 VocabBank class 移植为函数组件。
// 按知识域筛选 + 搜索 + 闪卡翻转跟读；可一键加入生词簿或到期复习队列（接入既有 SRS）。
import { useEffect, useMemo, useState } from 'react';
import { enqueueReview, fetchVocabBank, postPhrase } from '../api/api';
import { setProgress } from '../store/store';
import { useSettings } from '../store/hooks';
import { PhotoCredits, WordScene } from '../components/WordImage';
import { senseOf, useWordImages } from '../shared/word-images';
import { LoadingBox } from '../components/LoadingBox';
import { toast } from '../components/ToastHost';
import { speak, ttsVoiceFor } from '../speech/speech';
import { difficultyPreset } from '../shared/curriculum';
import type { RouteParams } from '../routes';
import type { VocabBank as VocabBankData, VocabWord } from '../types';

const LANG_LABEL: Record<string, string> = { ja: '🇯🇵 日语', de: '🇩🇪 德语' };
const GENDER_LABEL: Record<string, string> = { m: 'der', f: 'die', n: 'das' };

export function VocabBankView({ lang: initialLang = 'ja' }: RouteParams) {
  const settings = useSettings();
  const preset = difficultyPreset(settings.difficulty);
  const speed = Number(settings.speechRate) || preset.speed;

  const [lang, setLang] = useState(initialLang === 'de' ? 'de' : 'ja');
  const [data, setData] = useState<VocabBankData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [domain, setDomain] = useState('');
  const [query, setQuery] = useState('');
  const [flipped, setFlipped] = useState(false);
  const [deckIdx, setDeckIdx] = useState(0);
  const { imageFor, imageFailed } = useWordImages();

  useEffect(() => {
    let alive = true;
    fetchVocabBank()
      .then((d) => { if (alive) setData(d); })
      .catch((err) => { if (alive) setLoadError((err as Error).message); });
    return () => { alive = false; };
  }, []);

  const words = useMemo(() => data?.languages?.[lang]?.words || [], [data, lang]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return words.filter((w) => {
      if (domain && w.domain !== domain) return false;
      if (!q) return true;
      return w.text.toLowerCase().includes(q) || (w.kana || '').includes(q);
    });
  }, [words, domain, query]);

  const voice = () => ttsVoiceFor(words[0]?.speechLang || '', settings);

  // 切换语种/领域/搜索时重置闪卡队列，避免队列与筛选不一致
  const resetDeck = () => { setDeckIdx(0); setFlipped(false); };

  if (loadError) {
    return (
      <div className="page">
        <BackBar />
        <div className="empty">
          <div className="big">😕</div>
          <b>词汇库加载失败</b>
          <p>{loadError}</p>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page">
        <BackBar />
        <LoadingBox text="正在加载词汇库…" />
      </div>
    );
  }

  const total = words.length;
  const domains = data.domains || {};
  const current = filtered.length ? filtered[deckIdx % filtered.length] : null;
  const image = imageFor(senseOf(lang, current?.text));

  return (
    <div className="page">
      <BackBar />
      <h1 className="page-title" style={{ fontSize: '28px' }}>词汇库</h1>
      <p className="page-sub">{`${LANG_LABEL[lang]} · ${total} 个词条`}</p>

      {/* 语种切换 */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
        {['ja', 'de'].map((l) => (
          <button
            className={`mini-btn${lang === l ? ' picked' : ''}`}
            key={l}
            onClick={() => { setLang(l); setDomain(''); resetDeck(); }}
          >
            {LANG_LABEL[l]}
          </button>
        ))}
      </div>

      {/* 搜索 + 领域筛选 */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="搜索词条（支持振假名）"
          value={query}
          onChange={(e) => { setQuery(e.target.value); resetDeck(); }}
          style={{ flex: 1, minWidth: '220px', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '12px', padding: '11px 15px', fontSize: '15px', fontFamily: 'var(--sans)' }}
        />
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
        <button className={`mini-btn${domain ? '' : ' picked'}`} onClick={() => { setDomain(''); resetDeck(); }}>
          {`全部 ${total}`}
        </button>
        {Object.entries(domains).map(([key, label]) => {
          const count = words.filter((w) => w.domain === key).length;
          if (!count) return null;
          return (
            <button
              className={`mini-btn${domain === key ? ' picked' : ''}`}
              key={key}
              onClick={() => { resetDeck(); setDomain(key); }}
            >
              {`${label} ${count}`}
            </button>
          );
        })}
      </div>

      {/* 闪卡台 */}
      <div className="vocab-stage">
        {!filtered.length ? (
          <div className="empty">
            <div className="big">🔍</div>
            <b>没有可练习的词条</b>
          </div>
        ) : (
          <>
            <div className="eyebrow" style={{ textAlign: 'center' }}>{`${deckIdx % filtered.length + 1} / ${filtered.length}`}</div>
            <div
              className={`flashcard${flipped ? ' flipped' : ''}`}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                setFlipped(!flipped);
              }}
            >
              {flipped ? (
                // 背面：词形 + 读音（振假名/德语性别）+ 知识域标签
                <div className="fc-face">
                  <div className="word">{current!.text}</div>
                  {current!.kana && <div className="phonetic">{current!.kana}</div>}
                  {current!.gender && <div className="phonetic">{GENDER_LABEL[current!.gender]}</div>}
                  <span className="word-chip" style={{ fontSize: '12px', padding: '4px 12px' }}>
                    {data.domains?.[current!.domain] || current!.domain}
                  </span>
                </div>
              ) : (
                // 正面：只看场景图，先猜后验
                <div className="fc-face">
                  <WordScene scene={current!.scene} image={image} small concealed onFailure={imageFailed} />
                  <div className="speech-note">点卡片看答案</div>
                </div>
              )}
            </div>
            {flipped && <PhotoCredits images={[image]} />}
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                className="speaker-btn"
                title="播放发音"
                onClick={async (e) => {
                  e.stopPropagation();
                  await speak(current!.text, { lang: current!.speechLang || 'ja-JP', speed, voice: voice(), tone: settings.tone || 'neutral' });
                }}
              >
                🔊
              </button>
              <SavePhraseButton word={current!} lang={lang} />
              <button
                className="mini-btn"
                onClick={async (e) => {
                  e.stopPropagation();
                  const p = await enqueueReview({
                    id: current!.id, courseId: lang, text: current!.text, scene: current!.scene, lang: current!.speechLang,
                  });
                  if (p) { setProgress(p); toast('已加入复习队列', 'ok'); }
                }}
              >
                ◷ 加入复习
              </button>
            </div>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', marginTop: '8px' }}>
              <button
                className="mini-btn"
                onClick={() => { setDeckIdx((i) => (i - 1 + filtered.length) % filtered.length); setFlipped(false); }}
              >
                ← 上一个
              </button>
              <button
                className="mini-btn"
                onClick={() => { setDeckIdx((i) => (i + 1) % filtered.length); setFlipped(false); }}
              >
                下一个 →
              </button>
            </div>
          </>
        )}
      </div>

      {/* 词条列表 */}
      <div className="word-chips" style={{ marginTop: '18px' }}>
        {!filtered.length ? (
          <span className="speech-note">没有匹配的词条</span>
        ) : (
          filtered.map((w) => (
            <button
              className="word-chip"
              title="点击开始这个词的闪卡"
              key={w.id || w.text}
              onClick={() => { setDeckIdx(filtered.indexOf(w)); setFlipped(false); }}
            >
              <b>{w.text}</b>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function BackBar() {
  return (
    <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
      <a className="mini-btn" href="#/">← 返回首页</a>
    </div>
  );
}

function SavePhraseButton({ word, lang }: { word: VocabWord; lang: string }) {
  const [saved, setSaved] = useState(false);
  return (
    <button
      className="mini-btn"
      disabled={saved}
      onClick={async (e) => {
        e.stopPropagation();
        const p = await postPhrase('add', {
          courseId: lang, text: word.text, scene: word.scene, lang: word.speechLang,
        });
        if (p) { setProgress(p); toast('已加入生词簿', 'ok'); }
        setSaved(true);
      }}
    >
      {saved ? '✓' : '＋ 生词簿'}
    </button>
  );
}

export default VocabBankView;
