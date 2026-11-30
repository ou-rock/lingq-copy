import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import iconv from 'iconv-lite';
import { closeDatabase, getDatabase } from '../db/database';
import { createSource, listInbox, runDiscoveryTask } from './discovery-service';
import { detectCharset, fetchWebpage, validateContentType } from './web-importer-service';

vi.mock('./web-importer-service', async (original) => ({
  ...await original<typeof import('./web-importer-service')>(),
  fetchWebpage: vi.fn(),
}));
vi.mock('./llm-client', () => ({ chat: vi.fn().mockRejectedValue(new Error('offline fixture')) }));

const url = 'https://news.example/feed';
const owner = 'feed-reader';

function subscription(type: 'site' | 'rss' = 'rss') {
  return createSource('Nachrichten', type, { url }, 'german', owner);
}

beforeEach(() => {
  getDatabase(':memory:');
  vi.mocked(fetchWebpage).mockReset().mockRejectedValue(new Error('source offline'));
});
afterEach(closeDatabase);

describe('discovery subscriptions', () => {
  it('keeps Atom XHTML paragraphs separate without splitting inline words', async () => {
    const xml = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Heute</title>' +
      '<link href="https://news.example/one"/><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">' +
      '<p>Gu<b>ten</b></p><p>Tag!</p></div></content></entry></feed>';
    vi.mocked(fetchWebpage).mockResolvedValue({ html: xml, contentType: 'application/atom+xml' });
    await runDiscoveryTask(subscription().id, owner);
    expect(listInbox(owner)[0].content).toMatch(/^Guten\s+Tag!$/);
  });

  it.each([
    ['Shift_JIS', [0x93, 0xfa, 0x96, 0x7b], '日本'],
    ['ISO-8859-1', [0x47, 0x72, 0xfc, 0xdf, 0x65], 'Grüße'],
  ] as const)('decodes feed bytes in the declared %s encoding', (encoding, bytes, expected) => {
    const raw = Buffer.concat([Buffer.from(`<?xml version="1.0" encoding="${encoding}"?><title>`), Buffer.from(bytes), Buffer.from('</title>')]);
    const prefix = raw.toString('utf8');
    expect(iconv.decode(raw, detectCharset('text/xml', prefix))).toContain(`<title>${expected}</title>`);
    expect(detectCharset('text/xml; charset=utf-8', prefix)).toBe('utf-8');
    expect(detectCharset('text/html', prefix)).toBe('utf-8');
  });

  it.each([true, false])('reaches valid entries after ten offline pages (inline body: %s)', async (inline) => {
    const urls = Array.from({ length: 10 }, (_, index) => `https://news.example/missing-${index}`);
    const items = urls.map(link => `<item><title>Offline</title><link>${link}</link></item>`).join('');
    const ready = 'https://news.example/ready';
    const feed = `<rss><channel>${items}<item><title>Lesen</title><link>${ready}</link>${inline ? '<description>Guten Tag!</description>' : ''}</item></channel></rss>`;
    let requests = 0;
    vi.mocked(fetchWebpage).mockImplementation(async destination => {
      if (destination === url) return { html: feed, contentType: 'text/xml' };
      requests++;
      if (destination === ready) return { html: '<article><p>Guten Tag!</p></article>', contentType: 'text/html' };
      throw new Error('offline');
    });
    const source = subscription();
    if (!inline) {
      await expect(runDiscoveryTask(source.id, owner)).rejects.toThrow('offline');
      expect(requests).toBeLessThanOrEqual(10);
      requests = 0;
    }
    const result = await runDiscoveryTask(source.id, owner);
    expect(result.itemCount).toBe(1);
    expect(result.errorMessage).toBeTruthy();
    expect(requests).toBeLessThanOrEqual(10);
    expect(listInbox(owner)).toMatchObject([{ url: ready, content: 'Guten Tag!' }]);
  });

  it.each(['application/rss+xml', 'application/atom+xml', 'text/xml', 'application/xml'])(
    'accepts %s for a feed while retaining the HTML import contract',
    (mime) => {
      expect(() => validateContentType(mime + '; charset=UTF-8', 'feed')).not.toThrow();
      expect(() => validateContentType(mime)).toThrow();
    },
  );

  it('stores actual RSS items and skips repeats without inventing content', async () => {
    const xml = '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>' +
      '<item><title>Erster Beitrag</title><link>https://news.example/one</link>' +
      '<description>Kurzfassung</description><content:encoded><![CDATA[<p>Der erste Beitrag.</p>]]></content:encoded></item>' +
      '<item><title>Zweiter Beitrag</title><link>/two</link><description>Zum Lesen.</description></item>' +
      '</channel></rss>';
    vi.mocked(fetchWebpage).mockResolvedValue({ html: xml, contentType: 'application/rss+xml' });
    const source = subscription();
    expect((await runDiscoveryTask(source.id, owner)).itemCount).toBe(2);
    expect(listInbox(owner).map(({ title, url, content, summary }) => ({ title, url, content, summary }))).toEqual(
      expect.arrayContaining([
        { title: 'Erster Beitrag', url: 'https://news.example/one', content: 'Der erste Beitrag.', summary: 'Kurzfassung' },
        { title: 'Zweiter Beitrag', url: 'https://news.example/two', content: 'Zum Lesen.', summary: 'Zum Lesen.' },
      ]),
    );
    expect((await runDiscoveryTask(source.id, owner)).itemCount).toBe(0);
    expect(listInbox('another-reader')).toEqual([]);
  });

  it('uses the Atom alternate link and reports an unreadable entry beside a usable one', async () => {
    const xml = '<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://news.example/articles/">' +
      '<entry><title>Heute</title><link rel="self" href="https://news.example/api/3"/><link href="3"/>' +
      '<summary type="html">&lt;p&gt;Heute ist Sonntag.&lt;/p&gt;</summary></entry>' +
      '<entry><title>Offline</title><link href="4"/></entry></feed>';
    vi.mocked(fetchWebpage).mockResolvedValueOnce({ html: xml, contentType: 'application/atom+xml' });
    const task = await runDiscoveryTask(subscription().id, owner);
    expect(task.itemCount).toBe(1);
    expect(task.errorMessage).toBeTruthy();
    expect(listInbox(owner)).toMatchObject([{ title: 'Heute', url: 'https://news.example/articles/3', content: 'Heute ist Sonntag.' }]);
  });

  it('leaves the inbox empty on a failed fetch and on an empty feed', async () => {
    const source = subscription();
    await expect(runDiscoveryTask(source.id, owner)).rejects.toThrow();
    expect(listInbox(owner)).toEqual([]);
    vi.mocked(fetchWebpage).mockResolvedValue({ html: '<rss><channel/></rss>', contentType: 'text/xml' });
    expect((await runDiscoveryTask(source.id, owner)).itemCount).toBe(0);
    expect(listInbox(owner)).toEqual([]);
  });

  it('keeps the saved website article when refreshing its source fails', async () => {
    const html = '<title>Original article</title><article><p>Das ist der vollständige Artikel aus der Zeitung.</p></article>';
    vi.mocked(fetchWebpage).mockResolvedValue({ html, contentType: 'text/html' });
    const source = subscription('site');
    expect((await runDiscoveryTask(source.id, owner)).itemCount).toBe(1);
    const saved = listInbox(owner);
    expect(saved[0].content).toContain('vollständige Artikel');
    vi.mocked(fetchWebpage).mockRejectedValue(new Error('source offline'));
    await expect(runDiscoveryTask(source.id, owner)).rejects.toThrow('source offline');
    expect(listInbox(owner)).toEqual(saved);
  });
});
