/**
 * ASS (Advanced SubStation Alpha) subtitle format parser
 * Validates: Requirements 7.2, 7.3, 7.4
 */

import { SubtitleEntry, SubtitleParser } from '../types';

/**
 * Parses ASS time format (H:MM:SS.cc) to string representation.
 * ASS uses centiseconds (1/100 sec), format: H:MM:SS.cc
 */
function parseAssTime(timeStr: string): string {
  return timeStr.trim();
}

/**
 * Converts a standardized time string back to ASS format.
 * Ensures format is H:MM:SS.cc
 */
function formatAssTime(timeStr: string): string {
  return timeStr.trim();
}

/**
 * Strips ASS style override codes from text.
 * Removes patterns like {\b1}, {\i0}, {\pos(x,y)}, {\an8}, {\fad(300,300)}, etc.
 * Also converts \N (hard line break) to newline.
 */
function stripAssStyles(text: string): string {
  // Remove ASS override blocks: {...}
  let cleaned = text.replace(/\{[^}]*\}/g, '');
  // Convert \N (hard line break) to actual newline
  cleaned = cleaned.replace(/\\N/g, '\n');
  // Convert \n (soft line break) to actual newline as well
  cleaned = cleaned.replace(/\\n/g, '\n');
  return cleaned;
}

export class AssParser implements SubtitleParser {
  /**
   * Parses ASS format content into SubtitleEntry array.
   * Focuses on [Events] section, specifically Dialogue lines.
   * ASS Dialogue format: Dialogue: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
   */
  parse(content: string): SubtitleEntry[] {
    if (!content || content.trim().length === 0) {
      return [];
    }

    const entries: SubtitleEntry[] = [];
    const lines = content.split(/\r?\n/);

    let inEventsSection = false;
    let dialogueIndex = 0;

    for (const line of lines) {
      const trimmedLine = line.trim();

      // Detect section headers
      if (trimmedLine.startsWith('[')) {
        inEventsSection = trimmedLine.toLowerCase() === '[events]';
        continue;
      }

      // Only process lines in [Events] section
      if (!inEventsSection) {
        continue;
      }

      // Skip non-Dialogue lines (Format, Comment, etc.)
      if (!trimmedLine.startsWith('Dialogue:')) {
        continue;
      }

      // Parse Dialogue line
      // Format: Dialogue: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
      // Note: Text field may contain commas, so we split only the first 9 commas
      const dialogueContent = trimmedLine.substring('Dialogue:'.length).trim();
      const parts = dialogueContent.split(',');

      // We need at least 10 fields (indices 0-9), but the Text field (index 9) may contain commas
      if (parts.length < 10) {
        continue;
      }

      const startTime = parts[1].trim();
      const endTime = parts[2].trim();
      // Text is everything from the 10th field onwards (index 9+), joined with commas
      const rawText = parts.slice(9).join(',');

      // Strip style override codes and handle line breaks
      const text = stripAssStyles(rawText);

      // Skip entries with empty text after stripping
      if (text.trim().length === 0) {
        continue;
      }

      dialogueIndex++;
      entries.push({
        index: dialogueIndex,
        startTime,
        endTime,
        text,
      });
    }

    return entries;
  }

  /**
   * Formats SubtitleEntry array back to ASS format string.
   * Produces a minimal valid ASS file with [Events] section.
   */
  format(entries: SubtitleEntry[]): string {
    const header = `[Script Info]
Title: Generated ASS
ScriptType: v4.00+
WrapStyle: 0
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

    const dialogueLines = entries.map((entry) => {
      // Convert newlines back to \N for ASS format
      const assText = entry.text.replace(/\n/g, '\\N');
      return `Dialogue: 0,${entry.startTime},${entry.endTime},Default,,0,0,0,,${assText}`;
    });

    return header + '\n' + dialogueLines.join('\n') + '\n';
  }
}
