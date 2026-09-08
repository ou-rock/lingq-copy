# SiliconFlow AI TTS Task 5.2 Code Generation Plan

## Unit Context
- Scope: bounded provider-aware cache lookup, integrity invalidation, atomic publication, concurrent recovery, and legacy Edge migration-on-read.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 5.2.
- Requirements: 5.3-5.7, 12.4, 12.12-12.13.
- Dependencies: task 5.1 metadata v2/identity, task 3.1 MP3 inspector, and shared TTS artifact types.
- Constraints: preserve parallel work; temporary directories and synthetic non-sensitive fixtures only; no legacy URL exposure or grant bypass; no network, real database, Secret, dependency, deployment, task-status edit, Git commit, or Git push.

## Execution Steps
1. [x] Review the approved specification, current task status, enabled extension rules, interrupted cache implementation/tests, legacy Edge cache format, MP3 inspector, and shared TTS contracts.
2. [x] Extend `tts-cache.ts` with bounded reads, exact identity checks, hash/size validation, safe invalidation, and trusted one-way legacy migration to v2.
3. [x] Implement same-directory exclusive temporary writes, file and directory synchronization, manifest-last atomic commit, cleanup, immutable-hit preservation, and bounded cross-process publication locking/recovery.
4. [x] Add minimal offline temporary-directory tests for valid lookup, corruption, atomic failure boundaries, concurrent publication, collision safety, and legacy migration constraints.
5. [x] Run the targeted cache test suite and backend production build, review the scoped diff, and report validation plus Security/PBT compliance without modifying `tasks.md`.
