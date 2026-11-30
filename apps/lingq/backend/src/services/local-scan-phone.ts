import { createHash } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { isIPv4 } from 'node:net';

function isPrivateIPv4(address = ''): boolean {
  if (!isIPv4(address)) return false;
  const [first, second] = address.split('.').map(Number);
  return first === 10 || (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31);
}

function interfacePriority(name: string): number {
  if (/virtual|vethernet|docker|vpn|wsl|vmware|vbox|tailscale|tun\d|bridge|^br-/i.test(name)) return 3;
  if (/wi[ -]?fi|wireless|wlan|无线|^wl/i.test(name)) return 0;
  if (/ethernet|以太网|^eth|^en/i.test(name)) return 1;
  return 2;
}

export function localScanAddresses(): Map<string, string> {
  const addresses = new Map<string, string>();
  const interfaces = Object.entries(os.networkInterfaces())
    .sort(([a], [b]) => interfacePriority(a) - interfacePriority(b));
  for (const [name, entries] of interfaces) {
    for (const entry of entries || []) {
      if (!entry.internal && isPrivateIPv4(entry.address) && !addresses.has(entry.address)) {
        addresses.set(entry.address, name);
      }
    }
  }
  return addresses;
}

// URL fragments stay inside WeChat's browser. Only the same-origin POST sends
// the phone secret to this short-lived listener, and never sends a desktop token.
const confirmScript = `(function () {
  var message = document.getElementById('status');
  var token = window.location.hash.slice(1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    message.textContent = '这个链接缺少扫码凭证，请重新扫描电脑上的二维码。';
    return;
  }
  try { window.history.replaceState(null, '', window.location.pathname); } catch (error) {}
  var request = new XMLHttpRequest();
  request.open('POST', '/confirm');
  request.setRequestHeader('Authorization', 'Bearer ' + token);
  request.timeout = 10000;
  request.onload = function () {
    message.textContent = request.status === 200
      ? '扫码成功，请回到电脑继续使用本地体验账号。'
      : '二维码已失效，请在电脑上刷新后重新扫码。';
  };
  request.onerror = request.ontimeout = function () {
    message.textContent = '无法连接电脑，请确认手机和电脑连接同一 Wi-Fi，然后重新扫码。';
  };
  request.send();
})();`;

const scriptHash = createHash('sha256').update(confirmScript).digest('base64');
const phonePage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>langRock · 本地扫码体验</title><style>
html{color-scheme:light dark}body{font:18px/1.7 system-ui,sans-serif;margin:12vh auto;padding:0 1.5rem;max-width:28rem}
h1{font-size:1.5rem}p{margin-top:1rem}
</style></head><body><main><h1>本地扫码体验</h1><p id="status" role="status">正在确认扫码…</p>
<noscript>请在浏览器中启用 JavaScript，然后重新扫码。</noscript></main><script>${confirmScript}</script></body></html>`;

export function createPhoneServer(addresses: Map<string, string>, approve: (token: string) => boolean): http.Server {
  const server = http.createServer({ maxHeaderSize: 4096 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Connection', 'close');
    res.setHeader('Content-Security-Policy',
      `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'`);
    const { localAddress, localPort, remoteAddress } = req.socket;
    const host = req.headers.host || '';
    const address = host.split(':')[0];
    // Accept a local client as well as a phone connecting over the selected
    // private network interface. Don't trust forwarded addresses or hostnames.
    if (!addresses.has(address) || host !== `${address}:${localPort}` ||
        (localAddress !== address && localAddress !== '127.0.0.1') ||
        (!isPrivateIPv4(remoteAddress) && remoteAddress !== '127.0.0.1')) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === 'GET' && req.url === '/scan') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(phonePage);
      return;
    }
    if (req.method !== 'POST' || req.url !== '/confirm') {
      res.writeHead(404).end();
      return;
    }
    const origin = req.headers.origin;
    const credential = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '');
    if (origin !== `http://${host}` || req.headers['sec-fetch-site'] === 'cross-site' ||
        !credential || !approve(credential[1])) {
      res.writeHead(403).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('扫码成功');
  });
  server.maxConnections = 24;
  server.headersTimeout = 8_000;
  server.requestTimeout = 8_000;
  server.setTimeout(8_000, socket => socket.destroy());
  return server;
}
