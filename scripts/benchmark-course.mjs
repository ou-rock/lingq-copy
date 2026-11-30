import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: {
  samples: { type: 'string', default: '30' }, viewport: { type: 'string', default: 'both' },
  output: { type: 'string' },
  'legacy-build': { type: 'string' },
  'hot-update': { type: 'string' },
  trace: { type: 'boolean' },
  'visible-probe': { type: 'string', default: 'intersection' },
  'diagnostic-css': { type: 'string' },
} });
const samples = Number(values.samples);
assert(Number.isInteger(samples) && samples > 0 && samples <= 100);
const viewports = { desktop: [1440, 900], mobile: [390, 844] };
assert(values.viewport === 'both' || Object.hasOwn(viewports, values.viewport));
assert(['intersection','rect'].includes(values['visible-probe']));
const browserExe = [process.env.CHROME_PATH, process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(file => file && fs.existsSync(file));
assert(browserExe, 'Set CHROME_PATH to a Chromium executable');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-course-bench-'));
process.env.LINGQ_DATA_DIR = path.join(scratch, 'reader');
process.env.IMMERSO_DATA_DIR = path.join(scratch, 'course');
process.env.PROGRESS_STORE_PATH = path.join(scratch, 'course', 'progress.json');
const report = { browser: '', visibleProbe: values['visible-probe'], catalog: {}, groups: {}, failures: [] };
let browser, server, database;
let online = true;
let transfers;
const flush = () => {
  if (values.output) fs.writeFileSync(values.output, JSON.stringify(report, null, 2));
};
function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = p => sorted.length ? Math.round(sorted[Math.ceil(sorted.length * p) - 1] * 100) / 100 : null;
  return { n: values.length, p50: at(0.5), p95: at(0.95) };
}
function protocol(child) {
  let id = 0;
  let buffer = '';
  const pending = new Map();
  const traceEvents = [];
  let traceDone;
  child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data', chunk => {
    buffer += chunk;
    let split;
    while ((split = buffer.indexOf('\0')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, split));
      buffer = buffer.slice(split + 1);
      if (reply.method === 'Tracing.dataCollected') traceEvents.push(...reply.params.value);
      if (reply.method === 'Tracing.tracingComplete') traceDone?.();
      const request = pending.get(reply.id);
      if (!request) continue;
      pending.delete(reply.id);
      clearTimeout(request.timer);
      if (reply.error) request.reject(new Error(reply.error.message));
      else request.resolve(reply.result);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const number = ++id;
    const timer = setTimeout(() => { pending.delete(number); reject(new Error('Timeout ' + method)); }, 120000);
    pending.set(number, { resolve, reject, timer });
    child.stdio[3].write(JSON.stringify({ id: number, method, params, sessionId }) + '\0');
  });
  send.trace = async action => {
    if (!values.trace) return action();
    await send('Tracing.start', { categories:'devtools.timeline,blink,blink.user_timing,fonts,loading,disabled-by-default-devtools.timeline,disabled-by-default-blink.debug',
      transferMode:'ReportEvents' });
    try { return await action(); } finally {
      const done = new Promise(r=>{traceDone=r});await send('Tracing.end');await done;
      if(values.output) fs.writeFileSync(values.output+'.trace.json', JSON.stringify({traceEvents}));
    }
  };
  return send;
}
const visible = `new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(Error('Course homepage missing')), 15000);
  function check() {
    if (!document.querySelector('.language-actions .btn-primary')) return requestAnimationFrame(check);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(performance.now()); }));
  }
  check();
})`;
const installedCatalog = `(async()=>{
  const scope=(await navigator.serviceWorker.ready).scope;
  const cache=await caches.open('langrock-course-public-v1:'+scope);
  const end=performance.now()+90000;
  while(performance.now()<end){
    const state=await cache.match(scope+'data/catalog/state');
    if(state) return (await state.json()).active;
    await new Promise(r=>setTimeout(r,75));
  }
  throw Error('Automatic offline installation did not complete');
})()`;
try {
  database = (await import('../apps/lingq/backend/dist/db/database.js')).default;
  database.getDatabase(':memory:');
  const { createApp, setShellBase } = await import('../shell/server.mjs');
  const app = createApp();
  let serveLegacy = false;
  let legacyWorker = false;
  let blockUpgradeObjects = false;
  let upgradeRequests = 0;
  let withheld = '';
  let withheldRequests = 0;
  const legacy = values['legacy-build'] && path.resolve(values['legacy-build']);
  server = http.createServer((req, res) => {
    if (!online) return req.socket.destroy();
    if (withheld && req.url.includes('/objects/' + withheld + '.json')) {
      withheldRequests++; res.statusCode=503; return res.end();
    }
    const sample = transfers;
    if (sample && /\/catalog\/(?:manifest\.json|objects\/)/.test(req.url)) {
      res.once('finish', () => {
        if (res.statusCode !== 200) return;
        const bytes = Number(res.getHeader('content-length')) || 0;
        if (req.url.includes('/objects/')) { sample.objectRequests++; sample.objectBytes += bytes; }
        else { sample.catalogRequests++; sample.catalogBytes += bytes; }
      });
    }
    if (blockUpgradeObjects && req.url.includes('/catalog/objects/')) {
      upgradeRequests++;
      res.statusCode=503; return res.end();
    }
    if (serveLegacy || (legacyWorker && req.url === '/sw.js')) {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const name = ['/course/', '/index.html'].includes(pathname) ? 'index.html' :
        pathname === '/sw.js' ? 'sw.js' : /^\/js\/[\w.-]+$/.test(pathname) ? pathname.slice(1) : '';
      if (name && fs.existsSync(path.join(legacy, name))) {
        res.setHeader('Content-Type', name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.js') ? 'text/javascript' : 'text/css');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(fs.readFileSync(path.join(legacy, name)));
      }
    }
    app(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  setShellBase(origin);
  const shellHtml = fs.readFileSync(path.join(root,'apps/immerso/public/index.html'),'utf8');
  report.shell = { sha256:createHash('sha256').update(shellHtml).digest('hex'),
    entry:shellHtml.match(/<script[^>]+src="([^"]+\.js)"/)?.[1] };
  const api = await fetch(origin + '/course/api/catalog/manifest.json');
  const catalog = await api.json();
  const gzipBytes = Number(api.headers.get('content-length'));
  assert.equal(api.headers.get('content-encoding'), 'gzip');
  assert(gzipBytes > 0 && gzipBytes <= 128 * 1024);
  const baseline = JSON.stringify(catalog);
  for (const alias of ['/course/data/catalog/manifest.json', '/data/catalog/manifest.json']) {
    assert.equal(await (await fetch(origin + alias)).text(), baseline);
    assert.equal((await fetch(origin + alias, { headers: { 'If-None-Match': api.headers.get('etag') } })).status, 304);
  }
  assert(!catalog.courses.some(c => c.units.some(u => u.lessons.some(l => 'screens' in l))));
  const dir = path.join(root, 'apps/immerso/public/data/catalog/objects');
  const objects = new Set();
  const lessons = catalog.courses.flatMap(c => c.units.flatMap(u => u.lessons));
  for (const lesson of lessons) objects.add(lesson.shard + '.json');
  for (const course of catalog.courses) for (const key of ['audioShard', 'storiesShard', 'scenesShard']) objects.add(course[key] + '.json');
  for (const [alias, hash] of Object.entries(catalog.assets)) objects.add(hash + path.extname(alias));
  const bytes = [...objects].reduce((n, name) => n + fs.statSync(path.join(dir, name)).size, 0);
  report.catalog = { version: catalog.version, rawBytes: Buffer.byteLength(baseline), gzipBytes, lessons: lessons.length,
    offlineObjects: objects.size, offlineContentBytes: bytes,
    offlineTransferBodyBytes: [...objects].reduce((n, name) => n + fs.statSync(path.join(dir, name.endsWith('.json') ? name + '.gz' : name)).size, gzipBytes) };
  browser = spawn(browserExe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--remote-debugging-pipe', '--user-data-dir=' + path.join(scratch, 'chromium')],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
  const send = protocol(browser);
  report.browser = (await send('Browser.getVersion')).product;
  for (const [name, [width, height]] of Object.entries(viewports)) {
    if (values.viewport !== 'both' && values.viewport !== name) continue;
    const group = report.groups[name] = { samples: [], failed: 0 };
    for (let i = 1; i <= samples; i++) {
      const { browserContextId } = await send('Target.createBrowserContext');
      try {
        const { targetId } = await send('Target.createTarget', { browserContextId, url: 'about:blank' });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        const tab = (method, params) => send(method, params, sessionId);
        const evaluate = async expression => {
          const result = await tab('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
          return result.result.value;
        };
        await tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: name === 'mobile' });
        await tab('Page.enable');
        // Target navigation returns once committed. Poll its own URL to avoid evaluating in the pre-navigation document.
        const navigate = async url => {
          await tab('Page.navigate', { url });
          for (let j = 0; j < 200; j++) {
            try { if (await evaluate('location.href') === url) return; } catch {}
            await delay(10);
          }
          throw new Error('Navigation did not commit');
        };
        if (legacy && !report.migration) {
          serveLegacy = true;
          await navigate(origin + '/course/?visit=legacy');
          await evaluate(visible);
          await evaluate(`(async () => {
            const reg = await navigator.serviceWorker.ready;
            if (!navigator.serviceWorker.controller) await new Promise(r => {
              navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}); reg.active.postMessage({type:'claim'});
            });
            if (!await caches.match('/data/courses.json')) throw Error('Missing legacy package');
            const old=await caches.open('immerso-audio-v1');
            await old.put('/course/api/tts?__sw=old',new Response('synthetic old private response'));
          })()`);
          serveLegacy = false;
          legacyWorker = true;
          await navigate(origin + '/course/?visit=new-client-old-worker');
          await evaluate(visible);
          // The new page's first ready/idle callback is delivered to the still
          // active legacy worker. It does not understand sync-catalog messages.
          await delay(200);
          legacyWorker = false;
          blockUpgradeObjects = true;
          await evaluate(`(async () => {
            const changed = new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
            await (await navigator.serviceWorker.ready).update(); await changed;
          })()`);
          for(let j=0; !upgradeRequests && j<100; j++) await delay(50);
          assert( upgradeRequests>0, 'New page did not automatically sync when the new worker took control');
          blockUpgradeObjects = false;
          online = false;
          await navigate(origin + '/course/?visit=upgraded-offline');
          await evaluate(`new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('upgraded shell missing')),10000);
            function check(){if(document.querySelector('.language-card')){clearTimeout(t);resolve(true)}else requestAnimationFrame(check)}check()})`);
          await evaluate("location.hash='/lesson/de/de-u1-l1'");
          await evaluate(`new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('legacy lesson unavailable after upgrade')),10000);
            function check(){if(document.querySelector('.action-btn')){clearTimeout(t);resolve(true)}else requestAnimationFrame(check)}check()})`);
          online = true;
          await navigate(origin + '/course/?visit=reconnect');
          await evaluate(visible);
          assert.equal(await evaluate(installedCatalog),catalog.version);
          assert(!await evaluate("caches.has('immerso-audio-v1')"));
          report.migration = { legacyBuild: legacy, newPageOnLegacyWorker:true, offlineLessonAfterUpgrade: true, automaticallyCompleted:true,
            automaticObjectRequestsAfterControllerChange:upgradeRequests, previousPrivateAudioRemoved:true };
          await send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' }, sessionId);
        }
        transfers = { objectRequests:0, objectBytes:0, catalogRequests:0, catalogBytes:0 };
        await navigate(origin + '/course/?visit=cold');
        const cold = await evaluate(visible);
        assert.equal(await evaluate("new URL(document.querySelector('script[type=module]').src).pathname"), report.shell.entry);
        assert(!await evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('/api/courses') || r.name.includes('/data/courses.json'))"));
        const installStart = performance.now();
        assert.equal(await evaluate(installedCatalog), catalog.version);
        const install = performance.now() - installStart;
        const offlineDownload = transfers;
        transfers = undefined;
        await navigate(origin + '/course/?visit=hot');
        const hot = await evaluate(visible);
        if (values['diagnostic-css']) {
          const css=fs.readFileSync(values['diagnostic-css'],'utf8');
          await evaluate(`(()=>{const style=document.createElement('style');style.textContent=${JSON.stringify(css)};document.head.append(style)})()`);
        }
        const map = await send.trace(async () => {
        const point = await evaluate(`(() => {
          const a = document.querySelector('.language-card a[href="#/course/de"]');
          a.scrollIntoView({block:'center'}); const rect = a.getBoundingClientRect();
          window.mapTasks = [];
          const observer = new PerformanceObserver(rows => mapTasks.push(...rows.getEntries()));
          observer.observe({type:'longtask', buffered:true}); window.mapObserver = observer;
          window.mapFrames=[];
          if(PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')){
            window.mapFrameObserver=new PerformanceObserver(rows=>mapFrames.push(...rows.getEntries()));
            mapFrameObserver.observe({type:'long-animation-frame',buffered:true});
          }
          a.addEventListener('pointerdown',()=>{window.mapInputStart=performance.now()},{once:true,capture:true});
          a.addEventListener('click', () => {
            window.mapStart = performance.now();
            performance.mark('course-map-click');
            const selector='#map-lesson-de-u1-l1[aria-current=step]';
            function frames() {
              requestAnimationFrame(() => requestAnimationFrame(() => {
                window.mapEnd = performance.now();
                performance.mark('course-map-visible');
                window.mapRows = document.querySelectorAll('.lesson-row').length;
              }));
            }
            if (${JSON.stringify(values['visible-probe'])} === 'rect') {
              function check() {
                const r=document.querySelector(selector)?.getBoundingClientRect();
                if (!(r && r.top < innerHeight && r.bottom > 0)) return requestAnimationFrame(check);
                frames();
              }
              check();
            } else {
              // Let the browser perform normal layout and report intersection.
              // Neither MutationObserver nor this callback forces layout.
              const io=new IntersectionObserver(entries=>{
                if(entries.some(e=>e.isIntersecting&&e.intersectionRect.height>0)){
                  io.disconnect();frames();
                }
              });
              const mutations=new MutationObserver(()=>{
                const target=document.querySelector(selector);if(!target)return;
                mutations.disconnect();io.observe(target);
              });
              mutations.observe(document.querySelector('main'),{childList:true,subtree:true});
            }
          }, {once:true, capture:true}); return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
        })()`);
        await tab('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
        await tab('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
        return await evaluate(`(async () => {
          const deadline = performance.now()+10000;
          while(!window.mapEnd){if(performance.now()>deadline)throw Error('Current map target not visible');await new Promise(r=>setTimeout(r,10));}
          await new Promise(r=>setTimeout(r,60));
          mapTasks.push(...mapObserver.takeRecords());mapObserver.disconnect();
          if(window.mapFrameObserver){mapFrames.push(...mapFrameObserver.takeRecords());mapFrameObserver.disconnect()}
          return { duration:mapEnd-mapStart, inputDuration:mapEnd-mapInputStart, rows:mapRows, longTasks:mapTasks.filter(e=>e.startTime<mapEnd&&e.startTime+e.duration>mapInputStart)
            .map(e=>({start:e.startTime-mapStart,duration:e.duration,name:e.name,attribution:e.attribution.map(a=>a.toJSON())})),
            frames:mapFrames.filter(e=>e.startTime<mapEnd&&e.startTime+e.duration>mapInputStart).map(e=>({...e.toJSON(),
              scripts:e.scripts.map(s=>({start:s.startTime,duration:s.duration,invoker:s.invoker,invokerType:s.invokerType,
                functionName:s.sourceFunctionName,url:s.sourceURL,position:s.sourceCharPosition,forcedLayout:s.forcedStyleAndLayoutDuration}))})) };
        })()`);
        });
        if (values.trace) {
          group.diagnosis = map;
          await tab('DOM.enable');
          await tab('CSS.enable');
          const { root: doc }=await tab('DOM.getDocument');
          group.fonts={};
          for (const selector of ['.unit-head h2 button','.lesson-row .state','.lesson-row .go','.lesson-row b','.unit-show-all','.course-level-filter select','.page-title','.page .mini-btn']) {
            const {nodeId}=await tab('DOM.querySelector',{nodeId:doc.nodeId,selector});
            if(nodeId)group.fonts[selector]=(await tab('CSS.getPlatformFontsForNode',{nodeId})).fonts;
          }
        }
        if (i === 1) {
          const enter = async () => {
            for (const type of ['keyDown', 'keyUp']) await tab('Input.dispatchKeyEvent',
              { type, key:'Enter', code:'Enter', windowsVirtualKeyCode:13, nativeVirtualKeyCode:13,
                ...(type === 'keyDown' && { text:'\r', unmodifiedText:'\r' }) });
          };
          const until = expression => evaluate(`new Promise((resolve,reject)=>{ const end=performance.now()+10000;
            function check(){if(${expression})resolve(true);else if(performance.now()>end)reject(Error(${JSON.stringify(expression)}+' timeout '+location.hash+' focus '+document.activeElement.tagName+'#'+document.activeElement.id+' scroll '+scrollY));else requestAnimationFrame(check)}check()})`);
          const id = await evaluate(`(() => { const b=document.querySelector('button[id^=unit-toggle-][aria-expanded=false]');
            b.focus(); return b.getAttribute('aria-controls'); })()`);
          await enter();
          await until("!document.getElementById(" + JSON.stringify(id) + ").hidden");
          const before = await evaluate(`(() => {const a=document.querySelector('#${id} .lesson-row');a.scrollIntoView({block:'center'});a.focus();
            return {id:a.id,y:window.scrollY}})()`);
          await enter();
          await until("document.querySelector('button.close')");
          await evaluate("document.querySelector('button.close').focus()");
          await enter();
          await until("document.activeElement?.id === " + JSON.stringify(before.id));
          const after = await evaluate("({id:document.activeElement.id,y:window.scrollY})");
          assert(Math.abs(after.y - before.y) <= 2, 'Returned map scroll position differs');
          group.keyboard = { before, after };
        }
        online = false;
        await navigate(origin + '/course/?visit=offline');
        const offline = await evaluate(`new Promise(resolve => { function check(){ if(document.querySelector('.language-card'))resolve(true);else requestAnimationFrame(check); } check(); })`);
        assert(offline);
        await evaluate("location.hash='/lesson/de/de-u1-l1'");
        await evaluate(`new Promise((resolve,reject) => { const t=setTimeout(()=>reject(Error('offline lesson unavailable')),10000);
          function check(){if(document.querySelector('.action-btn')){clearTimeout(t);resolve(true)}else requestAnimationFrame(check)}check(); })`);
        const privateKeys = await evaluate(`(async()=>{let count=0;for(const name of await caches.keys())for(const key of await (await caches.open(name)).keys())
          if(/\\/(?:course|reader)\\/api\\/(?:progress|review|auth)/.test(new URL(key.url).pathname))count++;return count})()`);
        assert.equal(privateKeys, 0);
        if (i === 1) {
          const offlineVersions = await evaluate(`Promise.all(['/api/catalog/manifest.json','/data/catalog/manifest.json',
            '/api/catalog/versions/${catalog.version}.json'].map(async url => {
              const res=await fetch(url);return {header:res.headers.get('X-Course-Catalog-Version'), version:(await res.json()).version};
            }))`);
          for (const entry of offlineVersions) assert.deepEqual(entry, { header:catalog.version, version:catalog.version });
          group.offlineVersions = offlineVersions;
        }
        group.samples.push({ i, cold, hot, install, offline, offlineDownload, map });
        if (values['hot-update'] && !report.update) {
          online = true;
          const version = values['hot-update'];
          assert(/^[a-f0-9]{64}$/.test(version) && version !== catalog.version);
          const next = JSON.parse(fs.readFileSync(path.join(dir,'../versions',version+'.json'),'utf8'));
          const different = next.courses.flatMap(c=>c.units.flatMap(u=>u.lessons)).filter(l=>!objects.has(l.shard+'.json'));
          assert(different.length>0);
          withheld = different.at(-1).shard;
          process.env.COURSE_CATALOG_VERSION = version;
          await navigate(origin + '/course/?visit=interrupted-update');
          await evaluate(visible);
          for(let j=0;!withheldRequests&&j<250;j++)await delay(40);
          assert(withheldRequests>0);
          assert.equal(await evaluate(installedCatalog),catalog.version);
          withheld = '';
          await navigate(origin + '/course/?visit=resume-update');
          const waitVersion = version => evaluate(`(async()=>{
            const scope=(await navigator.serviceWorker.ready).scope;
            const c=await caches.open('langrock-course-public-v1:'+scope);
            for(let i=0;i<1000;i++){const state=await (await c.match(scope+'data/catalog/state')).json();
              if(state.active===${JSON.stringify(version)})return state;await new Promise(r=>setTimeout(r,50))}
            throw Error('Content update did not activate')
          })()`);
          assert.deepEqual(await waitVersion(version),{active:version,previous:catalog.version});
          online = false;
          const oldVersion = await evaluate(`fetch('/data/catalog/versions/${catalog.version}.json').then(r=>r.json()).then(m=>m.version)`);
          assert.equal(oldVersion,catalog.version);
          online = true;
          process.env.COURSE_CATALOG_VERSION = catalog.version;
          transfers = { objectRequests:0,objectBytes:0,catalogRequests:0,catalogBytes:0 };
          await navigate(origin + '/course/?visit=rollback');
          const rolledBack=await waitVersion(catalog.version);
          assert.deepEqual(rolledBack,{active:catalog.version,previous:version});
          assert.equal(transfers.objectRequests,0);
          report.update={from:catalog.version,to:version,interruptedRequests:withheldRequests,oldReleaseOffline:true,
            recovered:true,rollback:rolledBack,rollbackObjectRequests:transfers.objectRequests};
          transfers=undefined;
        }
      } catch (error) {
        group.failed++;
        report.failures.push({ viewport: name, i, error: String(error) });
      } finally {
        online = true;
        await send('Target.disposeBrowserContext', { browserContextId });
        flush();
      }
      if (i % 5 === 0 || group.failed) console.log(name, i, 'failures', group.failed);
      if (group.failed >= 2 && group.samples.length === 0) break;
    }
    for (const metric of ['cold', 'hot', 'install']) group[metric] = percentiles(group.samples.map(s => s[metric]));
    group.map = percentiles(group.samples.map(s => s.map.duration));
    group.longTasks = group.samples.flatMap(s => s.map.longTasks.map(task => ({ sample: s.i, ...task })));
    group.mapRows = [...new Set(group.samples.map(s => s.map.rows))];
    group.targets = { mapVisibleP95:group.samples.length === samples && group.map.p95 <= 150,
      mapTasksBelow50:group.samples.length === samples && group.longTasks.length === 0,
      installedAndAvailableOffline:group.samples.filter(s=>s.offline).length };
    console.log(name, JSON.stringify({ cold: group.cold, hot: group.hot, install: group.install, map:group.map,
      rows:group.mapRows, longTasks:group.longTasks.length, failed:group.failed }));
  }
  assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
} finally {
  flush();
  if (browser && browser.exitCode === null) {
    const closed = once(browser, 'exit');
    browser.kill();
    await closed;
  }
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  database?.closeDatabase();
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
}
