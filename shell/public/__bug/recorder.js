(function () {
  if (typeof window === 'undefined' || window.top !== window) return;
  if (window.__lrBugRecorder) return;
  window.__lrBugRecorder = { version: 1 };

  var BUFFER_MS = 15000;
  var PRE_TRIGGER_MS = 5000;
  var POST_TRIGGER_MS = 2000;
  var CHECKOUT_MS = 5000;
  var MAX_SEGMENTS = 3;
  var POS_STORAGE_KEY = 'lr_bug_btn_pos_v1';

  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  var segments = [[]];
  var consoleBuffer = [];
  var networkBuffer = [];
  var isSaving = false;
  var stopRecord = null;

  function pruneBuffer(arr, cutoff) {
    while (arr.length > 0 && arr[0].ts < cutoff) {
      arr.shift();
    }
  }

  function safeStringify(val) {
    if (typeof val === 'string') return val;
    if (val instanceof Error) return val.stack || val.message || String(val);
    try {
      return JSON.stringify(val);
    } catch (_err) {
      try {
        return String(val);
      } catch (_err2) {
        return '[Unserializable]';
      }
    }
  }

  function formatArgs(args) {
    var parts = [];
    for (var i = 0; i < args.length; i += 1) {
      parts.push(safeStringify(args[i]));
    }
    var joined = parts.join(' ');
    return joined.length > 2000 ? joined.slice(0, 2000) + '…' : joined;
  }

  function pushConsole(level, text, source) {
    var now = Date.now();
    consoleBuffer.push({
      level: level,
      text: text,
      source: source || 'console',
      ts: now,
    });
    if (!isSaving) pruneBuffer(consoleBuffer, now - BUFFER_MS - 5000);
  }

  function pushNetwork(entry) {
    var now = entry.ts || Date.now();
    networkBuffer.push(entry);
    if (!isSaving) pruneBuffer(networkBuffer, now - BUFFER_MS - 5000);
  }

  // Wrap console.error & console.warn without altering behavior
  ['error', 'warn'].forEach(function (level) {
    var orig = console[level];
    if (typeof orig !== 'function') return;
    console[level] = function () {
      try {
        pushConsole(level, formatArgs(arguments), 'console.' + level);
      } catch (_err) {
        // never break app console
      }
      return orig.apply(console, arguments);
    };
  });

  window.addEventListener('error', function (ev) {
    try {
      var msg = ev && ev.message ? ev.message : 'Uncaught error';
      var loc = ev && ev.filename ? ' (' + ev.filename + ':' + ev.lineno + ':' + ev.colno + ')' : '';
      pushConsole('error', msg + loc, 'onerror');
    } catch (_err) {}
  });

  window.addEventListener('unhandledrejection', function (ev) {
    try {
      var reason = ev ? ev.reason : 'Unhandled rejection';
      pushConsole('error', 'UnhandledRejection: ' + safeStringify(reason), 'unhandledrejection');
    } catch (_err) {}
  });

  // Wrap fetch (metadata only: method, url, status, durationMs, ts)
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var method = 'GET';
      var url = '';
      try {
        if (typeof input === 'string') {
          url = input;
        } else if (input && typeof input.url === 'string') {
          url = input.url;
          if (input.method) method = input.method;
        }
        if (init && init.method) method = init.method;
        method = String(method || 'GET').toUpperCase();
      } catch (_err) {}

      var skip = typeof url === 'string' && url.indexOf('/__bug/reports') !== -1;
      var startTs = Date.now();
      return nativeFetch.apply(window, arguments).then(
        function (res) {
          if (!skip) {
            pushNetwork({
              kind: 'fetch',
              method: method,
              url: url,
              status: res ? res.status : 0,
              durationMs: Date.now() - startTs,
              ts: startTs,
            });
          }
          return res;
        },
        function (err) {
          if (!skip) {
            pushNetwork({
              kind: 'fetch',
              method: method,
              url: url,
              status: 0,
              durationMs: Date.now() - startTs,
              ts: startTs,
              error: err && err.message ? err.message : 'network error',
            });
          }
          throw err;
        }
      );
    };
  }

  // Wrap XMLHttpRequest (metadata only)
  if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
    var origOpen = window.XMLHttpRequest.prototype.open;
    var origSend = window.XMLHttpRequest.prototype.send;
    window.XMLHttpRequest.prototype.open = function (method, url) {
      try {
        this.__lrBugMethod = String(method || 'GET').toUpperCase();
        this.__lrBugUrl = String(url || '');
      } catch (_err) {}
      return origOpen.apply(this, arguments);
    };
    window.XMLHttpRequest.prototype.send = function () {
      var xhr = this;
      var startTs = Date.now();
      var skip = typeof xhr.__lrBugUrl === 'string' && xhr.__lrBugUrl.indexOf('/__bug/reports') !== -1;
      if (!skip && !xhr.__lrBugHooked) {
        xhr.__lrBugHooked = true;
        xhr.addEventListener('loadend', function () {
          try {
            pushNetwork({
              kind: 'xhr',
              method: xhr.__lrBugMethod || 'GET',
              url: xhr.__lrBugUrl || '',
              status: typeof xhr.status === 'number' ? xhr.status : 0,
              durationMs: Date.now() - startTs,
              ts: startTs,
            });
          } catch (_err) {}
        });
      }
      return origSend.apply(this, arguments);
    };
  }

  function startRecording() {
    var mod = window.rrwebRecord;
    var recordFn = mod && (typeof mod.record === 'function' ? mod.record : typeof mod === 'function' ? mod : null);
    if (!recordFn) return;
    if (stopRecord) return;
    stopRecord = recordFn({
      emit: function (event, isCheckout) {
        if (isCheckout) {
          segments.push([]);
          if (segments.length > MAX_SEGMENTS) {
            segments.shift();
          }
        }
        segments[segments.length - 1].push(event);
      },
      checkoutEveryNms: CHECKOUT_MS,
      blockClass: 'lr-bug-ui',
      maskAllInputs: false,
      sampling: {
        mousemove: 50,
        scroll: 150,
        input: 'last',
      },
    });
  }

  function loadVendorScript(src, cb) {
    var existing = document.querySelector('script[data-lr-bug-vendor="' + src + '"]');
    if (existing) {
      if (window.rrwebRecord) cb();
      else existing.addEventListener('load', cb, { once: true });
      return;
    }
    var s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.setAttribute('data-lr-bug-vendor', src);
    s.onload = cb;
    s.onerror = function () {
      console.warn('[lr-bug] failed to load recorder vendor script');
    };
    (document.head || document.documentElement).appendChild(s);
  }

  function sliceEventsForTrigger(triggerAt) {
    var all = [];
    for (var i = 0; i < segments.length; i += 1) {
      for (var j = 0; j < segments[i].length; j += 1) {
        all.push(segments[i][j]);
      }
    }
    if (all.length === 0) return all;

    var cutoff = triggerAt - PRE_TRIGGER_MS;
    var snapIdx = -1;
    for (var k = 0; k < all.length; k += 1) {
      if (all[k] && all[k].type === 2 && all[k].timestamp <= cutoff) {
        snapIdx = k;
      }
    }
    if (snapIdx === -1) {
      return all.slice();
    }
    var startIdx = snapIdx;
    for (var m = snapIdx - 1; m >= 0; m -= 1) {
      if (all[m] && all[m].type === 4) {
        startIdx = m;
        break;
      }
    }
    return all.slice(startIdx);
  }

  function sliceLogs(list, triggerAt) {
    var minTs = triggerAt - PRE_TRIGGER_MS;
    var maxTs = triggerAt + POST_TRIGGER_MS;
    return list.filter(function (item) {
      return item && item.ts >= minTs && item.ts <= maxTs;
    });
  }

  function mountUi() {
    if (!document.body || document.querySelector('.lr-bug-ui-host')) return;

    var host = document.createElement('div');
    host.className = 'lr-bug-ui lr-bug-ui-host';
    host.style.cssText = [
      'position:fixed',
      'z-index:2147483647',
      'right:calc(16px + env(safe-area-inset-right, 0px))',
      'bottom:calc(16px + env(safe-area-inset-bottom, 0px))',
      'width:36px',
      'height:36px',
      'pointer-events:auto',
      'user-select:none',
      '-webkit-user-select:none',
      'touch-action:none',
    ].join(';');

    var shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = [
      '<style>',
      ':host{all:initial;position:fixed;z-index:2147483647;}',
      '.wrap{position:relative;width:36px;height:36px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}',
      '.btn{position:relative;width:36px;height:36px;border-radius:999px;border:1px solid rgba(15,23,42,.18);',
      'background:rgba(15,23,42,.72);color:#fff;padding:0;margin:0;cursor:pointer;',
      'display:flex;align-items:center;justify-content:center;opacity:.35;',
      'box-shadow:0 4px 12px rgba(0,0,0,.18);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);',
      'transition:opacity .15s ease,transform .15s ease,background .15s ease;touch-action:none;}',
      '.btn:hover,.btn:focus-visible,.btn.is-active,.btn.is-recording{opacity:1;outline:none;}',
      '.btn:active{transform:scale(.94);}',
      '.btn.is-recording{background:#e11d48;border-color:#fda4af;}',
      '.dot{width:10px;height:10px;border-radius:999px;background:#fb7185;transition:background .15s ease;}',
      '.btn.is-recording .dot{background:#fff;}',
      '.ring{position:absolute;inset:-2px;width:40px;height:40px;transform:rotate(-90deg);pointer-events:none;opacity:0;}',
      '.btn.is-recording .ring{opacity:1;}',
      '.ring circle{fill:none;stroke:#fff;stroke-width:2.5;stroke-dasharray:107;stroke-dashoffset:107;stroke-linecap:round;}',
      '.btn.is-recording .ring circle{animation:lrBugCountdown 2s linear forwards;}',
      '@keyframes lrBugCountdown{from{stroke-dashoffset:107;}to{stroke-dashoffset:0;}}',
      '.toast{position:absolute;right:0;bottom:44px;white-space:nowrap;background:rgba(15,23,42,.94);color:#f8fafc;',
      'font-size:12px;line-height:1.4;padding:6px 10px;border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.22);',
      'display:none;align-items:center;gap:8px;}',
      '.toast.is-open{display:flex;}',
      '.toast.is-error{background:#991b1b;}',
      '.toast a{color:#93c5fd;text-decoration:underline;font-weight:600;}',
      '</style>',
      '<div class="wrap">',
      '  <div class="toast" role="status" aria-live="polite"></div>',
      '  <button type="button" class="btn" title="录制最近 5s + 后 2s 问题回放" aria-label="录制问题回放">',
      '    <svg class="ring" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17"></circle></svg>',
      '    <span class="dot" aria-hidden="true"></span>',
      '  </button>',
      '</div>',
    ].join('');

    var btn = shadow.querySelector('.btn');
    var toast = shadow.querySelector('.toast');
    var toastTimer = null;

    function showToast(html, isError) {
      if (toastTimer) clearTimeout(toastTimer);
      toast.innerHTML = html;
      toast.className = 'toast is-open' + (isError ? ' is-error' : '');
      // Flip toast horizontally if button is near left edge
      var rect = host.getBoundingClientRect();
      if (rect.left < 140) {
        toast.style.right = 'auto';
        toast.style.left = '0';
      } else {
        toast.style.left = 'auto';
        toast.style.right = '0';
      }
      if (rect.top < 80) {
        toast.style.bottom = 'auto';
        toast.style.top = '44px';
      } else {
        toast.style.top = 'auto';
        toast.style.bottom = '44px';
      }
      toastTimer = setTimeout(function () {
        toast.className = 'toast';
      }, 2500);
    }

    function applySavedPos(pos) {
      if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number') return;
      var maxLeft = Math.max(8, window.innerWidth - 44);
      var maxTop = Math.max(8, window.innerHeight - 44);
      var left = Math.min(Math.max(8, pos.left), maxLeft);
      var top = Math.min(Math.max(8, pos.top), maxTop);
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      host.style.left = left + 'px';
      host.style.top = top + 'px';
    }

    try {
      var savedRaw = localStorage.getItem(POS_STORAGE_KEY);
      if (savedRaw) applySavedPos(JSON.parse(savedRaw));
    } catch (_err) {}

    window.addEventListener('resize', function () {
      try {
        var savedRaw = localStorage.getItem(POS_STORAGE_KEY);
        if (savedRaw) applySavedPos(JSON.parse(savedRaw));
      } catch (_err) {}
    });

    function triggerCapture() {
      if (isSaving) return;
      isSaving = true;
      var triggerAt = Date.now();
      btn.classList.add('is-recording');

      setTimeout(function () {
        var events = sliceEventsForTrigger(triggerAt);
        var payload = {
          events: events,
          meta: {
            triggerAt: triggerAt,
            url: location.href,
            userAgent: navigator.userAgent,
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
              dpr: window.devicePixelRatio || 1,
            },
          },
          console: sliceLogs(consoleBuffer, triggerAt),
          network: sliceLogs(networkBuffer, triggerAt),
        };

        var postFn = nativeFetch || window.fetch;
        postFn('/__bug/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(function (data) {
            var id = data && data.id ? encodeURIComponent(data.id) : '';
            var link = id ? '/__bug/view/' + id : '/__bug/';
            showToast('已保存 · <a href="' + link + '" target="_blank" rel="noopener">查看</a>', false);
          })
          .catch(function (err) {
            showToast('保存失败：' + (err && err.message ? err.message : '未知错误'), true);
          })
          .finally(function () {
            btn.classList.remove('is-recording');
            isSaving = false;
          });
      }, POST_TRIGGER_MS);
    }

    // Drag vs click via pointer events
    var dragState = null;
    btn.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      btn.classList.add('is-active');
      var rect = host.getBoundingClientRect();
      dragState = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        origLeft: rect.left,
        origTop: rect.top,
        moved: false,
      };
      try {
        btn.setPointerCapture(ev.pointerId);
      } catch (_err) {}
    });

    btn.addEventListener('pointermove', function (ev) {
      if (!dragState || ev.pointerId !== dragState.pointerId) return;
      var dx = ev.clientX - dragState.startX;
      var dy = ev.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) > 6) {
        dragState.moved = true;
      }
      if (dragState.moved) {
        var maxLeft = Math.max(8, window.innerWidth - 44);
        var maxTop = Math.max(8, window.innerHeight - 44);
        var nextLeft = Math.min(Math.max(8, dragState.origLeft + dx), maxLeft);
        var nextTop = Math.min(Math.max(8, dragState.origTop + dy), maxTop);
        host.style.right = 'auto';
        host.style.bottom = 'auto';
        host.style.left = nextLeft + 'px';
        host.style.top = nextTop + 'px';
      }
    });

    function finishPointer(ev, cancelled) {
      if (!dragState || ev.pointerId !== dragState.pointerId) return;
      btn.classList.remove('is-active');
      var state = dragState;
      dragState = null;
      try {
        btn.releasePointerCapture(ev.pointerId);
      } catch (_err) {}
      if (state.moved) {
        var rect = host.getBoundingClientRect();
        try {
          localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
        } catch (_err) {}
      } else if (!cancelled) {
        triggerCapture();
      }
    }

    btn.addEventListener('pointerup', function (ev) {
      finishPointer(ev, false);
    });
    btn.addEventListener('pointercancel', function (ev) {
      finishPointer(ev, true);
    });

    document.body.appendChild(host);
  }

  function boot() {
    mountUi();
    loadVendorScript('/__bug/vendor/record.js', startRecording);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
