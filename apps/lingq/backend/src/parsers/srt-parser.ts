/**
 * SRT subtitle parser implementation
 * Validates: Requirements 7.1, 7.3, 7.4
 */

import { SubtitleEntry, SubtitleParser } from '../types';

/**
 * Strips HTML-like markup tags from subtitle text.
 *
 * Only real tags are removed: an optional slash, an ASCII letter, then any
 * attributes — e.g. <b>, </i>, <font color="#fff">.
 *
 * A naive /<[^>]+>/ would also swallow angle brackets used as quotation marks,
 * which Japanese subtitles commonly do for narration:
 *   <彼女は大学で心理学を
 *   学んでいたという>
 * That would delete the dialogue itself, so those brackets are stripped as bare
 * characters and the text between them is kept.
 */
function stripHtmlTags(text: string): string {
  return text
    // Real markup tags
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    // Leftover angle brackets used as CJK quotation marks
    .replace(/[<>]/g, '');
}

/**
 * Parses a timestamp in SRT format (HH:MM:SS,mmm) and returns the string as-is.
 * Validates format: HH:MM:SS,mmm
 */
function parseTimestamp(timestamp: string): string {
  const trimmed = timestamp.trim();
  // Validate format
  if (!/^\d{2}:\d{2}:\d{2},\d{3}$/.test(trimmed)) {
    throw new Error(`Invalid SRT timestamp format: "${trimmed}"`);
  }
  return trimmed;
}

/**
 * Formats a timestamp string back to SRT format.
 * Expects input in HH:MM:SS,mmm format.
 */
function formatTimestamp(time: string): string {
  return time;
}

export class SrtParser implements SubtitleParser {
  /**
   * Parse SRT content string into an array of SubtitleEntry objects.
   * 
   * SRT format:
   * ```
   * 1
   * 00:00:01,000 --> 00:00:03,000
   * Hello world
   * 
   * 2
   * 00:00:04,000 --> 00:00:06,500
   * This is <b>bold</b> text
   * ```
   */
  parse(content: string): SubtitleEntry[] {
    if (!content || content.trim() === '') {
      return [];
    }

    const entries: SubtitleEntry[] = [];
    // Normalize line endings and split into blocks separated by blank lines
    const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = normalized.split(/\n\n+/);

    for (const block of blocks) {
      const trimmedBlock = block.trim();
      if (!trimmedBlock) continue;

      const lines = trimmedBlock.split('\n');
      if (lines.length < 3) continue; // Need at least: index, timestamp, text

      // Line 1: index number
      const indexLine = lines[0].trim();
      const index = parseInt(indexLine, 10);
      if (isNaN(index)) continue; // Skip malformed entries

      // Line 2: timestamp line (start --> end)
      const timestampLine = lines[1].trim();
      const timestampMatch = timestampLine.match(
        /^(\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2},\d{3})$/
      );
      if (!timestampMatch) continue; // Skip malformed entries

      const startTime = timestampMatch[1];
      const endTime = timestampMatch[2];

      // Lines 3+: text content (may be multi-line)
      const textLines = lines.slice(2);
      const rawText = textLines.join('\n');
      const text = stripHtmlTags(rawText).trim();

      if (text === '') continue; // Skip entries with empty text after stripping

      entries.push({
        index,
        startTime,
        endTime,
        text,
      });
    }

    return entries;
  }

  /**
   * Format SubtitleEntry array back to valid SRT string.
   * Used for round-trip testing (parse → format → parse produces equivalent result).
   */
  format(entries: SubtitleEntry[]): string {
    if (!entries || entries.length === 0) {
      return '';
    }

    return entries
      .map((entry) => {
        const indexLine = entry.index.toString();
        const timestampLine = `${formatTimestamp(entry.startTime)} --> ${formatTimestamp(entry.endTime)}`;
        const textLine = entry.text;
        return `${indexLine}\n${timestampLine}\n${textLine}`;
      })
      .join('\n\n');
  }
}
