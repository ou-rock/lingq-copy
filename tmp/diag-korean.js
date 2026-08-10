// Diagnose which validation step rejects the Korean anchor.
// Loads compiled service directly; prints only validation metadata, not full model prose.
const path = require('path');
const fs = require('fs');
const repoRoot = path.resolve(__dirname, '..');
const envFile = path.join(repoRoot, 'backend', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
}

const svc = require(path.join(repoRoot, 'backend/dist/services/writing-feedback-service.js'));
const llm = require(path.join(repoRoot, 'backend/dist/services/llm-client.js'));

const CASES = [
  ['KO-01', 'korean', '저는 밥을 먹고 싶다.'],
  ['KO-02', 'korean', '나는 학교에 가요, 그리고 공부해요.'],
  ['JA-01', 'japanese', '私の心が痛いです。'],
];

(async () => {
  for (const [id, language, draft] of CASES) {
    const input = { draft, language, immersionOn: false, level: { knownWordCount: 0, lessonCount: 0, recommendedDifficulty: 'foundational' } };
    let raw = '';
    try {
      // Re-derive the same prompt path by calling analyzeWriting first
      let outcome = 'ok';
      try {
        const r = await svc.analyzeWriting(input);
        console.log(`${id} analyzeWriting OK count=${r.feedback.length} dims=${r.feedback.map(f => f.dimension).join('+')}`);
        continue;
      } catch (e) {
        outcome = e.message;
      }
      console.log(`${id} analyzeWriting FAILED -> "${outcome}"`);

      // Now reproduce the raw call to see which stage breaks
      await new Promise((r) => setTimeout(r, 1500));
      const sys = svc.__promptForDiag
        ? svc.__promptForDiag(language, false, input.level)
        : null;
      if (!sys) { console.log(`${id} (prompt not exported; inferring via parse of a fresh call)`); }
      const call = await llm.chat({
        system: sys || `你是细致、诚实的写作教练。只返回严格 JSON：{"feedback":[{"dimension":"DIM-LITERAL|DIM-ORDER|DIM-REGISTER|DIM-COLLOCATION|DIM-MORPHOLOGY","sourceFragment":"原文中的连续片段","suggestion":"可直接使用的建议","explanation":"简短且具体的说明"}]}。说明必须为简体中文。`,
        user: `<draft>${draft}</draft>`,
        tier: 'pro', maxTokens: 700, temperature: 0, timeoutMs: 90000, label: 'Diag',
      });
      raw = call.content;
      console.log(`${id} rawLen=${raw.length} startsWithBrace=${raw.trim().startsWith('{')} hasFence=${/```/.test(raw)}`);

      let items = null;
      try {
        items = svc.parseWritingFeedback(raw);
        console.log(`${id} parse OK count=${items.length}`);
      } catch (e) {
        console.log(`${id} parse FAILED -> "${e.message}"`);
        console.log(`${id} rawKeys=${(() => { try { return Object.keys(JSON.parse(raw.trim())).join(','); } catch { return 'unparseable'; } })()}`);
        continue;
      }

      for (const it of items) {
        const loc = svc.locateSourceFragment(draft, it.sourceFragment);
        const cn = /[\u3400-\u9fff]/.test(it.explanation);
        console.log(`${id} dim=${it.dimension} fragment="${it.sourceFragment}" locatable=${!!loc} explanationHasChinese=${cn}`);
      }
    } catch (e) {
      console.log(`${id} diag error: ${e.message}`);
    }
  }
})();
