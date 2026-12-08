// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReaderPage from './ReaderPage';
import ReviewPage from './ReviewPage';
import StatsPage from './StatsPage';
import WritingPage from './WritingPage';
import { resetWritingState } from '../utils/writing-store';

vi.hoisted(() => { window.matchMedia = vi.fn().mockReturnValue({ matches:false, addEventListener:vi.fn(), removeEventListener:vi.fn() }); });
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  resetWritingState();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function open(path: string, route: string, element: React.ReactElement) {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path={route} element={element}/></Routes></MemoryRouter>));
}
function button(label: string) {
  const element = [...host.querySelectorAll('button')].find(el => el.textContent?.includes(label));
  if (!element) throw new Error('missing button: '+label);
  return element;
}

it('opens words with their saved levels and definitions while review and phrase requests are pending', async () => {
  const delayed: (() => void)[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) return Response.json({ id: 'a', language: 'german', title: 'Text',
      tokens: [{ text: 'Bank', position: 0, sentenceIndex: 0 }] });
    if (url.endsWith('/words/german?lessonId=a')) return Response.json([{ text: 'Bank', level: 4, definitions: ['已保存'] }]);
    if (url.includes('/phrases/') || url.includes('/review/')) {
      return new Promise<Response>(resolve => delayed.push(() => resolve(Response.json(url.includes('/phrases/') ? [] : { count: 0 }))));
    }
    return Response.json(url.includes('/dictionary/') ? [] : {});
  });
  await open('/lessons/a','/lessons/:id',<ReaderPage/>);
  expect(delayed).toHaveLength(2);
  expect(host.querySelector('.reader-topbar-progress')?.textContent).toBe('100%');
  await act(async () => host.querySelector<HTMLElement>('.reader-token')!.click());
  expect(host.querySelector('.reader-card-area')?.textContent).toContain('已保存');
  await act(async () => delayed.forEach(finish => finish()));
});

it.each([true, false])('waits for the reading preference before requesting a dictionary (immersion %s)', async immersion => {
  let finish!: (response: Response) => void;
  const settings = new Promise<Response>(resolve => { finish = resolve; });
  const dictionary: string[] = [];
  const pending = new Map<string, (response: Response) => void>();
  const words = ['Baum', 'Dorf'];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) return Response.json({ id: 'a', language: 'german', title: 'Text',
      tokens: words.map((text, position) => ({ text, position, sentenceIndex: 0 })) });
    if (url.endsWith('/words/german?lessonId=a')) return Response.json(words.map(text => ({ text, level: 4, definitions: [] })));
    if (url.endsWith('/settings/immersion/german')) return settings;
    if (url.includes('/definition?')) return Response.json({ definition: 'Erklärung' });
    if (url.includes('/dictionary/')) {
      const word = url.split('/').pop()!;
      dictionary.push(word);
      return new Promise<Response>(resolve => pending.set(word, resolve));
    }
    return Response.json(url.includes('/phrases/') ? [] : {});
  });
  await open('/lessons/a','/lessons/:id',<ReaderPage/>);
  const select = (index: number) => act(async () => host.querySelectorAll<HTMLElement>('.reader-token')[index].click());
  const reveal = () => act(async () => button('查看母语释义').click());
  const result = (word: string) => Response.json([{ source: 'fixture', type: 'api', definitions: [word + '释义'] }]);
  await select(0);
  expect(host.textContent).toContain('正在读取词卡设置');
  expect(dictionary).toEqual([]);
  // A failed settings read falls back to the normal card.
  await act(async () => finish(immersion ? Response.json({ enabled: true }) : new Response(null, { status: 503 })));
  if (immersion) {
    expect(host.textContent).toContain('Erklärung');
    expect(dictionary).toEqual([]);
    await reveal();
  }
  expect(dictionary).toEqual(['Baum']);
  await select(1);
  if (immersion) {
    expect(dictionary).toEqual(['Baum']);
    await reveal();
  }
  expect(dictionary).toEqual(words);
  await act(async () => pending.get('Dorf')!(result('Dorf')));
  await act(async () => pending.get('Baum')!(result('Baum')));
  expect(host.textContent).toContain('Dorf释义');
  expect(host.textContent).not.toContain('Baum释义');
  await select(0);
  if (immersion) {
    expect(dictionary).toEqual(words);
    await reveal();
  }
  await act(async () => pending.get('Baum')!(result('Baum')));
  expect(host.textContent).toContain('Baum释义');
  expect(host.textContent).not.toContain('Dorf释义');
});

it.each([true, false])('allows explicit dictionary access and retry while preferences are pending (eventual immersion %s)', async enabled => {
  const settings: ((value: Response) => void)[] = [];
  const queries: string[] = [];
  const targetRequests: string[] = [];
  const words = ['Baum', 'Dorf'];
  vi.stubGlobal('fetch', async (url: string) => {
    if (/\/lessons\/[ab]$/.test(url)) return Response.json({ id: url.slice(-1), title: 'Text', language: 'german',
      tokens: words.map((text, position) => ({ text, position, sentenceIndex: 0 })) });
    if (url.includes('/words/')) return Response.json(words.map(text => ({ text, level: 4, definitions: [] })));
    if (url.endsWith('/settings/immersion/german')) return new Promise<Response>(resolve => settings.push(resolve));
    if (url.includes('/definition?')) {
      targetRequests.push(url);
      return Response.json({ definition: 'Erklärung' });
    }
    if (url.includes('/dictionary/')) {
      const query = url.split('/').pop()!;
      queries.push(query);
      const result = queries.length === 1 ? { error: 'fixture error' } : { definitions: [query.split('?')[0] + '释义'] };
      return Response.json([{ source: 'fixture', type: 'api', ...result }]);
    }
    return Response.json(url.includes('/phrases/') ? [] : {});
  });
  await act(async () => root.render(<MemoryRouter initialEntries={['/lessons/a']}>
    <Link to="/lessons/b">下一课</Link><Routes><Route path="/lessons/:id" element={<ReaderPage/>}/></Routes>
  </MemoryRouter>));
  const select = (index: number) => act(async () => host.querySelectorAll<HTMLElement>('.reader-token')[index].click());
  const click = (label: string) => act(async () => button(label).click());
  await select(0);
  expect(queries).toEqual([]);
  await click('查看母语释义');
  await click('重试词典查询');
  expect(host.textContent).toContain('Baum释义');
  expect(host.textContent).toContain('正在读取词卡设置');
  await select(1);
  expect(host.textContent).not.toContain('Baum释义');
  expect(queries).toEqual(['Baum', 'Baum?retry=1']);
  await act(async () => host.querySelector<HTMLElement>('a[href="/lessons/b"]')!.click());
  await select(1);
  await click('查看母语释义');
  expect(host.textContent).toContain('Dorf释义');
  await act(async () => settings[0](Response.json({ enabled: !enabled })));
  expect(host.textContent).toContain('正在读取词卡设置');
  expect(targetRequests).toHaveLength(0);
  await act(async () => settings[1](Response.json({ enabled })));
  expect(host.textContent).not.toContain('正在读取词卡设置');
  expect(host.textContent).toContain('Dorf释义');
  expect(host.textContent).not.toContain('Baum释义');
  expect(queries).toEqual(['Baum', 'Baum?retry=1', 'Dorf']);
  expect(targetRequests).toHaveLength(enabled ? 1 : 0);
});

it('isolates slow translations across sentences and discards cached translations on leaving a lesson', async () => {
  const words = ['Baum', 'Dorf'];
  const calls: string[] = [];
  const replies = new Map<string, (response: Response) => void>();
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) return Response.json({ id: 'a', language: 'german', title: 'Text',
      tokens: words.map((text, position) => ({ text, position, sentenceIndex: position })) });
    if (url.includes('/translate/')) {
      const word = new URL(url, 'http://localhost').searchParams.get('text')!;
      calls.push(word);
      return new Promise<Response>(resolve => replies.set(word, resolve));
    }
    return Response.json(url.includes('/phrases/') || url.includes('/words/') ? [] : {});
  });
  const enter = () => open('/lessons/a','/lessons/:id',<ReaderPage/>);
  const click = (label: string) => act(async () => button(label).click());
  const move = async (label: string) => {
    vi.useFakeTimers();
    try {
      await act(async () => {
        host.querySelector<HTMLElement>(`.reader-sentence-view [aria-label="${label}"]`)!.click();
        await vi.advanceTimersByTimeAsync(200);
      });
    } finally {
      vi.useRealTimers();
    }
  };
  const reply = (word: string) => act(async () => replies.get(word)!(Response.json({ translation: word + '译文' })));
  await enter();
  await click('句子');
  await act(async () => {
    const translate = button('翻译');
    translate.click();
    translate.click();
  });
  await move('下一句');
  await click('翻译');
  await reply('Dorf');
  await reply('Baum');
  expect(host.querySelector('.reader-sentence-view')?.textContent).toContain('Dorf译文');
  expect(host.textContent).not.toContain('Baum译文');
  await move('上一句');
  await click('翻译');
  expect(host.textContent).toContain('Baum译文');
  expect(calls).toEqual(words);
  await act(async () => root.render(null));
  await enter();
  await click('句子');
  await click('翻译');
  expect(calls).toEqual([...words, 'Baum']);
  await reply('Baum');
});

it('keeps identical text scoped to the current lesson, language and authenticated session', async () => {
  const user = (id: string) => ({ id, username: id, role: 'member' as const, status: 'active' as const,
    createdAt: '2026-01-01', updatedAt: '2026-01-01' });
  let owner = 'first';
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/auth/logout')) return Response.json({});
    if (url.endsWith('/auth/login')) { owner = 'second'; return Response.json({ user: user(owner) }); }
    if (url.match(/\/lessons\/(de1|de2|it)$/)) return Response.json({ id: url.split('/').pop(), title: 'Text',
      language: url.endsWith('/it') ? 'italian' : 'german', tokens: [{ text: 'Bank', position: 0, sentenceIndex: 0 }] });
    if (url.includes('/translate/')) {
      calls.push(owner + ':' + url.split('/translate/')[1]);
      return Response.json({ translation: '译文 ' + calls.length });
    }
    return Response.json(url.includes('/phrases/') || url.includes('/words/') ? [] : {});
  });
  function Session() {
    const auth = useAuth();
    if (!auth.user) return <button onClick={() => auth.login('second', 'fixture')}>测试登录</button>;
    return <>
      <button onClick={() => auth.logout()}>测试退出</button>
      {['de1', 'de2', 'it'].map(id => <Link key={id} to={'/lessons/' + id}>{id}</Link>)}
      <Routes><Route path="/lessons/:id" element={<ReaderPage/>}/></Routes>
    </>;
  }
  await act(async () => root.render(
    <AuthProvider initialAuth={{ user: user(owner), setupRequired: false }}>
      <MemoryRouter initialEntries={['/lessons/de1']}><Session/></MemoryRouter>
    </AuthProvider>
  ));
  const click = (label: string) => act(async () => button(label).click());
  const translate = async (count: number) => {
    await click('句子');
    await click('翻译');
    expect(host.textContent).toContain('译文 ' + count);
  };
  await translate(1);
  for (const [id, count] of [['de2', 2], ['it', 3]] as const) {
    await act(async () => host.querySelector<HTMLElement>(`a[href="/lessons/${id}"]`)!.click());
    await translate(count);
  }
  await click('测试退出');
  expect(host.querySelector('.reader-page')).toBeNull();
  await click('测试登录');
  await translate(4);
  expect(calls).toEqual(['first:german?text=Bank', 'first:german?text=Bank', 'first:italian?text=Bank', 'second:italian?text=Bank']);
});

it('uses the language-wide word endpoint when this browser is switched back', async () => {
  localStorage.setItem('reader.lessonWords', '0');
  const wordUrls: string[] = [];
  try {
    vi.stubGlobal('fetch', async (url:string) => {
      if (url.endsWith('/lessons/a')) return Response.json({ id:'a', language:'german', title:'Test',
        tokens:[{ text:'Haus', position:0, sentenceIndex:0 }] });
      if (url.includes('/words/')) { wordUrls.push(url); return Response.json([{ text:'Haus', level:4, definitions:[] }]); }
      return Response.json(url.includes('/phrases/') ? [] : {});
    });
    await open('/lessons/a','/lessons/:id',<ReaderPage/>);
    expect(wordUrls).toEqual(['/reader/api/words/german']);
    expect(host.querySelector('.reader-topbar-progress')?.textContent).toBe('100%');
  } finally { localStorage.removeItem('reader.lessonWords'); }
});

it('shows the selected occurrence and sends its position on dictionary save', async () => {
  const posts: unknown[] = [];
  const tokens = ['Erste','Bank','.','Zweite','Bank','.'].map((text,position) => ({
    text,position,sentenceIndex:position<3?0:1,reading:position===4?'second-reading':'first-reading',
    partOfSpeech: position===4 ? 'second-pos' : 'first-pos',
  }));
  vi.stubGlobal('fetch', async (url:string, options?:RequestInit) => {
    if (url.endsWith('/lessons/a')) return Response.json({id:'a',language:'german',title:'Test',tokens});
    if (url.includes('/dictionary/')) return Response.json([{type:'api',source:'fixture',definitions:['银行']}]);
    if (url.endsWith('/definition')) posts.push(JSON.parse(String(options?.body)));
    return Response.json(url.endsWith('/words/german?lessonId=a') || url.includes('/phrases/') ? [] : {});
  });
  await open('/lessons/a','/lessons/:id',<ReaderPage/>);
  const banks = [...host.querySelectorAll<HTMLElement>('.reader-token')].filter(el => el.textContent?.trim()==='Bank');
  await act(async () => banks[1].click());
  expect([...host.querySelectorAll('p')].some(p=>p.textContent === 'Zweite Bank.')).toBe(true);
  expect(banks.map(el=>el.getAttribute('aria-pressed'))).toEqual(['false','true']);
  expect(host.querySelector('.reader-card-area')?.textContent).toContain('second-reading');
  expect(host.querySelector('.reader-card-area')?.textContent).toContain('second-pos');
  await act(async () => button('使用此释义').click());
  expect(posts).toEqual([{language:'german',definition:'银行',origin:{lessonId:'a',position:4}}]);
});

it('keeps dictionary errors out of save actions and retries failed lookups', async () => {
  let attempts=0;
  vi.stubGlobal('fetch',async (url:string) => {
    if (url.endsWith('/lessons/a')) return Response.json({id:'a',language:'german',title:'Test',tokens:[{text:'Bank',position:0,sentenceIndex:0}]});
    if (url.includes('/dictionary/')) return Response.json([++attempts === 1
      ? {type:'api',source:'fixture',definitions:[],error:'暂时离线'}
      : {type:'api',source:'fixture',definitions:['银行']}]);
    return Response.json(url.endsWith('/words/german?lessonId=a') || url.includes('/phrases/') ? [] : {});
  });
  await open('/lessons/a','/lessons/:id',<ReaderPage/>);
  await act(async()=>host.querySelector<HTMLElement>('.reader-token')!.click());
  expect(host.textContent).toContain('暂时离线');
  expect(host.textContent).not.toContain('使用此释义');
  await act(async()=>button('重试').click());
  expect(button('使用此释义')).toBeDefined();
});

it('shows a vocabulary question when a historical cloze card has no context', async () => {
  vi.stubGlobal('fetch',async()=>Response.json([{word:'Bank',level:2,contextSentence:'',definition:'银行',nextReviewDate:'2000-01-01'}]));
  await open('/review/german','/review/:language',<ReviewPage/>);
  await act(async()=>button('挖空').click());
  expect(host.textContent).toContain('Bank');
  expect([...host.querySelectorAll('p')].some(p=>p.textContent==='______')).toBe(false);
});

it('displays a statistics load error and retries to a genuine zero', async () => {
  let offline = true;
  vi.stubGlobal('fetch',async(url:string)=>offline?Response.json({},{status:503})
    :Response.json(url.includes('/lessons/summary')?{items:[],nextCursor:null}:url.includes('/lessons/counts')?{}:{knownWordsCount:0,distribution:{total:0,level1:0,level2:0,level3:0,level4:0,level5:0}}));
  await open('/stats','/stats',<StatsPage/>);
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(host.querySelector('.stats-dashboard')).toBeNull();
  offline = false;
  await act(async()=>button('重试').click());
  expect(host.querySelector('.stats-dashboard')).not.toBeNull();
});

it.each(['prompt', 'submit'])('clears the old writing draft and discards late %s on language switch',async(operation)=>{
  let release!: (value: Response)=>void;
  vi.stubGlobal('fetch', async (url:string) => {
    if (url.includes('/submit') || (operation === 'prompt' && url.includes('/prompt?'))) {
      return new Promise<Response>(resolve=>{release=resolve;});
    }
    if (url.includes('/prompt?')) return Response.json({id:'old',language:'german',instruction:'German task'});
    return Response.json(url.includes('/stats?')?{wordCount:0,dimensionDistribution:{},trend:[]}:[]);
  });
  await open('/writing?language=german','/writing',<WritingPage/>);
  const draft=host.querySelector('textarea')!;
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(draft,'Deutscher Satz');draft.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>button('获取练习').click());
  if (operation === 'submit') await act(async()=>button('提交并获得反馈').click());
  await act(async()=>{const selector=host.querySelector('select')!;selector.value='japanese';selector.dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>release(Response.json(operation === 'prompt'
    ? {id:'old',language:'german',instruction:'Late german task'}
    : {record:{id:'record',language:'german',draft:'German record',feedback:[]}})));
  expect(draft.value).toBe('');
  expect(host.textContent).not.toContain('Late german task');
  expect(host.textContent).not.toContain('German task');
  expect(host.textContent).not.toContain('这次表达已经很清楚');
});

it('renders the Jev understanding probability under the level row in CardArea', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) return Response.json({ id: 'a', language: 'japanese', title: 'Text',
      tokens: [{ text: 'ナイキ', position: 0, sentenceIndex: 0, partOfSpeech: '名詞' }] });
    if (url.endsWith('/words/japanese?lessonId=a')) return Response.json([]);
    if (url.includes('/comprehension/japanese/')) {
      return Response.json({
        word: 'ナイキ',
        language: 'japanese',
        understands: 0.78,
        effort: 'light',
        source: 'jev',
        model: 'jev-1.14.0',
        available: true,
        error: null,
      });
    }
    if (url.includes('/dictionary/') || url.includes('/phrases/')) return Response.json([]);
    return Response.json({});
  });
  await open('/lessons/a', '/lessons/:id', <ReaderPage />);
  await act(async () => host.querySelector<HTMLElement>('.reader-token')!.click());
  const card = host.querySelector('.reader-card-area');
  expect(card?.textContent).toContain('理解概率');
  expect(card?.querySelector('[data-testid="word-comprehension-prob"]')?.textContent).toBe('78%');
  expect(card?.textContent).toContain('Jev');
});

it('auto-loads frozen snapshot blockers on lesson open, drops 熟词清理 UI, and supports quiet 刷新卡点', async () => {
  const recomputeCalls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/lessons/a')) {
      return Response.json({
        id: 'a',
        language: 'japanese',
        title: '創業の物語',
        tokens: [
          { text: 'に', position: 0, sentenceIndex: 0, partOfSpeech: '助詞' },
          { text: '大学', position: 1, sentenceIndex: 0, partOfSpeech: '名詞' },
          { text: '創業', position: 2, sentenceIndex: 0, partOfSpeech: '名詞' },
          { text: '既知', position: 3, sentenceIndex: 0, partOfSpeech: '名詞' },
        ],
      });
    }
    if (url.endsWith('/words/japanese?lessonId=a')) {
      return Response.json([
        { text: '創業', level: 2, definitions: ['founding'] },
        { text: '既知', level: 4, definitions: ['known'] },
      ]);
    }
    if (url.endsWith('/lessons/a/blockers')) {
      return Response.json({
        lessonId: 'a',
        status: 'ready',
        recomputing: false,
        source: 'jev',
        model: 'jev-1.14.0',
        vocabVersion: 1,
        algoVersion: 'blocker-v1',
        ruleVersion: 'rule-v1',
        computedAt: '2026-11-30T10:00:00.000Z',
        blockers: [
          { word: '創業', understands: 0.25, calibratedUnderstands: 0.25, impact: 0.88, effort: 'intensive' },
        ],
      });
    }
    if (url.endsWith('/lessons/a/blockers/recompute') && init?.method === 'POST') {
      recomputeCalls.push(url);
      return Response.json({ queued: true, recomputing: true });
    }
    if (url.includes('/dictionary/') || url.includes('/phrases/')) return Response.json([]);
    return Response.json({});
  });

  await open('/lessons/a', '/lessons/:id', <ReaderPage />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(async () => host.querySelector<HTMLElement>('[aria-label="展开词汇面板"]')!.click());

  const panel = host.querySelector('.reader-word-list')!;
  expect(panel.textContent).not.toContain('熟词清理');
  expect(panel.textContent).not.toContain('≥75%');
  expect(panel.textContent).not.toContain('Jev 筛高把握新词');

  // Snapshot blocker auto-highlights in ArticleArea and renders in 🎯 卡点 tab
  const blockerToken = host.querySelector<HTMLElement>('.reader-token[data-key-blocker="true"]');
  expect(blockerToken?.textContent).toBe('創業');
  expect(panel.textContent).toContain('創業');
  expect(panel.textContent).toContain('影响全文 88%');
  expect(panel.textContent).toContain('25%');

  // Quiet manual refresh triggers POST /lessons/a/blockers/recompute
  await act(async () => button('刷新卡点').click());
  expect(recomputeCalls).toHaveLength(1);
});

it('keeps frozen snapshot blockers immutable when single-word Jev returns >= 60% in CardArea', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) {
      return Response.json({
        id: 'a',
        language: 'german',
        title: 'Universität',
        tokens: [
          { text: 'Universität', position: 0, sentenceIndex: 0, partOfSpeech: 'NOUN' },
          { text: 'Straße', position: 1, sentenceIndex: 0, partOfSpeech: 'NOUN' },
        ],
      });
    }
    if (url.endsWith('/words/german?lessonId=a')) return Response.json([]);
    if (url.endsWith('/lessons/a/blockers')) {
      return Response.json({
        lessonId: 'a',
        status: 'ready',
        recomputing: false,
        source: 'jev',
        model: 'jev-1.14.0',
        vocabVersion: 1,
        algoVersion: 'blocker-v1',
        ruleVersion: 'rule-v1',
        computedAt: '2026-11-30T10:00:00.000Z',
        blockers: [
          { word: 'Universität', understands: 0.35, calibratedUnderstands: 0.35, impact: 0.85, effort: 'intensive' },
          { word: 'Straße', understands: 0.40, calibratedUnderstands: 0.40, impact: 0.82, effort: 'intensive' },
        ],
      });
    }
    if (url.includes('/comprehension/german/Universität') || url.includes(`/comprehension/german/${encodeURIComponent('Universität')}`)) {
      return Response.json({
        word: 'Universität', language: 'german', understands: 0.78, effort: 'light',
        source: 'jev', model: 'jev-1.14.0', available: true, error: null,
      });
    }
    if (url.includes('/dictionary/') || url.includes('/phrases/')) return Response.json([]);
    return Response.json({});
  });

  await open('/lessons/a', '/lessons/:id', <ReaderPage />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

  const blockersBefore = [...host.querySelectorAll<HTMLElement>('.reader-token[data-key-blocker="true"]')];
  expect(blockersBefore.map(el => el.textContent)).toEqual(['Universität', 'Straße']);

  // Single-word Jev displays 78% on CardArea, but NEVER removes Universität from frozen blockers
  await act(async () => blockersBefore[0].click());
  expect(host.querySelector('[data-testid="word-comprehension-prob"]')?.textContent).toBe('78%');
  expect(host.querySelector('.reader-card-area')?.textContent).toContain('重点学习：不理解此词会影响全文理解（影响度 85%）');
  const blockersAfter = [...host.querySelectorAll<HTMLElement>('.reader-token[data-key-blocker="true"]')];
  expect(blockersAfter.map(el => el.textContent)).toEqual(['Universität', 'Straße']);
  await act(async () => host.querySelector<HTMLElement>('[aria-label="展开词汇面板"]')!.click());
  expect(host.querySelector('.reader-word-list')?.textContent).toContain('重点卡点 2 词');
});

it('keeps mixed-case German homographs (Gehen/gehen) case-distinct across ArticleArea, CardArea, and WordListPanel', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) {
      return Response.json({
        id: 'a',
        language: 'german',
        title: 'Gehen und gehen',
        tokens: [
          { text: 'Gehen', position: 0, sentenceIndex: 0, partOfSpeech: 'VERB' },
          { text: 'gehen', position: 1, sentenceIndex: 0, partOfSpeech: 'VERB' },
        ],
      });
    }
    if (url.endsWith('/words/german?lessonId=a')) return Response.json([]);
    if (url.endsWith('/lessons/a/blockers')) {
      return Response.json({
        lessonId: 'a',
        status: 'ready',
        recomputing: false,
        source: 'jev',
        model: 'jev-1.14.0',
        vocabVersion: 1,
        algoVersion: 'blocker-v1',
        ruleVersion: 'rule-v1',
        computedAt: '2026-11-30T10:00:00.000Z',
        blockers: [
          { word: 'Gehen', understands: 0.35, calibratedUnderstands: 0.35, impact: 0.85, effort: 'intensive' },
        ],
      });
    }
    if (url.includes('/comprehension/german/gehen')) {
      return Response.json({
        word: 'gehen', language: 'german', understands: 0.82, effort: 'light',
        source: 'jev', model: 'jev-1.14.0', available: true, error: null,
      });
    }
    if (url.includes('/dictionary/') || url.includes('/phrases/')) return Response.json([]);
    return Response.json({});
  });

  await open('/lessons/a', '/lessons/:id', <ReaderPage />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

  const articleTokens = [...host.querySelectorAll<HTMLElement>('.reader-token')];
  const tokenByText = (t: string) => articleTokens.find(el => el.textContent === t)!;
  expect([...host.querySelectorAll<HTMLElement>('.reader-token[data-key-blocker="true"]')].map(el => el.textContent)).toEqual(['Gehen']);

  await act(async () => tokenByText('gehen').click());
  expect(host.querySelector('[data-testid="word-comprehension-prob"]')?.textContent).toBe('82%');
  expect(host.querySelector('.reader-card-area')?.textContent).not.toContain('重点学习：不理解此词会影响全文理解');
  expect([...host.querySelectorAll<HTMLElement>('.reader-token[data-key-blocker="true"]')].map(el => el.textContent)).toEqual(['Gehen']);
});

it('seamlessly swaps blockers and shows a quiet notice when background recompute completes', async () => {
  vi.useFakeTimers();
  let pollCount = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) {
      return Response.json({
        id: 'a',
        language: 'japanese',
        title: '創業の物語',
        tokens: [
          { text: '創業', position: 0, sentenceIndex: 0, partOfSpeech: '名詞' },
          { text: '挑戦', position: 1, sentenceIndex: 0, partOfSpeech: '名詞' },
        ],
      });
    }
    if (url.endsWith('/words/japanese?lessonId=a')) return Response.json([]);
    if (url.endsWith('/lessons/a/blockers')) {
      pollCount += 1;
      if (pollCount === 1) {
        return Response.json({
          lessonId: 'a',
          status: 'ready',
          recomputing: true,
          source: 'jev',
          model: 'jev-1.14.0',
          vocabVersion: 1,
          algoVersion: 'blocker-v1',
          ruleVersion: 'rule-v1',
          computedAt: '2026-11-30T10:00:00.000Z',
          blockers: [
            { word: '創業', understands: 0.3, calibratedUnderstands: 0.3, impact: 0.85, effort: 'intensive' },
          ],
        });
      }
      return Response.json({
        lessonId: 'a',
        status: 'ready',
        recomputing: false,
        source: 'jev',
        model: 'jev-1.14.0',
        vocabVersion: 2,
        algoVersion: 'blocker-v1',
        ruleVersion: 'rule-v1',
        computedAt: '2026-11-30T10:00:05.000Z',
        blockers: [
          { word: '挑戦', understands: 0.32, calibratedUnderstands: 0.32, impact: 0.88, effort: 'intensive' },
        ],
      });
    }
    if (url.includes('/dictionary/') || url.includes('/phrases/')) return Response.json([]);
    return Response.json({});
  });

  try {
    await open('/lessons/a', '/lessons/:id', <ReaderPage />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect([...host.querySelectorAll<HTMLElement>('.reader-token[data-key-blocker="true"]')].map(el => el.textContent)).toEqual(['創業']);

    await act(async () => {
      vi.advanceTimersByTime(2500);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect([...host.querySelectorAll<HTMLElement>('.reader-token[data-key-blocker="true"]')].map(el => el.textContent)).toEqual(['挑戦']);
    expect(host.querySelector('[data-testid="blocker-updated-notice"]')?.textContent).toBe('卡点已按当前词库更新');
  } finally {
    vi.useRealTimers();
  }
});

it('marks ripe seed companions in the article, shows the 老熟人 tooltip and the 它的轨迹 card section', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) return Response.json({ id: 'a', language: 'japanese', title: 'Text',
      tokens: [{ text: '吊り革', position: 0, sentenceIndex: 0, partOfSpeech: '名詞' }, { text: '傘', position: 1, sentenceIndex: 0, partOfSpeech: '名詞' }] });
    if (url.endsWith('/words/japanese?lessonId=a')) return Response.json([{ text: '吊り革', level: 2, definitions: [] }, { text: '傘', level: 2, definitions: [] }]);
    if (url.includes('/lessons/a/seeds')) return Response.json({
      lessonId: 'a',
      seeds: [{
        word: '吊り革', seedState: 'reunion', seedCarriedAt: '2026-11-29T00:00:00.000Z',
        seedMetCount: 1, seedContext: '吊り革につかまる。', seedLessonId: 'l-1', originLessonTitle: '朝の満員電車',
      }],
    });
    if (url.includes('/seeds/companions')) return Response.json({ items: [{
      word: '吊り革', language: 'japanese', state: 'captured', originLessonId: 'l-1',
      originLessonTitle: '朝の満員電車', originSentence: '吊り革につかまる。', carriedAt: '2026-11-01T00:00:00.000Z',
      seedMetCount: 1, reunionCount: 1, capturedAt: '2026-11-29T00:00:00.000Z',
      recentReunions: [{ lessonId: 'a', lessonTitle: 'Text', firedAt: '2026-11-29T00:00:00.000Z' }],
    }] });
    if (url.includes('/dictionary/') || url.includes('/phrases/') || url.includes('/review/')) return Response.json([]);
    return Response.json({});
  });
  await open('/lessons/a', '/lessons/:id', <ReaderPage />);
  // The seed/companion fetches resolve after the first render.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

  // Only the ripe companion is marked; '傘' (not a companion) stays unmarked.
  const marked = [...host.querySelectorAll<HTMLElement>('.reader-token[data-seed="1"]')].map(el => el.textContent);
  expect(marked).toEqual(['吊り革']);
  // Tooltip first line carries M月D日 and the origin lesson title.
  expect(host.querySelector<HTMLElement>('.reader-token[data-seed="1"]')!.title).toBe('🌱 老熟人 · 11月29日 在《朝の満員電車》');

  // The word card gains the collapsible lineage section with all four fields.
  await act(async () => host.querySelector<HTMLElement>('.reader-token[data-seed="1"]')!.click());
  const card = host.querySelector('.reader-card-area')!;
  await act(async () => { [...card.querySelectorAll<HTMLElement>('button')].find(b => b.textContent === '它的轨迹')!.click(); });
  const lineage = card.textContent!;
  expect(lineage).toContain('结识 11月1日 · 《朝の満員電車》');
  expect(lineage).toContain('吊り革につかまる。');
  expect(lineage).toContain('第 2 篇');
  expect(lineage).toContain('收服 11月29日');
  expect(lineage).toContain('重逢 11月29日《Text》');
});

it('fires an idempotent aha capture after 600ms of hovering a ripe companion', async () => {
  vi.useFakeTimers();
  const captureCalls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/lessons/a')) return Response.json({ id: 'a', language: 'japanese', title: 'Text',
      tokens: [{ text: '吊り革', position: 0, sentenceIndex: 0, partOfSpeech: '名詞' }] });
    if (url.endsWith('/words/japanese?lessonId=a')) return Response.json([{ text: '吊り革', level: 2, definitions: [] }]);
    if (url.includes('/lessons/a/seeds')) return Response.json({
      lessonId: 'a',
      seeds: [{
        word: '吊り革', seedState: 'reunion', seedCarriedAt: '2026-11-29T00:00:00.000Z',
        seedMetCount: 1, seedLessonId: 'l-1', originLessonTitle: '朝の満員電車',
      }],
    });
    if (url.includes('/seeds/capture')) {
      captureCalls.push(String(init?.body || ''));
      return Response.json({ captured: true, lineage: { word: '吊り革', language: 'japanese', originLessonId: 'l-1', originLessonTitle: '朝の満員電車', originSentence: null, carriedAt: '2026-11-29T00:00:00.000Z', reunionLessonId: 'a', reunionAt: null, capturedAt: '2026-11-29T00:00:00.000Z', reunionCount: 1, seedMetCount: 1 } });
    }
    if (url.includes('/dictionary/') || url.includes('/phrases/') || url.includes('/review/')) return Response.json([]);
    return Response.json({});
  });
  try {
    await open('/lessons/a', '/lessons/:id', <ReaderPage />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const token = host.querySelector<HTMLElement>('.reader-token[data-seed="1"]')!;
    expect(token).toBeTruthy();
    await act(async () => { token.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    // Nothing before the confirm window elapses.
    await act(async () => { vi.advanceTimersByTime(599); });
    expect(captureCalls).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(2); });
    expect(captureCalls).toHaveLength(1);
    expect(captureCalls[0]).toContain('"word":"吊り革"');
    expect(captureCalls[0]).toContain('"lessonId":"a"');
    expect(captureCalls[0]).toContain('"metCount":1');
    expect(captureCalls[0]).toContain('"channel":"toast"');
    // The captured companion leaves the seed pool: no more marking, no second call.
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(captureCalls).toHaveLength(1);
    expect([...host.querySelectorAll<HTMLElement>('.reader-token[data-seed="1"]')]).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});
