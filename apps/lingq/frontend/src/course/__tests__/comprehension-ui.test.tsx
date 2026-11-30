// @vitest-environment jsdom
// Phase 1–3 前端理解度口径诚实化、四维先验置灰、主瓶颈分流与 1-tap 残差归因/主旨微测 UI 测试。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { cleanup, courses, flush, installDom, noErrors, render } from './harness';
import { initState } from '../store/store';
import type { ComprehensionProfile, LibraryPlan } from '../types';

let dom: ReturnType<typeof installDom>;

async function click(el: Element | null | undefined, waitMs = 60) {
  if (!el) throw new Error('点击目标不存在');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => { setTimeout(r, waitMs); });
  });
}

const q = (root: ParentNode, sel: string) => root.querySelector(sel);
const qa = (root: ParentNode, sel: string) => [...root.querySelectorAll(sel)];

beforeEach(async () => {
  dom = installDom();
  await initState(courses);
});

afterEach(() => {
  cleanup();
  dom.restore();
  vi.restoreAllMocks();
});

function makeProfile(primary: ComprehensionProfile['primaryBottleneck']): ComprehensionProfile {
  return {
    overall: 0.62,
    dimensions: {
      vocab: { blocking: 0.08, basis: 'observed', observations: 3940, coverage: 0.94 },
      grammar: {
        blocking: primary === 'grammar' ? 0.42 : 0.12,
        basis: 'observed',
        observations: 12,
        unseenPatterns: ['尽管 〜にもかかわらず', '不得不 〜ざるを得ない'],
        patternCoverage: 0.55,
      },
      discourse: {
        blocking: primary === 'discourse' ? 0.48 : 0.15,
        basis: 'text_prior',
        observations: 1,
        speechCps: 8.6,
        comfortCps: 6.0,
      },
      domain: {
        blocking: primary === 'domain' ? 0.45 : 0.10,
        basis: 'text_prior',
        observations: 0,
        domains: ['news_econ'],
        familiarity: 0.2,
      },
    },
    primaryBottleneck: primary,
  };
}

function makePlan(primary: ComprehensionProfile['primaryBottleneck']): LibraryPlan {
  return {
    video: { videoId: 'dQw4w9WgXcQ', title: '日経ニュース解説', author: 'NHK' },
    captionWarning: null,
    reader: { available: true, error: null, wordCount: 3940 },
    jev: { available: true, error: null, model: 'jev-test', usage: null, knownSent: 600, knownTruncated: false },
    textDemand: {
      version: 'v1',
      lang: 'ja',
      grammarPatterns: [{ id: 'ja-ni-mo-kakawarazu', label: '尽管 〜にもかかわらず', level: 5, count: 1 }],
      syntaxDemand: 0.72,
      discourseDemand: 0.65,
      speechCps: 8.6,
      domains: ['news_econ'],
      domainDemand: 0.68,
      domainBrief: ['背景导读第一行', '背景导读第二行', '背景导读第三行'],
      source: 'jev',
    },
    comprehensionProfile: makeProfile(primary),
    analysis: {
      coverageBefore: 92,
      coverageAfter: 96,
      keyWords: [
        {
          key: '枠組み',
          surface: '枠組み',
          kind: 'word',
          count: 2,
          readerLevel: 1,
          understands: 0.38,
          vocabCoverage: 0.38,
          effort: 'normal',
          jevSource: 'jev',
          clips: [{ start: 0, end: 4, sentenceIndex: 0 }],
        },
      ],
      alreadyUnderstood: [],
      sentences: [{ text: '政府は新たな枠組みを提案した。', start: 0, duration: 4 }],
      stats: { tokenTotal: 100, knownTokens: 92, ignoredTokens: 0 },
    },
    session: null,
  };
}

describe('Phase 1–3 前端验收：诚实口径、先验置灰、瓶颈分流与反馈信号提交', () => {
  it('词级展示诚实化为「词熟 X%」（不泛称「懂 X%」），observations<3 维度置灰标「先验估计·待校准」', async () => {
    dom.setFetch(async (url: string) => {
      const u = String(url);
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/library/plan')) return json(makePlan('grammar'));
      return json({});
    });
    const { VideoLearnView } = await import('../views/VideoLearnView');
    const page = await render(<VideoLearnView videoId="dQw4w9WgXcQ" lang="ja" />);
    await flush(60);

    const text = page.textContent || '';
    expect(text).toContain('词熟 38%');
    expect(text).not.toMatch(/懂 38%/);
    expect(text).toContain('先验估计·待校准');
    expect(text).toContain('未掌握语法构式切片与结构拆解');
    expect(text).toContain('尽管 〜にもかかわらず');

    const priorDims = qa(page, '.comp-dim.dim-prior');
    expect(priorDims.length).toBe(2); // discourse (obs=1) + domain (obs=0)
  });

  it('主瓶颈分流：discourse 展示 0.75× 慢速听辨入口；domain 展示 3 行中文背景导读', async () => {
    dom.setFetch(async (url: string) => {
      const u = String(url);
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/library/plan')) return json(makePlan('discourse'));
      return json({});
    });
    const { VideoLearnView } = await import('../views/VideoLearnView');
    const p1 = await render(<VideoLearnView videoId="dQw4w9WgXcQ" lang="ja" />);
    await flush(60);
    expect(p1.textContent).toContain('0.75× 慢速切片听辨与影子跟读');
    cleanup();

    dom.setFetch(async (url: string) => {
      const u = String(url);
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/library/plan')) return json(makePlan('domain'));
      return json({});
    });
    const p2 = await render(<VideoLearnView videoId="dQw4w9WgXcQ" lang="ja" />);
    await flush(60);
    expect(p2.textContent).toContain('先读 3 行中文背景导读');
    expect(p2.textContent).toContain('背景导读第一行');
  });

  it('二刷 1-tap 回执 + 条件残差归因（高词汇覆盖且 y<=0.55 自动展开）+ 主旨微测 + 全量信号提交', async () => {
    const postedSessions: Array<Record<string, unknown>> = [];
    dom.setFetch(async (url: string, opts: RequestInit = {}) => {
      const u = String(url);
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/library/plan')) return json(makePlan('grammar'));
      if (u.includes('/api/library/gist-quiz/answer') && opts.method === 'POST') {
        return json({ correct: true, answerIndex: 1, explanation: '主旨准确', y: 1 });
      }
      if (u.includes('/api/library/gist-quiz')) {
        return json({
          quiz: {
            id: 'dQw4w9WgXcQ', lang: 'ja',
            question: '这段新闻的核心观点是什么？',
            options: ['选项A', '选项B', '选项C', '选项D'],
            source: 'heuristic', cached: false,
          },
        });
      }
      if (u.includes('/api/progress/video-session') && opts.method === 'POST') {
        postedSessions.push(JSON.parse(String(opts.body)));
        return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 10, dailyGoal: 1, todayCount: 1 } } });
      }
      return json({});
    });

    const { VideoLearnView } = await import('../views/VideoLearnView');
    const page = await render(<VideoLearnView videoId="dQw4w9WgXcQ" lang="ja" />);
    await flush(60);

    // 进入二刷验收
    await click(qa(page, 'button').find((b) => b.textContent?.includes('直接看视频')));
    await flush(30);

    // 初始未选回执时不展开残差归因
    expect(q(page, '[data-testid="residual-attribution"]')).toBeNull();

    // 选择「懂一半 (50%)」且本片 vocabCoverage >= 0.85 → 自动展开条件残差归因
    await click(qa(page, 'button').find((b) => b.textContent?.includes('懂一半')));
    await flush(20);
    expect(q(page, '[data-testid="residual-attribution"]')).not.toBeNull();

    // 勾选「句式/语法绕」与「语速太快/连读」
    await click(qa(page, 'button').find((b) => b.textContent?.includes('句式/语法绕')));
    await click(qa(page, 'button').find((b) => b.textContent?.includes('语速太快/连读')));

    // 触发可选中文主旨微测并作答
    await click(qa(page, 'button').find((b) => b.textContent?.includes('测一道中文主旨题')));
    await flush(40);
    expect(page.textContent).toContain('这段新闻的核心观点是什么？');
    await click(qa(page, '.gist-box .option')[1]);
    await flush(40);
    expect(page.textContent).toContain('回答正确');

    // 点击完成学习并断言提交负载
    await click(qa(page, 'button').find((b) => b.textContent === '完成学习'), 100);
    expect(postedSessions).toHaveLength(1);
    expect(postedSessions[0].rewatchRating).toBe(0.5);
    expect(postedSessions[0].attribution).toEqual(['grammar', 'speed']);
    expect(postedSessions[0].rewatchMode).toBe('captions');
    expect(postedSessions[0].gistQuiz).toEqual({ correct: true, selectedIndex: 1 });
    expect(postedSessions[0].predictedOverall).toBe(0.62);
    noErrors('comprehension UI loop', dom.errors);
  });
});
