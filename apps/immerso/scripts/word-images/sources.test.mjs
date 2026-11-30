import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadThumbnail, ImageSourceError, searchCandidates } from './sources.mjs';

const CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/';
const BY = 'https://creativecommons.org/licenses/by/4.0/';
const image = 'https://upload.wikimedia.org/wikipedia/commons/4/4f/Red_apple.jpg';
const thumbnail = 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/4f/Red_apple.jpg/640px-Red_apple.jpg';
const landing = 'https://commons.wikimedia.org/wiki/File:Red_apple.jpg';
const page = (id = 57, license = 'CC BY 4.0', licenseUrl = BY) => ({
  pageid: id, ns: 6, index: 1, title: 'File:Red apple.jpg', imageinfo: [{
    url: image, thumburl: thumbnail, descriptionurl: landing,
    width: 2000, height: 1500, mime: 'image/jpeg',
    extmetadata: {
      Artist: { value: '<a>Ann &amp; Ed</a>' }, Attribution: { value: 'Ann &amp; Ed / Orchard Archive' },
      LicenseShortName: { value: license }, LicenseUrl: { value: licenseUrl },
      Categories: { value: 'Apples|Red fruit' }, ImageDescription: { value: 'Apple on a <b>table</b>' },
    },
  }],
});
const commons = (...pages) => Response.json({ batchcomplete: true, query: { pages } });
const licenseTemplate = (name, url) => '<div class="licensetpl"><span class="licensetpl_short">' +
  name + '</span><span class="licensetpl_link">' + url + '</span></div>';
const filePage = (id, html = licenseTemplate('CC BY 4.0', BY)) => Response.json({ parse: { pageid: Number(id), text: html } });
const candidate = { thumbnailUrl: thumbnail };
const jpeg = Buffer.from('ffd8ffe100040000ffd9', 'hex');
const jpegResponse = (body = jpeg, headers = {}) => new Response(body, { headers: { 'content-type': 'image/jpeg', ...headers } });
const museumUrl = 'https://www.clevelandart.org/art/1930.51';
const museumImage = 'https://openaccess-cdn.clevelandart.org/1930.51/1930.51_web.jpg';
const museum = {
  id: 76459, accession_number: '1930.51', title: 'Bowl', creators: [{ description: 'Studio A' }],
  url: museumUrl, share_license_status: 'CC0', images: { web: { url: museumImage, width: '900', height: '700' } },
};
const indexItem = (source, license, foreign_landing_url) => ({
  source, license, foreign_landing_url, title: 'Unverified index title', creator: 'Unverified index author',
  url: 'https://example.com/incorrect-image', mature: false,
});

test('Commons search asks for 12 file records, respects paging and preserves attribution', async () => {
  const second = page(58, 'CC0', CC0);
  second.index = 2;
  const records = await searchCandidates(' red apple ', {
    openverse: false, offset: 12, userAgent: 'Immerso-Test/1.0 (contact: fixture)',
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      assert.equal(url.hostname, 'commons.wikimedia.org');
      if (url.searchParams.get('action') === 'parse') {
        const id = url.searchParams.get('pageid');
        return id === '58' ? filePage(id, licenseTemplate('CC0', CC0)) : filePage(id);
      }
      assert.equal(url.searchParams.get('gsrsearch'), 'red apple filetype:bitmap');
      assert.equal(url.searchParams.get('gsrnamespace'), '6');
      assert.equal(url.searchParams.get('gsrlimit'), '12');
      assert.equal(url.searchParams.get('gsroffset'), '12');
      assert.equal(init.headers['User-Agent'], 'Immerso-Test/1.0 (contact: fixture)');
      assert.equal(init.redirect, 'manual');
      return commons(second, page());
    },
  });
  assert.deepEqual(records.map(r => r.sourceId), ['commons:57', 'commons:58']);
  assert.deepEqual(records[0], {
    source: 'wikimedia', sourceId: 'commons:57', license: 'CC BY', licenseVersion: '4.0', licenseUrl: BY,
    author: 'Ann & Ed', attribution: 'Ann & Ed / Orchard Archive', title: 'Red apple.jpg', description: 'Apple on a table',
    categories: ['Apples', 'Red fruit'], sourceUrl: landing, originalUrl: image, thumbnailUrl: thumbnail,
    width: 2000, height: 1500, mime: 'image/jpeg',
  });
  assert.equal(records[1].license, 'CC0');
});

test('Commons rejects missing, mismatched, restricted and unverified metadata', async () => {
  const noAuthor = page(), restriction = page(), arrayRestriction = page(), extraAuthors = page(), deletion = page();
  const untrusted = page(), untrustedThumb = page();
  noAuthor.imageinfo[0].extmetadata.Artist.value = '<span>Unknown author</span><span>Unknown author</span>';
  restriction.imageinfo[0].extmetadata.Restrictions = { value: 'personality' };
  arrayRestriction.imageinfo[0].extmetadata.Restrictions = { value: ['trademark', 'personality'] };
  extraAuthors.imageinfo[0].extmetadata.AuthorCount = { value: '2' };
  deletion.imageinfo[0].extmetadata.DeletionReason = { value: 'copyright violation' };
  untrusted.imageinfo[0].descriptionurl = 'https://example.com/wiki/File:Red_apple.jpg';
  untrustedThumb.imageinfo[0].thumburl = 'https://example.com/thumbnail.jpg';
  const rejected = [
    page(1, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'),
    page(2, 'CC BY 4.0', 'https://creativecommons.org/licenses/by-nc/4.0/'),
    page(3, 'CC0', BY), page(4, 'Public domain', CC0), page(5, 'CC BY 3.0', BY),
    page(6, 'CC0', 'https://creativecommons.org.example.org/publicdomain/zero/1.0/'),
    noAuthor, restriction, arrayRestriction, extraAuthors, deletion, untrusted, untrustedThumb,
  ];
  assert.deepEqual(await searchCandidates('apple', { fetchImpl: async () => commons(...rejected), openverse: false }), []);
});

test('reject Commons summary metadata if the file-page license is ambiguous, missing or differs', async () => {
  const tagged = licenseTemplate('CC BY 4.0', BY);
  for (const html of [
    tagged + licenseTemplate('CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'),
    licenseTemplate('CC0', CC0), '', '<main class="licensetpl">no machine-readable permission</main>',
  ]) {
    assert.deepEqual(await searchCandidates('apple', { openverse: false, fetchImpl: async input =>
      new URL(input).searchParams.get('action') === 'parse' ? filePage(57, html) : commons(page()),
    }), []);
  }
});

test('free-form permission is skipped and an explicit linked attribution is preserved', async () => {
  const uncertain = page(71), removed = page(72), clear = page(73);
  const template = licenseTemplate('CC BY 4.0', BY);
  uncertain.imageinfo[0].extmetadata.Permission = { value: '<p>Contact the author for conditions</p>' + template };
  clear.imageinfo[0].extmetadata.Permission = { value: '<section>' + template + '</section>' };
  clear.imageinfo[0].extmetadata.Attribution = { value: '<a href="https://example.org/artist">Photographer</a>' };
  const files = await searchCandidates('apple', { openverse: false, fetchImpl: async input => {
    const id = new URL(input).searchParams.get('pageid');
    if (id === '72') return Response.json({ error: { code: 'missingtitle' } });
    return id ? filePage(id) : commons(uncertain, removed, clear);
  } });
  assert.deepEqual(files.map(file => file.sourceId), ['commons:73']);
  assert.equal(files[0].attribution, 'Photographer (https://example.org/artist)');
});

test('Openverse results are re-resolved at their source; duplicates and unsupported providers are skipped', async () => {
  const calls = [];
  const rows = [
    indexItem('wikimedia', 'by', landing),
    indexItem('wikimedia', 'cc0', 'https://commons.wikimedia.org/?curid=58'),
    indexItem('clevelandmuseum', 'cc0', museumUrl),
    indexItem('clevelandmuseum', 'cc0', 'https://www.clevelandart.org.attacker.test/art/1930.52'),
    indexItem('flickr', 'by', 'https://www.flickr.com/photos/example/1'),
  ];
  const records = await searchCandidates('bowl', { offset: 12, fetchImpl: async input => {
    const url = new URL(input);
    calls.push(url);
    if (url.searchParams.get('action') === 'parse') return filePage(url.searchParams.get('pageid'));
    if (url.searchParams.has('generator') || url.searchParams.has('titles')) return commons(page());
    if (url.searchParams.has('pageids')) return commons(page(58, 'CC BY-SA 4.0', BY));
    if (url.hostname === 'api.openverse.org') {
      assert.equal(url.searchParams.get('page'), '2');
      return Response.json({ results: rows });
    }
    assert.equal(input, 'https://openaccess-api.clevelandart.org/api/artworks/1930.51');
    return Response.json({ data: museum });
  } });
  assert.equal(calls.length, 7);
  assert.deepEqual(records.map(r => r.sourceId), ['commons:57', 'cleveland:76459']);
  assert.equal(records[0].source, 'wikimedia');
  assert.equal(records[1].source, 'openverse');
  assert.equal(records[1].sourceUrl, museumUrl);
  assert.equal(records[1].thumbnailUrl, museumImage);
  assert.equal(records[1].author, 'Studio A');
  assert.equal(records[1].licenseUrl, CC0);
});

test('museum-level open data and Openverse CC0 do not override per-image restrictions', async () => {
  for (const data of [
    { ...museum, share_license_status: 'Other' }, { ...museum, creators: [] },
    { ...museum, images: { web: { url: 'https://example.org/web.jpg', width: 900, height: 900 } } },
  ]) {
    const records = await searchCandidates('bowl', { fetchImpl: async input => {
      if (input.includes('commons.wikimedia.org')) return commons();
      if (input.includes('api.openverse.org')) return Response.json({ results: [indexItem('clevelandmuseum', 'cc0', museumUrl)] });
      return Response.json({ data });
    } });
    assert.deepEqual(records, []);
  }
});

test('a provider outage is visible when nothing can be verified; usable fallback survives', async () => {
  const directFailure = () => new Response(null, { status: 503 });
  await assert.rejects(searchCandidates('tree', { retries: 0, fetchImpl: async () => directFailure() }),
    error => error instanceof ImageSourceError && error.status === 503 && error.retryable);
  const results = await searchCandidates('bowl', { retries: 0, fetchImpl: async input => {
    if (input.includes('commons.wikimedia.org')) return directFailure();
    if (input.includes('api.openverse.org')) return Response.json({ results: [indexItem('clevelandmuseum', 'cc0', museumUrl)] });
    return Response.json({ data: museum });
  } });
  assert.equal(results[0].sourceId, 'cleveland:76459');
});

test('retry after long 429 is honored across requests to the same host', async () => {
  let calls = 0;
  const options = { openverse: false, fetchImpl: async () => {
    calls++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
  } };
  for (let i = 0; i < 2; i++) {
    await assert.rejects(searchCandidates('apple', options),
      error => error.code === 'rate-limit' && error.retryable && error.retryAfterMs > 100000);
  }
  assert.equal(calls, 1);
});

test('transient failure retries, terminal HTTP and transport failures remain distinct', async () => {
  let attempts = 0;
  const result = await downloadThumbnail(candidate, { fetchImpl: async () =>
    ++attempts === 1 ? new Response(null, { status: 503 }) : jpegResponse(),
  });
  assert.deepEqual(result, jpeg);
  assert.equal(attempts, 2);
  await assert.rejects(downloadThumbnail(candidate, { fetchImpl: async () => new Response(null, { status: 404 }) }),
    error => error.status === 404 && !error.retryable);
  await assert.rejects(downloadThumbnail(candidate, { retries: 0, fetchImpl: async () => { throw new Error('disconnected'); } }),
    error => error.code === 'network' && error.retryable && error.message.includes('disconnected'));
});

test('downloads enforce allowed host, HTTP type, signature, advertised and streaming byte sizes', async () => {
  const invalid = e => e.code === 'invalid-image' && !e.retryable;
  await assert.rejects(downloadThumbnail({ thumbnailUrl: 'https://example.org/1' }), invalid);
  const responses = [
    () => jpegResponse('not a jpeg'), () => jpegResponse(jpeg, { 'content-type': 'text/html' }),
    () => jpegResponse(jpeg, { 'content-length': '999' }), () => jpegResponse(Buffer.alloc(33)),
  ];
  for (const response of responses) {
    await assert.rejects(downloadThumbnail(candidate, { fetchImpl: async () => response(), maxBytes: 32 }), invalid);
  }
  await assert.rejects(downloadThumbnail(candidate, { fetchImpl: async () =>
    new Response(null, { status: 302, headers: { location: 'https://example.org' } }),
  }), error => error.status === 302);
});

test('malformed responses fail, empty results are valid, and cancellation propagates', async () => {
  await assert.rejects(searchCandidates('apple', { openverse: false, fetchImpl: async () => Response.json({}) }),
    error => error.code === 'api');
  assert.deepEqual(await searchCandidates('apple', { openverse: false, fetchImpl: async () => Response.json({ batchcomplete: true }) }), []);
  const stop = new Error('stop');
  await assert.rejects(searchCandidates('apple', { signal: AbortSignal.abort(stop) }), e => e === stop);
});
