"""Render and exercise this offline direction with the installed Edge browser."""
import base64
import json
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

import websocket

folder = Path(__file__).resolve().parent
edge = Path('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
with tempfile.TemporaryDirectory(prefix='langrock-ui-b-', ignore_cleanup_errors=True) as profile:
    browser = subprocess.Popen([
        str(edge),'--headless','--disable-gpu','--disable-extensions','--disable-sync',
        '--no-first-run','--disable-background-networking','--remote-debugging-port=0',
        '--remote-allow-origins=http://localhost',f'--user-data-dir={profile}','about:blank'
    ],stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        active = Path(profile) / 'DevToolsActivePort'
        for _ in range(80):
            if active.exists() or browser.poll() is not None:
                break
            time.sleep(.1)
        port = active.read_text().splitlines()[0]
        pages = json.load(urlopen('http://127.0.0.1:'+port+'/json/list'))
        ws = websocket.create_connection(next(p['webSocketDebuggerUrl'] for p in pages if p['type']=='page'),
                                         suppress_origin=True, timeout=12)
        serial = 0
        errors = []
        def call(method, params=None):
            global serial
            serial += 1
            current = serial
            ws.send(json.dumps({'id':current,'method':method,'params':params or {}}))
            while True:
                msg=json.loads(ws.recv())
                if msg.get('method')=='Runtime.exceptionThrown':
                    errors.append(msg['params'])
                if msg.get('id')==current:
                    if 'error' in msg:
                        raise RuntimeError(msg['error'])
                    return msg['result']
        def js(expr):
            result=call('Runtime.evaluate',{'expression':expr,'returnByValue':True})
            assert 'exceptionDetails' not in result,result
            return result['result'].get('value')
        def shot(name):
            data=call('Page.captureScreenshot',{'format':'png','captureBeyondViewport':False})
            (folder/('B-'+name+'.png')).write_bytes(base64.b64decode(data['data']))
        def visit(route):
            js('location.hash='+json.dumps(route))
            for _ in range(60):
                if js('document.querySelector("nav [aria-current=page]")?.hash') == '#'+route: return
                time.sleep(.05)
            raise AssertionError(route)
        def click(selector):
            js('document.querySelector('+json.dumps(selector)+').click()')
        call('Runtime.enable')
        for w,h,label in [(1440,900,'desktop'),(375,812,'mobile')]:
            call('Emulation.setDeviceMetricsOverride',{'width':w,'height':h,'deviceScaleFactor':1,'mobile':False})
            call('Page.navigate',{'url':(folder/'dir-2.html').as_uri()})
            for _ in range(60):
                if js('!!document.querySelector(".hub")'):break
                time.sleep(.05)
            visit('home')
            assert js('document.documentElement.scrollWidth<=innerWidth')
            shot(label)
            click('a[href="#reader"].button');visit('reader')
            click('[data-w="Kaffee"]')
            assert js('document.querySelector(".gloss h3").textContent')=='Kaffee'
            click('#save')
            assert js('document.querySelector("#save").ariaPressed')=='true'
            shot(label+'-reader')
            click('#save')
            visit('course')
            assert js('document.querySelector("#check").disabled')
            click('[data-i="1"]');click('#check');assert js('!!document.querySelector(".bad")')
            click('#check');click('[data-i="0"]');click('#check');assert js('!!document.querySelector(".good")')
            shot(label+'-course');click('#check')
            for _ in range(2):
                click('[data-i="1"]');click('#check');click('#check')
            assert js('!!document.querySelector(".complete")')
            visit('home')
            assert js('document.querySelector(".session strong").textContent') == ('1' if label=='desktop' else '2')
            assert js('document.documentElement.scrollWidth<=innerWidth')
            print(w,h,'navigation, saved word, wrong answer, retry, all 3 correct, local totals OK')
        assert not errors,errors
        ws.close()
    finally:
        browser.terminate()
        browser.wait(timeout=10)
