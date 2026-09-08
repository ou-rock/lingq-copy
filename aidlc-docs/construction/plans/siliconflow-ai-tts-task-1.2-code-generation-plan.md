# SiliconFlow AI TTS Task 1.2 Code Generation Plan

## Unit Context
- Scope: strict frozen five-language routing manifest schema, loader, validation, and language-only model router.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 1.2.
- Requirements: 2.3-2.8, 3.1-3.8, 11.1, 11.8, 12.13.
- Dependencies: task 1.1 shared `TargetLanguage` and `ProviderAvailability` contracts.
- Constraints: no production routing manifest, unverified model or voice activation, client/API/environment routing override, real provider call, Secret, dependency, deployment, Git commit, or Git push.

## Execution Steps
1. [x] Review the approved specification, workflow and extension rules, shared TTS contracts, backend build/test configuration, and current working tree without changing other agents' files.
2. [x] Define and validate the strict JSON schema for fixed international scope, host, path, five mappings, allowlists, evidence identifiers, and content digest.
3. [x] Implement bounded fail-closed JSON/file loading, canonical SHA-256 verification, duplicate-key detection, global versus per-language failure isolation, and a language-only Model Router API.
4. [x] Add synthetic non-production fixtures and targeted unit tests for total five-language routing plus missing, duplicate, `.cn`, schema, allowlist, evidence, and digest failures.
5. [x] Run the targeted tests and backend production build, then inspect only the task-scoped diff for override, network, Secret, and production-identifier safety.
6. [x] Report implementation, validation evidence, Security/PBT compliance, and unresolved issues without modifying `tasks.md` or Git history.
