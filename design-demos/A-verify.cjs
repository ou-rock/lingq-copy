const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

async function verify() {
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-a-'));
  const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--remote-debugging-pipe', '--user-data-dir='+profile, 'about:blank'], {windowsHide:true, stdio:['ignore','ignore','inherit','pipe','pipe']});
  const pending = new Map();
  const errors = [];
  let buffer = Buffer.alloc(0);
  let counter = 0;
  proc.stdio[4].on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    for (let index; (index = buffer.indexOf(0)) !== -1;) {
      const message = JSON.parse(buffer.toString('utf8',0,index));
      buffer = buffer.subarray(index+1);
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
      if (pending.has(message.id)) {
        const {resolve,reject} = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      }
    }
  });
  function cmd(method,params={},sessionId) {
    const id=++counter;
    return new Promise((resolve,reject) => {
      pending.set(id,{resolve,reject});proc.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
    });
  }
  try {
    const {targetId}=await cmd('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await cmd('Target.attachToTarget',{targetId,flatten:true});
    const run=(method,params)=>cmd(method,params,sessionId);
    await run('Runtime.enable');
    await run('Page.enable');
    const evaluate=async expression=>(await run('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
    const wait=()=>evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const output=process.argv[2]||'draft';
    const url=pathToFileURL(path.join(__dirname,'dir-1.html')).href;
    const shot=async(name,clip)=>{
      const {data}=await run('Page.captureScreenshot',{format:'png',captureBeyondViewport:!!clip,...(clip?{clip}:{} )});
      fs.writeFileSync(path.join(__dirname,'A-'+output+'-'+name+'.png'),Buffer.from(data,'base64'));
    };
    for(const [device,width,height] of [['desktop',1440,900],['mobile',375,812]]) {
      await run('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await run('Page.navigate',{url});
      for(let i=0;i<80;i++) {if(await evaluate('document.readyState==="complete" && !!document.querySelector("#home")'))break;await new Promise(r=>setTimeout(r,50));}
      await wait();
      assert.ok(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'));
      await shot(device);
      const fullHeight=await evaluate('Math.max(innerHeight,document.documentElement.scrollHeight)');
      if(output==='final')await shot(device+'-full',{x:0,y:0,width,height:fullHeight,scale:1});
      await evaluate("document.querySelector('.cover a').click()");await wait();
      assert.equal(await evaluate('document.querySelector("#reader").hidden'),false);
      await evaluate("document.querySelector('[data-word=Kaffee]').click()");
      assert.equal(await evaluate('document.querySelector("#term").textContent'),'Kaffee');
      await evaluate('document.querySelector("#save").click()');
      assert.equal(await evaluate('document.querySelector("#save").textContent'),'已加入词表');
      assert.ok(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'));
      if(output==='final'){await evaluate('scrollTo(0,0)');await wait();await shot(device+'-reader');}
      await evaluate('document.querySelector(".readerLinks a").click()');await wait();
      assert.equal(await evaluate('document.querySelector("#course").hidden'),false);
      if(output==='final') {
        await evaluate('document.querySelector("#hint").click()');
        assert.ok(await evaluate('document.querySelector("#audioStatus").textContent.includes("Hallo")'));
        await evaluate('document.querySelector("#hint").click()');
      }
      await evaluate('document.querySelector("#answer").value="x"; document.querySelector("#quiz").requestSubmit()');
      assert.ok(await evaluate('document.querySelector("#feedback").classList.contains("error")'));
      await evaluate('document.querySelector("#answer").value=document.querySelector("#answer").dataset.solution || "Ana"; document.querySelector("#quiz").requestSubmit()');
      assert.ok(await evaluate('document.querySelector("#feedback").textContent.startsWith("答对")'));
      assert.ok(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'));
      if(output==='final')await shot(device+'-course');
      await evaluate('document.querySelector("#course a").click()');await wait();
      assert.equal(await evaluate('document.querySelector("#home").hidden'),false);
      console.log(device,width+'x'+height,'all interactions passed, page height '+fullHeight);
    }
    assert.deepEqual(errors,[]);
    console.log('JavaScript exceptions: 0');
  } finally {await cmd('Browser.close');}
}
verify().catch(error=>{console.error(error);process.exitCode=1});
