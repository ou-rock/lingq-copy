#!/usr/bin/env node
/**
 * End-to-end smoke test for the YouTube import pipeline.
 *
 * Usage: node tools/test-youtube-import-e2e.mjs [youtube_url]
 *
 * Defaults to the Tori vlog known to lack a Chinese track — exercises the
 * "no Chinese track → lessons.translationPairs is empty, lessons.video_id
 * is set, lesson.content carries the auto-transcribed original text" path.
 *
 * Required: TRANSCRIPT_API_KEY + TRANSCRIPT_API_PROXY_URL exported in the
 * environment (copy from ~/.config/youtube-skills.env).
 */

import { importYouTubeLesson, parseVideoId, alignByOrder, parseTranscriptApiResponse } from '../backend/dist/services/youtube-importer-service.js';

const url = process.argv[2] || 'https://www.youtube.com/watch?v=u2hrE6kw0zM';
const videoId = parseVideoId(url);
if (!videoId) {
  console.error(`✗ 无法解析 video id from ${url}`);
  process.exit(1);
}
console.log(`▶ Importing ${url} (videoId=${videoId})`);

try {
  const lesson = await importYouTubeLesson(url, 'german', undefined, undefined);
  console.log(`✓ lesson id       ${lesson.id}`);
  console.log(`  title           ${lesson.title}`);
  console.log(`  language        ${lesson.language}`);
  console.log(`  videoId         ${lesson.videoId}`);
  console.log(`  caption langs   ${lesson.captionTrackLanguages}`);
  console.log(`  translationPairs ${lesson.translationPairs ? lesson.translationPairs.length + ' chars' : '(none)'}`);
  console.log(`  content         ${lesson.content.length} chars`);
  console.log(`  content preview ${lesson.content.slice(0, 80).replace(/\n/g, ' ')}…`);

  // Sanity-check: re-parse translationPairs and ensure it's an array of {de,en}.
  if (lesson.translationPairs) {
    const pairs = JSON.parse(lesson.translationPairs);
    if (!Array.isArray(pairs) || pairs.some((p) => typeof p.de !== 'string' || typeof p.en !== 'string')) {
      console.error('✗ translationPairs shape invalid');
      process.exit(2);
    }
    console.log(`  pairs OK: ${pairs.length} aligned lines`);
  } else {
    console.log(`  (no Chinese track — expected for ${videoId})`);
  }
} catch (e) {
  console.error('✗ importYouTubeLesson failed:', e.message);
  process.exit(3);
}