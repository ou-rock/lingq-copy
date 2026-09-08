# SiliconFlow AI TTS Task 3.2 Code Generation Plan

## Unit Context
- Scope: five-language grapheme-aware speakable-unit extraction and MP3-duration-based estimated timelines.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 3.2.
- Requirements: 6.1-6.9, 6.12-6.15, 12.13.
- Dependencies: shared TTS contracts from task 1.1 and existing five-language tokenizers; MP3 duration is supplied by task 3.1.
- Constraints: offline synthetic/non-sensitive examples only; no Secret, real database, provider/network call, dependency, deployment, Git commit, Git push, or `tasks.md` modification.

## Execution Steps
1. [x] Review the approved specification, enabled extension rules, working tree, shared TTS contracts, existing tokenizers, and test conventions.
2. [x] Implement source-aligned token extraction with grapheme gap filling, punctuation/whitespace classification, cumulative weighted timing, validation, and bounded typed failures.
3. [x] Add minimal task-scoped unit tests for five languages, Unicode graphemes, offsets, punctuation, tokenizer gaps, duration failures, and timeline invariants.
4. [x] Run the targeted timeline-estimator test and backend production build, then review the scoped diff.
5. [x] Report implementation, validation evidence, extension compliance, and unresolved issues without changing spec task status.
