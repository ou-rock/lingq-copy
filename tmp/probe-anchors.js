// Run U3a anchor drafts through the real product submit path to check whether
// empty feedback is systematic. Structure/metadata only; no secrets logged.
const BASE = 'http://127.0.0.1:3002';
let cookie = '';
async function call(method, path, body, useCookie = true) {
  const headers = { 'Content-Type': 'application/json', Origin: BASE };
  if (useCookie && cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

const ANCHORS = [
  ['JA-01', 'japanese', '私の心が痛いです。'],
  ['JA-03', 'japanese', '先生、明日来るか？'],
  ['DE-01', 'german', 'Ich helfe meinen Bruder.'],
  ['DE-02', 'german', 'Ich habe gestern ins Kino gegangen.'],
  ['DE-03', 'german', 'Ich mache eine Entscheidung.'],
  ['IT-02', 'italian', 'La mia sorella è alto.'],
  ['KO-01', 'korean', '저는 밥을 먹고 싶다.'],
  ['YUE-02', 'cantonese', '我要去做我的功課。'],
];

(async () => {
  const u = 'audit_' + Date.now().toString(36);
  const p = 'Aud!' + Math.random().toString(36).slice(2, 12) + 'T8';
  const reg = await call('POST', '/api/auth/register-first-admin', { username: u, password: p }, false);
  if (reg.status >= 400) {
    console.log('first-admin already exists (status=' + reg.status + '); creating fresh env is required');
    process.exit(2);
  }
  const me = await call('GET', '/api/auth/me');
  if (!me.data?.user) { console.log('no session established'); process.exit(3); }

  const rows = [];
  for (const [id, lang, draft] of ANCHORS) {
    // spread calls to avoid the sliding-window limiter
    await new Promise((r) => setTimeout(r, 9000));
    const sub = await call('POST', '/api/writing/contrastive/submit', { language: lang, draft });
    const fb = sub.data?.record?.feedback;
    const count = Array.isArray(fb) ? fb.length : null;
    const dims = Array.isArray(fb) ? fb.map((f) => f.dimension).join('+') : 'n/a';
    rows.push({ id, lang, status: sub.status, count, dims });
    console.log(`${id} ${lang} status=${sub.status} count=${count} dims=${dims}`);
  }
  const empty = rows.filter((r) => r.count === 0).length;
  console.log(`\nANCHORS=${rows.length} EMPTY=${empty} NONEMPTY=${rows.length - empty}`);
  require('fs').writeFileSync('tmp/anchor-probe.json', JSON.stringify(rows, null, 2));
})();
