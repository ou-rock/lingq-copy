import { config } from 'dotenv';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chat } from '../src/services/llm-client';
import { ANCHORS, createSystemPrompt, parseFeedback, validateFeedback } from './u3a-llm-feasibility-spike';

config({ path: resolve(__dirname, '../.env') });
const COACHING_SIGNAL = /(想表达.*很清楚|意思.*很清楚|表达.*清楚|可以理解|已经.*不错)/;

function coachPrompt(language: typeof ANCHORS[number]['language']): string {
  return `${createSystemPrompt(language)}\n\n教练策略：先在 explanation 中用一句简短、具体且不过度夸张的中文确认学习者已成功表达的意思；随后只讲最值得优先调整的自然度问题。区分语法错误、可接受但不够自然、以及语境差异。建议存在合理变体时要承认这一点。不要假装是真人、母语者或有个人经历。`;
}

async function run(): Promise<void> {
  const evidence = [];
  for (const anchor of ANCHORS) {
    try {
      const result = await chat({ system: coachPrompt(anchor.language), user: `<draft>${anchor.draft}</draft>`, tier: 'pro', maxTokens: 700, temperature: 0, timeoutMs: 90_000, label: 'U3aCoachSkill' });
      const parsed = parseFeedback(result.content);
      const failures = parsed.ok ? validateFeedback(anchor, parsed.items) : parsed.failures;
      const explanations = parsed.ok ? parsed.items.map((item) => item.explanation) : [];
      evidence.push({ id: anchor.id, language: anchor.language, expectedDimension: anchor.expectedDimension, actualDimensions: parsed.ok ? [...new Set(parsed.items.map((item) => item.dimension))] : [], parseOk: parsed.ok, validationFailures: failures, coachingSignal: explanations.some((text) => COACHING_SIGNAL.test(text)), elapsedMs: result.elapsedMs, provider: result.provider, model: result.model, totalTokens: result.usage.totalTokens });
    } catch {
      evidence.push({ id: anchor.id, language: anchor.language, expectedDimension: anchor.expectedDimension, actualDimensions: [], parseOk: false, validationFailures: ['llm_call_failed'], coachingSignal: false, elapsedMs: null, provider: null, model: null, totalTokens: null });
    }
  }
  const output = resolve(__dirname, '../../aidlc-docs/construction/u3a-writing-coach-skill-evidence.json');
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify({ generatedAt: new Date().toISOString(), sampleCount: evidence.length, evidence }, null, 2)}\n`, 'utf8');
  const passed = evidence.filter((row) => row.parseOk && row.validationFailures.length === 0).length;
  const coached = evidence.filter((row) => row.coachingSignal).length;
  console.log(`[U3aCoachSkill] ${passed}/${evidence.length} strict anchors; ${coached}/${evidence.length} coaching signals; sanitized evidence written.`);
  process.exitCode = evidence.every((row) => row.parseOk) ? 0 : 1;
}

void run();
