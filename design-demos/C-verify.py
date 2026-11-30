"""Render direction C in the installed Chrome and exercise its local flows."""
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
doc = (root / "dir-3.html").as_uri()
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
                target=root/f"C-{stage}-{label}.png"
                target.write_bytes(base64.b64decode(call("Page.captureScreenshot",params)["data"]))

            call("Page.enable")
            call("Runtime.enable")
            for width,height in [(1440,900),(375,812)]:
                call("Emulation.setDeviceMetricsOverride",{"width":width,"height":height,"deviceScaleFactor":1,"mobile":False})
                call("Page.navigate",{"url":doc+"#home"})
                for _ in range(60):
                    if js("document.readyState === 'complete' && !!document.querySelector('.path')"): break
                    time.sleep(.1)
                js("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
                assert js("document.documentElement.scrollWidth<=innerWidth && scrollY===0")
                screenshot(str(width))
                screenshot(f"{width}-full",True)
                js("document.querySelector('.stage .action').click()")
                js("new Promise(r=>setTimeout(r,80))")
                assert js("!document.querySelector('#view-reader').hidden")
                js("document.querySelector('[data-word=Kaffee]').click()")
                assert js("document.querySelector('#definition').textContent")== "咖啡。"
                js("document.querySelector('#save').click()")
                assert js("document.querySelector('#save').textContent")=="移出词汇"
                js("document.querySelector('#save').click()")
                assert js("document.querySelector('#save').textContent")=="加入词汇"
                screenshot(f"{width}-reader",True)
                js("document.querySelector('#view-reader .back').click()")
                js("new Promise(r=>setTimeout(r,70))")
                js("document.querySelector('.path[href=\"#course\"]').click()")
                js("new Promise(r=>setTimeout(r,70))")
                assert js("!document.querySelector('#view-course').hidden")
                js("document.querySelectorAll('.choice')[1].click()")
                assert js("document.querySelector('#feedback').textContent.startsWith('再试')")
                js("document.querySelector('.choice').click()")
                assert js("document.querySelector('#feedback').textContent.startsWith('答对')")
                screenshot(f"{width}-course",True)
                js("document.querySelector('#restart').click()")
                assert js("!document.querySelector('.choice').disabled && document.querySelector('#feedback').textContent===''")
                print(f"{width}x{height} OK. Portal, word lookup, save/remove, wrong/correct answer, retry. No horizontal overflow.")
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
