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
          <h1>阅读使用指南</h1>
          <div className="guide-hero__actions">
            <a href="#quick-start" className="guide-button guide-button--primary">
              查看入门步骤
              <span aria-hidden="true">↘</span>
            </a>
            <a href="#feature-map" className="guide-button guide-button--quiet">
              浏览功能
            </a>
          </div>
        </div>

        <div className="guide-loop-card" aria-label="LingQ 学习循环">
          <div className="guide-loop-card__orbit">
            <div className="guide-loop-card__center">
              <strong>课文</strong>
            </div>
            <span className="guide-loop-node guide-loop-node--one">01 导入</span>
            <span className="guide-loop-node guide-loop-node--two">02 阅读</span>
            <span className="guide-loop-node guide-loop-node--three">03 建词</span>
            <span className="guide-loop-node guide-loop-node--four">04 复习</span>
          </div>
        </div>
      </header>

      <nav className="guide-section-nav" aria-label="指南章节">
        <a href="#quick-start">快速上手</a>
        <a href="#first-word-lab">保存生词</a>
        <a href="#feature-map">功能介绍</a>
        <a href="#whats-new">新功能</a>
        <a href="#reading-manual">阅读手册</a>
      </nav>

      <main className="guide-main">
        <section className="guide-section" id="quick-start">
          <div className="guide-section-heading guide-section-heading--split">
            <div>
              <h2>入门步骤</h2>
              <p>完成后可勾选。进度保存在当前浏览器。</p>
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
            <h2>练习保存生词</h2>
            <p>点蓝色词查看释义。这里的练习不会写入词汇表。</p>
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
                        <Link to="/lessons">打开课程</Link>
                        <button type="button" onClick={() => setDemoState('idle')}>重置演练</button>
                      </div>
                    </>
                  )}
                </>
              )}
            </aside>
          </div>

          <div className="guide-lab-note">
            <span>在阅读器中保存释义后，生词会出现在词汇表。</span>
          </div>
        </section>

        <section className="guide-section" id="feature-map">
          <div className="guide-section-heading guide-section-heading--split">
            <div>
              <h2>功能介绍</h2>
            </div>
          </div>

          <div className="guide-feature-grid">
            {FEATURE_GROUPS.map((group) => (
              <article
                className="guide-feature-card"
                key={group.id}
                style={{ '--feature-accent': group.accent } as React.CSSProperties}
              >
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
            <h2>新功能</h2>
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
            <h2>阅读模式和快捷键</h2>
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
                <h3>通栏</h3>
                <p>句子连成段落，行宽大约 34em，点词仍可查释义。词汇栏默认收起。只查阻断理解的词，用方向键翻页；页底可以把本页新词标为已知。</p>
              </article>
              <article>
                <span>精读与跟读</span>
                <h3>分栏、句子、听读</h3>
                <p>宽屏分栏左边是正文、右边是当前句和词卡；窄屏改成正文加底部句子条。句子模式一次只放大一句，译文默认收起。听读条跟着正在播放或你点中的句子。极简模式只保留通栏和沉浸。</p>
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
              <strong>批量标记本页新词</strong>
              <p>
                翻页会保留每个词的等级。想复习的词，可以保存释义或调整等级。确认认识本页剩余蓝词后，可以在页底一次将它们标为已知（4 级）。
              </p>
            </div>
          </div>
        </section>

        <section className="guide-finish">
          <div className="guide-finish__copy">
            <h2>开始阅读</h2>
            <div className="guide-finish__actions">
              <Link to="/lessons?import=1" className="guide-button guide-button--primary">
                导入课程
              </Link>
              <Link to="/settings" className="guide-button guide-button--quiet">
                阅读设置
              </Link>
            </div>
          </div>
        </section>

        <footer className="guide-footer">
          <div>
            <strong>使用提示</strong>
            <p>
              网页导入、在线词典和 TTS 需要网络；认知极简、句子翻译、AI 词组扫描和沉浸式释义
              需要服务端已配置可用的聊天模型。
            </p>
          </div>
          <a href="#top">回到顶部 ↑</a>
        </footer>
      </main>
    </div>
  );
}
