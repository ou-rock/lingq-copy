# SiliconFlow AI TTS Task 2.2 Code Generation Plan

## Unit Context
- Scope: SiliconFlow Provider request construction and response acceptance boundary only.
- Source of truth: `.kiro/specs/siliconflow-ai-tts/{requirements.md,design.md,tasks.md}` task 2.2.
- Requirements: 1.4, 2.1, 4.10, 8.1-8.5, 9.9, 12.12.
- Dependencies: `tts-config`, `model-router`, `siliconflow-http`, `mp3-inspector`, `timeline-estimator`, and shared provider contracts.
- Constraints: frozen server-side model/voice only; exact international transport; bounded status/content-type/body/MP3/duration/timeline acceptance; cancellation/timeout cleanup; bounded redacted errors; offline fake transport only; no client URL/model/voice overrides, network, real Secret/database, deployment, dependency, `tasks.md` edit, Git commit, or push.

## Execution Steps
1. [x] Review the approved specification, enabled extension rules, current working tree, reusable TTS boundaries, and existing offline test conventions.
2. [x] Implement the SiliconFlow Provider with frozen route resolution, provider-owned request serialization, strict response validation, injected transport/MP3/timeline dependencies, and bounded failure translation.
3. [x] Add minimal offline fake-transport unit coverage for request shape, frozen routing, success, status/content-type/body/MP3/duration/timeline rejection, cancellation/timeout, and redaction.
4. [ ] Run the targeted Provider tests and backend production build, then inspect the scoped diff for unrelated changes or sensitive output.
5. [ ] Record implementation and validation evidence in the audit trail and report task-scoped Security/PBT compliance without changing spec task status.
