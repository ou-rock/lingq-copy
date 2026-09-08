# SiliconFlow AI TTS Task 5.1 Code Generation Plan

## Unit Context
- Scope: opaque provider-aware cache identity and strict fail-closed metadata v2 parsing.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 5.1.
- Requirements: 5.1-5.5, 9.4, 12.4, 12.13, 13.2, 13.6.
- Constraints: preserve parallel work; synthetic non-sensitive fixtures only; no raw learner text or Secret persistence; no network, real database, dependency, deployment, task-status, Git commit, or Git push operations.

## Execution Steps
1. [x] Review the approved specification, enabled extension rules, working tree, shared TTS types, routing validation, legacy cache behavior, and test conventions.
2. [x] Implement length-prefixed canonical identity derivation with canonical rates, full SHA-256 collision guard, and a 32-character opaque external cache ID.
3. [x] Implement exact-schema metadata v2 validation with bounded JSON parsing, route allowlisting, identifier/audio/duration/timing checks, and fail-closed bounded results; add minimal offline unit tests.
4. [x] Run targeted cache tests and the backend production build, then review the scoped diff.
5. [x] Report implementation, validation evidence, Security/PBT compliance, and unresolved issues without modifying `tasks.md`.
