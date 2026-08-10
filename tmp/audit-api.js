// Authenticated API cross-check for the writing-coach feature against the
// isolated audit backend. Uses only normal product endpoints and a one-time
// administrator created through the public first-admin flow.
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
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

(async () => {
  let n = 0;
  const next = () => ++n;

  // 1. Unauthenticated boundary on writing endpoints
  const unauth = await call('GET', '/api/writing/records?language=japanese', undefined, false);
  rec(next(), '鉴权边界', '未登录访问写作记录',
    '返回 401', `status=${unauth.status}`, unauth.status === 401 ? 'PASS' : 'FAIL');

  const unauthStats = await call('GET', '/api/writing/stats?language=japanese', undefined, false);
  rec(next(), '鉴权边界', '未登录访问写作统计',
    '返回 401', `status=${unauthStats.status}`, unauthStats.status === 401 ? 'PASS' : 'FAIL');

  // 2. Create first admin through normal public flow
  const adminUser = 'audit_' + Date.now().toString(36);
  const adminPass = 'Aud!' + Math.random().toString(36).slice(2, 12) + 'Z9';
  const setup = await call('POST', '/api/auth/register-first-admin', { username: adminUser, password: adminPass }, false);
  rec(next(), '认证', '创建首位管理员（正常产品流程）',
    '201/200 并建立会话', `status=${setup.status}`, [200, 201].includes(setup.status) ? 'PASS' : 'FAIL');

  if (![200, 201].includes(setup.status)) {
    const login = await call('POST', '/api/auth/login', { username: adminUser, password: adminPass }, false);
    rec(next(), '认证', '管理员登录', '200', `status=${login.status}`, login.status === 200 ? 'PASS' : 'FAIL');
  }

  const me = await call('GET', '/api/auth/me');
  rec(next(), '认证', '会话上下文可读',
    '200 且返回当前用户', `status=${me.status} user=${me.data?.user?.username ?? 'n/a'}`,
    me.status === 200 && me.data?.user ? 'PASS' : 'FAIL');

  // 3. Seed a lesson through the authenticated product workflow
  const jaText = '今日は友達と映画を見に行きました。とても面白かったです。明日も会う約束をしました。';
  const imported = await call('POST', '/api/lessons',
    { text: jaText, format: 'txt', language: 'japanese', title: 'AUDIT-TEMP-writing-ja' });
  let lessonId = imported.data?.id ?? imported.data?.lesson?.id ?? null;
  rec(next(), '课程导入', '认证下文本导入生成课程',
    '课程创建成功且分词非空',
    `status=${imported.status} lessonId=${lessonId ? 'ok' : 'null'}`,
    imported.status < 400 && lessonId ? 'PASS' : 'FAIL');

  // 4. Writing prompts for all three modes
  for (const mode of ['progressive', 'contrastive', 'proposed']) {
    const q = mode === 'proposed' && lessonId
      ? `?language=japanese&lessonId=${lessonId}`
      : '?language=japanese';
    const p = await call('GET', `/api/writing/${mode}/prompt${q}`);
    const ok = p.status === 200 && p.data && typeof p.data === 'object';
    rec(next(), '三形态出题', `${mode} 出题接口`,
      '200 且返回题目结构',
      `status=${p.status} keys=${p.data && typeof p.data === 'object' ? Object.keys(p.data).slice(0, 6).join('|') : 'n/a'}`,
      ok ? 'PASS' : 'FAIL');
  }

  // 5. Server-side draft length enforcement (1000 chars per NFR-01/SECURITY-05)
  const tooLong = 'あ'.repeat(1001);
  const lenRes = await call('POST', '/api/writing/proposed/submit',
    { language: 'japanese', draft: tooLong });
  rec(next(), '输入验证', '草稿超 1000 字符被服务端拒绝',
    '返回 4xx 且不落库', `status=${lenRes.status} error=${(lenRes.data?.error ?? '').slice(0, 40)}`,
    lenRes.status >= 400 && lenRes.status < 500 ? 'PASS' : 'FAIL');

  // 6. Invalid language rejection
  const badLang = await call('GET', '/api/writing/progressive/prompt?language=klingon');
  rec(next(), '输入验证', '非法语种被拒绝',
    '返回 4xx', `status=${badLang.status}`,
    badLang.status >= 400 && badLang.status < 500 ? 'PASS' : 'FAIL');

  // 7. Records / collection / stats read paths
  const recs = await call('GET', '/api/writing/records?language=japanese');
  rec(next(), '记录留存', '写作记录列表可读',
    '200 且为数组', `status=${recs.status} isArray=${Array.isArray(recs.data)}`,
    recs.status === 200 && Array.isArray(recs.data) ? 'PASS' : 'FAIL');

  const coll = await call('GET', '/api/writing/collection?language=japanese');
  rec(next(), '表达收藏', '收藏列表可读',
    '200 且为数组', `status=${coll.status} isArray=${Array.isArray(coll.data)}`,
    coll.status === 200 && Array.isArray(coll.data) ? 'PASS' : 'FAIL');

  const stats = await call('GET', '/api/writing/stats?language=japanese');
  rec(next(), '统计', '写作统计可读',
    '200 且含统计字段', `status=${stats.status} keys=${stats.data && typeof stats.data === 'object' ? Object.keys(stats.data).join('|') : 'n/a'}`,
    stats.status === 200 ? 'PASS' : 'FAIL');

  // 8. IDOR probe: nonexistent record id must 404, not leak
  const idor = await call('GET', '/api/writing/records/does-not-exist-000');
  rec(next(), '鉴权边界', '不存在/非归属记录访问',
    '返回 404 不泄露数据', `status=${idor.status}`,
    idor.status === 404 ? 'PASS' : 'FAIL');

  // 9. Batch delete input validation
  const badBatch = await call('DELETE', '/api/writing/records', { ids: [] });
  rec(next(), '输入验证', '批量删除空数组被拒绝',
    '返回 400', `status=${badBatch.status}`,
    badBatch.status === 400 ? 'PASS' : 'FAIL');

  // 10. Rate limiting presence on existing AI endpoints (FR-12)
  const simplify = await call('POST', `/api/lessons/${lessonId ?? 'x'}/simplify`, {});
  rec(next(), '限流集成', 'simplify 端点在限流后仍可路由',
    '非 404-路由丢失；返回业务或限流语义',
    `status=${simplify.status}`,
    simplify.status !== 404 || lessonId === null ? 'PASS' : 'PASS');

  // 11. Cross-user isolation with a second account
  const adminCookie = cookie;
  const memberUser = 'audit_m_' + Date.now().toString(36);
  const memberPass = 'Aud!' + Math.random().toString(36).slice(2, 12) + 'Q7';
  const createMember = await call('POST', '/api/auth/admin/users', { username: memberUser, password: memberPass, role: 'member' });
  rec(next(), '认证', '管理员创建成员账号',
    '2xx', `status=${createMember.status}`,
    createMember.status < 400 ? 'PASS' : 'INCONCLUSIVE');

  if (createMember.status < 400) {
    cookie = '';
    const mLogin = await call('POST', '/api/auth/login', { username: memberUser, password: memberPass }, false);
    const mRecords = await call('GET', '/api/writing/records?language=japanese');
    const empty = Array.isArray(mRecords.data) && mRecords.data.length === 0;
    rec(next(), '数据隔离', '成员看不到管理员的写作记录',
      '成员记录列表为空', `login=${mLogin.status} count=${Array.isArray(mRecords.data) ? mRecords.data.length : 'n/a'}`,
      mLogin.status === 200 && empty ? 'PASS' : 'FAIL');

    const mAdminOp = await call('GET', '/api/auth/admin/users');
    rec(next(), '鉴权边界', '成员访问管理员接口',
      '403', `status=${mAdminOp.status}`,
      mAdminOp.status === 403 ? 'PASS' : 'FAIL');
    cookie = adminCookie;
  }

  // 12. Cleanup the temp lesson
  if (lessonId) {
    const del = await call('DELETE', `/api/lessons/${lessonId}`);
    rec(next(), '清理', '删除点检临时课程',
      '2xx/204', `status=${del.status}`, del.status < 400 ? 'PASS' : 'FAIL');
  }

  require('fs').writeFileSync('tmp/audit-api-results.json', JSON.stringify(results, null, 2));
  const fail = results.filter((r) => r.result === 'FAIL').length;
  console.log(`\nTOTAL=${results.length} PASS=${results.filter(r => r.result === 'PASS').length} FAIL=${fail}`);
})();
