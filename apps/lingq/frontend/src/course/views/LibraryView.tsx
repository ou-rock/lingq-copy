// 真实语料库：从 public/js/views/library.js 移植。
// TranscriptAPI（YouTube 官方字幕）驱动的沉浸输入。
import { useEffect, useState } from 'react';
import {
  CoursePackExistsError,
  deleteImportedPack,
  downloadCoursePack,
  fetchChannel, fetchChannelLatest, fetchImportedPacks, fetchLibrarySearch, importCoursePackFile,
  type ImportedCoursePack,
} from '../api/api';
import { toast } from '../components/ToastHost';
import type { LibraryVideo } from '../types';
import { READER_SETTINGS_HREF, isTranscriptNetworkError } from '../components/KeySettingsLink';

const LANG_OPTIONS = [
  { value: 'ja', label: '🇯🇵 日语' },
  { value: 'de', label: '🇩🇪 德语' },
];

const PRESET_WORDS: Record<string, string[]> = {
  ja: ['やさしい日本語', '日本語 JLPT N5', '日本語ニュース', '子供向け日本語'],
  de: ['Easy German', 'Deutsch lernen A1', 'Nachrichten langsam', 'Slow German'],
};

function CaptionBadge({ video }: { video: LibraryVideo }) {
  if (video.hasTargetCaptions === true) {
    return video.targetCaptionsAsrOnly
      ? <span style={{ color: 'var(--gold)', fontSize: '12px' }}>⚠️ 仅自动字幕</span>
      : <span style={{ color: 'var(--green)', fontSize: '12px', fontWeight: 700 }}>✅ 人工字幕</span>;
  }
  if (video.hasTargetCaptions === false) {
    return (
      <span style={{ color: 'var(--muted)', fontSize: '12px' }}>
        {video.captionLangs?.length ? `字幕：${video.captionLangs.slice(0, 3).join('/')}` : '无字幕'}
      </span>
    );
  }
  return null;
}

function VideoCard({ video, meta }: { video: LibraryVideo; meta: (string | undefined)[] }) {
  return (
    <a className="story-card" href={`#/library/video/${video.videoId}`}>
      {video.thumbnail ? (
        <img
          src={video.thumbnail}
          alt=""
          loading="lazy"
          style={{ width: '100%', borderRadius: '12px', aspectRatio: '16/9', objectFit: 'cover', background: 'var(--bg-3)' }}
        />
      ) : (
        <div className="cover">🎬</div>
      )}
      <h3 style={{ fontSize: '17px', marginTop: '12px' }}>{video.title || video.videoId}</h3>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '2px' }}>
        <CaptionBadge video={video} />
        <small style={{ color: 'var(--muted)' }}>{meta.filter(Boolean).join(' · ')}</small>
      </div>
    </a>
  );
}

export function LibraryView() {
  const [q, setQ] = useState('');
  const [courseId, setCourseId] = useState('ja');
  const [captionsOnly, setCaptionsOnly] = useState(true);
  const [status, setStatus] = useState('');
  const [results, setResults] = useState<LibraryVideo[]>([]);
  const [searching, setSearching] = useState(false);

  const [channelHandle, setChannelHandle] = useState('');
  const [channelStatus, setChannelStatus] = useState('');
  const [channelResults, setChannelResults] = useState<LibraryVideo[]>([]);
  const [tracking, setTracking] = useState(false);
  const [showSearchGuide, setShowSearchGuide] = useState(false);

  const [packs, setPacks] = useState<ImportedCoursePack[]>([]);
  const [packStatus, setPackStatus] = useState('');
  const [importing, setImporting] = useState(false);

  const reloadPacks = async () => {
    try {
      setPacks(await fetchImportedPacks());
    } catch {
      setPacks([]);
    }
  };

  useEffect(() => {
    void reloadPacks();
  }, []);

  const onPickPack = async (file?: File | null, overwrite = false) => {
    if (!file) return;
    setImporting(true);
    setPackStatus(overwrite ? `正在覆盖导入 ${file.name}…` : `正在导入 ${file.name}…`);
    try {
      const result = await importCoursePackFile(file, { overwrite });
      setPackStatus(`已导入《${result.title}》，共 ${result.sentenceCount} 句。无需 YouTube 或 API Key。`);
      toast(`已导入《${result.title}》`, 'ok');
      await reloadPacks();
    } catch (err) {
      if (!overwrite && err instanceof CoursePackExistsError) {
        const title = err.title || file.name;
        const ok = window.confirm(`《${title}》已经导入过。覆盖后会替换本地课程包，确定吗？`);
        if (ok) {
          await onPickPack(file, true);
          return;
        }
        setPackStatus('已取消覆盖导入。');
      } else {
        setPackStatus(`导入失败：${(err as Error).message}`);
        toast('课程包导入失败', 'warn');
      }
    } finally {
      setImporting(false);
    }
  };

  const onExportPack = async (item: ImportedCoursePack) => {
    try {
      const name = await downloadCoursePack(item.videoId, item.lang);
      toast(`已导出 ${name}`, 'ok');
    } catch (err) {
      toast(`导出失败：${(err as Error).message}`, 'warn');
    }
  };

  const onDeletePack = async (item: ImportedCoursePack) => {
    if (!window.confirm(`删除已导入的《${item.title}》？本地课程包会被移除，学习可以从其它来源重新导入。`)) return;
    try {
      await deleteImportedPack(item.videoId, item.lang);
      toast(`已删除《${item.title}》`, 'ok');
      await reloadPacks();
    } catch (err) {
      toast(`删除失败：${(err as Error).message}`, 'warn');
    }
  };

  // queryOverride：推荐词芯片「先填词再搜索」用（setState 异步，不能依赖闭包里的旧 q）
  const doSearch = async (queryOverride?: string) => {
    const query = (queryOverride ?? q).trim();
    if (!query) { toast('请输入搜索关键词', 'warn'); return; }
    setSearching(true);
    setStatus('正在搜索 YouTube 并检查字幕语种…');
    setResults([]);
    try {
      const data = await fetchLibrarySearch(query, courseId, { captionsOnly });
      try { sessionStorage.setItem('immerso-lib-course', courseId); } catch { /* 隐私模式 */ }
      if (!data.videos?.length) {
        setStatus(data.filtered && (data.total ?? 0) > 0
          ? `找到 ${data.total} 个视频，但都没有${courseId === 'de' ? '德语' : '日语'}字幕。可以取消勾选「只看有字幕」查看全部，或换个关键词（窄词容易搜到不相干的新闻）。`
          : '没有找到相关视频，换个关键词试试。');
        return;
      }
      setStatus(data.filtered && (data.total ?? 0) > 0
        ? `找到 ${data.total} 个视频，其中 ${data.withTarget} 个有${courseId === 'de' ? '德语' : '日语'}字幕（已过滤）${data.cached ? ' · 缓存' : ''}：`
        : `找到 ${data.videos.length} 个视频（${data.withTarget ?? 0} 个有目标语字幕，已排前面）${data.cached ? ' · 缓存' : ''}，点击卡片查看字幕：`);
      setResults(data.videos);
      setShowSearchGuide(false);
    } catch (err) {
      setStatus(`搜索失败：${(err as Error).message}`);
      // 无论失败原因（未填 Key / 网络不通 / 上游错误），都给出去设置页的引导（BUG-08）
      setResults([]);
      setShowSearchGuide(true);
    } finally {
      setSearching(false);
    }
  };

  const trackChannel = async () => {
    const handle = channelHandle.trim();
    if (!handle) { toast('请输入频道句柄或 ID', 'warn'); return; }
    setTracking(true);
    setChannelStatus('正在解析频道…');
    setChannelResults([]);
    try {
      const ch = await fetchChannel(handle);
      setChannelStatus(`已解析频道 ${ch.channelId}，正在拉取最新视频…`);
      const latest = await fetchChannelLatest(ch.channelId, { limit: 12 });
      if (!latest.videos?.length) {
        setChannelStatus('该频道暂无可列出的视频。');
        return;
      }
      setChannelStatus(`${ch.channel?.title || ch.channel?.name || handle} 最新 ${latest.videos.length} 个视频${latest.cached ? ' · 缓存' : ''}：`);
      setChannelResults(latest.videos);
    } catch (err) {
      setChannelStatus(`频道追踪失败：${(err as Error).message}`);
    } finally {
      setTracking(false);
    }
  };

  const presets = PRESET_WORDS[courseId] || PRESET_WORDS.ja;

  return (
    <div className="page">
      <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center' }}>
        <a className="mini-btn" href="#/">← 返回首页</a>
      </div>
      <h1 className="page-title">视频语料</h1>

      <div className="section-head" style={{ marginTop: '8px' }}><h2>导入课程包</h2></div>
      <div className="speech-note">
        下载的 <code>.langrock-pack.json</code> 是自包含课程（字幕 + 学习计划）。导入后可直接学习，不必填写 TranscriptAPI Key，也不会再去 YouTube 拉字幕。
      </div>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginTop: '10px' }}>
        <label className="btn btn-primary" style={{ cursor: importing ? 'default' : 'pointer', opacity: importing ? 0.7 : 1 }}>
          {importing ? '正在导入…' : '选择课程包'}
          <input
            type="file"
            accept=".json,application/json,.langrock-pack.json"
            disabled={importing}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void onPickPack(file);
            }}
            style={{ display: 'none' }}
          />
        </label>
      </div>
      {packStatus && <div className="speech-note" style={{ marginTop: '8px' }}>{packStatus}</div>}
      {packs.length > 0 && (
        <div className="story-grid" style={{ marginTop: '14px' }}>
          {packs.map((item) => (
            <div className="story-card" key={`${item.lang}-${item.videoId}`}>
              <a href={item.learnPath} style={{ color: 'inherit', textDecoration: 'none' }}>
                {item.thumbnail ? (
                  <img
                    src={item.thumbnail}
                    alt=""
                    loading="lazy"
                    style={{ width: '100%', borderRadius: '12px', aspectRatio: '16/9', objectFit: 'cover', background: 'var(--bg-3)' }}
                  />
                ) : (
                  <div className="cover">📦</div>
                )}
                <h3 style={{ fontSize: '17px', marginTop: '12px' }}>{item.title}</h3>
                <small style={{ color: 'var(--muted)' }}>
                  {[item.author, item.lang === 'de' ? '德语' : item.lang === 'ja' ? '日语' : item.lang, `${item.sentenceCount} 句`].filter(Boolean).join(' · ')}
                </small>
              </a>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                <button type="button" className="mini-btn" onClick={() => { void onExportPack(item); }}>导出课程包</button>
                <button type="button" className="mini-btn" onClick={() => { void onDeletePack(item); }}>删除</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '28px 0 4px' }}>
        <span className="speech-note" style={{ alignSelf: 'center' }}>试试：</span>
        {presets.map((w) => (
          <button
            className="tile"
            style={{ fontSize: '13px', padding: '6px 12px' }}
            key={w}
            onClick={() => { setQ(w); doSearch(w); }}
          >
            {w}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          type="text"
          placeholder="搜索关键词，如：やさしい日本語 / easy german / 日本語ニュース"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') doSearch(); }}
          style={{ flex: 1, minWidth: '240px', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '12px', padding: '12px 16px', fontSize: '15px', fontFamily: 'var(--sans)' }}
        />
        <select
          value={courseId}
          onChange={(e) => { setCourseId(e.target.value); setResults([]); setStatus(''); }}
          style={{ background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '12px', padding: '12px 14px', fontFamily: 'var(--sans)' }}
        >
          {LANG_OPTIONS.map((o) => <option value={o.value} key={o.value}>{o.label}</option>)}
        </select>
        <button className="btn btn-primary" disabled={searching} onClick={() => doSearch()}>搜索</button>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', color: 'var(--ink-soft)', fontSize: '13.5px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
          <input
            type="checkbox"
            checked={captionsOnly}
            onChange={(e) => setCaptionsOnly(e.target.checked)}
            style={{ width: '18px', height: '18px', accentColor: '#4ade80', cursor: 'pointer' }}
          />
          只看有目标语字幕的视频
        </label>
      </div>


      <div className="speech-note" style={{ marginTop: '12px' }}>
        {status}
        {showSearchGuide && (
          <>
            <br />
            {isTranscriptNetworkError(status) ? (
              <span>这是网络问题，钥匙已经保存，不必再填一遍。请确认可以访问 transcriptapi.com 后重试。</span>
            ) : status.includes('TranscriptAPI Key') ? (
              <a href={READER_SETTINGS_HREF} style={{ color: 'var(--green)' }}>去阅读器设置配置 TranscriptAPI Key</a>
            ) : (
              <a href="#/settings" style={{ color: 'var(--green)' }}>检查设置</a>
            )}
          </>
        )}
      </div>

      {results.length > 0 && (
        <div className="story-grid" style={{ marginTop: '18px' }}>
          {results.map((v) => (
            <VideoCard
              video={v}
              key={v.videoId}
              meta={[v.author, v.duration, v.views ? `${v.views} 次观看` : '']}
            />
          ))}
        </div>
      )}

      <div className="section-head" style={{ marginTop: '34px' }}><h2>追踪频道</h2></div>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="频道句柄或 ID，如 @EasyGerman"
          value={channelHandle}
          onChange={(e) => setChannelHandle(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') trackChannel(); }}
          style={{ flex: 1, minWidth: '240px', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '12px', padding: '12px 16px', fontSize: '15px', fontFamily: 'var(--sans)' }}
        />
        <button className="btn btn-ghost" disabled={tracking} onClick={trackChannel}>追踪频道</button>
      </div>
      <div className="speech-note" style={{ marginTop: '8px' }}>
        {channelStatus}
        {channelStatus.includes('频道追踪失败') && (
          <>
            <br />
            <a href="#/settings" style={{ color: 'var(--green)' }}>检查设置</a>
          </>
        )}
      </div>
      {channelResults.length > 0 && (
        <div className="story-grid" style={{ marginTop: '18px' }}>
          {channelResults.map((v) => (
            <VideoCard
              video={v}
              key={v.videoId}
              meta={[v.author, v.duration, v.publishedAt]}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default LibraryView;
