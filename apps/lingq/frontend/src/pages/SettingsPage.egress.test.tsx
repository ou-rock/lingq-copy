// @vitest-environment jsdom
// 第二批：设置页「出站线路」卡片——出口模式 + 最近一次出站结果 + 真实错误码。
// mock api/client，不触网；旧后端（无 egress 字段）时卡片不渲染。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import SettingsPage, { egressSummaryLines } from './SettingsPage';
import { getAiConfig } from '../api/client';
import type { AiEgressStatus } from '../api/client';

// dark-mode 在模块顶层就查询 matchMedia（早于 beforeEach），必须在 import 前 stub。
vi.hoisted(() => {
  const w = (globalThis as unknown as { window?: Window }).window;
  if (w && !w.matchMedia) {
    w.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof w.matchMedia;
  }
});

vi.mock('../api/client', () => ({
  getImmersionSettings: vi.fn(async () => ({ enabled: false, threshold: 100, currentCount: 0 })),
  updateImmersionSettings: vi.fn(async () => {}),
  getAiConfig: vi.fn(),
  updateAiProvider: vi.fn(),
  testAiProvider: vi.fn(),
}));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 未实现 matchMedia：useDarkMode 启动即查询（与 course components 测试同口径）。
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  vi.clearAllMocks();
});

const render = () =>
  act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );
  });

const failureEgress: AiEgressStatus = {
  mode: 'proxy',
  last: { route: 'proxy', ok: false, causeCode: 'ECONNRESET', host: 'api.stepfun.com', at: 1_764_700_000_000 },
};

describe('egressSummaryLines 文案口径', () => {
  it('失败：露出 host、实际出口与真实错误码', () => {
    const lines = egressSummaryLines(failureEgress);
    expect(lines[0]).toBe('当前出口模式：代理');
    expect(lines[1]).toContain('api.stepfun.com');
    expect(lines[1]).toContain('出口 代理');
    expect(lines[1]).toContain('失败');
    expect(lines[1]).toContain('ECONNRESET');
  });

  it('成功：不带错误码；direct/auto 模式与暂无记录有固定口径', () => {
    const ok = egressSummaryLines({
      mode: 'direct',
      last: { route: 'direct', ok: true, causeCode: null, host: 'jisho.org', at: 1_764_700_000_000 },
    });
    expect(ok[0]).toBe('当前出口模式：直连（默认）');
    expect(ok[1]).toContain('成功');
    expect(ok[1]).not.toContain('错误码');
    expect(egressSummaryLines({ mode: 'auto', last: null })[0]).toBe('当前出口模式：自动（直连失败转代理）');
    expect(egressSummaryLines({ mode: 'auto', last: null })[1]).toBe('最近一次出站：暂无记录');
  });
});

describe('设置页出站线路卡片', () => {
  it('展示出口模式与真实错误码', async () => {
    vi.mocked(getAiConfig).mockResolvedValue({ providers: [], capabilities: [], egress: failureEgress });
    await render();
    const text = container.textContent || '';
    expect(text).toContain('出站线路');
    expect(text).toContain('当前出口模式：代理');
    expect(text).toContain('api.stepfun.com');
    expect(text).toContain('ECONNRESET');
    expect(text).toContain('LANGROCK_EGRESS');
  });

  it('旧后端无 egress 字段：卡片不渲染，页面其余部分不受影响', async () => {
    vi.mocked(getAiConfig).mockResolvedValue({ providers: [], capabilities: [] });
    await render();
    const text = container.textContent || '';
    expect(text).not.toContain('出站线路');
    expect(text).toContain('AI 提供方');
  });
});