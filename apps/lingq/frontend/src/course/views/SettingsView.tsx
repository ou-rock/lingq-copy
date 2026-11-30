// 设置：从 public/js/views/settings.js 移植。
// 语音引擎状态、发音音色、语速、每日目标、音频离线包、多设备同步。
import { useEffect, useState } from 'react';
import { postLibraryTest } from '../api/api';
import { getState, setProgress, stats, updateSettings } from '../store/store';
import { useSettings, useStats } from '../store/hooks';
import {
  difficultyOptions, kanaModeOptions, toneOptions,
} from '../shared/curriculum';
import {
  fetchSpeechStatus, listVoices, recognitionAvailable, refreshVoices, speak,
} from '../speech/speech';
import { downloadCourseAudio, swReady } from '../speech/audio-pack';
import { toast } from '../components/ToastHost';
import type { SpeechStatus } from '../speech/speech';

interface SpeechConfig {
  configured: boolean;
  fromEnv?: boolean;
  masked?: string;
  models?: { tts?: string; voice?: string; asr?: string };
  transcript?: { configured: boolean; fromEnv?: boolean; masked?: string };
}

export function SettingsView() {
  const settings = useSettings();
  const s = useStats();
  const [status, setStatus] = useState<SpeechStatus | null>(null);

  useEffect(() => {
    let alive = true;
    fetchSpeechStatus().then((st) => { if (alive) setStatus(st); });
    return () => { alive = false; };
  }, []);

  return (
    <div className="page">
      <div style={{ marginBottom: '18px' }}>
        <a className="mini-btn" href="#/">← 返回首页</a>
      </div>
      <h1 className="page-title">学习设置</h1>

      <StepfunCard status={status} />
      <TranscriptCard />
      <VoiceCard settings={settings} />
      <DifficultyCard settings={settings} />
      <KanaCard settings={settings} />
      <AudioPackCard status={status} />
      <SyncCard />
      <DataCard />
      <GoalCard stats={s} />
    </div>
  );
}

/* ---- StepFun 引擎 + API Key ---- */
function StepfunCard({ status }: { status: SpeechStatus | null }) {
  const [keyStatus, setKeyStatus] = useState('读取中…');
  const [keyInput, setKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState('');
  const [testing, setTesting] = useState(false);

  const stepfun = status?.stepfun;

  const refreshKeyStatus = async () => {
    try {
      const r = await fetch('/api/speech/config');
      const { config } = await r.json() as { config: SpeechConfig };
      setKeyStatus(config.configured
        ? `✅ 已配置${config.fromEnv ? '（来自环境变量）' : ''} ${config.masked}`
        : '⚠️ 未配置 API Key');
    } catch {
      setKeyStatus('⚠️ 无法读取服务端配置');
    }
  };

  useEffect(() => { refreshKeyStatus(); }, []);

  const saveKey = async () => {
    const key = keyInput.trim();
    if (!key) { toast('请先粘贴 API Key', 'warn'); return; }
    setSaving(true);
    try {
      const r = await fetch('/api/speech/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: key }),
      });
      const { config } = await r.json() as { config: SpeechConfig };
      setKeyStatus(`✅ 已保存 ${config.masked}`);
      setKeyInput('');
      toast('API Key 已保存到服务器', 'ok');
      await refreshKeyStatus();
    } catch {
      toast('保存失败，请检查服务器', 'warn');
    }
    setSaving(false);
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult('正在用「こんにちは」测试 StepFun TTS…');
    try {
      const r = await fetch('/api/speech/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lang: 'ja-JP' }),
      });
      const data = await r.json();
      setTestResult(data.ok ? `✅ ${data.message}（引擎：${data.engine}）` : `❌ ${data.message}`);
      if (data.ok) toast('StepFun 连接成功', 'ok');
    } catch {
      setTestResult('❌ 请求失败，请检查服务器');
    }
    setTesting(false);
  };

  return (
    <div className="settings-card">
      <h3>🎙 阶跃星辰 StepFun API</h3>
      <div className="setting-row">
        <label>
          发音合成（TTS）
          <small>支持中文、英语和日语。德语使用浏览器语音。</small>
        </label>
        <span>{stepfun?.keyPresent ? '✅ 已连接 StepFun' : '⚠️ 未配置 API Key'}</span>
      </div>
      <div className="setting-row">
        <label>
          语音识别（跟读评分）
          <small>中文、英语可自动评分。日语、德语使用浏览器评分或录音自评。</small>
        </label>
        <span>{recognitionAvailable() ? '✅ 浏览器语音识别可用' : '⚠️ 浏览器不支持语音识别（将使用录音自评）'}</span>
      </div>
      <div className="setting-row" style={{ flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--muted)', fontSize: '13px' }}>{keyStatus}</span>
      </div>
      <div className="setting-row" style={{ flexWrap: 'wrap' }}>
        <input
          type="password"
          placeholder="sk-…（粘贴你的阶跃星辰 API Key）"
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          style={{ flex: 1, minWidth: '260px', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '10px', padding: '10px 13px', fontFamily: 'var(--mono)' }}
        />
        <button className="btn btn-primary" disabled={saving} onClick={saveKey}>{saving ? '保存中…' : '保存 Key'}</button>
        <button className="btn btn-ghost" disabled={testing} onClick={testConnection}>测试连接</button>
      </div>
      <div className="speech-note" style={{ marginTop: '10px' }}>{testResult}</div>
      <div className="speech-note" style={{ marginTop: '6px' }}>
        Key 仅保存在服务器 var/course/stepfun.json（权限 600），界面只显示掩码；也可用环境变量 STEPFUN_API_KEY 提供（优先级更高）。
      </div>
      <ModelOverrides models={stepfun?.models || {}} />
    </div>
  );
}

function ModelOverrides({ models }: { models: Record<string, string> }) {
  const rows = [
    { label: 'TTS 模型', key: 'ttsModel', value: models.tts || 'stepaudio-3-tts' },
    { label: 'TTS 音色 ID', key: 'ttsVoice', value: models.voice || 'linjiajiejie' },
    { label: 'ASR 模型', key: 'asrModel', value: models.asr || 'stepaudio-2.5-asr' },
  ];
  return (
    <details style={{ marginTop: '10px' }}>
      <summary style={{ cursor: 'pointer', color: 'var(--muted)', fontSize: '13px', padding: '6px 0' }}>高级：模型与音色覆写</summary>
      {rows.map((row) => <ModelInputRow key={row.key} label={row.label} configKey={row.key} initial={row.value} />)}
    </details>
  );
}

function ModelInputRow({ label, configKey, initial }: { label: string; configKey: string; initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="setting-row">
      <label>{label}</label>
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        style={{ minWidth: '200px', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '10px', padding: '9px 13px', fontFamily: 'var(--mono)' }}
      />
      <button
        className="mini-btn"
        onClick={async () => {
          const v = value.trim();
          if (!v) { toast('不能为空', 'warn'); return; }
          await fetch('/api/speech/config', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ [configKey]: v }),
          });
          toast(`${label} 已更新为 ${v}`, 'ok');
        }}
      >
        保存
      </button>
    </div>
  );
}

/* ---- TranscriptAPI ---- */
function TranscriptCard() {
  const [libStatus, setLibStatus] = useState('读取中…');
  const [libInput, setLibInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [libResult, setLibResult] = useState('');

  const refreshLibStatus = async () => {
    try {
      const r = await fetch('/api/speech/config');
      const { config } = await r.json() as { config: SpeechConfig };
      setLibStatus(config.transcript?.configured
        ? `✅ 已配置${config.transcript.fromEnv ? '（来自环境变量）' : ''} ${config.transcript.masked}`
        : '⚠️ 未配置（真实语料库不可用）');
    } catch {
      setLibStatus('⚠️ 无法读取服务端配置');
    }
  };

  useEffect(() => { refreshLibStatus(); }, []);

  return (
    <div className="settings-card">
      <h3>📺 真实语料库 · TranscriptAPI</h3>
      <div className="setting-row" style={{ flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--muted)', fontSize: '13px' }}>{libStatus}</span>
      </div>
      <div className="setting-row" style={{ flexWrap: 'wrap' }}>
        <input
          type="password"
          placeholder="粘贴 transcriptapi.com 的 API Key"
          value={libInput}
          onChange={(e) => setLibInput(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          style={{ flex: 1, minWidth: '260px', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '10px', padding: '10px 13px', fontFamily: 'var(--mono)' }}
        />
        <button
          className="btn btn-primary"
          disabled={saving}
          onClick={async () => {
            const key = libInput.trim();
            if (!key) { toast('请先粘贴 TranscriptAPI Key', 'warn'); return; }
            setSaving(true);
            try {
              await fetch('/api/speech/config', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ transcriptApiKey: key }),
              });
              setLibInput('');
              toast('TranscriptAPI Key 已保存', 'ok');
              await refreshLibStatus();
            } catch {
              toast('保存失败，请检查服务器', 'warn');
            }
            setSaving(false);
          }}
        >
          {saving ? '保存中…' : '保存 Key'}
        </button>
        <button
          className="btn btn-ghost"
          onClick={async () => {
            setLibResult('正在用「こんにちは」测试搜索…');
            try {
              const data = await postLibraryTest();
              setLibResult(data.ok ? `✅ ${data.message}` : `❌ ${data.message}`);
              if (data.ok) toast('TranscriptAPI 连接成功', 'ok');
            } catch {
              setLibResult('❌ 请求失败，请检查服务器');
            }
          }}
        >
          测试连接
        </button>
      </div>
      <div className="speech-note" style={{ marginTop: '10px' }}>{libResult}</div>
      <div className="speech-note" style={{ marginTop: '6px' }}>
        用于「真实语料库」：搜索 YouTube 母语者视频并获取官方字幕。Key 保存在服务器 var/course/stepfun.json，界面只显示掩码；也可用环境变量 TRANSCRIPT_API_KEY。字幕结果带磁盘缓存，重复观看不重复计费。
      </div>
    </div>
  );
}

/* ---- 发音 ---- */
function VoiceCard({ settings }: { settings: ReturnType<typeof useSettings> }) {
  refreshVoices();
  const voices = listVoices();
  const tones = toneOptions();

  return (
    <div className="settings-card">
      <h3>🔊 发音</h3>
      <div className="setting-row">
        <label>系统发音音色</label>
        <select value={settings.voiceURI || ''} onChange={(e) => updateSettings({ voiceURI: e.target.value || null })}>
          <option value="">自动选择（按课程语言）</option>
          {voices.filter((v) => v.lang).map((v) => (
            <option value={v.voiceURI} key={v.voiceURI}>{`${v.name} (${v.lang})`}</option>
          ))}
        </select>
      </div>
      <div className="setting-row">
        <label>语速</label>
        <input
          type="number"
          min="0.5"
          max="2"
          step="0.1"
          defaultValue={String(settings.speechRate || 1)}
          key={settings.speechRate}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (v >= 0.5 && v <= 2) updateSettings({ speechRate: v });
            else toast('语速需在 0.5 - 2 之间', 'warn');
          }}
        />
      </div>
      {/* 语调变体（F-03）：StepFun instruction 承载，浏览器语音合成无此参数 */}
      <div className="setting-row" style={{ flexWrap: 'wrap' }}>
        <label>
          语调
          <small>仅对 StepFun 发音生效。</small>
        </label>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {tones.map((t) => (
            <button
              className={`mini-btn${(settings.tone || 'neutral') === t.key ? ' picked' : ''}`}
              style={{ padding: '8px 14px', fontSize: '13px' }}
              title={t.desc}
              key={t.key}
              onClick={async () => {
                await updateSettings({ tone: t.key });
                toast(`语调已切换为「${t.label}」：${t.desc}`, 'ok');
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="speech-note" style={{ margin: '6px 0 10px', textAlign: 'left' }}>
        音色复刻：在阶跃星辰平台用约 3 秒参考音频复刻出音色后，把音色 ID 填到这里即可全程使用；课程、复习、故事、视频跟读都会按语种自动选用。
      </div>
      {[
        { key: 'ja', label: '🇯🇵 日语音色 ID', sample: 'こんにちは、日本語の勉強を始めましょう。' },
        { key: 'de', label: '🇩🇪 德语音色 ID', sample: 'Hallo, ich lerne Deutsch.' },
      ].map((row) => (
        <VoiceIdRow key={row.key} langKey={row.key} label={row.label} sample={row.sample} current={settings.ttsVoices?.[row.key] || ''} />
      ))}
    </div>
  );
}

function VoiceIdRow({ langKey, label, sample, current }: { langKey: string; label: string; sample: string; current: string }) {
  const [value, setValue] = useState(current);
  const [note, setNote] = useState('');
  const settings = useSettings();
  return (
    <div className="setting-row" style={{ flexWrap: 'wrap' }}>
      <label>
        {label}
        <small>可填写自定义的 StepFun 音色 ID。</small>
      </label>
      <input
        type="text"
        value={value}
        placeholder="留空 = 使用默认音色"
        onChange={(e) => setValue(e.target.value)}
        style={{ flex: 1, minWidth: '220px', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '10px', padding: '9px 13px', fontFamily: 'var(--mono)' }}
      />
      <button
        className="mini-btn"
        onClick={async () => {
          await updateSettings({ ttsVoices: { ...(getState().settings.ttsVoices || {}), [langKey]: value.trim() } });
          toast(`${label} 已保存`, 'ok');
        }}
      >
        保存
      </button>
      <button
        className="mini-btn"
        onClick={async () => {
          setNote('正在合成…');
          try {
            const r = await speak(sample, {
              tone: settings.tone,
              lang: langKey === 'de' ? 'de-DE' : 'ja-JP',
              speed: 1,
              voice: value.trim() || null,
            });
            // 如实呈现三种结局：StepFun 成功 / 降级浏览器成功 / 两条链路都不可用
            if (r.ok && r.engine === 'stepfun') setNote('✓ StepFun 合成成功');
            else if (r.ok) setNote('⚠️ StepFun 不可用，已用浏览器语音播放');
            else setNote('✗ 当前环境无法播放发音（检查 StepFun Key 与浏览器语音是否可用）');
          } catch (err) {
            setNote(`试听失败：${(err as Error).message}`);
          }
        }}
      >
        试听
      </button>
      <div className="speech-note" style={{ marginTop: '6px', textAlign: 'left' }}>{note}</div>
    </div>
  );
}

/* ---- 难度梯度 / 书写显示 ---- */
function DifficultyCard({ settings }: { settings: ReturnType<typeof useSettings> }) {
  return (
    <div className="settings-card">
      <h3>练习难度</h3>
      <p style={{ color: 'var(--muted)', fontSize: '13px', marginBottom: '12px' }}>
        同一份课程内容，按难度切换音频语速与辅助标识（振假名 / 德语名词性别色标）。
      </p>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        {difficultyOptions().map((d) => (
          <button
            className={`mini-btn${(settings.difficulty || 'easy') === d.key ? ' picked' : ''}`}
            style={{ padding: '10px 16px', fontSize: '14px' }}
            title={d.desc}
            key={d.key}
            onClick={async () => {
              await updateSettings({ difficulty: d.key });
              toast(`已切换到「${d.label}」难度：${d.desc}`, 'ok');
            }}
          >
            {`${d.label} · ${d.speed}×`}
          </button>
        ))}
      </div>
    </div>
  );
}

function KanaCard({ settings }: { settings: ReturnType<typeof useSettings> }) {
  return (
    <div className="settings-card">
      <h3>🈁 书写显示</h3>
      <p style={{ color: 'var(--muted)', fontSize: '13px', marginBottom: '12px' }}>
        日语课文显示方式：标准（按难度出振假名）/ 振假名（常显）/ 纯假名（全文假名、零汉字）。只改显示，跟读与听写的输入评判不受影响。
      </p>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        {kanaModeOptions().map((m) => (
          <button
            className={`mini-btn${(settings.kanaMode || 'standard') === m.key ? ' picked' : ''}`}
            style={{ padding: '10px 16px', fontSize: '14px' }}
            title={m.desc}
            key={m.key}
            onClick={async () => {
              await updateSettings({ kanaMode: m.key });
              toast(`书写显示已切换为「${m.label}」：${m.desc}`, 'ok');
            }}
          >
            {m.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---- 音频离线包 ---- */
function AudioPackCard({ status }: { status: SpeechStatus | null }) {
  const courses = getState().courses || [];
  const [audioStatus, setAudioStatus] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const ttsSupport = status?.stepfun?.tts || {};
  const packCourses = courses.filter((c) => ttsSupport[c.id] !== false);
  const noPackCourses = courses.filter((c) => ttsSupport[c.id] === false);
  if (location.pathname.startsWith('/course')) {
    return <div className="settings-card"><h3>离线发音</h3><p>离线时使用设备语音。账户的云端发音需联网播放。</p></div>;
  }

  return (
    <div className="settings-card">
      <h3>📥 音频离线包</h3>
      <p style={{ color: 'var(--muted)', fontSize: '13px', marginBottom: '12px' }}>
        把整门课程的发音预合成并写入离线缓存：飞行模式或地铁里也能复习、跟读。需要 StepFun Key。
      </p>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        {packCourses.map((course) => (
          <button
            className="btn btn-ghost"
            key={course.id}
            disabled={busyId === course.id}
            onClick={async () => {
              setBusyId(course.id);
              try {
                if (!(await swReady())) {
                  setAudioStatus('首次使用请先刷新一次页面（激活离线缓存），再点击下载。');
                  setBusyId(null);
                  return;
                }
                setAudioStatus('开始合成并缓存发音…');
                const result = await downloadCourseAudio(course.id, {
                  onProgress: ({ done, total }) => {
                    setAudioStatus(`正在缓存 ${done} / ${total}…`);
                  },
                });
                setAudioStatus(`完成：${result.ok} 条已缓存，${result.failed} 条失败（网络中断时重试可续传）。`);
                if (result.ok) toast(`${course.name}发音包已可离线播放`, 'ok');
              } catch (err) {
                setAudioStatus(`下载失败：${(err as Error).message}`);
              } finally {
                setBusyId(null);
              }
            }}
          >
            {busyId === course.id ? '下载中…' : `${course.flag} 下载${course.name}发音包`}
          </button>
        ))}
      </div>
      {noPackCourses.length > 0 && (
        <div className="speech-note" style={{ marginBottom: '8px', textAlign: 'left' }}>
          {`${noPackCourses.map((c) => `${c.flag} ${c.name}`).join('、')}：StepFun TTS 暂不支持，发音走浏览器语音（无需下载，联网即可播放）。`}
        </div>
      )}
      <div className="speech-note" style={{ margin: '10px 0' }}>{audioStatus}</div>
    </div>
  );
}

/* ---- 多设备同步 ---- */
function SyncCard() {
  const [syncStatus, setSyncStatus] = useState('');
  const [preview, setPreview] = useState<{ lessons: number; review: number; phrases: number; xp: number; file: File } | null>(null);

  const applyImport = async (strategy: 'merge' | 'replace') => {
    if (!preview) return;
    setSyncStatus('正在导入…');
    try {
      const text = await preview.file.text();
      const res = await fetch('/api/progress/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...JSON.parse(text), strategy }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSyncStatus(`导入失败：${body.error || res.status}${body.details ? `（${body.details.join('；')}）` : ''}`);
        return;
      }
      if (body.progress) {
        setProgress(body.progress);
      }
      const imp = body.imported || {};
      setSyncStatus(`✓ 已按「${strategy === 'replace' ? '整体替换' : '合并'}」导入：${imp.lessons || 0} 条课程记录 · ${imp.reviewItems || 0} 个复习词条 · ${imp.phrases || 0} 条生词簿。`);
      toast('进度已同步', 'ok');
      setPreview(null);
    } catch (err) {
      setSyncStatus(`导入失败：${(err as Error).message}`);
    }
  };

  return (
    <div className="settings-card">
      <h3>🔄 多设备同步</h3>
      <div className="speech-note" style={{ margin: '10px 0', minHeight: '20px' }}>
        {syncStatus}
        {preview && (
          <>
            <div>{`将导入：${preview.lessons} 条课程记录 · ${preview.review} 个复习词条 · ${preview.phrases} 条生词簿 · ${preview.xp} XP`}</div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={() => applyImport('merge')}>合并导入（保留双方进度）</button>
              <button className="btn btn-ghost" onClick={() => applyImport('replace')}>整体替换</button>
              <button className="btn btn-ghost" onClick={() => { setSyncStatus('已取消导入。'); setPreview(null); }}>取消</button>
            </div>
          </>
        )}
      </div>
      <p style={{ color: 'var(--muted)', fontSize: '13px', marginBottom: '12px' }}>
        导出进度后，可在另一台设备导入。合并会保留两边的记录，整体替换会覆盖本机进度。本机音色会保留。
      </p>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <a className="btn btn-primary" href="/api/progress/export" download="langrock-progress.json">⬇ 导出进度</a>
        <label className="btn btn-ghost" style={{ cursor: 'pointer' }}>
          ⬆ 导入进度…
          <input
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setSyncStatus(`正在读取 ${file.name}…`);
              try {
                const data = JSON.parse(await file.text());
                const snapshot = data?.progress || data;
                const s = snapshot || {};
                const lessons = Object.keys(s.lessons || {}).length;
                const review = Object.keys(s.review || {}).length;
                if (!lessons && !review && !(s.phrases || []).length) {
                  setSyncStatus('这个文件里没有可识别的进度。');
                  return;
                }
                setPreview({ lessons, review, phrases: (s.phrases || []).length, xp: s.stats?.xp || 0, file });
                setSyncStatus('');
              } catch (err) {
                setSyncStatus(`读取失败：${(err as Error).message}`);
              }
              e.target.value = '';
            }}
          />
        </label>
      </div>
    </div>
  );
}

/* ---- 数据交换层 / 学习目标 ---- */
function DataCard() {
  return (
    <div className="settings-card">
      <h3>课程数据导出</h3>
      <p style={{ color: 'var(--muted)', fontSize: '13px', marginBottom: '12px' }}>
        将课程词句、读音和词性导出为 JSONL 文件。
      </p>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <a className="btn btn-ghost" href="/api/export.jsonl" download="langrock-text-items.jsonl">⬇ 导出 text_items.jsonl</a>
        <a className="btn btn-ghost" href="/data/courses.json" download="courses.json">⬇ 导出 courses.json</a>
      </div>
    </div>
  );
}

function GoalCard({ stats: s }: { stats: ReturnType<typeof stats> }) {
  const [goal, setGoal] = useState(String(s.dailyGoal || 1));
  return (
    <div className="settings-card">
      <h3>🎯 学习目标</h3>
      <div className="setting-row">
        <label>每日课程数</label>
        <input
          type="number"
          min="1"
          max="20"
          step="1"
          value={goal}
          onChange={(e) => {
            setGoal(e.target.value);
            const v = Math.round(Number(e.target.value));
            if (v >= 1 && v <= 20) { updateSettings({ dailyGoal: v }); toast('每日目标已更新', 'ok'); }
          }}
        />
      </div>
      <div className="setting-row">
        <label>当前连续学习</label>
        <span>{`${s.streak || 0} 天 🔥`}</span>
      </div>
      <div className="setting-row">
        <label>累计经验值</label>
        <span>{`${s.xp || 0} XP`}</span>
      </div>
    </div>
  );
}

export default SettingsView;
