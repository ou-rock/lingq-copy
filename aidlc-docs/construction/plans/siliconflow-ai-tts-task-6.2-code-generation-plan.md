# SiliconFlow AI TTS Task 6.2 Code Generation Plan

## Unit Context
- Scope: SQLite-backed atomic SiliconFlow TTS cost reservation lifecycle.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 6.2.
- Requirements: 7.3-7.16, 10.2, 12.11-12.12, 13.3, 13.7.
- Constraints: preserve existing work; temporary databases only; no real database, Secret, network, dependency, deployment, task-status, Git commit, or Git push operations.

## Execution Steps
1. [x] Review the approved specification, enabled extension rules, migration schema, shared TTS types, and existing partial Cost Guard implementation.
2. [x] Complete and harden atomic `reserve`, exactly-once `markStarted`, idempotent `release`, stale expiry, UTC accounting, restart recovery, Unicode billing, user isolation, and fail-closed database handling.
3. [x] Validate boundary limits, UTC midnight, close/reopen recovery, repeated terminal calls, stale expiry, user isolation, Unicode code points, database failure, and competing reservations with temporary SQLite databases only.
4. [x] Run the backend production build and review the scoped diff.
5. [x] Report implementation, validation evidence, Security/PBT compliance, and unresolved issues without modifying `tasks.md`.
