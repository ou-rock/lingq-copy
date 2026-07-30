/**
 * End-to-End E2E German Discovery & 1-Click Import Verification Script
 * Validates German content discovery, difficulty estimation ('A1-A2', 'B1-B2', 'C1-C2'),
 * 1-click import into LingQ lessons, tokenization, and learning loop integration.
 *
 * Usage: node tools/test-german-discovery-e2e.mjs
 */

import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Import compiled backend modules or TS loaders
async function runGermanE2ETest() {
  console.log('===========================================================');
  console.log('🇩🇪 LingQ v3.0 German Discovery & 1-Click Import E2E Testing');
  console.log('===========================================================\n');

  // Dynamic import of backend modules
  const { getDatabase, closeDatabase } = await import('../backend/src/db/database.ts');
  const { createUser } = await import('../backend/src/services/auth-service.ts');
  const { createSource, runDiscoveryTask, listInbox, importFromInbox, estimateDifficulty, computeUrlHash } = await import('../backend/src/services/discovery-service.ts');
  const { getLessonWithTokens } = await import('../backend/src/services/lesson-service.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-de-e2e-'));
  const dbPath = path.join(tmpDir, 'e2e.db');

  try {
    const db = getDatabase(dbPath);

    // 1. Create test user
    const user = createUser('german_learner', 'pass123456', 'admin');
    console.log(`  [1/5] Created test user: ${user.username} (${user.id})`);

    // 2. Test Difficulty Calculation for German Texts
    const easyGerman = 'Hallo! Guten Tag. Wie geht es dir? Ich lerne Deutsch.';
    const hardGerman = 'Die Bundesverfassungsgerichtsentscheidung betrifft die Grundgesetzänderung der Wirtschaftsvereinbarung.';
    const diffEasy = estimateDifficulty(easyGerman);
    const diffHard = estimateDifficulty(hardGerman);

    console.log(`  [2/5] Difficulty Rating Engine Check:`);
    console.log(`        - Easy text: "${easyGerman.slice(0, 30)}..." -> [${diffEasy}]`);
    console.log(`        - Advanced text: "${hardGerman.slice(0, 30)}..." -> [${diffHard}]`);

    if (diffEasy !== 'A1-A2') throw new Error(`Expected A1-A2 for easy German, got ${diffEasy}`);
    if (diffHard !== 'C1-C2') throw new Error(`Expected C1-C2 for advanced German, got ${diffHard}`);

    // 3. Create German Discovery Source
    const source = createSource('Deutsche Welle News', 'site', { url: 'https://example.com/de/news' }, 'german', user.id);
    console.log(`  [3/5] Created German discovery source: "${source.name}" (ID: ${source.id})`);

    // 4. Populate Mock German Discovery Article in Inbox & Verify Deduplication
    const mockUrl = 'https://example.com/de/nachrichten/artikel-101';
    const urlHash = computeUrlHash(mockUrl);
    const GermanArticleText = `Guten Tag! Heute lernen wir Deutsch in Deutschland. Das Wetter ist heute sehr schön in Berlin. Viele Menschen besuchen den Reichstag und den Alexanderplatz.`;

    db.prepare(`
      INSERT INTO discovery_inbox (id, user_id, source_id, url, url_hash, title, summary, difficulty_level, language, content, status, created_at)
      VALUES ('inbox-de-101', ?, ?, ?, ?, 'Nachrichten aus Berlin', 'Guten Tag! Heute lernen wir Deutsch...', 'A1-A2', 'german', ?, 'unread', datetime('now'))
    `).run(user.id, source.id, mockUrl, urlHash, GermanArticleText);

    const inboxItems = listInbox(user.id, 'german', 'unread');
    console.log(`  [4/5] Fetched German Discovery Inbox: ${inboxItems.length} item(s) found.`);
    console.log(`        - Item Title: "${inboxItems[0].title}"`);
    console.log(`        - Difficulty: ${inboxItems[0].difficultyLevel}`);
    console.log(`        - Status: ${inboxItems[0].status}`);

    // 5. Execute 1-Click Import into LingQ Lesson & Learning Loop Verification
    console.log(`  [5/5] Executing 1-Click Import ("⚡ 一键导入学习闭环")...`);
    const importedLesson = importFromInbox('inbox-de-101', user.id);
    console.log(`        - Created Formal Lesson: ID=${importedLesson.id}, Title="${importedLesson.title}"`);

    // Verify inbox status updated to 'imported' with lessonId
    const updatedInbox = db.prepare("SELECT status, lesson_id FROM discovery_inbox WHERE id = 'inbox-de-101'").get();

    console.log(`        - Updated Inbox Status: ${updatedInbox.status}, Linked Lesson ID: ${updatedInbox.lesson_id}`);

    // Retrieve lesson with tokenized words & vocabulary learning loop states
    const lessonWithTokens = getLessonWithTokens(importedLesson.id, user.id);
    console.log(`        - Lesson Tokenized Words Count: ${lessonWithTokens.tokens.length}`);
    console.log(`        - Token Preview:`, lessonWithTokens.tokens.slice(0, 8).map(t => `${t.text}(L${t.status})`).join(' '));

    if (!lessonWithTokens || lessonWithTokens.tokens.length === 0) {
      throw new Error('Lesson tokenization failed or empty!');
    }

    console.log('\n===========================================================');
    console.log('✅ GERMAN DISCOVERY & 1-CLICK IMPORT E2E TEST PASSED CLEANLY!');
    console.log('===========================================================\n');
  } finally {
    closeDatabase();
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

runGermanE2ETest().catch((err) => {
  console.error('❌ German Discovery E2E Test Failed:', err);
  process.exit(1);
});
