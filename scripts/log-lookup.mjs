#!/usr/bin/env node
import logging from '../apps/lingq/shared/production-log.js';

const usage = `用法  npm run logs:lookup -- [--code 事件码] [--level debug|info|warn|fail] [关键词 ...]
省略参数可列出全部事件。关键词匹配事件码、等级、含义、排查说明和字段。
例如  npm run logs:lookup -- HTTP_FAILED
      npm run logs:lookup -- --level warn 降级`;

function lookup(args) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage);
    return 0;
  }
  const levels = new Set(Object.values(logging.dictionary).map(entry => entry.level));
  const keywords = [];
  let codeFilter;
  let levelFilter;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--level' || argument === '--code') {
      const value = args[++index]?.toLowerCase();
      if (!value || value.startsWith('-') || (argument === '--level' && !levels.has(value))) {
        console.error(`选项 ${argument} 需要有效的值。\n${usage}`);
        return 2;
      }
      if (argument === '--level') levelFilter = value;
      else codeFilter = value;
    } else if (argument.startsWith('-')) {
      console.error(`未知选项 ${argument}。\n${usage}`);
      return 2;
    } else {
      keywords.push(argument.toLowerCase());
    }
  }

  const matches = Object.entries(logging.dictionary).filter(([code, entry]) => {
    if (codeFilter && code.toLowerCase() !== codeFilter) return false;
    if (levelFilter && entry.level !== levelFilter) return false;
    const searchable = [code, entry.level, entry.message, entry.action, ...entry.fields].join(' ').toLowerCase();
    return keywords.every(word => searchable.includes(word));
  });
  for (const [code, entry] of matches) {
    console.log(`${code} [${entry.level}] ${entry.message}\n  排查  ${entry.action}\n  字段  ${entry.fields.join(', ')}`);
  }
  if (matches.length) return 0;
  console.error('没有匹配的日志事件。');
  return 1;
}

process.exitCode = lookup(process.argv.slice(2));
