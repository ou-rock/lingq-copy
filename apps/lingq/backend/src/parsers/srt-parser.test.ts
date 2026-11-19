/**
 * Unit tests for SRT parser
 * Validates: Requirements 7.1, 7.3, 7.4
 */

import { describe, it, expect } from 'vitest';
import { SrtParser } from './srt-parser';
import { SubtitleEntry } from '../types';

describe('SrtParser', () => {
  const parser = new SrtParser();

  describe('parse()', () => {
    it('should parse basic SRT content with index, times, and text', () => {
      const content = `1
00:00:01,000 --> 00:00:03,000
Hello world

2
00:00:04,000 --> 00:00:06,500
Second subtitle`;

      const result = parser.parse(content);

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        index: 1,
        startTime: '00:00:01,000',
        endTime: '00:00:03,000',
        text: 'Hello world',
      });
      expect(result[1]).toEqual({
        index: 2,
        startTime: '00:00:04,000',
        endTime: '00:00:06,500',
        text: 'Second subtitle',
      });
    });

    it('should handle multi-line subtitle text', () => {
      const content = `1
00:00:01,000 --> 00:00:03,000
First line
Second line
Third line`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('First line\nSecond line\nThird line');
    });

    it('should strip HTML-like tags from text', () => {
      const content = `1
00:00:01,000 --> 00:00:03,000
This is <b>bold</b> and <i>italic</i> text

2
00:00:04,000 --> 00:00:06,000
<font color="#FF0000">Red text</font>`;

      const result = parser.parse(content);

      expect(result).toHaveLength(2);
      expect(result[0].text).toBe('This is bold and italic text');
      expect(result[1].text).toBe('Red text');
    });

    it('should strip nested and complex HTML tags', () => {
      const content = `1
00:00:01,000 --> 00:00:03,000
<b><i>Bold italic</i></b> normal`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Bold italic normal');
    });

    it('should return empty array for empty input', () => {
      expect(parser.parse('')).toEqual([]);
      expect(parser.parse('   ')).toEqual([]);
      expect(parser.parse('\n\n')).toEqual([]);
    });

    it('should skip malformed entries without valid index', () => {
      const content = `abc
00:00:01,000 --> 00:00:03,000
Some text

2
00:00:04,000 --> 00:00:06,000
Valid entry`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].index).toBe(2);
      expect(result[0].text).toBe('Valid entry');
    });

    it('should skip entries with malformed timestamps', () => {
      const content = `1
invalid timestamp line
Some text

2
00:00:04,000 --> 00:00:06,000
Valid entry`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].index).toBe(2);
    });

    it('should skip entries with fewer than 3 lines', () => {
      const content = `1
00:00:01,000 --> 00:00:03,000

2
00:00:04,000 --> 00:00:06,000
Valid entry`;

      const result = parser.parse(content);

      // First entry has no text line (empty), second is valid
      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('Valid entry');
    });

    it('should handle Windows-style line endings (CRLF)', () => {
      const content = '1\r\n00:00:01,000 --> 00:00:03,000\r\nHello world\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\nSecond';

      const result = parser.parse(content);

      expect(result).toHaveLength(2);
      expect(result[0].text).toBe('Hello world');
      expect(result[1].text).toBe('Second');
    });

    it('should handle timestamps with no spaces around -->', () => {
      const content = `1
00:00:01,000-->00:00:03,000
Hello`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].startTime).toBe('00:00:01,000');
      expect(result[0].endTime).toBe('00:00:03,000');
    });
  });

  describe('format()', () => {
    it('should serialize SubtitleEntry array back to valid SRT string', () => {
      const entries: SubtitleEntry[] = [
        { index: 1, startTime: '00:00:01,000', endTime: '00:00:03,000', text: 'Hello world' },
        { index: 2, startTime: '00:00:04,000', endTime: '00:00:06,500', text: 'Second subtitle' },
      ];

      const result = parser.format(entries);

      const expected = `1\n00:00:01,000 --> 00:00:03,000\nHello world\n\n2\n00:00:04,000 --> 00:00:06,500\nSecond subtitle`;
      expect(result).toBe(expected);
    });

    it('should handle multi-line text in format output', () => {
      const entries: SubtitleEntry[] = [
        { index: 1, startTime: '00:00:01,000', endTime: '00:00:03,000', text: 'Line one\nLine two' },
      ];

      const result = parser.format(entries);

      expect(result).toBe('1\n00:00:01,000 --> 00:00:03,000\nLine one\nLine two');
    });

    it('should return empty string for empty array', () => {
      expect(parser.format([])).toBe('');
    });

    it('should return empty string for null/undefined input', () => {
      expect(parser.format(null as any)).toBe('');
      expect(parser.format(undefined as any)).toBe('');
    });
  });

  describe('round-trip (parse → format → parse)', () => {
    it('should produce equivalent result after round-trip', () => {
      const original = `1
00:00:01,000 --> 00:00:03,000
Hello world

2
00:00:04,000 --> 00:00:06,500
This is a test`;

      const parsed1 = parser.parse(original);
      const formatted = parser.format(parsed1);
      const parsed2 = parser.parse(formatted);

      expect(parsed2).toEqual(parsed1);
    });

    it('should produce equivalent result for multi-line subtitles after round-trip', () => {
      const entries: SubtitleEntry[] = [
        { index: 1, startTime: '00:01:30,500', endTime: '00:01:33,200', text: 'First line\nSecond line' },
        { index: 2, startTime: '00:01:34,000', endTime: '00:01:36,000', text: 'Another entry' },
      ];

      const formatted = parser.format(entries);
      const parsed = parser.parse(formatted);

      expect(parsed).toEqual(entries);
    });
  });
});
