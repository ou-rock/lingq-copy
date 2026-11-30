'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openAppearanceStore } = require('./appearance.cjs');

test('profile preferences survive reopening and accept only known appearance values', (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-appearance-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const first = openAppearanceStore(profile);
  first.save({ 'dark-mode': 'true', 'reader-theme': 'sepia', 'reading-aids-japanese': '{"furigana":false}', unrelated: 'omit' });
  first.save({ 'reader-theme': 'unsupported', 'reading-aids-japanese': '{"unrelated":"omit"}' });
  const loaded = openAppearanceStore(profile).get();
  assert.equal(loaded['dark-mode'], 'true');
  assert.equal(loaded['reader-theme'], 'sepia');
  assert.equal(loaded['reading-aids-japanese'], '{"furigana":false}');
  assert.equal(loaded.unrelated, undefined);
  assert.equal(loaded['minimalist-mode'], null);
  const separate = fs.mkdtempSync(path.join(profile, 'other-'));
  assert.equal(openAppearanceStore(separate).get()['dark-mode'], null);
  fs.writeFileSync(path.join(profile, 'appearance.json'), '{');
  assert.equal(openAppearanceStore(profile).get()['dark-mode'], null);
});
