// @vitest-environment node
// PWA 守卫套件（design W16）：manifest / 图标 / 外壳清单 / SW 接线。
//
// 数据面分两处，各有分工：
//   · apps/immerso/static/  构建期资产源（W1 搬迁后的 manifest + icons）
//   · apps/immerso/public/  发布态产物（publish-course.mjs 原子替换的落点）
// 外壳清单必须包括当前入口引用的 JS/CSS。保留的历史哈希文件无需预缓存。
// 「每项经 createCourseApp GET 200」复用 course-url-check.mjs 的同款加载方式。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { extractRefs } from '../../../scripts/course-shell-plugin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const IMMERSO = path.join(REPO, 'apps', 'immerso');
const STATIC = path.join(IMMERSO, 'static');
const PUBLIC = path.join(IMMERSO, 'public');
const COURSE_HTML = path.join(REPO, 'apps', 'lingq', 'frontend', 'course.html');

const read = (p: string) => fs.readFileSync(p, 'utf8');

function diskPath(urlPath: string): string {
  if (urlPath === '/' || urlPath === '/index.html') return path.join(PUBLIC, 'index.html');
  if (urlPath.startsWith('/data/')) return path.join(IMMERSO, 'content', urlPath.slice('/data/'.length));
  if (urlPath.startsWith('/shared/')) return path.join(IMMERSO, 'shared', urlPath.slice('/shared/'.length));
  return path.join(PUBLIC, urlPath);
}

describe('manifest：字段完整且图标文件存在（static/ 资产源）', () => {
  it('PWA 元数据与旧版一致（L2 递延：start_url/scope 保持 /，未改 /course/ 家族）', () => {
    const manifest = JSON.parse(read(path.join(STATIC, 'manifest.webmanifest')));
    expect(manifest.name && manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color && manifest.theme_color).toBeTruthy();
    expect(manifest.description).toBeTruthy();
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(STATIC, icon.src.replace(/^\//, ''))), `图标文件缺失: ${icon.src}`).toBe(true);
    }
    expect(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2).toBe(true);
  });

  it('图标：合法 PNG 且尺寸与 manifest 声明一致', () => {
    const expected = { 'icons/icon-192.png': 192, 'icons/icon-512.png': 512, 'icons/apple-touch-icon.png': 180 };
    for (const [file, size] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(STATIC, file));
      expect(buf.subarray(0, 8).toString('hex'), `${file} 不是合法 PNG`).toBe('89504e470d0a1a0a');
      expect(buf.readUInt32BE(16), `${file} 宽度`).toBe(size);
      expect(buf.readUInt32BE(20), `${file} 高度`).toBe(size);
    }
  });

  it('发布态 public/ 与 static/ 的 manifest 字节一致（publish 逐字复制）', () => {
    if (fs.existsSync(path.join(PUBLIC, 'manifest.webmanifest'))) {
      expect(read(path.join(PUBLIC, 'manifest.webmanifest'))).toBe(read(path.join(STATIC, 'manifest.webmanifest')));
    }
  });
});

describe('Service Worker：外壳清单与真实文件一一对应（防漂移）', () => {
  const swSrc = read(path.join(PUBLIC, 'sw.js'));
  // 发布态 sw.js 是 React 壳（SHELL_VERSION=v2-*）时才做清单断言。
  // W17 切变前 public/ 还是旧 SPA（immerso-shell-v1，其清单含 / 与已搬迁的
  // manifest），按迁移期事实跳过；切变后全部实跑。
  const isReactShell = /const SHELL_VERSION = 'v2-/.test(swSrc);

  it('SHELL_ASSETS 可 JSON.parse、无重复', () => {
    const m = swSrc.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/);
    expect(m, 'sw.js 应定义 SHELL_ASSETS 字面量').not.toBeNull();
    const shell = JSON.parse(m![1]);
    expect(Array.isArray(shell)).toBe(true);
    const dupes = shell.filter((v: string, i: number) => shell.indexOf(v) !== i);
    expect([...new Set(dupes)]).toEqual([]);
    if (isReactShell) expect(shell).not.toContain('/'); // L3：导航回退只读 /index.html
  });

  it('当前发布入口引用的 JS 和 CSS 均在离线外壳清单里', () => {
    if (!isReactShell) return; // 旧壳清单管旧文件，切变后实跑
    const shell = JSON.parse(swSrc.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/)![1]);
    const assets = extractRefs(read(path.join(PUBLIC, 'index.html'))).filter(ref => /^\/js\/.+\.(?:js|css)$/.test(ref));
    expect(assets.some(asset => asset.endsWith('.js'))).toBe(true);
    expect(assets.some(asset => asset.endsWith('.css'))).toBe(true);
    const missing = assets.filter(asset => !shell.includes(asset));
    expect(missing, '以下前端模块未加入离线外壳').toEqual([]);
  });

  it('清单每一项磁盘文件都存在', () => {
    if (!isReactShell) return;
    const shell = JSON.parse(swSrc.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/)![1]);
    for (const asset of shell) {
      expect(fs.existsSync(diskPath(asset)), `外壳资源缺失: ${asset}`).toBe(true);
    }
  });

  it('清单每一项经 createCourseApp GET 200（与 course-url-check.mjs 同款加载）', async () => {
    if (!isReactShell) return;
    const shell = JSON.parse(swSrc.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/)![1]);
    // 走原生 CJS require（不经 vitest 模块管线）：与 course-url-check.mjs 同一加载路径，
    // 避免把后端 dist 的大依赖树交给 vite-node 转换而超时。
    const require_ = createRequire(path.join(REPO, 'package.json'));
    const { createCourseApp } = require_('./apps/lingq/backend/dist/course/app.js') as { createCourseApp: () => import('express').Express };
    const app = createCourseApp();
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      for (const asset of shell) {
        const res = await fetch(base + asset);
        expect(res.status, `GET ${asset} 应 200`).toBe(200);
      }
    } finally {
      server.close();
    }
  }, 30_000);

  it('缓存策略覆盖音频/导航/静态资源（POST /api/tts 内容寻址）', () => {
    expect(swSrc).toContain('/api/tts');
    expect(swSrc).toContain("req.mode === 'navigate'");
    expect(swSrc).toContain("caches.open(SHELL_VERSION)).match('/index.html')");
    expect(swSrc).toContain('skipWaiting');
    expect(swSrc).toContain('clients.claim');
    expect(/req\.method === 'POST' && isAudioRequest/.test(swSrc)).toBe(true);
  });

  it('React 化后的 sw.js 带 claim 分支（L1 第三处偏差；切变前为旧壳，跳过）', () => {
    if (!isReactShell) return; // W17 切变前 public/ 还是旧 SPA（immerso-shell-v1）
    expect(swSrc).toContain("event.data.type === 'claim'");
    expect(swSrc).toContain('self.clients.claim()');
  });
});

describe('course.html：PWA 接线完整（含 L1 两处修正）', () => {
  const html = read(COURSE_HTML);

  it('manifest / theme-color / apple-touch-icon / SW 注册接线', () => {
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain("navigator.serviceWorker.register('/sw.js'");
    expect(html).toContain("scope: '/course/'");
  });

  it('L1 修正 1：/course 无尾斜杠时 replaceState 规范化到 /course/', () => {
    expect(html).toContain("location.pathname === '/course'");
    expect(html).toContain("history.replaceState(null, '', '/course/' + location.search + location.hash)");
  });

  it('L1 修正 2：注册后 controller 为空且 active 已就绪时 postMessage claim', () => {
    expect(html).toContain("reg.active.postMessage({ type: 'claim' })");
    expect(html).toContain('!navigator.serviceWorker.controller');
  });

  it('挂载适配器原样保留（fetch/锚点前缀改写）', () => {
    expect(html).toContain("location.pathname.startsWith('/course')");
    expect(html).toContain("/^\\/(api|data)\\//");
    expect(html).toContain("anchor.href = '/course' + anchor.getAttribute('href')");
  });
});
