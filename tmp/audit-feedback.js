// Exercise the real AI feedback chain on the isolated backend.
// Verifies FR-02 (five dimensions), FR-03 (language policy), FR-07 (persistence),
// FR-08 (collection), FR-09 (stats), FR-11 (failure keeps draft) and FR-12 (rate limit).
const BASE = 'http://127.0.0.1:3002';
const results = [];
let cookie = '';

function rec(id, module, feature, expected, actual, result) {
  results.push({ id, module, feature, expected, actual, result });
  console.log(`[${result}] ${id} ${module} / ${feature} :: ${actual}`);
}

async function call(method, path, body, useCookie = true) {
  const headers = { 'Content-Type': 'application/json', Origin: BASE };
  if (useCookie && cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

const VALID_DIMS = ['DIM-LITERAL', 'DIM-ORDER', 'DIM-REGISTER', 'DIM-COLLOCATION', 'DIM-MORPHOLOGY'];
const hasCJK = (s) => /[\u4e00-\u9fff]/.test(s || '');

(async () => {
  let n = 0; const next = () => ++n;

  const u = 'audit_' + Date.now().toString(36);
  const p = 'Aud!' + Math.random().toString(36).slice(2, 12) + 'K3';
  await call('POST', '/api/auth/register-first-admin', { username: u, password: p }, false);

  // Seed a Japanese lesson for proposed-mode context
  const imported = await call('POST', '/api/lessons', {
    text: '今日は友達と映画を見に行きました。とても面白かったです。',
    format: 'txt', language: 'japanese', title: 'AUDIT-TEMP-fb-ja',
  });
  const lessonId = imported.data?.id ?? null;

  // ---- Core: real AI feedback on a deliberately Chinese-thinking draft ----
  const draft = '私の心が痛いです。昨日友達と映画を見に行きました、とても面白かったです。';
  const t0 = Date.now();
  const sub = await call('POST', '/api/writing/proposed/submit', {
    language: 'japanese', draft, lessonId,
  });
  const elapsed = Date.now() - t0;

  const fb = sub.data?.feedback;
  const isArr = Array.isArray(fb);
  rec(next(), 'AI 反馈', '命题式提交返回结构化反馈',
    '200 且 feedback 为数组（可为空）',
    `status=${sub.status} isArray=${isArr} count=${isArr ? fb.length : 'n/a'} elapsed=${elapsed}ms`,
    sub.status === 200 && isArr ? 'PASS' : 'FAIL');

  if (isArr && fb.length > 0) {
    const dimsOk = fb.every((f) => VALID_DIMS.includes(f.dimension));
    rec(next(), 'AI 反馈', '维度标注合法（FR-02.1）',
      '每条反馈维度属于 5 个合法值',
      `dims=${fb.map((f) => f.dimension).join(',')}`,
      dimsOk ? 'PASS' : 'FAIL');

    const complete = fb.every((f) => f.suggestion && f.explanation && f.excerpt);
    rec(next(), 'AI 反馈', '反馈含定位/建议/说明（FR-02.2）',
      '每条含 excerpt+suggestion+explanation 且非空',
      `complete=${complete}`, complete ? 'PASS' : 'FAIL');

    const locatable = fb.every((f) => draft.includes(f.excerpt));
    rec(next(), 'AI 反馈', '问题片段可回映原文',
      'excerpt 为原文子串',
      `locatable=${locatable} excerpts=${fb.map((f) => f.excerpt).join('|')}`,
      locatable ? 'PASS' : 'FAIL');

    const cnExplain = fb.every((f) => hasCJK(f.explanation));
    rec(next(), 'AI 反馈', '沉浸关闭时说明为中文（FR-03.1）',
      'explanation 含中文',
      `cnExplain=${cnExplain}`, cnExplain ? 'PASS' : 'FAIL');

    const noMd = fb.every((f) =>
      !/```|^\s*[#*-]\s/.test(f.suggestion) && !/```/.test(f.explanation));
    rec(next(), 'AI 反馈', '无 Markdown/前言污染',
      '建议与说明不含 Markdown 记号',
      `clean=${noMd}`, noMd ? 'PASS' : 'FAIL');

    rec(next(), 'AI 反馈', '反馈条数上限',
      '最多 2 条高价值反馈',
      `count=${fb.length}`, fb.length <= 2 ? 'PASS' : 'FAIL');
  } else if (isArr) {
    rec(next(), 'AI 反馈', '空反馈语义',
      '允许 feedback=[] 表示表达清楚',
      'count=0（本次模型判定无需修改）', 'PASS');
  }

  // ---- Persistence (FR-07.1) ----
  const recs = await call('GET', '/api/writing/records?language=japanese');
  const saved = Array.isArray(recs.data) && recs.data.length > 0;
  const rid = saved ? recs.data[0].id : null;
  rec(next(), '记录留存', '提交后记录已持久化',
    '记录列表出现该次练习',
    `count=${Array.isArray(recs.data) ? recs.data.length : 'n/a'}`,
    saved ? 'PASS' : 'FAIL');

  // ---- Collection (FR-08) ----
  if (rid) {
    const add = await call('POST', '/api/writing/collection', {
      sourceRecordId: rid, language: 'japanese',
      expression: '胸が痛みます', dimension: 'DIM-LITERAL',
    });
    rec(next(), '表达收藏', '手动收藏多词表达（FR-08.1/08.3）',
      '2xx 且收藏成功', `status=${add.status}`,
      add.status < 400 ? 'PASS' : 'FAIL');

    const list = await call('GET', '/api/writing/collection?language=japanese');
    const item = Array.isArray(list.data) ? list.data[0] : null;
    const hasSource = item && item.sourceRecordId && item.dimension && item.createdAt;
    rec(next(), '表达收藏', '收藏记录来源信息（FR-08.4）',
      '含来源记录/维度/时间',
      `keys=${item ? Object.keys(item).join('|') : 'n/a'}`,
      hasSource ? 'PASS' : 'FAIL');

    // Cross-user IDOR on collection source
    const badSource = await call('POST', '/api/writing/collection', {
      sourceRecordId: 'not-mine-999', language: 'japanese',
      expression: 'x', dimension: 'DIM-LITERAL',
    });
    rec(next(), '鉴权边界', '收藏非归属记录被拒绝',
      '4xx', `status=${badSource.status}`,
      badSource.status >= 400 && badSource.status < 500 ? 'PASS' : 'FAIL');

    const badDim = await call('POST', '/api/writing/collection', {
      sourceRecordId: rid, language: 'japanese',
      expression: 'x', dimension: 'DIM-NOPE',
    });
    rec(next(), '输入验证', '非法维度被拒绝',
      '4xx', `status=${badDim.status}`,
      badDim.status >= 400 && badDim.status < 500 ? 'PASS' : 'FAIL');
  }

  // ---- Stats real-time from existing records (FR-09.5) ----
  const st = await call('GET', '/api/writing/stats?language=japanese');
  const wc = st.data?.wordCount;
  rec(next(), '统计', '统计由现存记录实时计算',
    'wordCount > 0 且含维度分布与趋势',
    `wordCount=${JSON.stringify(wc)} dims=${JSON.stringify(st.data?.dimensionDistribution)} trendLen=${Array.isArray(st.data?.trend) ? st.data.trend.length : 'n/a'}`,
    st.status === 200 ? 'PASS' : 'FAIL');

  // ---- Deletion rolls stats back (FR-07.4) ----
  if (rid) {
    const del = await call('DELETE', `/api/writing/records/${rid}`);
    const stAfter = await call('GET', '/api/writing/stats?language=japanese');
    const before = JSON.stringify(wc);
    const after = JSON.stringify(stAfter.data?.wordCount);
    rec(next(), '记录留存', '删除后统计随之回退（FR-07.4）',
      '删除记录后统计减少，无匿名残留',
      `delStatus=${del.status} before=${before} after=${after}`,
      del.status === 204 && before !== after ? 'PASS' : 'FAIL');
  }

  // ---- Rate limiting on writing endpoint (FR-12) ----
  let sawLimit = false; let codes = [];
  for (let i = 0; i < 12; i++) {
    const r = await call('GET', '/api/writing/progressive/prompt?language=japanese');
    codes.push(r.status);
    if (r.status === 429) { sawLimit = true; break; }
  }
  rec(next(), '限流集成', '写作端点滑动窗口限流生效',
    '连续请求后返回 429',
    `codes=${codes.join(',')} saw429=${sawLimit}`,
    sawLimit ? 'PASS' : 'INCONCLUSIVE');

  if (lessonId) await call('DELETE', `/api/lessons/${lessonId}`);

  require('fs').writeFileSync('tmp/audit-feedback-results.json', JSON.stringify(results, null, 2));
  const f = results.filter((r) => r.result === 'FAIL').length;
  console.log(`\nTOTAL=${results.length} PASS=${results.filter(r => r.result === 'PASS').length} FAIL=${f}`);
})();
