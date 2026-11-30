import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { SrtParser } from './srt-parser';

const parser = new SrtParser();

describe('SRT parsing of the real Japanese subtitle file', () => {
  // 样例字幕是内容资源，住在 apps/lingq/content/samples/（与代码分离）；
  // CI 环境可能没有该文件，此时跳过而非失败。
  const samplePath = join(__dirname, '../../../content/samples/逃げるは恥だが役に立つ＃01.srt');

  it('parses the sample file into many entries with text', () => {
    if (!existsSync(samplePath)) {
      // The sample lives in the workspace root and may not be present in CI
      return;
    }
    const content = readFileSync(samplePath, 'utf-8');
    const entries = parser.parse(content);

    expect(entries.length).toBeGreaterThan(500);
    expect(entries.every((e) => e.text.trim().length > 0)).toBe(true);
  });

  it('strips the angle-bracket narration markers used in this file', () => {
    // Entry 7 in the sample is wrapped in <...>, which stripHtmlTags removes
    const block = [
      '7',
      '00:01:59,894 --> 00:02:04,794',
      '<彼女は大学で心理学を',
      '学んでいたという>',
    ].join('\n');

    const entries = parser.parse(block);
    expect(entries).toHaveLength(1);
    // The tag-like wrapper spans two lines and is removed entirely
    expect(entries[0].text).not.toContain('<');
    expect(entries[0].text).not.toContain('>');
  });

  it('keeps two-line subtitle text as a single entry', () => {
    const block = [
      '2',
      '00:01:26,694 --> 00:01:29,994',
      '会議資料です',
      'データの集計を頼まれて',
    ].join('\n');

    const entries = parser.parse(block);
    expect(entries).toHaveLength(1);
    expect(entries[0].text).toBe('会議資料です\nデータの集計を頼まれて');
  });

  it('parses a two-line entry that has no third text line', () => {
    // Some entries are only index + timestamp + one short line
    const block = ['3', '00:01:31,199 --> 00:01:34,035', '心がけてること？'].join('\n');
    const entries = parser.parse(block);
    expect(entries).toHaveLength(1);
    expect(entries[0].text).toBe('心がけてること？');
  });
});
