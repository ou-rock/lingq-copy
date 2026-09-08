# SiliconFlow AI TTS Task 1.3 Code Generation Plan

## Unit Context
- Scope: backend-only immutable runtime configuration, exact international host validation, frozen routing loading, bounded cost/safety settings, rotation-attestation gating, and private Secret access.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 1.3.
- Requirements: 1.3, 2.1-2.2, 4.7, 7.1-7.2, 8.1, 9.1-9.7, 11.1, 11.8, 12.11.
- Dependencies: task 1.1 shared configuration/availability contracts and task 1.2 frozen routing loader/Model Router.
- Constraints: no frontend Secret setting, real credential, production routing activation, external request, real database, dependency, deployment, cloud mutation, Git commit, or Git push.

## Execution Steps
1. [x] Review the approved specification, existing AI-DLC state, enabled extension rules, reverse-engineering artifacts, shared TTS contracts, frozen router, existing cache path, build/test configuration, and working tree.
2. [x] Implement the backend runtime configuration loader with a default-off kill switch, exact host allowlist, bounded integers, safe cache/request defaults, strict rotation-attestation reference resolution, immutable safe description, per-language frozen routing availability, and private environment/cloud Secret access.
3. [x] Add focused example-based unit tests for default-off behavior, valid eligibility, host confinement, missing/invalid Secret/attestation/routing/threshold failures, cloud Secret injection, and canary redaction without executing the separately planned PBT task.
4. [x] Run the targeted runtime-config tests and backend production build, then inspect task-scoped changes for Secret, network, frontend, status-file, and parallel-edit safety.
5. [x] Report implementation, validation evidence, Security/PBT compliance, and unresolved issues without modifying `tasks.md` or Git history.
