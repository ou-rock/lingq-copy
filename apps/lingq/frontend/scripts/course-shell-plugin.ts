// course 构建外壳插件（react-migration-design.md §1/W4）：course 第二入口的构建期守护。
//
// 四件事（缺一不可）：
//   1. url-shape 守卫：产物 index.html 的所有 src/href 引用必须落在允许清单内。
//      清单从本模块导出，src/course/__tests__/url-shape.test.ts 引同一份——防两端漂移。
//      （data: 内联图标与 https?:// 外链字体是旧 index.html 就有的形态，显式放行。）
//   2. 4806 字节预算：产物 index.html 恰好 4806B——shell/lib/course-url-check.mjs 的
//      ['/', 4806] 是硬断言。超出即构建失败，唯一出口是人工改那个守门常量
//      （design §6.5：4806 padding 作为永久设计）。
//   3. 改名：course.html（第二入口，与 reader 的 index.html 共存于同一 vite 应用）
//      → index.html（shell 根别名 /index.html 与 course 应用 static 的伺服名）。
//   4. sw.js codegen：从 src/course/assets/sw.template.js 生成，替换两处占位符
//      （SHELL_VERSION / SHELL_ASSETS），与迁移前 sw.js 的偏差仅这三处 + claim 分支。
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { generateSwSource } from '../src/course/assets/sw-codegen.mjs';
import { buildCatalog } from './course-catalog.mjs';

/** 产物 URL 形状允许清单（插件与 vitest 守卫共用同一导出）。 */
export const URL_SHAPE_ALLOWLIST = /^(\/(js|icons)\/|\/manifest\.webmanifest$|\/sw\.js$|https?:\/\/|data:)/;

/** 外壳 HTML 字节预算：course-url-check.mjs STATIC 表 ['/', 4806] 的守门值。 */
export const SHELL_HTML_BYTES = 4806;

// 外壳缓存清单的固定尾部：应用外壳 + PWA 清单 + 图标 + 内容资源 + 共用代码模块。
// 注意不含 '/'（L3：导航回退只读 /index.html，运行期从不被读）。
export const SHELL_TAIL: string[] = [
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/shared/difficulty.js',
];

const PAD_TOKEN = 'langrock-course-shell-padding';
// 注释开销恒为 8 字节：'<!--' + '' + '-->' + '\n'
const PAD_OVERHEAD = Buffer.byteLength(`<!--${''}-->\n`, 'utf8');

// 把 HTML 垫到恰好 size 字节（UTF-8 字节口径：内容含中文，码元数会偏小）。
// 超出预算直接抛错——vite 构建失败 ⇒ publish-course.mjs 不会运行 ⇒ 旧 public/ 逐字节保留（L4）。
export function padShellHtml(html: string, size: number): string {
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > size) {
    throw new Error(
      `course 外壳 index.html 为 ${bytes}B，超出 ${size}B 预算` +
      `（shell/lib/course-url-check.mjs 的 ['/', ${size}] 硬断言）。` +
      `若确需调整页面体积，先人工修改该守门常量再重建。`,
    );
  }
  if (bytes === size) return html;
  const need = size - bytes - PAD_OVERHEAD;
  if (need < 0) {
    throw new Error(`course 外壳 index.html 为 ${bytes}B，距 ${size}B 不足 ${PAD_OVERHEAD}B 注释开销`);
  }
  let content = '';
  while (content.length < need) content += PAD_TOKEN;
  content = content.slice(0, need); // 纯 ASCII：字符数即字节数
  const comment = `<!--${content}-->\n`;
  const anchor = '</body>';
  return html.includes(anchor) ? html.replace(anchor, `${comment}${anchor}`) : html + comment;
}

// 提取产物 HTML 里的资源引用（仅 src/href 属性；内联脚本里的字符串不算引用）。
export function extractRefs(html: string): string[] {
  const refs: string[] = [];
  const re = /(?:src|href)\s*=\s*"([^"]*)"/g;
  for (const m of html.matchAll(re)) refs.push(m[1]);
  return refs;
}

// 模板路径解析：vite 配置打包时 __dirname 被注入指向 frontend/（ESM 配置垫片）；
// 其他加载态（vitest 等）退到 cwd。取第一个存在的候选。
function resolveTemplatePath(): string {
  const candidates: string[] = [
    ...(typeof __dirname !== 'undefined'
      ? [path.resolve(__dirname, '..', 'src', 'course', 'assets', 'sw.template.js')]
      : []),
    path.resolve(process.cwd(), 'src', 'course', 'assets', 'sw.template.js'),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[candidates.length - 1];
}

interface ShellContext {
  emitFile: (file: { type: 'asset'; fileName: string; source: string | Uint8Array }) => void;
  warn: (msg: string) => void;
}

export function courseShellPlugin() {
  let root = process.cwd(); // configResolved 的 this 绑定不保证，用闭包承载
  return {
    name: 'langrock-course-shell',
    apply: 'build' as const, // 开发态不垫字节/不改名/sw codegen：course.html 原样直供
    configResolved(resolved: { root: string }) {
      root = resolved.root; // 仅用于诊断信息
    },
    // post：必须跑在 vite 内置 html 插件之后——course.html 资产由它 emit
    generateBundle: {
      order: 'post' as const,
      handler(this: ShellContext, _options: unknown, bundle: Record<string, { type: string; source?: string | Uint8Array; fileName?: string }>) {
        // 1. 收集本产物的全部 js/css（assetsDir='js'；排序保证 SHELL_VERSION 确定）
        const jsCss = Object.keys(bundle)
          .filter((f) => /^js\/[^/]+\.(js|css)$/.test(f))
          .sort();
        const shellAssets = [...jsCss.map((f) => `/${f}`), ...SHELL_TAIL];
        for (const [name, bytes] of buildCatalog(path.resolve(root, '../../immerso'))) {
          this.emitFile({ type: 'asset', fileName: 'data/catalog/' + name, source: bytes });
        }

        // 3. course.html → index.html：url-shape 守卫 → 4806 垫字节 → 改名
        const htmlAsset = bundle['course.html'];
        if (!htmlAsset || htmlAsset.type !== 'asset') {
          throw new Error(`未找到 course.html 产物（bundle keys: ${Object.keys(bundle).join(', ')}）`);
        }
        const html = String(htmlAsset.source);
        for (const ref of extractRefs(html)) {
          if (!URL_SHAPE_ALLOWLIST.test(ref)) {
            throw new Error(
              `course 外壳 index.html 引用了允许清单之外的路径：${ref}` +
              `（清单见 scripts/course-shell-plugin.ts 的 URL_SHAPE_ALLOWLIST）。` +
              `新增顶层路径等于改变 URL 面，需先在 react-migration-design.md 登记。`,
            );
          }
        }
        const padded = padShellHtml(html, SHELL_HTML_BYTES);
        // An installing worker must fetch the exact HTML that references its
        // JS/CSS, even if another release replaces /index.html mid-install.
        const documentName = 'js/shell-' + createHash('sha256').update(padded).digest('hex') + '.html';
        this.emitFile({ type: 'asset', fileName: documentName, source: padded });
        shellAssets.push('/' + documentName);
        const swSource = generateSwSource(readFileSync(resolveTemplatePath(), 'utf8'), shellAssets);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource });
        delete bundle['course.html'];
        bundle['index.html'] = { ...htmlAsset, fileName: 'index.html', source: padded };

        // 4. 诊断信息（stderr 不污染产物；供人工核对资产清单与版本）
        this.warn(
          `course 外壳：${jsCss.length} 个 js/css 资产入 SHELL_ASSETS（root=${root}）`,
        );
      },
    },
  };
}

export default courseShellPlugin;
