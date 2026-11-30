import { JSDOM } from 'jsdom';

export interface DiscoveryArticle {
  url: string;
  title?: string;
  content?: string;
  summary?: string;
  html?: string;
}

function feedText(field: Element | undefined, plain = false): string {
  if (!field) return '';
  if (plain) return field.textContent?.trim() || '';
  const fragment = JSDOM.fragment(field.children.length ? field.innerHTML : field.textContent || '');
  fragment.querySelectorAll('script, style').forEach(element => element.remove());
  fragment.querySelectorAll('br, p, div, li, blockquote, h1, h2, h3, h4, h5, h6').forEach(element => {
    element.before('\n');
    element.after('\n');
  });
  return fragment.textContent?.replace(/\n[\t \n]*\n/g, '\n').trim() || '';
}

function resolveEntryUrl(link: Element, href: string, feedUrl: string): string {
  const bases: string[] = [];
  for (let element: Element | null = link; element; element = element.parentElement) {
    const base = element.getAttribute('xml:base');
    if (base) bases.unshift(base);
  }
  return new URL(href, bases.reduce((url, base) => new URL(base, url).href, feedUrl)).href;
}

export function parseDiscoveryFeed(xml: string, feedUrl: string): { articles: DiscoveryArticle[]; skipped: number } {
  const dom = new JSDOM(xml, { contentType: 'application/xml', url: feedUrl });
  try {
    const root = dom.window.document.documentElement;
    const atom = root.localName === 'feed';
    const rssChannel = Array.from(root.children).find(node => node.localName === 'channel');
    const container = atom || root.localName === 'RDF' ? root : root.localName === 'rss' ? rssChannel : null;
    if (!container) throw new Error('订阅文档缺少 RSS 频道或 Atom feed');
    const articles: DiscoveryArticle[] = [];
    let skipped = 0;
    for (const entry of Array.from(container.children)) {
      if (entry.localName !== (atom ? 'entry' : 'item')) continue;
      const fields = Array.from(entry.children);
      const field = (name: string) => fields.find(child => child.localName === name);
      const link = fields.find(child => child.localName === 'link' &&
        (!atom || !child.hasAttribute('rel') || child.getAttribute('rel') === 'alternate'));
      const guid = field('guid');
      const guidUrl = guid?.getAttribute('isPermaLink') !== 'false' ? guid?.textContent?.trim() : '';
      const href = (atom ? link?.getAttribute('href') : link?.textContent)?.trim()
        || (!atom && guidUrl && /^https?:\/\//i.test(guidUrl) ? guidUrl : '');
      const linkNode = link || guid;
      if (!href || !linkNode) { skipped++; continue; }
      let url: string;
      try {
        url = resolveEntryUrl(linkNode, href, feedUrl);
      } catch {
        skipped++;
        continue;
      }
      const description = field(atom ? 'summary' : 'description');
      const body = field(atom ? 'content' : 'encoded');
      const text = (node: Element | undefined) => feedText(node, atom && (node?.getAttribute('type') || 'text') === 'text');
      const summary = text(description);
      articles.push({ url, title: text(field('title')), content: text(body) || summary, summary });
    }
    return { articles, skipped };
  } finally {
    dom.window.close();
  }
}
