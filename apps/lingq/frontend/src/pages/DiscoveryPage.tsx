import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';

export type TargetLanguage = 'japanese' | 'cantonese' | 'german' | 'italian' | 'korean';


import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, radius, typography } from '../styles/tokens';
import { getLessonPage, importFromUrl, type LessonSummary } from '../api/client';
import './lingq-search.css';

function previewHost(url?: string): string {
  if (!url) return 'langRock';
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host.includes('tiktok')) return 'TikTok';
    if (host.includes('youtube') || host.includes('youtu.be')) return 'YouTube';
    return host;
  } catch { return '视频页面'; }
}

export interface PreviewTarget {
  title: string;
  url?: string;
  summary?: string;
  inboxId?: string;
  lessonId?: string;
}

interface Source {
  id: string;
  name: string;
  type: 'keyword' | 'rss' | 'site';
  config: Record<string, any>;
  language: TargetLanguage;
  enabled: boolean;
}

interface InboxItem {
  id: string;
  url: string;
  title: string;
  summary: string;
  difficultyLevel: string;
  language: TargetLanguage;
  status: 'unread' | 'imported' | 'archived';
  lessonId?: string;
  imageUrl?: string;
  audioUrl?: string;
  createdAt: string;
}



export default function DiscoveryPage() {

  const navigate = useNavigate();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;

  const language: TargetLanguage = 'german';

  const [inboxTab, setInboxTab] = useState<'unread' | 'imported' | 'archived'>('unread');
  const [sources, setSources] = useState<Source[]>([]);
  const [inboxItems, setInboxItems] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // New source form state
  const [sourceName, setSourceName] = useState('');
  const [sourceType, setSourceType] = useState<'keyword' | 'rss' | 'site'>('site');
  const [sourceUrl, setSourceUrl] = useState('');
  const [keyword, setKeyword] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editedUrl, setEditedUrl] = useState('');
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [library, setLibrary] = useState<LessonSummary[]>([]);
  const [resultQuery, setResultQuery] = useState('');
  const [relevance, setRelevance] = useState<'related' | 'newest'>('related');
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getLessonPage(undefined, 'date', {}, undefined, controller.signal)
      .then(data => setLibrary(data.items)).catch(() => {});
    return () => controller.abort();
  }, []);

  const fetchSources = async () => {
    try {
      const res = await fetch(`/reader/api/discovery/sources?language=${language}`);
      if (res.ok) {
        const data = await res.json();
        setSources(data);
      }
    } catch (e) {
      // ignore
    }
  };

  const fetchInbox = async () => {
    try {
      const res = await fetch(`/reader/api/discovery/inbox?language=${language}&status=${inboxTab}`);
      if (res.ok) {
        const data = await res.json();
        setInboxItems(data);
      }
    } catch (e) {
      // ignore
    }
  };

  useEffect(() => {
    fetchSources();
    fetchInbox();
  }, [language, inboxTab]);

  const handleCreateSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceName.trim() || !sourceUrl.trim()) return;

    setMessage(null);
    const config = sourceType === 'keyword' ? { query: keyword.trim(), url: sourceUrl.trim() } : { url: sourceUrl.trim() };

    try {
      const res = await fetch('/reader/api/discovery/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: sourceName, type: sourceType, config, language }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage('创建发现源失败: ' + (data.error || '未知错误'));
      } else {
        setSourceName('');
        setSourceUrl('');
        setKeyword('');
        setMessage('✅ 发现源创建成功');
        fetchSources();
      }
    } catch (err: any) {
      setMessage('创建失败: ' + err.message);
    }
  };

  const handleSaveUrl = async (e: React.FormEvent, sourceId: string) => {
    e.preventDefault();
    try {
      const res = await fetch(`/reader/api/discovery/sources/${sourceId}/url`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: editedUrl.trim() }),
      });
      if (!res.ok) throw new Error((await res.json()).error || '未知错误');
      setEditingId(null);
      setMessage('已保存发现源网址');
      await fetchSources();
    } catch (err: any) {
      setMessage('保存网址失败: ' + err.message);
    }
  };

  const handleRunSource = async (sourceId: string) => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/reader/api/discovery/sources/${sourceId}/run`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        const result = data.itemCount
          ? `收件箱新增 ${data.itemCount} 篇内容`
          : '收件箱没有新增内容';
        setMessage(data.errorMessage ? `部分抓取失败，${result}。${data.errorMessage}` : result);
        await fetchInbox();
      } else {
        setMessage('抓取失败: ' + (data.error || '未知错误'));
      }
    } catch (err: any) {
      setMessage('抓取异常: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteSource = async (sourceId: string) => {
    if (!confirm('确定删除此发现源吗？')) return;
    try {
      const res = await fetch(`/reader/api/discovery/sources/${sourceId}`, { method: 'DELETE' });
      if (res.ok) {
        fetchSources();
      }
    } catch (e) {
      // ignore
    }
  };

  const handleImportInbox = async (inboxId: string) => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/reader/api/discovery/inbox/${inboxId}/import`, { method: 'POST' });
      const lesson = await res.json();
      if (res.ok && lesson.id) {
        setMessage(`已导入「${lesson.title}」`);
        fetchInbox();
        setTimeout(() => {
          navigate(`/lessons/${lesson.id}`);
        }, 800);
      } else {
        setMessage('导入失败: ' + (lesson.error || '未知错误'));
      }
    } catch (err: any) {
      setMessage('导入失败: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleArchiveInbox = async (inboxId: string) => {
    try {
      const res = await fetch(`/reader/api/discovery/inbox/${inboxId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'archived' }),
      });
      if (res.ok) {
        fetchInbox();
      }
    } catch (e) {
      // ignore
    }
  };

  const handlePreviewImport = async (target: PreviewTarget) => {
    if (target.lessonId) { navigate(`/lessons/${target.lessonId}`); return; }
    setPreviewBusy(true);
    try {
      if (target.inboxId) {
        await handleImportInbox(target.inboxId);
        setPreview(null);
      } else if (target.url) {
        const created = await importFromUrl(target.url, language, target.title);
        setPreview(null);
        if (created?.id) navigate(`/lessons/${created.id}`);
      }
    } catch (err: any) {
      setMessage('导入失败: ' + (err?.message || '请稍后重试'));
    } finally {
      setPreviewBusy(false);
    }
  };

  const searchRows: { key: string; target: PreviewTarget }[] = [
    ...inboxItems.map(item => ({
      key: `inbox-${item.id}`,
      target: { title: item.title, url: item.url, summary: item.summary, inboxId: item.id, lessonId: item.lessonId } as PreviewTarget,
    })),
    ...library
      .filter(lesson => !inboxItems.some(item => item.lessonId === lesson.id))
      .map(lesson => ({
        key: `lesson-${lesson.id}`,
        target: { title: lesson.title, lessonId: lesson.id } as PreviewTarget,
      })),
  ].filter(row => !resultQuery.trim() || row.target.title.toLowerCase().includes(resultQuery.trim().toLowerCase()));
  if (relevance === 'newest') searchRows.sort((a, b) => a.target.title.localeCompare(b.target.title));

  const handleClearUnread = async () => {
    if (!confirm('确定归档德语收件箱中的全部未读推荐吗？（已导入的正式课程不受影响）')) return;
    try {
      const res = await fetch(`/reader/api/discovery/inbox/clear-unread?language=${language}`, { method: 'POST' });
      if (res.ok) {
        setMessage('🧹 已归档并清空未读推荐内容');
        fetchInbox();
      }
    } catch (e) {
      // ignore
    }
  };


  return (
    <div className="mobile-page discovery-page" style={{ padding: spacing.xl, maxWidth: '1000px', margin: '0 auto', color: c.textPrimary }}>
      <header style={{ marginBottom: spacing.xl, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ fontSize: typography['2xl'], fontWeight: typography.bold, margin: 0 }}>德语内容发现</h1>
        </div>
        <nav aria-label="个人素材" style={{ display: 'flex', gap: spacing.md, flexWrap: 'wrap' }}>
          <Link to="/lessons" style={{ color: c.primary, fontWeight: typography.semibold }}>我的素材</Link>
          <Link to="/lessons?import=1" style={{ color: c.primary, fontWeight: typography.semibold }}>新增素材</Link>
        </nav>
      </header>

      {message && (
        <div style={{
          padding: spacing.md,
          borderRadius: radius.md,
          backgroundColor: message.includes('失败') ? '#fee2e2' : '#dcfce7',
          color: message.includes('失败') ? '#991b1b' : '#166534',
          marginBottom: spacing.lg,
          fontWeight: typography.medium,
        }}>
          {message}
        </div>
      )}

      {/* LingQ iPad search surface: results first, preview before import. */}
      <section className="lqsearch" aria-label="探索">
        <div className="lqsearch__tools">
          <label className="lqsearch__query">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>
            <input type="search" value={resultQuery} onChange={e => setResultQuery(e.target.value)} placeholder="搜索课程" aria-label="搜索课程" />
          </label>
          <span className="lqsearch__selects">
            <select value={inboxTab} onChange={e => setInboxTab(e.target.value as typeof inboxTab)} aria-label="课程筛选">
              <option value="unread">课程</option>
              <option value="imported">已导入</option>
              <option value="archived">归档</option>
            </select>
            <select value={relevance} onChange={e => setRelevance(e.target.value as typeof relevance)} aria-label="关联排序">
              <option value="related">关联</option>
              <option value="newest">标题</option>
            </select>
          </span>
        </div>
        <ul className="lqsearch__list">
          {searchRows.length === 0 && <li className="lqsearch__empty">暂无结果。在下方订阅源抓取新内容，或从图书馆导入课程。</li>}
          {searchRows.slice(0, 12).map(row => (
            <li key={row.key} className="lqsearch__row">
              <button type="button" className="lqsearch__row-main" onClick={() => setPreview(row.target)}>
                <span className="lqsearch__row-title">{row.target.title}</span>
                {row.target.summary && <span className="lqsearch__row-sub">{row.target.summary}</span>}
              </button>
              <button type="button" className="lqsearch__row-menu-btn" aria-label={`${row.target.title} 更多操作`} aria-expanded={rowMenuId === row.key} onClick={() => setRowMenuId(v => (v === row.key ? null : row.key))}>⋮</button>
              {rowMenuId === row.key && (
                <span className="lqsearch__menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setRowMenuId(null); setPreview(row.target); }}>课前预习</button>
                  {row.target.lessonId && <Link role="menuitem" to={`/lessons/${row.target.lessonId}`}>打开课程</Link>}
                  {row.target.url && <a role="menuitem" href={row.target.url} target="_blank" rel="noreferrer">查看原文</a>}
                </span>
              )}
            </li>
          ))}
        </ul>
        <Link to="/lessons?import=1" className="lqsearch__plus" aria-label="导入课程">+</Link>
      </section>

      {preview && (
        <div className="lqpreview__overlay" role="presentation" onClick={() => !previewBusy && setPreview(null)}>
          <div className="lqpreview" role="dialog" aria-modal="true" aria-label="课前预习" onClick={e => e.stopPropagation()}>
            <header className="lqpreview__head">
              <button type="button" className="lqpreview__close" aria-label="关闭预习" onClick={() => setPreview(null)}>×</button>
              <h2>课前预习</h2>
              <span aria-hidden="true" />
            </header>
            <div className="lqpreview__video">
              <span className="lqpreview__platform">{previewHost(preview.url)}<small>{preview.url ? '全球视频社区' : '课程视频预览'}</small></span>
              {preview.url && <a className="lqpreview__web" href={preview.url} target="_blank" rel="noreferrer">在网页端继续</a>}
              <span className="lqpreview__avatar" aria-hidden="true">{Array.from(preview.title.trim())[0] || '课'}<i>▶</i></span>
              <span className="lqpreview__bubble lqpreview__bubble--heart" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 20.7C6.4 17 3 13.6 3 9.9 3 7.2 5 5 7.6 5c1.7 0 3.4.9 4.4 2.4C13 5.9 14.7 5 16.4 5 19 5 21 7.2 21 9.9c0 3.7-3.4 7.1-9 10.8Z" /></svg></span>
              <span className="lqpreview__bubble lqpreview__bubble--comment" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4V5a1 1 0 0 1 1-1Z" /><circle cx="8.5" cy="10.5" r="1" fill="#fff" /><circle cx="12" cy="10.5" r="1" fill="#fff" /><circle cx="15.5" cy="10.5" r="1" fill="#fff" /></svg></span>
            </div>
            <div className="lqpreview__body">
              <h3>{preview.url ? `在 ${previewHost(preview.url)} 上观看此视频` : preview.title}</h3>
              <p>{preview.summary || preview.title}</p>
              <button type="button" className="lqpreview__cta" disabled={previewBusy} onClick={() => void handlePreviewImport(preview)}>
                {previewBusy ? '导入中…' : preview.lessonId ? '打开课程' : '导入并学习'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discovery Sources Section */}
      <section style={{ backgroundColor: c.bgSecondary, padding: spacing.lg, borderRadius: radius.lg, border: `1px solid ${c.border}`, marginBottom: spacing.xl }}>
        <h2 style={{ fontSize: typography.lg, fontWeight: typography.semibold, marginTop: 0, marginBottom: spacing.md }}>
          订阅源
        </h2>

        <div style={{ display: 'flex', gap: spacing.sm, flexWrap: 'wrap', marginBottom: spacing.md }}>
          <span style={{ fontSize: typography.xs, color: c.textMuted, alignSelf: 'center' }}>示例</span>
          <button
            type="button"
            onClick={() => {
              setSourceName('DW 慢速德语新闻 (原声)');
              setSourceType('rss');
              setSourceUrl('https://rss.dw.com/xml/DKpodcast_lgn_de');
            }}
            style={{
              padding: `${spacing.xs} ${spacing.sm}`,
              fontSize: typography.xs,
              borderRadius: radius.sm,
              border: `1px solid ${c.primary}`,
              backgroundColor: c.primaryLight,
              color: c.primary,
              cursor: 'pointer',
            }}
          >
            📻 1秒填入: DW 慢速德语播客 (带原声 MP3)
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceName('Slow German 文化播客 (原声)');
              setSourceType('rss');
              setSourceUrl('https://slowgerman.com/feed/podcast/');
            }}
            style={{
              padding: `${spacing.xs} ${spacing.sm}`,
              fontSize: typography.xs,
              borderRadius: radius.sm,
              border: `1px solid ${c.border}`,
              backgroundColor: c.bgPrimary,
              color: c.textPrimary,
              cursor: 'pointer',
            }}
          >
            🎙️ 1秒填入: Slow German 慢速播客 (带原声)
          </button>
        </div>

        <form onSubmit={handleCreateSource} style={{ display: 'flex', gap: spacing.md, flexWrap: 'wrap', marginBottom: spacing.lg }}>

          <input
            type="text"
            required
            placeholder="发现源名称 (如: 德国之声)"
            value={sourceName}
            onChange={(e) => setSourceName(e.target.value)}
            style={{ flex: 1, minWidth: '160px', padding: spacing.sm, borderRadius: radius.md, border: `1px solid ${c.border}` }}
          />
          <select
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value as any)}
            style={{ padding: spacing.sm, borderRadius: radius.md, border: `1px solid ${c.border}` }}
          >
            <option value="site">网页地址 (Site)</option>
            <option value="rss">RSS / Atom 订阅源</option>
            <option value="keyword">带关键词标签的文章网址</option>
          </select>
          {sourceType === 'keyword' && (
            <input type="text" required aria-label="关键词标签" placeholder="关键词标签" value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              style={{ flex: 1, minWidth: '120px', padding: spacing.sm, borderRadius: radius.md, border: `1px solid ${c.border}` }} />
          )}
          <input
            type="url"
            required
            aria-label="来源网址"
            placeholder="https://example.com/news"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            style={{ flex: 2, minWidth: '220px', padding: spacing.sm, borderRadius: radius.md, border: `1px solid ${c.border}` }}
          />
          <button
            type="submit"
            style={{
              padding: `${spacing.sm} ${spacing.lg}`,
              backgroundColor: c.primary,
              color: '#fff',
              border: 'none',
              borderRadius: radius.md,
              fontWeight: typography.medium,
              cursor: 'pointer',
            }}
          >
            添加发现源
          </button>
        </form>

        {sources.length === 0 ? (
          <p style={{ color: c.textMuted, fontSize: typography.sm, margin: 0 }}>还没有订阅源。</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: spacing.sm }}>
            {sources.map((src) => (
              <div key={src.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: spacing.sm, backgroundColor: c.bgPrimary, borderRadius: radius.md, border: `1px solid ${c.border}` }}>
                <div>
                  <strong>{src.name}</strong> <span style={{ color: c.textMuted, fontSize: typography.xs }}>({src.type})</span>
                  <div style={{ fontSize: typography.xs, color: c.textSecondary }}>
                    {src.type === 'keyword' && src.config.query && <span>关键词：{src.config.query} · </span>}
                    {src.config.url || '请补充公开文章网址后抓取'}
                  </div>
                  {editingId === src.id && (
                    <form onSubmit={(e) => handleSaveUrl(e, src.id)}>
                      <input type="url" aria-label="编辑来源网址" placeholder="https://example.com/article" required
                        autoFocus value={editedUrl} onChange={(e) => setEditedUrl(e.target.value)} />
                      <button type="submit">保存网址</button>
                      <button type="button" onClick={() => setEditingId(null)}>取消</button>
                    </form>
                  )}
                </div>
                <div style={{ display: 'flex', gap: spacing.sm }}>
                  <button onClick={() => { setEditingId(src.id); setEditedUrl(src.config.url || ''); }}>
                    {src.config.url ? '编辑网址' : '补充网址'}
                  </button>
                  <button
                    onClick={() => handleRunSource(src.id)}
                    disabled={loading || !src.config.url}
                    style={{ padding: `${spacing.xs} ${spacing.sm}`, backgroundColor: c.primaryLight, color: c.primary, border: `1px solid ${c.primary}`, borderRadius: radius.sm, cursor: 'pointer' }}
                  >
                    {loading ? '抓取中...' : '立即抓取'}
                  </button>
                  <button
                    onClick={() => handleDeleteSource(src.id)}
                    style={{ padding: `${spacing.xs} ${spacing.sm}`, backgroundColor: '#fee2e2', color: '#991b1b', border: 'none', borderRadius: radius.sm, cursor: 'pointer' }}
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Discovery Inbox Section */}
      <section style={{ backgroundColor: c.bgSecondary, padding: spacing.lg, borderRadius: radius.lg, border: `1px solid ${c.border}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md }}>
          <div>
            <h2 style={{ fontSize: typography.lg, fontWeight: typography.semibold, margin: 0 }}>
              收件箱
            </h2>
          </div>
          <div style={{ display: 'flex', gap: spacing.sm, alignItems: 'center' }}>
            {inboxTab === 'unread' && inboxItems.length > 0 && (
              <button
                onClick={handleClearUnread}
                style={{
                  padding: `${spacing.xs} ${spacing.sm}`,
                  borderRadius: radius.md,
                  border: `1px solid ${c.border}`,
                  backgroundColor: 'transparent',
                  color: c.textMuted,
                  cursor: 'pointer',
                  fontSize: typography.xs,
                }}
              >
                归档全部未读
              </button>
            )}
            <div style={{ display: 'flex', gap: spacing.xs }}>
              {(['unread', 'imported', 'archived'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setInboxTab(tab)}
                  style={{
                    padding: `${spacing.xs} ${spacing.md}`,
                    borderRadius: radius.md,
                    border: `1px solid ${inboxTab === tab ? c.primary : c.border}`,
                    backgroundColor: inboxTab === tab ? c.primary : 'transparent',
                    color: inboxTab === tab ? c.primaryText : c.textSecondary,
                    cursor: 'pointer',
                    fontWeight: typography.medium,
                  }}
                >
                  {tab === 'unread' ? '未读' : tab === 'imported' ? '已导入' : '归档'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {inboxItems.length === 0 ? (
          <div style={{ textAlign: 'center', padding: spacing.xl, color: c.textMuted }}>
            收件箱为空。更新订阅源后可查看新文章。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: spacing.md }}>
            {inboxItems.map((item) => (
              <div key={item.id} style={{ padding: spacing.md, backgroundColor: c.bgPrimary, borderRadius: radius.md, border: `1px solid ${c.border}` }}>
                {item.imageUrl && (
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    style={{ width: '100%', maxHeight: '180px', objectFit: 'cover', borderRadius: radius.md, marginBottom: spacing.sm }}
                  />
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: spacing.xs }}>
                  <h3 style={{ fontSize: typography.base, fontWeight: typography.bold, margin: 0 }}>
                    <a href={item.url} target="_blank" rel="noreferrer" style={{ color: c.primary, textDecoration: 'none' }}>
                      {item.title} ↗
                    </a>
                  </h3>
                  <div style={{ display: 'flex', gap: spacing.xs, alignItems: 'center' }}>
                    {item.audioUrl && (
                      <span style={{
                        fontSize: typography.xs,
                        padding: `2px 8px`,
                        borderRadius: radius.sm,
                        backgroundColor: '#dcfce7',
                        color: '#15803d',
                        fontWeight: typography.bold,
                      }}>
                        🎵 原声音频
                      </span>
                    )}
                    <span style={{
                      fontSize: typography.xs,
                      padding: `2px 8px`,
                      borderRadius: radius.sm,
                      backgroundColor: item.difficultyLevel === 'A1-A2' ? '#dcfce7' : item.difficultyLevel === 'B1-B2' ? '#fef3c7' : '#fee2e2',
                      color: item.difficultyLevel === 'A1-A2' ? '#166534' : item.difficultyLevel === 'B1-B2' ? '#92400e' : '#991b1b',
                      fontWeight: typography.semibold,
                    }}>
                      {item.difficultyLevel}
                    </span>
                  </div>
                </div>
                {item.audioUrl && (
                  <div style={{ margin: `${spacing.xs} 0`, padding: spacing.xs, backgroundColor: '#f0fdf4', borderRadius: radius.sm }}>
                    <audio controls src={item.audioUrl} style={{ width: '100%', height: '32px' }} />
                  </div>
                )}

                <p style={{ fontSize: typography.sm, color: c.textSecondary, margin: `${spacing.xs} 0 ${spacing.md} 0`, lineHeight: 1.5 }}>
                  {item.summary}
                </p>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: typography.xs, color: c.textMuted }}>
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                  <div style={{ display: 'flex', gap: spacing.sm }}>
                    {item.status !== 'imported' ? (
                      <button
                        onClick={() => handleImportInbox(item.id)}
                        disabled={loading}
                        style={{
                          padding: `${spacing.xs} ${spacing.md}`,
                          backgroundColor: c.primary,
                          color: '#fff',
                          border: 'none',
                          borderRadius: radius.sm,
                          fontWeight: typography.medium,
                          cursor: 'pointer',
                        }}
                      >
                        导入课程
                      </button>
                    ) : (
                      <button
                        onClick={() => navigate(`/lessons/${item.lessonId}`)}
                        style={{
                          padding: `${spacing.xs} ${spacing.md}`,
                          backgroundColor: c.primaryLight,
                          color: c.primary,
                          border: `1px solid ${c.primary}`,
                          borderRadius: radius.sm,
                          cursor: 'pointer',
                        }}
                      >
                        📖 查看课程
                      </button>
                    )}
                    {item.status === 'unread' && (
                      <button
                        onClick={() => handleArchiveInbox(item.id)}
                        style={{
                          padding: `${spacing.xs} ${spacing.sm}`,
                          backgroundColor: 'transparent',
                          color: c.textMuted,
                          border: `1px solid ${c.border}`,
                          borderRadius: radius.sm,
                          cursor: 'pointer',
                        }}
                      >
                        归档
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
