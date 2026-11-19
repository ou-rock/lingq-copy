/**
 * Unit tests for ASS parser
 * Validates: Requirements 7.2, 7.3, 7.4
 */

import { describe, it, expect } from 'vitest';
import { AssParser } from './ass-parser';

describe('AssParser', () => {
  const parser = new AssParser();

  describe('parse() - Basic Dialogue line parsing', () => {
    it('should parse a single Dialogue line', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Hello World`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].index).toBe(1);
      expect(result[0].startTime).toBe('0:00:01.00');
      expect(result[0].endTime).toBe('0:00:04.00');
      expect(result[0].text).toBe('Hello World');
    });

    it('should parse multiple Dialogue entries', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,First line
Dialogue: 0,0:00:05.00,0:00:08.00,Default,,0,0,0,,Second line
Dialogue: 0,0:00:09.00,0:00:12.50,Default,,0,0,0,,Third line`;

      const result = parser.parse(content);

      expect(result).toHaveLength(3);
      expect(result[0].text).toBe('First line');
      expect(result[1].text).toBe('Second line');
      expect(result[2].text).toBe('Third line');
      expect(result[0].index).toBe(1);
      expect(result[1].index).toBe(2);
      expect(result[2].index).toBe(3);
    });

    it('should handle text containing commas', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Hello, World, and everyone`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('Hello, World, and everyone');
    });
  });

  describe('parse() - Time format parsing (H:MM:SS.cc)', () => {
    it('should parse centisecond time format correctly', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,1:23:45.67,2:34:56.78,Default,,0,0,0,,Test`;

      const result = parser.parse(content);

      expect(result[0].startTime).toBe('1:23:45.67');
      expect(result[0].endTime).toBe('2:34:56.78');
    });

    it('should handle zero-hour timestamps', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:05.50,Default,,0,0,0,,Start`;

      const result = parser.parse(content);

      expect(result[0].startTime).toBe('0:00:00.00');
      expect(result[0].endTime).toBe('0:00:05.50');
    });
  });

  describe('parse() - Style override code stripping', () => {
    it('should strip bold override codes', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\b1}Bold text{\\b0}`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Bold text');
    });

    it('should strip italic override codes', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\i1}Italic text{\\i0}`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Italic text');
    });

    it('should strip position override codes', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\pos(320,50)}Positioned text`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Positioned text');
    });

    it('should strip alignment override codes', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\an8}Top aligned text`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Top aligned text');
    });

    it('should strip fade override codes', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\fad(300,300)}Fading text`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Fading text');
    });

    it('should strip multiple override codes in one line', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\an8}{\\fad(300,300)}{\\b1}Complex styled text{\\b0}`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Complex styled text');
    });

    it('should strip combined override codes in single braces', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\b1\\i1\\fs24}Mixed styles`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Mixed styles');
    });
  });

  describe('parse() - \\N line break handling', () => {
    it('should convert \\N to newline', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Line one\\NLine two`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Line one\nLine two');
    });

    it('should convert multiple \\N to newlines', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Line one\\NLine two\\NLine three`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Line one\nLine two\nLine three');
    });

    it('should convert \\n (soft line break) to newline', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Soft\\nbreak`;

      const result = parser.parse(content);

      expect(result[0].text).toBe('Soft\nbreak');
    });
  });

  describe('parse() - Non-Dialogue lines should be ignored', () => {
    it('should ignore Format lines', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Hello`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('Hello');
    });

    it('should ignore Comment lines', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,This is a comment
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Hello`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('Hello');
    });

    it('should ignore lines in non-Events sections', () => {
      const content = `[Script Info]
Title: Test ASS
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,48

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Hello`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('Hello');
    });
  });

  describe('parse() - Empty/malformed input handling', () => {
    it('should return empty array for empty string', () => {
      expect(parser.parse('')).toEqual([]);
    });

    it('should return empty array for whitespace-only string', () => {
      expect(parser.parse('   \n  \n  ')).toEqual([]);
    });

    it('should return empty array for content with no Events section', () => {
      const content = `[Script Info]
Title: No Events
ScriptType: v4.00+`;

      expect(parser.parse(content)).toEqual([]);
    });

    it('should skip malformed Dialogue lines with insufficient fields', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00
Dialogue: 0,0:00:05.00,0:00:08.00,Default,,0,0,0,,Valid line`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('Valid line');
    });

    it('should skip Dialogue lines that produce empty text after stripping', () => {
      const content = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\an8}
Dialogue: 0,0:00:05.00,0:00:08.00,Default,,0,0,0,,Valid text`;

      const result = parser.parse(content);

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('Valid text');
    });
  });

  describe('format() - Round-trip serialization', () => {
    it('should produce a valid ASS file from entries', () => {
      const entries = [
        { index: 1, startTime: '0:00:01.00', endTime: '0:00:04.00', text: 'Hello World' },
        { index: 2, startTime: '0:00:05.00', endTime: '0:00:08.00', text: 'Second line' },
      ];

      const formatted = parser.format(entries);

      expect(formatted).toContain('[Events]');
      expect(formatted).toContain('Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Hello World');
      expect(formatted).toContain('Dialogue: 0,0:00:05.00,0:00:08.00,Default,,0,0,0,,Second line');
    });

    it('should convert newlines back to \\N in format output', () => {
      const entries = [
        { index: 1, startTime: '0:00:01.00', endTime: '0:00:04.00', text: 'Line one\nLine two' },
      ];

      const formatted = parser.format(entries);

      expect(formatted).toContain('Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Line one\\NLine two');
    });

    it('should support round-trip: format then parse produces equivalent entries', () => {
      const originalEntries = [
        { index: 1, startTime: '0:00:01.00', endTime: '0:00:04.00', text: 'Hello World' },
        { index: 2, startTime: '0:00:05.50', endTime: '0:00:08.75', text: 'Line one\nLine two' },
        { index: 3, startTime: '1:23:45.67', endTime: '2:34:56.78', text: 'Third entry' },
      ];

      const formatted = parser.format(originalEntries);
      const parsed = parser.parse(formatted);

      expect(parsed).toHaveLength(3);
      for (let i = 0; i < originalEntries.length; i++) {
        expect(parsed[i].startTime).toBe(originalEntries[i].startTime);
        expect(parsed[i].endTime).toBe(originalEntries[i].endTime);
        expect(parsed[i].text).toBe(originalEntries[i].text);
      }
    });
  });
});
