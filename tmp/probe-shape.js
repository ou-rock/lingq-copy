// Inspect the actual submit response shape (structure only, no secrets).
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
(async () => {
  const u = 'audit_' + Date.now().toString(36);
  const p = 'Aud!' + Math.random().toString(36).slice(2, 12) + 'M5';
  const reg = await call('POST', '/api/auth/register-first-admin', { username: u, password: p }, false);
  console.log('register status=' + reg.status);
  const draft = '私の心が痛いです。昨日友達と映画を見に行きました、とても面白かったです。';
  const sub = await call('POST', '/api/writing/proposed/submit', { language: 'japanese', draft });
  console.log('submit status=' + sub.status);
  console.log('TOP-LEVEL KEYS: ' + (sub.data && typeof sub.data === 'object' ? Object.keys(sub.data).join(', ') : typeof sub.data));
  console.log(JSON.stringify(sub.data, null, 2).slice(0, 2500));
})();
