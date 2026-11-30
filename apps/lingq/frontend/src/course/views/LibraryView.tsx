// 真实语料库：从 public/js/views/library.js 移植。
// TranscriptAPI（YouTube 官方字幕）驱动的沉浸输入。
import { useState } from 'react';
import {
  fetchChannel, fetchChannelLatest, fetchLibrarySearch,
} from '../api/api';
import { toast } from '../components/ToastHost';
import type { LibraryVideo } from '../types';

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

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '12px 0 4px' }}>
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
            <a href="#/settings" style={{ color: 'var(--green)' }}>
              {status.includes('TranscriptAPI Key') ? '填写 TranscriptAPI Key' : '检查设置'}
            </a>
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
