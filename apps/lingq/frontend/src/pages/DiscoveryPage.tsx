import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

export type TargetLanguage = 'japanese' | 'cantonese' | 'german' | 'italian' | 'korean';


import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, radius, typography } from '../styles/tokens';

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
  const [sourceUrlOrQuery, setSourceUrlOrQuery] = useState('');

  const fetchSources = async () => {
    try {
      const res = await fetch(`/api/discovery/sources?language=${language}`);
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
      const res = await fetch(`/api/discovery/inbox?language=${language}&status=${inboxTab}`);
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
    if (!sourceName.trim() || !sourceUrlOrQuery.trim()) return;

    setMessage(null);
    const config = sourceType === 'keyword' ? { query: sourceUrlOrQuery.trim() } : { url: sourceUrlOrQuery.trim() };

    try {
      const res = await fetch('/api/discovery/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: sourceName, type: sourceType, config, language }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage('创建发现源失败: ' + (data.error || '未知错误'));
      } else {
        setSourceName('');
        setSourceUrlOrQuery('');
        setMessage('✅ 发现源创建成功');
        fetchSources();
      }
    } catch (err: any) {
      setMessage('创建失败: ' + err.message);
    }
  };

  const handleRunSource = async (sourceId: string) => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/discovery/sources/${sourceId}/run`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setMessage(`✅ 抓取任务完成，新增 ${data.itemCount || 0} 篇新内容到收件箱`);
        fetchInbox();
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
      const res = await fetch(`/api/discovery/sources/${sourceId}`, { method: 'DELETE' });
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
      const res = await fetch(`/api/discovery/inbox/${inboxId}/import`, { method: 'POST' });
      const lesson = await res.json();
      if (res.ok && lesson.id) {
        setMessage(`✅ 已一键导入课程「${lesson.title}」`);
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
      const res = await fetch(`/api/discovery/inbox/${inboxId}/status`, {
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

  const handleClearUnread = async () => {
    if (!confirm('确定归档并清空未读的外部推荐内容吗？（已导入的正式课程不受影响）')) return;
    try {
      const res = await fetch('/api/discovery/inbox/clear-unread', { method: 'POST' });
      if (res.ok) {
        setMessage('🧹 已归档并清空未读推荐内容');
        fetchInbox();
      }
    } catch (e) {
      // ignore
    }
  };


  return (
    <div style={{ padding: spacing.xl, maxWidth: '1000px', margin: '0 auto', color: c.textPrimary }}>
      <header style={{ marginBottom: spacing.xl, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ fontSize: typography['2xl'], fontWeight: typography.bold, margin: 0 }}>🔍 全网内容发现与收件箱</h1>

          <p style={{ color: c.textSecondary, marginTop: spacing.xs }}>订阅发现源，持续自动捕获公开语言学习资源，一键进入课程闭环</p>
        </div>
        <div style={{
          padding: `${spacing.xs} ${spacing.md}`,
          borderRadius: radius.md,
          backgroundColor: c.primaryLight,
          color: c.primary,
          fontWeight: typography.bold,
          fontSize: typography.base,
          border: `1px solid ${c.primary}`,
        }}>
          🇩🇪 德语 (German) 首发上线
        </div>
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

      {/* Discovery Sources Section */}
      <section style={{ backgroundColor: c.bgSecondary, padding: spacing.lg, borderRadius: radius.lg, border: `1px solid ${c.border}`, marginBottom: spacing.xl }}>
        <h2 style={{ fontSize: typography.lg, fontWeight: typography.semibold, marginTop: 0, marginBottom: spacing.md }}>
          📡 发现源设置 (德语)
        </h2>

        <div style={{ display: 'flex', gap: spacing.sm, flexWrap: 'wrap', marginBottom: spacing.md }}>
          <span style={{ fontSize: typography.xs, color: c.textMuted, alignSelf: 'center' }}>推荐优质原声预设:</span>
          <button
            type="button"
            onClick={() => {
              setSourceName('DW 慢速德语新闻 (原声)');
              setSourceType('rss');
              setSourceUrlOrQuery('https://rss.dw.com/xml/DKpodcast_lgn_de');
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
              setSourceUrlOrQuery('https://slowgerman.com/feed/podcast/');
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
            <option value="rss">RSS 订阅源 (RSS)</option>
            <option value="keyword">关键词搜索 (Keyword)</option>
          </select>
          <input
            type="text"
            placeholder={sourceType === 'keyword' ? '搜索关键词' : 'https://example.com/news'}
            value={sourceUrlOrQuery}
            onChange={(e) => setSourceUrlOrQuery(e.target.value)}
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
          <p style={{ color: c.textMuted, fontSize: typography.sm, margin: 0 }}>暂无发现源，请在上方添加你的第一个语言内容发现源。</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: spacing.sm }}>
            {sources.map((src) => (
              <div key={src.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: spacing.sm, backgroundColor: c.bgPrimary, borderRadius: radius.md, border: `1px solid ${c.border}` }}>
                <div>
                  <strong>{src.name}</strong> <span style={{ color: c.textMuted, fontSize: typography.xs }}>({src.type})</span>
                  <div style={{ fontSize: typography.xs, color: c.textSecondary }}>
                    {src.config.url || src.config.query}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: spacing.sm }}>
                  <button
                    onClick={() => handleRunSource(src.id)}
                    disabled={loading}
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
              📥 发现收件箱 (动态推荐)
            </h2>
            <p style={{ fontSize: typography.xs, color: c.textMuted, margin: `${spacing.xs} 0 0 0` }}>
              外部推荐内容将定期更新，可一键导入为正式课程或一键归档清空
            </p>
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
                🧹 一键清空未读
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
                    color: inboxTab === tab ? '#fff' : c.textSecondary,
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
            收件箱暂无内容。触发发现源抓取后，新文章将自动展示在此处。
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
                        ⚡ 一键导入学习闭环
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
