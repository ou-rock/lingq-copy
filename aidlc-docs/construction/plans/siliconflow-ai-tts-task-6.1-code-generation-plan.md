# SiliconFlow AI TTS Task 6.1 Code Generation Plan

## Unit Context
- Scope: additive SQLite migration for TTS daily quota, cost reservations, and cache grants.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 6.1.
- Requirements: 5.8, 7.7, 7.15-7.16, 11.3, 12.13.
- Constraints: temporary databases only; no real database, Secret, dependency, deployment, Git commit, or Git push operations.

## Execution Steps
1. [x] Review the approved specification, enabled extension rules, current schema, migration code, and existing database tests.
2. [x] Add the three TTS tables and required CHECK, FK, PK, and index definitions with `IF NOT EXISTS`.
3. [x] Make schema application transactional and classify TTS ownership without making quota or grants legacy-claimable.
4. [x] Add temporary-database tests for empty and existing database reruns, rollback, record preservation, ownership, constraints, FK, PK, indexes, and integrity.
5. [x] Run the targeted database tests and backend production build, then review the scoped diff.
6. [x] Report implementation, validation evidence, extension compliance, and unresolved issues without changing the spec task status.
