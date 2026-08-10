# Implementation Plan: Cohort-Compatible Project Structure

## Overview
Implement only repository tooling, configuration, documentation, and VS Code task definitions in the five ordered migration phases below. Do not change application source, Electron source/packaging definitions, `backend/data/`, or `.config.kiro`.

## Cross-phase safety gate
Before and after every phase, stop database-owning processes, capture and compare a transient manifest outside `backend/data/` containing each protected file's relative path, byte length, and SHA-256; it must be identical on both comparisons. Verify frontend and backend readiness through the documented root development facades under controlled startup, then stop them normally; verify Electron launch/smoke and its `better-sqlite3` native preparation. A nonzero verification result or any manifest difference fails that phase: restore every listed rollback file to its exact pre-phase state, repeat the baseline gate, and do not start a later phase.

## Tasks

- [ ] 1. Migration phase 1 — pnpm workspace conversion
  - [ ] 1.1 Convert root dependency metadata to a reproducible pnpm 9 workspace while retaining root Electron ownership.
    - Modify only `package.json`, create `pnpm-workspace.yaml` and `pnpm-lock.yaml`, remove `package-lock.json` only after all gates pass, and add `.npmrc` only for a demonstrated Electron/native-module linker failure. Declare exact `pnpm@9.15.5`, and limit workspace members to `frontend` and `backend`; do not move dependencies or alter `desktop/`, `tools/`, application source, `backend/data/`, or `.config.kiro`.
    - Verification commands (all must exit 0): `pnpm --version`; `pnpm install --frozen-lockfile`; `pnpm --filter lingq-frontend exec node -e "console.log('frontend workspace resolved')"`; `pnpm --filter lingq-backend exec node -e "console.log('backend workspace resolved')"`; `pnpm desktop:rebuild && pnpm desktop:prepare-native && pnpm desktop:test`.
    - Rollback on failure: restore `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package-lock.json`, and `.npmrc` (if created) from the pre-phase snapshot; never copy, delete, rename, or hash-write any path under `backend/data/`.
    - _Requirements: 1.1–1.3, 3.2, 4.1–4.3, 8.1–8.5_

- [ ] 2. Migration phase 2 — root automation
  - [ ] 2.1 Add explicit root pnpm facades and aggregate scripts without changing package or Electron command behavior.
    - Modify only `package.json`, `frontend/package.json`, and `backend/package.json`; add root `dev:frontend`, `dev:backend`, `build`, `typecheck`, `test`, `db`, `format`, and `format:check` contracts, with explicit workspace filters. Add only minimal package aliases: `typecheck` delegates to established TypeScript validation and `db` delegates exactly once to an identified existing safe backend workflow; block the phase rather than inventing a migration/seed/reset action.
    - Verification commands (all must exit 0): `pnpm build`; `pnpm typecheck`; `pnpm test`; `pnpm db`; `pnpm desktop:rebuild && pnpm desktop:prepare-native && pnpm desktop:test`. Confirm each package build/typecheck/test runs once and automated tests stay non-watch.
    - Rollback on failure: restore the three listed manifests to their pre-phase state, re-run the cross-phase manifest/readiness/Electron gate, and do not touch `backend/data/`, application code, Electron files, or `.config.kiro`.
    - _Requirements: 2.1–2.5, 3.1–3.2, 4.1–4.3, 8.2–8.5_

- [ ] 3. Migration phase 3 — quality tools
  - [ ] 3.1 Establish the one-root Prettier policy and formatter command surface without formatting application code during migration.
    - Modify only `package.json`, `.prettierrc.json`, `.prettierignore`, and `docs/coding-standards.md` (formatter-exception registry). Create exactly one root option config; ignore generated, binary, release, coverage, cache, build-output, `backend/data/`, `*.db`, `*.db-wal`, and `*.db-shm` paths. Document each package exception or explicit `None`; do not add package-local formatter config or execute write-formatting to make a check pass.
    - Verification commands (all must exit 0): `pnpm format:check`; `pnpm build`; `pnpm test`; `pnpm desktop:rebuild && pnpm desktop:prepare-native && pnpm desktop:test`. A formatting drift failure must list files and write nothing; treat it as a phase failure and rollback instead of modifying application code.
    - Rollback on failure: restore `package.json`, `.prettierrc.json`, `.prettierignore`, and `docs/coding-standards.md` if created; compare protected SQLite hashes before continuing and do not touch `backend/data/` or `.config.kiro`.
    - _Requirements: 4.2–4.3, 5.1–5.5, 8.2–8.5_

- [ ] 4. Migration phase 4 — documentation
  - [ ] 4.1 Document the tooling contract, data safeguards, five-phase rollback procedure, and authoritative coding-guidance entrypoint.
    - Modify only `README.md`, `AGENTS.md`, and `docs/coding-standards.md`. README must name pnpm 9, `frontend`/`backend`, every root script, formatter usage, SQLite manifest procedure, ordered Electron procedure, and exactly these five migration phases with their 1–5 verification commands and rollback-file manifests. `AGENTS.md` must require agents to load `docs/coding-standards.md` before code write/review; the latter remains the single authoritative conventions location.
    - Verification commands (all must exit 0): `pnpm format:check`; `pnpm test`; `pnpm desktop:rebuild && pnpm desktop:prepare-native && pnpm desktop:test`. Inspect documentation links and phase/rollback tables as a read-only smoke check.
    - Rollback on failure: restore `README.md`, `AGENTS.md`, and `docs/coding-standards.md` to their pre-phase state; preserve all SQLite file hashes, make no application/Electron changes, and never modify `.config.kiro`.
    - _Requirements: 3.1–3.2, 4.1–4.3, 6.1–6.4, 8.1–8.5_

- [ ] 5. Migration phase 5 — IDE task alignment
  - [ ] 5.1 Replace IDE task wiring with root-cwd pnpm commands while preserving development readiness behavior.
    - Modify only `.vscode/tasks.json`. Provide distinct background tasks for frontend, backend, and combined development, with the combined task starting exactly one of each in parallel from `${workspaceFolder}`; retain appropriate Vite/API readiness matchers. Add non-background root-cwd tasks for `pnpm build`, `pnpm typecheck`, `pnpm test`, and `pnpm format:check`; do not retain or depend on a broad `taskkill` task.
    - Verification commands (all must exit 0): controlled `pnpm dev:frontend` readiness check; controlled `pnpm dev:backend` health check; `pnpm build`; `pnpm format:check`. Run the documented Electron/better-sqlite3 smoke as the cross-phase gate, terminate development processes normally, and confirm the SQLite manifest remains byte-identical.
    - Rollback on failure: restore only `.vscode/tasks.json` to its pre-phase state, re-run the cross-phase gate, and do not alter application code, Electron assets, `backend/data/`, or `.config.kiro`.
    - _Requirements: 3.1–3.2, 4.1–4.3, 7.1–7.4, 8.1–8.5_

## Notes
- No randomized property-based test task is included: Design Property 1 is explicitly a finite, table-driven integration invariant over external commands and protected files. Its required manifest comparison is embedded in every non-optional phase gate.
- Each phase is sequential and independently reversible. Do not use a successful later command to mask an earlier failure; phase completion requires all listed commands and the cross-phase safety gate.
- Tasks are intentionally limited to tooling/configuration/docs/IDE work; no `frontend/src/`, `backend/src/`, `desktop/`, `tools/`, or SQLite data changes are in scope.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["4.1"] },
    { "id": 4, "tasks": ["5.1"] }
  ]
}
```