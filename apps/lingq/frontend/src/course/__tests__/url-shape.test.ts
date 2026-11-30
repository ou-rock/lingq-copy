// @vitest-environment node
// url-shape 守卫套件（design W16/U4）：产物 index.html 的引用必须落在允许清单内。
// 清单从 course-shell-plugin.ts 导出，本测试引同一份——防插件与测试两端漂移。
// 已构建（dist-course 存在）或已切变（public/index.html 是 React 壳，带垫字节注释）
// 时校验真实产物；否则至少校验清单本身的行为契约。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { URL_SHAPE_ALLOWLIST, extractRefs } from '../../../scripts/course-shell-plugin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const DIST_HTML = path.join(REPO, 'apps', 'lingq', 'frontend', 'dist-course', 'index.html');
const PUBLIC_HTML = path.join(REPO, 'apps', 'immerso', 'public', 'index.html');

// course-shell-plugin 的垫字节注释标记：public/index.html 带它即为 React 化后的壳
const SHELL_PAD_MARKER = 'langrock-course-shell-padding';

describe('允许清单契约（插件与测试共用同一导出）', () => {
  it('放行产物应有的形状', () => {
    const good = [
      '/js/course-DdHshaxx.js',
      '/js/course-BJLczYM6.css',
      '/js/chunk-abc123.js',
      '/icons/icon-192.png',
      '/icons/apple-touch-icon.png',
      '/manifest.webmanifest',
      '/sw.js',
      'https://fonts.googleapis.com/css2?family=Noto',
      // design 的清单是 ^https?://：外链（含 http）显式放行——守卫针对的是
      // 新增的同源顶层路径，不是外部资源
      'http://legacy-cdn.example.com/font.css',
      'data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\'></svg>',
    ];
    for (const ref of good) {
      expect(URL_SHAPE_ALLOWLIST.test(ref), `应放行 ${ref}`).toBe(true);
    }
  });

  it('拦截新增顶层路径（U4：URL 面净变化必须先在 design 登记）', () => {
    const bad = [
      '/css/style.css',
      '/js',            // 无尾斜杠的目录级引用不在形状内
      '/assets/x.js',
      '/api/courses',
      '/data/courses.json', // HTML 引用面不放行（运行期 fetch 由挂载适配器管）
      '/foo/bar.js',
      '//evil.example.com/x.js',
      'ftp://files.example.com/x.js',
    ];
    for (const ref of bad) {
      expect(URL_SHAPE_ALLOWLIST.test(ref), `应拦截 ${ref}`).toBe(false);
    }
  });

  it('extractRefs 只取 src/href 属性，不碰内联脚本字符串', () => {
    const html = '<a href="/js/a.js">x</a><img src="/icons/b.png"><script>var s = "/css/style.css";</script>';
    expect(extractRefs(html)).toEqual(['/js/a.js', '/icons/b.png']);
  });
});

describe('真实产物校验', () => {
  it('dist-course/index.html（已构建时）全部引用过清单', () => {
    if (!fs.existsSync(DIST_HTML)) return; // 未跑 course 构建时跳过产物校验
    const html = fs.readFileSync(DIST_HTML, 'utf8');
    const refs = extractRefs(html);
    expect(refs.length, '产物应有资源引用').toBeGreaterThan(0);
    const violations = refs.filter((r) => !URL_SHAPE_ALLOWLIST.test(r));
    expect(violations, '允许清单之外的引用').toEqual([]);
  });

  it('public/index.html（React 壳）全部引用过清单', () => {
    if (!fs.existsSync(PUBLIC_HTML)) return;
    const html = fs.readFileSync(PUBLIC_HTML, 'utf8');
    if (!html.includes(SHELL_PAD_MARKER)) return; // 切变前是旧 SPA，由旧 url 面管辖
    const refs = extractRefs(html);
    const violations = refs.filter((r) => !URL_SHAPE_ALLOWLIST.test(r));
    expect(violations, '允许清单之外的引用').toEqual([]);
  });
});
