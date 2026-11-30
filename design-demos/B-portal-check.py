"""Check real gateway reads and isolated search/import states without changing account data."""
import base64
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import websocket

root = Path(__file__).resolve().parent
doc = "http://127.0.0.1:4310/"
stage = sys.argv[1] if len(sys.argv) > 1 else "final"
chrome = Path("C:/Program Files/Google/Chrome/Application/chrome.exe")


def verify():
    with tempfile.TemporaryDirectory(prefix="langrock-c-") as profile:
        process = subprocess.Popen([str(chrome), "--headless=new", "--disable-gpu",
            "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--hide-scrollbars",
            "--remote-allow-origins=http://localhost","--remote-debugging-port=0",
            "--user-data-dir=" + profile, "about:blank"], stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        ws = None
        try:
            active_port = Path(profile) / "DevToolsActivePort"
            for _ in range(100):
                if active_port.exists(): break
                if process.poll() is not None: raise RuntimeError(f"Chrome exited {process.returncode}")
                time.sleep(.1)
            port = active_port.read_text().splitlines()[0]
            targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list"))
            page = next(target for target in targets if target["type"] == "page")
            ws = websocket.create_connection(page["webSocketDebuggerUrl"], suppress_origin=True, timeout=8)
            counter, errors = 0, []

            def call(method, params=None):
                nonlocal counter
                counter += 1
                ws.send(json.dumps({"id":counter,"method":method,"params":params or {}}))
                while True:
                    message=json.loads(ws.recv())
                    if message.get("method")=="Runtime.exceptionThrown" or (message.get("method")=="Runtime.consoleAPICalled" and message["params"]["type"]=="error"):
                        errors.append(message)
                    if message.get("id")==counter:
                        if "error" in message: raise RuntimeError(message["error"])
                        return message["result"]

            def js(expression):
                result=call("Runtime.evaluate",{"expression":expression,"returnByValue":True,"awaitPromise":True})
                if "exceptionDetails" in result: raise RuntimeError(result["exceptionDetails"])
                return result["result"].get("value")

            def screenshot(label,full=False):
                params={"format":"png","captureBeyondViewport":full}
                if full:
                    size=call("Page.getLayoutMetrics")["cssContentSize"]
                    params["clip"]={"x":0,"y":0,"width":size["width"],"height":size["height"],"scale":1}
                target=root/f"B-portal-{stage}-{label}.png"
                target.write_bytes(base64.b64decode(call("Page.captureScreenshot",params)["data"]))

            def wait_js(predicate):
                for _ in range(100):
                    if js(predicate): return
                    time.sleep(.06)
                raise AssertionError(predicate)

            def click(selector):
                js("document.querySelector("+json.dumps(selector)+").click()")

            def view(name):
                click('[data-view="'+name+'"]')
                wait_js("!document.querySelector('#view-"+name+"').hidden")
                assert js("document.documentElement.scrollWidth<=innerWidth")

            call("Page.enable")
            call("Runtime.enable")
            for width,height in [(1440,900),(375,812)]:
                call("Emulation.setDeviceMetricsOverride",{"width":width,"height":height,"deviceScaleFactor":1,"mobile":False})
                call("Page.navigate",{"url":doc})
                wait_js("document.readyState==='complete' && document.querySelector('#d-go')?.disabled===false")
                assert js("document.querySelector('.course-entry').pathname==='/course' && document.querySelector('.reader-entry').pathname==='/reader'")
                assert js("document.documentElement.scrollWidth<=innerWidth")
                screenshot(f"{width}-home")
                screenshot(f"{width}-home-full",True)
                view("review")
                wait_js("!document.querySelector('#r-go').disabled")
                js("byId('r-lang').value='de';byId('r-lang').dispatchEvent(new Event('change'))")
                wait_js("!document.querySelector('#r-go').disabled")
                assert js("byId('r-summary').textContent.length>0 && byId('r-summary').dataset.state!=='error'")
                screenshot(f"{width}-review",True)
                view("status")
                wait_js("!byId('st-go').disabled")
                assert js("document.querySelectorAll('.service').length===3")
                assert js("document.querySelectorAll('.pill.bad').length===0")
                click("details summary")
                assert js("byId('st-detail').textContent.includes('/reader')")
                screenshot(f"{width}-status",True)
                view("corpus")
                js("""window.__read = window.fetch; window.__case='results';
                window.fetch = async function(path, options) {
                  if (path.startsWith('/api/v1/search')) {
                    window.__query=String(path);
                    if(window.__case==='error')return new Response(JSON.stringify({error:{message:'测试上游不可用'}}),{status:502});
                    return new Response(JSON.stringify({videos:window.__case==='empty'?[]:[{videoId:'test-video',title:'German greetings · 验证数据',author:'本地验证'}]}));
                  }
                  if(path==='/api/v1/import/youtube'){
                    window.__body=JSON.parse(options.body);
                    if(window.__case==='error')return new Response(JSON.stringify({error:{message:'没有可用字幕'}}),{status:422});
                    return new Response(JSON.stringify({lesson:{title:'测试阅读课',language:'german',url:'/reader/lessons/test'},source:{sentences:3}}));
                  }
                  return window.__read(path,options);
                }""")
                js("byId('s-input').value='German';byId('s-lang').value='de';byId('s-form').requestSubmit()")
                wait_js("!!document.querySelector('.video a')")
                assert js("window.__query.includes('courseId=de') && document.querySelector('.video a').href.includes('youtube.com')")
                screenshot(f"{width}-corpus",True)
                click(".video button")
                wait_js("!byId('view-today').hidden && byId('v-input').value==='test-video' && byId('v-lang').value==='de'")
                js("window.__case='error';byId('v-form').requestSubmit()")
                wait_js("byId('v-out').dataset.state==='error' && !byId('v-go').disabled")
                js("window.__case='results';byId('v-form').requestSubmit()")
                wait_js("byId('v-out').dataset.state==='ok' && !!byId('v-out').querySelector('a')")
                assert js("window.__body.courseId==='de' && window.__body.video==='test-video' && window.__body.mode==='srt'")
                view("corpus")
                js("window.__case='empty';byId('s-form').requestSubmit()")
                wait_js("byId('s-summary').textContent.includes('没有找到')")
                js("window.__case='error';byId('s-form').requestSubmit()")
                wait_js("byId('s-summary').dataset.state==='error'")
                js("""window.fetch=async (path,options) => {
                  if (path.startsWith('/api/v1/review/today')) return window.__case==='error'
                    ? new Response('{"error":{"message":"读取失败"}}',{status:503})
                    : new Response('{"items":[],"bySource":{},"total":0}');
                  return window.__read(path,options);
                }""")
                view("review")
                wait_js("byId('r-summary').dataset.state==='error' && !byId('r-go').disabled")
                js("window.__case='empty'; byId('r-go').click()")
                wait_js("byId('r-summary').textContent.includes('没有到期') && !byId('r-go').disabled")
                js("window.fetch=window.__read;document.querySelector('.skip').focus()")
                call('Input.dispatchKeyEvent',{'type':'keyDown','key':'Enter','code':'Enter','windowsVirtualKeyCode':13})
                call('Input.dispatchKeyEvent',{'type':'keyUp','key':'Enter','code':'Enter','windowsVirtualKeyCode':13})
                assert js("document.activeElement.id==='main'")
                for destination in ["/reader", "/course"]:
                    result=js("fetch("+json.dumps(destination)+").then(r=>[r.status,r.headers.get('Content-Type')])")
                    assert result[0]==200 and "text/html" in result[1],result
                print(f"{width}x{height} real gateway / dashboard / review / language / module status: OK. Isolated video results, empty, error, import prefill, JSON body, retry and lesson link: OK.")
            assert not errors,errors
            print("Console errors and JS exceptions: 0")
            call("Browser.close")
        finally:
            if ws: ws.close()
            if process.poll() is None:
                try: process.wait(timeout=6)
                except subprocess.TimeoutExpired: process.terminate(); process.wait(timeout=5)
            time.sleep(.5)


if __name__=="__main__":
    verify()
