# SiliconFlow AI TTS Task 2.1 Code Generation Plan

## Unit Context
- Scope: fixed SiliconFlow international HTTPS transport only.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 2.1.
- Requirements: 2.1-2.4, 8.1, 9.3-9.4, 11.4, 12.1, 12.7, 12.12.
- Dependencies: shared bounded TTS types and frozen endpoint constants from tasks 1.1 and 1.2.
- Constraints: exact `api.siliconflow.com:443/v1/audio/speech`, TLS 1.2+, no redirects or routing override surface, public DNS only, bounded streaming, deterministic cleanup, fake adapters only; no network, Secret, user data, deployment, dependency, Git commit/push, or `tasks.md` modification.

## Execution Steps
1. [x] Review the approved specification, enabled extension rules, working tree, shared contracts, endpoint constants, and backend test conventions.
2. [x] Implement the fixed international HTTPS transport with exact endpoint validation, pinned public DNS resolution, TLS/SNI enforcement, bounded response streaming, timeout/abort handling, and bounded redacted errors.
3. [x] Add minimal offline unit coverage with fake DNS and HTTPS adapters, including endpoint confusion, private DNS, redirect, timeout/abort, stream limit, fixed request options, routing override rejection, and idempotent cleanup.
4. [x] Run the targeted transport tests and backend production build, then inspect the scoped diff for unrelated changes or sensitive output.
5. [x] Record implementation and validation evidence in the audit trail and report task-scoped Security/PBT compliance without changing spec task status.
