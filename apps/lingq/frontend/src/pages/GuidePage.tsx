import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDarkMode } from '../hooks/useDarkMode';
import { useMinimalist } from '../hooks/useMinimalist';
import {
  FEATURE_GROUPS,
  LANGUAGE_AIDS,
  NEW_FEATURES,
  QUICK_START_STEPS,
  WORD_LEVELS,
} from './guide-content';
import './GuidePage.css';

const PROGRESS_KEY = 'lingq-web-guide-progress-v1';

type DemoState = 'idle' | 'selected' | 'saved';

function loadProgress(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validIds = new Set(QUICK_START_STEPS.map((step) => step.id));
    return parsed.filter((value): value is string => typeof value === 'string' && validIds.has(value));
  } catch {
    return [];
  }
}

function RouteLink({ to, className, children }: { to: string; className?: string; children: React.ReactNode }) {
  if (to.startsWith('#')) {
    return <a href={to} className={className}>{children}</a>;
  }
  return <Link to={to} className={className}>{children}</Link>;
}

export default function GuidePage() {
  const dark = useDarkMode();
  const minimalist = useMinimalist();
  const [completed, setCompleted] = useState<string[]>(loadProgress);
  const [demoState, setDemoState] = useState<DemoState>('idle');

  useEffect(() => {
    try {
      window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(completed));
    } catch {
      // Guide progress is helpful but never blocks the learning experience.
    }
  }, [completed]);

  const completedSet = useMemo(() => new Set(completed), [completed]);
  const completion = Math.round((completed.length / QUICK_START_STEPS.length) * 100);
  const nextStep = QUICK_START_STEPS.find((step) => !completedSet.has(step.id));

  function toggleStep(id: string) {
    setCompleted((current) => (
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    ));
  }

  function resetProgress() {
    setCompleted([]);
    setDemoState('idle');
  }

  return (
    <div
      className={`guide-page${minimalist ? ' guide-page--minimal' : ''}`}
      data-guide-theme={dark ? 'dark' : 'light'}
    >
      <div className="guide-grain" aria-hidden="true" />

      <header className="guide-hero" id="top">
        <div className="guide-hero__copy">
          <div className="guide-kicker">
            <span>WEB GUIDE</span>
            <span className="guide-kicker__line" />
            <span>第一次学习航线</span>
          </div>
          <h1>
            从读懂一篇，
            <em>到记住第一个词。</em>
          </h1>
          <p className="guide-hero__lead">
            这不是一份需要从头背到尾的说明书。跟着五个动作完成一次真实学习，
            再回来探索适合你的阅读方式。
          </p>
          <div className="guide-hero__actions">
            <a href="#quick-start" className="guide-button guide-button--primary">
              开始 10 分钟体验
              <span aria-hidden="true">↘</span>
            </a>
            <a href="#feature-map" className="guide-button guide-button--quiet">
              浏览完整功能
            </a>
          </div>
          <div className="guide-hero__facts" aria-label="指南概览">
            <span><strong>10</strong> 分钟</span>
            <span><strong>5</strong> 个步骤</span>
            <span><strong>1</strong> 条可重复路线</span>
          </div>
        </div>

        <div className="guide-loop-card" aria-label="LingQ 学习循环">
          <div className="guide-loop-card__stamp">LEARN<br />BY<br />READING</div>
          <div className="guide-loop-card__orbit">
            <div className="guide-loop-card__center">
              <span>你的</span>
              <strong>真实内容</strong>
            </div>
            <span className="guide-loop-node guide-loop-node--one">01 导入</span>
            <span className="guide-loop-node guide-loop-node--two">02 阅读</span>
            <span className="guide-loop-node guide-loop-node--three">03 建词</span>
            <span className="guide-loop-node guide-loop-node--four">04 复习</span>
          </div>
          <p>
            课程不是目录的终点，而是下一次遇见词汇的起点。
          </p>
        </div>
      </header>

      <nav className="guide-section-nav" aria-label="指南章节">
        <a href="#quick-start">快速上手</a>
        <a href="#first-word-lab">首词演练</a>
        <a href="#feature-map">功能地图</a>
        <a href="#whats-new">新功能</a>
        <a href="#reading-manual">阅读手册</a>
      </nav>

      <main className="guide-main">
        <section className="guide-section" id="quick-start">
          <div className="guide-section-heading guide-section-heading--split">
            <div>
              <span className="guide-section-index">01 / QUICK START</span>
              <h2>第一次学习，照着这条线走</h2>
              <p>完成一个步骤就打勾。状态只保存在当前浏览器，不会改变你的课程或词汇数据。</p>
            </div>
            <div className="guide-progress-card">
              <div className="guide-progress-card__top">
                <span>你的上手进度</span>
                <strong>{completion}%</strong>
              </div>
              <div
                className="guide-progress-card__track"
                role="progressbar"
                aria-valuenow={completion}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: `${completion}%` }} />
              </div>
              <div className="guide-progress-card__bottom">
                <span>
                  {nextStep ? `下一步：${nextStep.title}` : '第一次学习路线已完成'}
                </span>
                {completed.length > 0 && (
                  <button type="button" onClick={resetProgress}>重新开始</button>
                )}
              </div>
            </div>
          </div>

          <div className="guide-steps">
            {QUICK_START_STEPS.map((step) => {
              const isComplete = completedSet.has(step.id);
              const isNext = nextStep?.id === step.id;
              return (
                <article
                  className={`guide-step${isComplete ? ' guide-step--complete' : ''}${isNext ? ' guide-step--next' : ''}`}
                  key={step.id}
                >
                  <div className="guide-step__number">{step.number}</div>
                  <div className="guide-step__body">
                    <div className="guide-step__eyebrow">{step.eyebrow}</div>
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                    <ol>
                      {step.actions.map((action) => <li key={action}>{action}</li>)}
                    </ol>
                    <div className="guide-step__outcome">{step.outcome}</div>
                    <div className="guide-step__actions">
                      <RouteLink to={step.link} className="guide-text-link">
                        {step.linkLabel} <span aria-hidden="true">→</span>
                      </RouteLink>
                      <button
                        type="button"
                        className="guide-check"
                        aria-pressed={isComplete}
                        onClick={() => toggleStep(step.id)}
                      >
                        <span aria-hidden="true">{isComplete ? '✓' : ''}</span>
                        {isComplete ? '已完成' : '标记完成'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section className="guide-section guide-lab-section" id="first-word-lab">
          <div className="guide-section-heading">
            <span className="guide-section-index">02 / FIRST WORD LAB</span>
            <h2>先安全演练一次“创建词汇”</h2>
            <p>这是交互示范，不会写入真实词汇库。点击蓝色词，体验真实阅读器中的核心动作。</p>
          </div>

          <div className="guide-word-lab">
            <div className="guide-word-lab__reader">
              <div className="guide-window-bar">
                <span className="guide-window-dot" />
                <span className="guide-window-dot" />
                <span className="guide-window-dot" />
                <span>第一课 · 一个普通的早晨</span>
              </div>
              <div className="guide-word-lab__paper">
                <div className="guide-demo-label">点击蓝色新词</div>
                <p lang="de">
                  Ich möchte heute Deutsch{' '}
                  <button
                    type="button"
                    className={`guide-demo-word${demoState !== 'idle' ? ' guide-demo-word--selected' : ''}${demoState === 'saved' ? ' guide-demo-word--saved' : ''}`}
                    onClick={() => setDemoState((current) => current === 'saved' ? 'saved' : 'selected')}
                    aria-pressed={demoState !== 'idle'}
                  >
                    lernen
                  </button>
                  .
                </p>
                <div className="guide-demo-legend">
                  <span><i className="guide-dot guide-dot--blue" /> 新词</span>
                  <span><i className="guide-dot guide-dot--yellow" /> 学习中</span>
                  <span><i className="guide-dot guide-dot--green" /> 接近掌握</span>
                </div>
              </div>
            </div>

            <aside className={`guide-word-card${demoState === 'idle' ? ' guide-word-card--empty' : ''}`}>
              {demoState === 'idle' ? (
                <div className="guide-word-card__empty">
                  <span>←</span>
                  <strong>点击 lernen</strong>
                  <p>词汇卡会在这里打开</p>
                </div>
              ) : (
                <>
                  <div className="guide-word-card__head">
                    <div>
                      <span className="guide-word-card__meta">动词 · 德语</span>
                      <h3>lernen</h3>
                    </div>
                    <button type="button" aria-label="演示朗读">🔊</button>
                  </div>
                  <p className="guide-word-card__context">Ich möchte heute Deutsch lernen.</p>
                  {demoState === 'selected' ? (
                    <>
                      <div className="guide-dictionary-result">
                        <span>推荐释义</span>
                        <strong>学习；学会；掌握</strong>
                        <p>来源：内置查询演示</p>
                        <button type="button" onClick={() => setDemoState('saved')}>
                          使用此释义
                        </button>
                      </div>
                      <div className="guide-word-card__level">
                        <span>等级</span>
                        <b>1</b>
                        <em>新词</em>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="guide-saved-state" role="status" aria-live="polite">
                        <span>✓</span>
                        <div>
                          <strong>首个词汇已创建（演示）</strong>
                          <p>添加释义后，Level 1 自动进入 Level 2。</p>
                        </div>
                      </div>
                      <div className="guide-word-card__level guide-word-card__level--learning">
                        <span>等级</span>
                        <b>2</b>
                        <em>学习中</em>
                      </div>
                      <div className="guide-word-card__actions">
                        <Link to="/lessons">去真实课程试一次</Link>
                        <button type="button" onClick={() => setDemoState('idle')}>重置演练</button>
                      </div>
                    </>
                  )}
                </>
              )}
            </aside>
          </div>

          <div className="guide-lab-note">
            <strong>真正创建词汇的判断标准</strong>
            <span>不是“点击过这个词”，而是“已经为它保存至少一条释义”。</span>
          </div>
        </section>

        <section className="guide-section" id="feature-map">
          <div className="guide-section-heading guide-section-heading--split">
            <div>
              <span className="guide-section-index">03 / FEATURE MAP</span>
              <h2>从入口到闭环的完整功能地图</h2>
              <p>先掌握前四项基础能力，再按需要打开复习、AI 和个性化功能。</p>
            </div>
            <div className="guide-section-count">
              <strong>{FEATURE_GROUPS.length}</strong>
              <span>组能力<br />覆盖完整学习旅程</span>
            </div>
          </div>

          <div className="guide-feature-grid">
            {FEATURE_GROUPS.map((group, index) => (
              <article
                className="guide-feature-card"
                key={group.id}
                style={{ '--feature-accent': group.accent } as React.CSSProperties}
              >
                <div className="guide-feature-card__top">
                  <span>{group.eyebrow}</span>
                  <b>{String(index + 1).padStart(2, '0')}</b>
                </div>
                <h3>{group.title}</h3>
                <p>{group.summary}</p>
                <ul>
                  {group.features.map((feature) => <li key={feature}>{feature}</li>)}
                </ul>
                <RouteLink to={group.route} className="guide-feature-card__link">
                  {group.routeLabel} <span aria-hidden="true">↗</span>
                </RouteLink>
              </article>
            ))}
          </div>
        </section>

        <section className="guide-section guide-new-section" id="whats-new">
          <div className="guide-section-heading">
            <span className="guide-section-index">04 / WHAT&apos;S NEW</span>
            <h2>这些新功能，什么时候最有用</h2>
            <p>新功能不是必须全部打开。先理解它解决的问题，再放进自己的学习流程。</p>
          </div>

          <div className="guide-new-list">
            {NEW_FEATURES.map((feature) => (
              <article className="guide-new-card" key={feature.number}>
                <div className="guide-new-card__number">{feature.number}</div>
                <div className="guide-new-card__content">
                  <span className="guide-new-card__badge">{feature.badge}</span>
                  <h3>{feature.title}</h3>
                  <p>{feature.summary}</p>
                  <ul>
                    {feature.highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}
                  </ul>
                  <div className="guide-new-card__path">
                    <span>在哪里</span>
                    <strong>{feature.path}</strong>
                  </div>
                </div>
              </article>
            ))}
          </div>

          <div className="guide-aids">
            <div className="guide-aids__intro">
              <span className="guide-aids__eyebrow">LANGUAGE-SPECIFIC</span>
              <h3>每种语言，只显示真正有用的辅助</h3>
              <p>
                「等级颜色」对所有语言通用；其余辅助会随课程语言变化，
                开关状态按语言分别保存在浏览器中。
              </p>
            </div>
            <div className="guide-aids__table" role="table" aria-label="五语种阅读辅助">
              {LANGUAGE_AIDS.map((item) => (
                <div className="guide-aids__row" role="row" key={item.language}>
                  <span className="guide-aids__language" role="cell">
                    <b>{item.short}</b>
                    {item.language}
                  </span>
                  <span className="guide-aids__items" role="cell">
                    {item.aids.map((aid) => <em key={aid}>{aid}</em>)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="guide-section" id="reading-manual">
          <div className="guide-section-heading">
            <span className="guide-section-index">05 / READING MANUAL</span>
            <h2>读得快，靠的是少打断</h2>
            <p>只处理影响理解或值得主动掌握的词，让颜色和快捷键替你完成其余判断。</p>
          </div>

          <div className="guide-reading-layout">
            <div className="guide-levels">
              <div className="guide-levels__head">
                <h3>词汇等级速查</h3>
                <span>选中词后可直接按键</span>
              </div>
              {WORD_LEVELS.map((item) => (
                <div className="guide-level-row" key={item.level}>
                  <i style={{ backgroundColor: item.color }} />
                  <b>L{item.level}</b>
                  <div>
                    <strong>{item.name}</strong>
                    <span>{item.detail}</span>
                  </div>
                  <kbd>{item.shortcut}</kbd>
                </div>
              ))}
            </div>

            <div className="guide-reading-recipes">
              <article>
                <span>快速泛读</span>
                <h3>文章模式</h3>
                <p>只查阻断理解的词，用方向键连续翻页。剩余蓝词在翻页时视为已知。</p>
              </article>
              <article>
                <span>句子精读</span>
                <h3>句子模式</h3>
                <p>逐句朗读、翻译和观察上下文。极简模式开启时，句子模式会暂时隐藏。</p>
              </article>
              <article>
                <span>无干扰阅读</span>
                <h3>沉浸模式</h3>
                <p>全屏阅读并按语言启用注音、词性、词根或罗马音等辅助。</p>
              </article>
            </div>
          </div>

          <div className="guide-shortcuts">
            <div>
              <span>翻页 / 换句</span>
              <kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd>
            </div>
            <div>
              <span>选择连续词组</span>
              <kbd>Shift</kbd><strong>+</strong><span className="guide-mouse-key">点击</span>
            </div>
            <div>
              <span>忽略当前词</span>
              <kbd>−</kbd>
            </div>
          </div>

          <div className="guide-warning">
            <span className="guide-warning__mark">!</span>
            <div>
              <strong>翻页前看一眼蓝词</strong>
              <p>
                系统把“读过却没有保存”的蓝词理解为你已经认识，因此翻到下一页时会自动标为 Level 4。
                想学习的词，请先添加释义或调整等级。
              </p>
            </div>
          </div>
        </section>

        <section className="guide-finish">
          <div className="guide-finish__copy">
            <span>READY FOR YOUR FIRST LESSON</span>
            <h2>现在，不用继续读指南了。</h2>
            <p>
              选一小段你真心想懂的内容，完成第一门课程和第一个词。
              遇到问题时，再回来把这里当作地图。
            </p>
            <div className="guide-finish__actions">
              <Link to="/lessons?import=1" className="guide-button guide-button--primary">
                导入第一门课程 <span aria-hidden="true">→</span>
              </Link>
              <Link to="/settings" className="guide-button guide-button--quiet">
                先调整阅读偏好
              </Link>
            </div>
          </div>
          <div className="guide-finish__checklist">
            <strong>首次体验完成标准</strong>
            <span>□ 导入 1 门课程</span>
            <span>□ 读完 1 页内容</span>
            <span>□ 为 1 个词保存释义</span>
            <span>□ 知道到期后的复习入口</span>
          </div>
        </section>

        <footer className="guide-footer">
          <div>
            <strong>使用提示</strong>
            <p>
              网页导入、在线词典和 TTS 需要网络；认知极简、句子翻译、AI 词组扫描和沉浸式释义
              需要服务端已配置 DeepSeek 或火山方舟。
            </p>
          </div>
          <a href="#top">回到顶部 ↑</a>
        </footer>
      </main>
    </div>
  );
}
