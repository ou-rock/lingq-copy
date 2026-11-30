'use strict';
// @langrock/shared —— langRock 共享内核聚合出口。
// 纯 Node CJS，零运行时依赖；浏览器可直接 <script src="/shared/theme.js">。
const languages = require('./languages');
const srs = require('./srs');
const contract = require('./contract');
const curriculum = require('./curriculum');
const { theme, applyTheme } = require('./theme');

module.exports = { languages, srs, contract, curriculum, theme, applyTheme };
