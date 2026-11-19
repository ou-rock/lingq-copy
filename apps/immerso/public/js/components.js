// 共享 UI 组件与工具函数。

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function toast(msg, kind = '') {
  const host = document.getElementById('toast-host');
  if (!host) return;
  const t = el('div', { class: `toast ${kind}` }, msg);
  host.append(t);
  setTimeout(() => {
    t.style.transition = 'opacity .3s, transform .3s';
    t.style.opacity = '0';
    t.style.transform = 'translateY(-10px)';
    setTimeout(() => t.remove(), 320);
  }, 2400);
}

// 场景渲染：scene 可以是单个 emoji，也可以是多个 emoji 组成的组合场景。
export function sceneNode(scene, { small = false } = {}) {
  const wrap = el('div', { class: `scene${small ? ' small' : ''}` });
  const chars = [...String(scene || '')];
  const count = chars.length;
  if (count > 1) {
    wrap.style.gap = '0.08em';
    wrap.style.fontSize = `calc(${small ? 'clamp(38px, 9vw, 58px)' : 'clamp(52px, 12vw, 84px)'} / ${count > 2 ? 1.1 : 1.25})`;
  }
  for (const c of chars) {
    const s = el('span', {}, c);
    s.style.display = 'inline-block';
    wrap.append(s);
  }
  return wrap;
}

// 播放按钮（扬声器）。
export function speakerButton(text, lang, { settings, label = '🔊' } = {}) {
  const btn = el('button', { class: 'speaker-btn', title: '播放发音', 'aria-label': '播放发音' }, label);
  btn.addEventListener('click', async () => {
    btn.classList.add('playing');
    const { speak, ttsVoiceFor } = await import('./speech.js');
    await speak(text, {
      lang,
      speed: settings?.speechRate ?? 1,
      voiceURI: settings?.voiceURI ?? null,
      voice: ttsVoiceFor(lang, settings),
    });
    btn.classList.remove('playing');
  });
  return btn;
}

// 进度圆环（每日目标）。
export function goalRing(done, goal) {
  const pct = goal > 0 ? Math.min(1, done / goal) : 0;
  const r = 62;
  const c = 2 * Math.PI * r;
  const wrap = el('div', { class: 'ring' });
  wrap.innerHTML = `
    <svg viewBox="0 0 140 140">
      <circle class="track" cx="70" cy="70" r="${r}"></circle>
      <circle class="fill" cx="70" cy="70" r="${r}"
        stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}"></circle>
    </svg>`;
  const label = el('div', { class: 'ring-label' },
    el('b', {}, `${done}`),
    el('small', {}, `/ ${goal} 课`),
  );
  wrap.append(label);
  return wrap;
}

// 统一加载态（替代各处手写的「⏳ 正在加载」）。
export function loadingBox(text = '正在加载…') {
  return el('div', { class: 'loading-box', role: 'status', 'aria-live': 'polite' },
    el('div', { class: 'spinner' }),
    el('b', {}, text),
  );
}

// 底部进度点。
export function dots(total, current, results) {
  const wrap = el('div', { class: 'dots', role: 'progressbar', 'aria-valuenow': current + 1, 'aria-valuemax': total });
  for (let i = 0; i < total; i++) {
    const cls = i === current ? 'cur' : (results[i] ? 'ok' : '');
    wrap.append(el('i', { class: cls }));
  }
  return wrap;
}
