const fs = require('fs');
const path = require('path');

const BASE = process.env.AUDIT_BASE || 'http://127.0.0.1:3002';
const OUTPUT = path.resolve(__dirname, 'audit-real-writing-results.json');
const SEED_FILE = path.resolve(__dirname, '..', 'seed-data.js');
const WAIT_MS = Number(process.env.AUDIT_WAIT_MS || 8200);
const MAX_PER_LANGUAGE = 12;
const LANGUAGES = ['japanese', 'german', 'italian', 'cantonese', 'korean'];
let cookie = '';

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function parseJson(text) { try { return text ? JSON.parse(text) : null; } catch { return null; } }
function extractSeedSamples() {
  const source = fs.readFileSync(SEED_FILE, 'utf8');
  const regex = /\{\s*language:\s*'([^']+)',\s*title:\s*'([^']+)',\s*text:\s*'([^']+)'\s*\}/g;
  const samples = {};
  for (const match of source.matchAll(regex)) samples[match[1]] = { title: match[2], text: match[3], source: 'seed-data.js' };
  samples.korean = {
    title: 'AUDIT-Korean-authentic-sample',
    text: '오늘은 아침에 일찍 일어나서 학교에 갔습니다. 수업이 끝난 뒤에 친구와 함께 도서관에서 공부했습니다. 날씨가 좋아서 집에 걸어오는 길이 즐거웠습니다. 저녁에는 가족과 밥을 먹고 내일 할 일을 준비했습니다. 주말에는 가까운 공원에 가서 산책하고 싶습니다.',
    source: 'approved Korean story-language sample',
  };
  return samples;
}

async function call(method, route, body, useCookie = true) {
  const headers = { 'Content-Type': 'application/json', Origin: BASE };
  if (useCookie && cookie) headers.Cookie = cookie;
  const response = await fetch(BASE + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await response.text();
  return { status: response.status, data: parseJson(text) };
}

function splitSentences(text, language) {
  const pattern = language === 'japanese' || language === 'korean' || language === 'cantonese'
    ? /[^。！？!?\.]+[。！？!?\.]?/g
    : /[^.!?]+[.!?]?/g;
  return (text.match(pattern) || []).map((item) => item.trim()).filter(Boolean);
}

function makeSamples(text, language) {
  const sentences = splitSentences(text, language);
  const output = [];
  const seen = new Set();
  const add = (value) => {
    const draft = value.trim();
    if (draft && draft.length <= 1000 && !seen.has(draft)) { seen.add(draft); output.push(draft); }
  };
  sentences.forEach(add);
  for (let size = 2; output.length < MAX_PER_LANGUAGE && size <= 3; size++) {
    for (let index = 0; index + size <= sentences.length && output.length < MAX_PER_LANGUAGE; index++) add(sentences.slice(index, index + size).join(' '));
  }
  return output.slice(0, MAX_PER_LANGUAGE);
}

(async () => {
  const startedAt = new Date().toISOString();
  const summary = { startedAt, base: BASE, samplesPerLanguage: MAX_PER_LANGUAGE, waitMs: WAIT_MS, languages: {}, cleanup: null };
  const samples = extractSeedSamples();
  const createdLessons = [];
  const submittedRecordIds = [];

  const username = `audit_real_${Date.now().toString(36)}`;
  const password = `Aud!${Math.random().toString(36).slice(2, 12)}R7`;
  const setup = await call('POST', '/api/auth/register-first-admin', { username, password }, false);
  if (setup.status < 200 || setup.status >= 300) throw new Error(`isolated first-admin setup failed: ${setup.status}`);
  const me = await call('GET', '/api/auth/me');
  if (me.status !== 200 || !me.data?.user) throw new Error(`isolated session setup failed: ${me.status}`);

  for (const language of LANGUAGES) {
    const source = samples[language];
    if (!source) throw new Error(`missing real text source for ${language}`);
    const imported = await call('POST', '/api/lessons', {
      text: source.text, format: 'txt', language, title: `AUDIT-REAL-${language}`,
    });
    const lessonId = imported.data?.id || imported.data?.lesson?.id;
    if (imported.status < 200 || imported.status >= 300 || !lessonId) throw new Error(`lesson import failed for ${language}: ${imported.status}`);
    createdLessons.push(lessonId);

    const detail = await call('GET', `/api/lessons/${encodeURIComponent(lessonId)}`);
    const content = detail.data?.content;
    const drafts = makeSamples(content || source.text, language);
    const languageSummary = {
      source: source.source,
      lessonImported: true,
      contentLength: typeof content === 'string' ? content.length : null,
      submitted: 0,
      nonEmptyFeedback: 0,
      emptyFeedback: 0,
      statuses: {},
      dimensions: {},
      locatableItems: 0,
      feedbackItems: 0,
      malformedResponses: 0,
      samples: [],
    };

    for (const draft of drafts) {
      if (languageSummary.submitted > 0) await sleep(WAIT_MS);
      const response = await call('POST', '/api/writing/proposed/submit', {
        language, draft, context: { lessonId },
      });
      languageSummary.submitted++;
      languageSummary.statuses[response.status] = (languageSummary.statuses[response.status] || 0) + 1;
      const record = response.data?.record;
      const feedback = record?.feedback;
      const row = { status: response.status, draftLength: draft.length, feedbackCount: Array.isArray(feedback) ? feedback.length : null, dimensions: [], locatable: null };
      if (Array.isArray(feedback)) {
        row.dimensions = feedback.map((item) => item.dimension);
        row.locatable = feedback.every((item) => typeof item.sourceStart === 'number' && typeof item.sourceEnd === 'number' && item.sourceStart >= 0 && item.sourceEnd <= draft.length && item.sourceStart < item.sourceEnd);
        languageSummary.feedbackItems += feedback.length;
        languageSummary.locatableItems += feedback.filter((item) => row.locatable && item.sourceStart < item.sourceEnd).length;
        for (const dimension of row.dimensions) languageSummary.dimensions[dimension] = (languageSummary.dimensions[dimension] || 0) + 1;
        if (feedback.length > 0) languageSummary.nonEmptyFeedback++;
        else languageSummary.emptyFeedback++;
      } else {
        languageSummary.malformedResponses++;
      }
      languageSummary.samples.push(row);
      if (record?.id) submittedRecordIds.push(record.id);
    }
    summary.languages[language] = languageSummary;
  }

  // Delete records through the authenticated product endpoint; no direct DB cleanup.
  const allRecordIds = [];
  for (const language of LANGUAGES) {
    const records = await call('GET', `/api/writing/records?language=${language}`);
    if (Array.isArray(records.data)) allRecordIds.push(...records.data.map((record) => record.id).filter(Boolean));
  }
  let deletedRecords = 0;
  if (allRecordIds.length) {
    const deleted = await call('DELETE', '/api/writing/records', { ids: allRecordIds });
    deletedRecords = deleted.data?.deleted ?? (deleted.status < 300 ? allRecordIds.length : 0);
  }
  const deletedLessons = [];
  for (const lessonId of createdLessons) {
    const deleted = await call('DELETE', `/api/lessons/${encodeURIComponent(lessonId)}`);
    deletedLessons.push({ status: deleted.status });
  }
  summary.cleanup = { recordsFoundForCleanup: allRecordIds.length, deletedRecords, lessonsDeleted: deletedLessons.length, lessonDeleteStatuses: deletedLessons.map((item) => item.status) };
  summary.finishedAt = new Date().toISOString();
  fs.writeFileSync(OUTPUT, JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
})().catch((error) => {
  console.error(`AUDIT_FAILED: ${error.message}`);
  process.exitCode = 1;
});
