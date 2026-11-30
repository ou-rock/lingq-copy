import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  samples: { type: 'string', default: '30' }, report: { type: 'string' },
  sizes: { type: 'string', default: '20,100,500,1000' }, 'service-only': { type: 'boolean' },
  group: { type: 'string' },
  diagnostics: { type: 'boolean' },
} });
const samples = Number(values.samples);
const sizes = values.sizes.split(',').map(Number);
assert(Number.isInteger(samples) && samples > 0);
assert(sizes.every((n,i) => Number.isInteger(n) && n > (sizes[i-1] ?? 0) && n <= 1000));
const root = fileURLToPath(new URL('../apps/lingq/', import.meta.url));
const require = createRequire(path.join(root,'backend/dist/server.js'));
const frontend = process.env.READER_BENCH_FRONTEND || path.join(root,'frontend/dist');
const scratch = mkdtempSync(path.join(tmpdir(),'reader-list-bench-'));
process.env.LINGQ_DATA_DIR = scratch;
process.env.OBS_ENABLED = 'false';
process.env.LOG_LEVEL = 'error';
const { getDatabase, closeDatabase } = require('./db/database.js');
const db = getDatabase(path.join(scratch,'fixture.db'));
const { listLessons } = require('./services/lesson-service.js');
const { listLessonSummaries } = require('./services/lesson-summary.js');
const { createSession } = require('./services/auth-service.js');
const owner = 'fixture-owner';
const language = 'german';
const corpus = 'am Tag liest das Kind im Park ein Buch und sieht viele kleine rote Blumen neben einem alten Baum mit blauem Schal doch heute findet es einen Stein auf dem Weg dann geht es wieder nach Hause'.split(' ');
const words = [...new Set(corpus)];
const tokens = Array.from({length:120}, (_,i) => corpus[i % corpus.length]);
const content = tokens.join(' ');
const lessonId = i => 'l' + String(i).padStart(5,'0');
db.prepare("INSERT INTO users(id,username,password_hash) VALUES(?,?,'unused')").run(owner,owner);
const addWord = db.prepare('INSERT INTO words(user_id,text,language,level) VALUES(?,?,?,?)');
words.forEach((w,i) => addWord.run(owner,w,language,i < 8 ? 4 : 1));
const session = createSession(owner);
const addLesson = db.prepare(`INSERT INTO lessons(id,user_id,title,language,content,imported_at,source_kind,cefr_level)
  VALUES(?,?,?,?,?,'2026-11-24T08:00:00.000Z','manual','A2')`);
const addToken = db.prepare('INSERT INTO lesson_tokens(lesson_id,text,position,sentence_index) VALUES(?,?,?,?)');
const seed = db.transaction((start,end) => {
  for (let i=start; i<=end; i++) {
    const id = lessonId(i);
    addLesson.run(id,owner,'Lesetext '+id,language,content);
    tokens.forEach((w,j) => addToken.run(id,w,j,Math.floor(j/12)));
  }
});
const summary = () => listLessonSummaries(owner);
const legacy = () => listLessons(undefined,'date',owner);
const report = { node:process.version, viewport:[1280,800], sizes, samples, tokens:tokens.length,
  chars:content.length, words:words.length, known:8, groups:[] };
function aggregate(data) {
  const sorted = [...data].sort((a,b) => a-b);
  const p = fraction => Number(sorted[Math.ceil(sorted.length*fraction)-1].toFixed(2));
  return { p50:p(.5), p95:p(.95), samples:data.map(n=>Number(n.toFixed(2))) };
}
async function group(name, n, collect) {
  const readingAction = values.group === 'reading-actions' && ['long-reader', 'reading-aids'].includes(name);
  const summaryUi = values.group === 'summary-ui' && ['summary-warm-ui','summary-cold-ui'].includes(name);
  if (values.group && values.group !== name && !readingAction && !summaryUi) return;
  const rows = [];
  const failures = [];
  await collect();
  for (let i=0; i<samples; i++) {
    try { rows.push(await collect()); } catch (error) { failures.push(String(error)); }
  }
  const metrics = rows.length ? Object.fromEntries(Object.keys(rows[0]).map(k => [k,aggregate(rows.map(r=>r[k]))])) : {};
  report.groups.push({ name,n,samples,failures,metrics });
  if (values.report) writeFileSync(values.report,JSON.stringify(report,null,2));
  console.log(JSON.stringify({name,n,samples,failures:failures.length,metrics:Object.fromEntries(
    Object.entries(metrics).map(([k,{p50,p95}])=>[k,{p50,p95}]))}));
  assert.equal(failures.length,0,failures[0]);
}
function observeNavigation() {
  window.listFrames = null;
  const observer = new MutationObserver(() => {
    if (!document.querySelector('.lesson-card__title')?.getBoundingClientRect().height) return;
    observer.disconnect();
    performance.mark('reader-visible-card');
    requestAnimationFrame(()=>requestAnimationFrame(()=>{ window.listFrames = performance.now(); performance.mark('reader-card-frames'); }));
  });
  observer.observe(document,{subtree:true,childList:true});
}
async function timeAction(page, selector, eventName, action, destination, count, requireNewGrid = false) {
  await page.locator(selector).evaluate((el, args) => {
    window.actionFrames = null;
    const oldCard = document.querySelector('.lesson-card__title');
    el.addEventListener(args.eventName, event => {
      if (!event.isTrusted) throw new Error('Expected a trusted browser event');
      const start = event.timeStamp;
      const observer = new MutationObserver(() => {
        if (args.requireNewGrid && oldCard?.isConnected) return;
        const matches = document.querySelectorAll(args.destination);
        if (matches.length!==args.count || !matches[0]?.getBoundingClientRect().height) return;
        observer.disconnect();
        requestAnimationFrame(()=>requestAnimationFrame(()=>{ window.actionFrames=performance.now()-start; }));
      });
      observer.observe(document.documentElement,{subtree:true,childList:true});
    }, {capture:true, once:true});
  },{eventName,destination,count,requireNewGrid});
  await action();
  try {
    await page.waitForFunction(()=>window.actionFrames!==null,undefined,{timeout:12000});
  } catch (error) {
    const state = await page.evaluate(()=>({path:location.pathname+location.search,
      cards:document.querySelectorAll('.lesson-card').length, input:document.querySelector('input[type=search]')?.value,
      title:document.querySelector('.lesson-card__title')?.textContent, measured:window.actionFrames}));
    throw new Error(selector + ' ' + eventName + ' ' + JSON.stringify(state), {cause:error});
  }
  return page.evaluate(()=>window.actionFrames);
}

let browser, server, traced = false;
try {
  const express = require('express');
  const web = express();
  const api = require('./server.js').default;
  if (values.group === 'reading-actions') {
    web.get('/reader/api/dictionary/:language/:word', (_req,res) => res.json([]));
    web.post('/reader/api/tts', (_req,res) => res.sendStatus(503));
  }
  web.use('/reader',(req,res,next)=>req.path.startsWith('/api/') ? api(req,res,next) : next());
  web.use('/reader',express.static(frontend));
  web.get('/reader/*',(_req,res)=>res.sendFile(path.join(frontend,'index.html')));
  server = web.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  let context, page;
  async function authenticatedContext() {
    const context=await browser.newContext({viewport:{width:1280,height:800}});
    await context.addCookies([{name:'langrock_session',value:session,url:origin,httpOnly:true}]);
    await context.addInitScript(observeNavigation);
    return context;
  }
  if (!values['service-only']) {
    assert(existsSync(path.join(frontend,'index.html')),'Build the Reader frontend first');
    let playwright;
    try { playwright=require('playwright-core'); } catch {
      playwright=require(process.env.PLAYWRIGHT_CORE || path.join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'));
    }
    browser=await playwright.chromium.launch({headless:true,executablePath:process.env.CHROME_BIN ||
      (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
    report.browser=browser.version();
    context=await authenticatedContext();
    page=await context.newPage();
    await page.goto(origin+'/reader/lessons');
  }
  let previous=0;
  for (const n of sizes) {
    seed(previous+1,n);
    previous=n;
    const expected=legacy();
    assert.deepEqual(summary().items,expected.slice(0,24).map(({content,...rest})=>rest));
    for (const mode of ['legacy','summary']) {
      const read=mode==='legacy'?legacy:summary;
      const url=origin+'/reader/api/lessons'+(mode==='summary'?'/summary?limit=24':'?sort=date');
      await group(mode+'-server',n,async()=>{
        const t=performance.now(); const result=read(); const serviceMs=performance.now()-t;
        const bytes=Buffer.byteLength(JSON.stringify(result));
        const h=performance.now(); const res=await fetch(url,{headers:{cookie:'langrock_session='+session}});
        const body=await res.arrayBuffer(); const httpMs=performance.now()-h;
        assert.equal(res.status,200); assert.equal(body.byteLength,bytes);
        return {serviceMs,httpMs,bytes};
      });
      if (!page) continue;
      await page.evaluate(mode=>localStorage.setItem('reader.lessonSummary',mode==='legacy'?'0':'1'),mode);
      const expectedCards=mode==='legacy'?n:Math.min(n,24);
      for (const cold of (mode==='summary' && n===1000 ? [false,true] : [false])) {
        await group(mode+(cold?'-cold':'-warm')+'-ui',n,async()=>{
          const fresh = cold ? await authenticatedContext() : null;
          try {
            const tab = fresh ? await fresh.newPage() : page;
            let tracing;
            const events = [];
            if (values.diagnostics && values.report && !traced) {
              traced = true;
              tracing = await tab.context().newCDPSession(tab);
              tracing.on('Tracing.dataCollected',({value})=>events.push(...value));
              await tracing.send('Tracing.start',{categories:'devtools.timeline,v8.execute,blink.user_timing,loading,blink,fonts',
                transferMode:'ReportEvents'});
            }
            await tab.goto(origin+'/reader/lessons',{waitUntil:'domcontentloaded'});
            await tab.waitForFunction(()=>window.listFrames!==null);
            if (tracing) {
              const done = new Promise(resolve=>tracing.once('Tracing.tracingComplete',resolve));
              await tracing.send('Tracing.end'); await done;
              await tracing.send('DOM.enable');
              await tracing.send('CSS.enable');
              const {root} = await tracing.send('DOM.getDocument');
              const fonts = {};
              for (const selector of ['h1','.lesson-card__title','.lesson-card__menu span','.app-sidebar__icon','.lesson-card [data-ui-card]','.lesson-card h3 + div span','.lesson-sort']) {
                const {nodeId} = await tracing.send('DOM.querySelector',{nodeId:root.nodeId,selector});
                if (nodeId) fonts[selector] = (await tracing.send('CSS.getPlatformFontsForNode',{nodeId})).fonts;
              }
              writeFileSync(values.report+'.trace.json',JSON.stringify({traceEvents:events,fonts}));
              await tracing.detach();
            }
            if (values.diagnostics) {
              (report.diagnostics ??= []).push(await tab.evaluate(()=>({
                marks:performance.getEntriesByType('mark').map(e=>[e.name,e.startTime]),
                navigation:performance.getEntriesByType('navigation')[0]?.toJSON(),
                resources:performance.getEntriesByType('resource').map(e=>({
                  path:new URL(e.name).pathname,start:e.startTime,request:e.requestStart,
                  firstByte:e.responseStart,end:e.responseEnd,bytes:e.transferSize,
                })),
              })));
            }
            const data=await tab.evaluate(()=>({firstCardMs:window.listFrames,cards:document.querySelectorAll('.lesson-card').length,
              elements:document.getElementsByTagName('*').length}));
            assert.equal(data.cards,expectedCards);
            const button=tab.locator('.lesson-import-button');
            const modalMs=await timeAction(tab,'.lesson-import-button','click',()=>button.click(),'[role=dialog]',1);
            await tab.locator('.import-modal__close').click();
            return {...data,modalMs};
          } finally { await fresh?.close(); }
        });
      }
    }
    if (n===1000 && page) {
      if (values.group === 'startup-contract') {
        const { verifyReaderStartup } = await import('./verify-reader-startup.mjs');
        report.startup = await verifyReaderStartup({ browser, authenticatedContext, origin, expected: expected[0] });
        if (values.report) writeFileSync(values.report,JSON.stringify(report,null,2));
        console.log(JSON.stringify(report.startup));
        continue;
      }
      if (values.group === 'reading-actions') {
        const { measureReaderActions } = await import('./benchmark-reader-actions.mjs');
        await measureReaderActions({ db, addLesson, addToken, owner, language, corpus, page, origin, group });
        continue;
      }
      const search=page.locator('input[type=search]');
      const summaries=page.locator('.lesson-card__title');
      let requests=0;
      page.on('request',req=>{if(new URL(req.url()).pathname.endsWith('/lessons/summary'))requests++;});
      await group('full-library-search',n,async()=>{
        const before=requests;
        const hitMs=await timeAction(page,'input[type=search]','input',()=>search.pressSequentially('l00001',{delay:15}),'.lesson-card__title',1,true);
        assert.equal(await summaries.first().innerText(),'Lesetext l00001');
        assert.equal(requests-before,1);
        const restoreMs=await timeAction(page,'input[type=search]','input',()=>search.fill(''),'.lesson-card__title',24,true);
        assert.equal(requests-before,2);
        return {hitMs,restoreMs,searchRequests:requests-before-1};
      });
      const sort=page.locator('.lesson-sort');
      const sorted=listLessons(undefined,'progress',owner).slice(0,24).map(row=>row.title);
      await group('global-progress-sort',n,async()=>{
        const sortMs=await timeAction(page,'.lesson-sort','change',()=>sort.press('End'),'.lesson-card__title',24,true);
        // Chrome can skip rendering offscreen cards with content-visibility: auto.
        assert.equal(await summaries.first().innerText(),sorted[0]);
        assert.deepEqual(await summaries.allTextContents(),sorted);
        await timeAction(page,'.lesson-sort','change',()=>sort.press('Home'),'.lesson-card__title',24,true);
        return {sortMs};
      });
    }
  }
} finally {
  await browser?.close();
  if (server) await new Promise(resolve=>server.close(resolve));
  closeDatabase();
  if (path.dirname(scratch)===tmpdir() && path.basename(scratch).startsWith('reader-list-bench-'))
    rmSync(scratch,{recursive:true,force:true});
}
