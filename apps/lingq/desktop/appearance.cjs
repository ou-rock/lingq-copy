'use strict';

const fs = require('node:fs');
const path = require('node:path');

const choice = (...allowed) => value => allowed.includes(value);
const boolean = choice('true', 'false');
const rules = {
  'dark-mode': boolean,
  'minimalist-mode': boolean,
  'reader-theme': choice('light', 'sepia', 'mint', 'navy', 'dark'),
  'reader-highlight-light': choice('block', 'underline', 'off'),
  'reader-highlight-dark': choice('block', 'underline', 'off'),
  'reader-typography': value => {
    const t = JSON.parse(value);
    return t && Object.keys(t).every(key => ['fontSize', 'lineHeight', 'fontFamily'].includes(key))
      && Number.isFinite(t.fontSize) && t.fontSize >= 14 && t.fontSize <= 32
      && Number.isFinite(t.lineHeight) && t.lineHeight >= 1.2 && t.lineHeight <= 3
      && ['system', 'serif', 'sans', 'mono'].includes(t.fontFamily);
  },
  'pos-highlight-init-japanese': boolean,
};
const aids = ['levelColor', 'bionic', 'morpheme', 'furigana', 'posHighlight', 'jyutping', 'romanization'];
for (const language of ['japanese', 'cantonese', 'german', 'italian', 'korean']) {
  rules['reading-aids-' + language] = value => {
    const states = JSON.parse(value);
    return states && !Array.isArray(states) && typeof states === 'object'
      && Object.entries(states).every(([key, enabled]) => aids.includes(key) && typeof enabled === 'boolean');
  };
}

function mergeAppearance(current, incoming) {
  const next = { ...current };
  for (const [key, valid] of Object.entries(rules)) {
    const value = incoming?.[key];
    if (typeof value !== 'string' || value.length > 512) continue;
    try { if (valid(value)) next[key] = value; } catch { /* Ignore a malformed local preference. */ }
  }
  return next;
}

function openAppearanceStore(profile) {
  const file = path.join(profile, 'appearance.json');
  let current = Object.fromEntries(Object.keys(rules).map(key => [key, null]));
  try { current = mergeAppearance(current, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* New profile. */ }
  return {
    get: () => current,
    save(values) {
      const next = mergeAppearance(current, values);
      if (Object.keys(next).every(key => next[key] === current[key])) return;
      const tmp = file + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, file);
      current = next;
    },
  };
}

module.exports = { openAppearanceStore };
