# Design Document — Cohort-Compatible Project Structure

## Overview

This design migrates repository tooling from npm workspaces to a pnpm 9 workspace without changing application source, runtime behavior, Electron packaging behavior, or SQLite data. It introduces only root/package metadata, formatter configuration, developer documentation, and VS Code task definitions. The implementation must not modify application code, `backend/data/`, database configuration, or `.config.kiro`.

The design preserves the existing two-package topology and root-owned desktop application. pnpm is the dependency and command dispatcher; it is not a reason to reorganize product modules or move persistence.

## Goals and Non-goals

**Goals**

- Declare and use one reproducible pnpm 9 workspace for `frontend` and `backend`.
- Provide root command facades for common package workflows while retaining documented package commands.
- Keep Electron/native-module ownership at the root and SQLite ownership/configuration in the backend.
- Establish one root Prettier policy, one authoritative coding-standard document, and root-cwd VS Code tasks.
- Supply a five-phase, independently verifiable and reversible migration plan.

**Non-goals**

- No changes to React, Express, TypeScript business logic, tests, API contracts, schema, migrations, SQLite file locations, or data files.
- No changes to Electron application files, packaging metadata, package targets, or desktop command names.
- No package splitting, shared-library extraction, dependency upgrades unrelated to the pnpm conversion, or automatic database migration/seed behavior.

## Architecture

The architecture is a tooling-only control plane. The root package provides package-manager selection, repository orchestration, desktop ownership, formatting, documentation, and IDE entrypoints; `frontend` and `backend` retain their implementation boundaries; SQLite remains an excluded local-data boundary.

## Target Architecture

```text
Project Root
├── package.json                 # pnpm 9 declaration; root/electron and orchestration scripts
├── pnpm-workspace.yaml          # only frontend and backend workspace membership
├── pnpm-lock.yaml               # sole committed dependency-resolution lockfile after cutover
├── .npmrc                       # pnpm install policy only, if needed after desktop validation
├── .prettierrc.json             # sole Prettier option configuration
├── .prettierignore              # root formatting exclusion policy
├── AGENTS.md                    # agent workflow entrypoint; links to the sole conventions source
├── docs/coding-standards.md     # authoritative coding conventions
├── .vscode/tasks.json           # root-cwd development and verification tasks
├── desktop/ and tools/           # unchanged Electron and native-module boundaries
├── frontend/package.json         # UI lifecycle commands and typecheck facade
├── backend/package.json          # API lifecycle commands and existing database-workflow facade
└── backend/data/                 # unchanged SQLite database, WAL/SHM, backups, and TTS cache
```

### Workspace and dependency layout

`package.json` will declare an exact pnpm 9 release (target: `"packageManager": "pnpm@9.15.5"`), and `pnpm-workspace.yaml` will contain only:

```yaml
packages:
  - frontend
  - backend
```

The root remains the desktop package: its `main`, Electron build configuration, Electron tooling, and root-level desktop scripts remain at the root. `frontend` and `backend` remain independent workspace packages with their current names and dependencies. No application dependency is moved merely to make the layout look monorepo-like.

pnpm creates `pnpm-lock.yaml` from the root installation. It is the single committed resolution source and must capture every importer plus direct and transitive resolution. `package-lock.json` is removed only after a clean pnpm install, frozen-lockfile verification, frontend/backend checks, and Electron checks pass; it remains recoverable through the phase-one rollback manifest.

## Data Models

This migration introduces no application data models and makes no database/schema change. Its tooling-only records are:

| Record | Location | Fields / invariants |
|---|---|---|
| Workspace declaration | `package.json`, `pnpm-workspace.yaml` | Exact pnpm 9 declaration; package set contains `frontend` and `backend`. |
| Resolution graph | `pnpm-lock.yaml` | pnpm-generated importers and resolved direct/transitive dependency versions. |
| SQLite integrity manifest | transient migration evidence outside `backend/data/` | Relative path, byte length, and SHA-256 for every protected data file; post-command equality is mandatory. |
| Formatter exception registry | `docs/coding-standards.md` | Package, file pattern, rationale, and write/check applicability, or an explicit `None`. |
| Phase rollback manifest | migration documentation | At most 50 repository paths; excludes SQLite data and restores each path to its pre-phase state. |

## Components and Interfaces

### Root command facade

The root `package.json` is the public developer-tooling interface. It owns package-manager declaration, Electron commands, aggregate commands, formatter commands, and no product logic. Workspace package manifests own the actual frontend/backend lifecycle implementation.

| Root command | Interface and responsibility |
|---|---|
| `pnpm dev:frontend` | Runs `pnpm --filter lingq-frontend run dev` from the root. |
| `pnpm dev:backend` | Runs `pnpm --filter lingq-backend run dev` from the root. |
| `pnpm build` | Invokes each workspace `build` workflow once, in the established backend-then-frontend order; fails on the first nonzero child result. |
| `pnpm typecheck` | Invokes each workspace `typecheck` workflow once; no source modification is permitted. |
| `pnpm test` | Invokes each workspace non-watch `test` workflow once; child failure yields a nonzero root result. |
| `pnpm db` | Delegates once to the already documented backend database workflow. It is an alias only and must not introduce migrations, seeding, resets, or a new SQLite location. |
| `pnpm format` / `pnpm format:check` | Runs root Prettier write/check respectively, with the root ignore and exception policy. |
| `pnpm desktop:*` | Keeps the current documented Electron build, native preparation, launch, smoke-test, package, and distribution command names and command bodies unless a pnpm executable adaptation is strictly necessary. |

Aggregate scripts use explicit filters rather than recursive `--if-present` behavior, so an accidentally missing lifecycle command cannot be silently skipped. Package manifests add only the minimal `typecheck` aliases needed for the root contract. Before implementation, the migration owner must inventory the existing database workflow and make `backend`'s `db` script an alias to that exact workflow; if no safe existing workflow exists, phase two is blocked rather than inventing a database action.

### Electron and SQLite boundaries

Electron stays root-owned because `desktop/main.cjs`, `desktop/preload.cjs`, `electron-builder` configuration, the `better-sqlite3` rebuild command, and packaged smoke tests reference root layout assumptions. pnpm command changes use `pnpm exec` where a root binary is needed; they do not relocate Electron dependencies, desktop files, native staging, output directories, or builder configuration. The desktop validation gate decides whether pnpm's default linker is compatible; an `.npmrc` linker override is introduced only when a documented Electron/native-module failure demonstrates that it is necessary.

SQLite stays backend-owned. `backend/data/`, including `*.db`, `*.db-wal`, `*.db-shm`, backups, and cache files, is an immutable migration exclusion. No install, clean, format, build, typecheck, test, or rollback operation may target it. A pre/post data manifest records relative paths, sizes, and SHA-256 hashes; any mismatch fails the current phase and triggers rollback.


## Formatting and Documentation Policy

### Root Prettier policy

There is exactly one option configuration: `.prettierrc.json` at the project root. It contains repository-wide formatting options and does not duplicate options in package-level formatter files. `.prettierignore` is the root exclusion policy and excludes generated, third-party, binary, release, coverage, and mutable data paths, including at least `node_modules/`, `release/`, `output/`, `frontend/dist/`, `backend/dist/`, `backend/data/`, `*.db`, `*.db-wal`, `*.db-shm`, caches, and `*.min.*` files.

The root commands use version-controlled paths rather than a broad filesystem scan:

```json
{
  "format": "prettier --write .",
  "format:check": "prettier --check ."
}
```

Prettier follows the root ignore file. The implementation validates that ignored generated/data paths are not formatted. Any package-specific exception is declared in `docs/coding-standards.md` as a table with the package name, pattern, rationale, and whether it applies to write mode, check mode, or both. If no exception exists, the table explicitly says `None`; ad hoc CLI ignore flags and package-local config files are prohibited.

`format:check` is read-only: on drift it returns nonzero, emits each unformatted path through Prettier output, and leaves every file unchanged. `format` is intentionally a mutation command and is therefore excluded from SQLite snapshots by policy and ignore configuration; snapshot verification still protects against accidental scope expansion.

### Coding-standard and agent guidance locations

`docs/coding-standards.md` is the only authoritative coding-conventions source. It covers TypeScript/style expectations, package boundaries, test conventions, generated-file restrictions, formatting, and the SQLite/Electron safety rules relevant to code changes. The README is an index and must link to it without restating a competing policy.

`AGENTS.md` is the repository-level coding-agent entrypoint. Before any agent writes or reviews code, it must explicitly load `docs/coding-standards.md`; it must also direct agents to preserve the frontend/backend/Electron/SQLite boundaries. No conventions are placed in `.agents/` because the current directory is empty and a root entrypoint is discoverable by multiple coding-agent tools.

### Developer documentation

README gains a tooling section identifying pnpm 9, both workspace packages, each root command and its intended use, formatting commands, the data protection procedure, and ordered Electron commands. Its SQLite procedure requires stopping processes that own the database before migration, capturing a data manifest, never deleting or regenerating `backend/data/`, and comparing that manifest after every phase. Its Electron procedure is: install with pnpm, build package artifacts, prepare native module artifacts, launch/smoke-test, then package only when required.

## VS Code Task Design

All supported tasks use `cwd: "${workspaceFolder}"` and call root pnpm commands. The task set comprises seven distinct supported tasks:

| Task | Command | Background | Implementation notes |
|---|---|---:|---|
| Start frontend | `pnpm dev:frontend` | Yes | Retains a Vite readiness matcher. |
| Start backend | `pnpm dev:backend` | Yes | Retains an API readiness matcher. |
| Start LingQ (frontend + backend) | depends on the two start tasks | Yes | Starts exactly one of each root facade; use parallel dependency order unless a proven startup dependency requires sequence. |
| Build workspace | `pnpm build` | No | Calls only the root aggregate. |
| Typecheck workspace | `pnpm typecheck` | No | Calls only the root aggregate. |
| Test workspace | `pnpm test` | No | Calls only the root aggregate and never watch mode. |
| Check formatting | `pnpm format:check` | No | Read-only verification task. |

The existing broad `taskkill` task is outside the required task contract and should not be made a prerequisite or rollback mechanism because it can terminate unrelated Node processes. Task labels may be localized, but their command and root-cwd semantics are the stable interface.

## Error Handling

- A missing pnpm 9 binary, incorrect `packageManager` declaration, workspace mismatch, frozen-lockfile error, or lockfile diff is a phase-one failure. Restore the manifest, workspace file, lockfile(s), and install metadata listed by the phase manifest.
- A root aggregate failure returns the failing child status and identifies the package/command. It must not invoke remaining phases or claim a partial result as successful.
- `db` is fail-closed: if its exact existing backend delegate cannot be identified, the script is not introduced and the migration remains blocked.
- Prettier check drift is a normal nonzero validation result; it does not rewrite files. A formatter configuration conflict or formatting of an ignored/data path is a migration failure.
- Any change to the SQLite data manifest, Electron inability to launch, or loss of a documented package command is a blocking regression. Stop the phase, restore its listed files, re-run the baseline checks, and do not continue.
- Rollback only restores repository tooling/documentation files from the pre-phase snapshot. It never restores, copies, deletes, or rewrites `backend/data/`.

## Migration Plan

Each phase is completed only when all listed commands exit 0 and pre/post validation is recorded. The same baseline checks are run before and after every phase: frontend `pnpm dev:frontend` startup/health verification, backend `pnpm dev:backend` startup/health verification, SQLite manifest comparison, and Electron `pnpm desktop:dev` launch plus `pnpm desktop:test` smoke verification. Long-running development commands are verified via controlled startup and stopped normally after the readiness check; automated verification uses non-watch test commands.

### Phase 1 — Package-manager conversion

**Scope:** Add `pnpm-workspace.yaml`, declare pnpm 9, generate `pnpm-lock.yaml`, migrate install metadata, and preserve root/package dependency declarations. Do not change source or desktop/data files.

**Verification commands (5):**
1. `pnpm --version`
2. `pnpm install --frozen-lockfile`
3. `pnpm --filter lingq-frontend exec node -e "console.log('frontend workspace resolved')"`
4. `pnpm --filter lingq-backend exec node -e "console.log('backend workspace resolved')"`
5. `pnpm desktop:test`

**Rollback manifest (maximum 5 files):** `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package-lock.json`, `.npmrc` (only if created). Restore all listed files to their pre-phase state; no SQLite path is included.

### Phase 2 — Root automation

**Scope:** Add the aggregate and facade scripts, preserving existing package and desktop command names. Add minimal package `typecheck`/`db` aliases only when they strictly delegate to established commands.

**Verification commands (5):**
1. `pnpm build`
2. `pnpm typecheck`
3. `pnpm test`
4. `pnpm db`
5. `pnpm desktop:test`

**Rollback manifest (maximum 3 files):** `package.json`, `frontend/package.json`, `backend/package.json`.

### Phase 3 — Code-quality conventions

**Scope:** Add one root Prettier config, one root ignore file, root format commands, and documented exception registry. Generated, data, binary, and build-output paths remain ignored.

**Verification commands (4):**
1. `pnpm format:check`
2. `pnpm build`
3. `pnpm test`
4. `pnpm desktop:test`

**Rollback manifest (maximum 4 files):** `package.json`, `.prettierrc.json`, `.prettierignore`, `docs/coding-standards.md` (if first introduced in this phase).

### Phase 4 — Documentation

**Scope:** Document pnpm/workspaces, root scripts, formatting, SQLite procedure, Electron procedure, and the single coding-standard source. Add `AGENTS.md` with the mandatory pre-write/pre-review load instruction.

**Verification commands (3):**
1. `pnpm format:check`
2. `pnpm test`
3. `pnpm desktop:test`

**Rollback manifest (maximum 3 files):** `README.md`, `AGENTS.md`, `docs/coding-standards.md`.

### Phase 5 — IDE Task alignment

**Scope:** Update `.vscode/tasks.json` so development and verification tasks invoke only root-cwd pnpm commands. Preserve readiness matchers and background status for the three development tasks.

**Verification commands (4):**
1. `pnpm dev:frontend`
2. `pnpm dev:backend`
3. `pnpm build`
4. `pnpm format:check`

**Rollback manifest (maximum 1 file):** `.vscode/tasks.json`.

A nonzero command in any phase marks it failed. The contributor must restore every file in that phase's rollback manifest to its exact pre-phase state, re-run the phase baseline validation, and obtain all zero results before starting a later phase. There are exactly five phases; phases must be executed in their stated order.


## Lockfile and Dependency Migration Risks

| Risk | Effect | Mitigation and gate |
|---|---|---|
| npm/pnpm resolver differences | pnpm can select a different transitive graph or expose undeclared dependencies. | Commit `pnpm-lock.yaml`; use pnpm 9 and `--frozen-lockfile`; run all package, Electron, and smoke checks before removing npm lock metadata. |
| Native `better-sqlite3` resolution/rebuild | Electron may load an ABI-incompatible native binary after installation. | Retain `desktop:rebuild` and `desktop:prepare-native`; verify launch and packaged/unpackaged smoke tests. Evaluate an `.npmrc` linker setting only on demonstrated failure. |
| Hoisting assumptions | A package may currently resolve an undeclared module from npm's layout. | Run package builds/typechecks/tests under pnpm; declare the dependency in its actual consuming package rather than relying on hoisting. |
| Multiple lockfiles | npm and pnpm could resolve divergent dependency graphs. | Treat `pnpm-lock.yaml` as the post-cutover authority and remove `package-lock.json` only at the successful phase-one gate; rollback restores it if phase one fails. |
| Lifecycle-script differences | Native preparation or Electron builder steps might run at different times. | Preserve explicit desktop lifecycle scripts and manually invoke documented preparation steps in validation; do not rely on implicit install hooks. |
| SQLite collateral damage | Cleanup, globbing, format, or install tooling could touch local learning data. | Exclude `backend/data/` and SQLite/journal paths from all cleanup/format scopes; compare pre/post data manifests for every phase. |

## Validation Matrix

| Surface | Before and after each phase | Phase-specific evidence | Pass condition |
|---|---|---|---|
| pnpm and workspace | Record current installer; after phase one run pnpm 9 and frozen install. | Inspect `packageManager`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml` importers/resolutions. | pnpm 9 declared; frontend/backend resolve; lockfile is reproducible. |
| Frontend workflow | Start `pnpm dev:frontend`, confirm readiness, then stop normally. | Run frontend build/typecheck/test via root facades from phase two onward. | Existing command works; build/typecheck/test exit 0. |
| Backend workflow | Start `pnpm dev:backend`, confirm health, then stop normally. | Run backend build/typecheck/test and exact db delegate through root from phase two onward. | Existing command works; child workflow executes once and returns expected exit status. |
| SQLite data | Capture pre-command manifest (relative path, byte length, SHA-256). | Repeat after every phase command, including a deliberately failed validation where safe. | File set and all hashes remain identical; configured location is unchanged. |
| Electron workflow | Run documented desktop build/launch and smoke test before/after. | Re-run native preparation, `desktop:test`, and packaged smoke test when packaging metadata/linker behavior is affected. | Desktop window launches; smoke tests exit 0; no Electron command/config change is required. |
| Formatting | Not applicable until phase three; then run check before any write-format action. | Validate root config uniqueness, ignore coverage, check-mode drift behavior, and exception registry. | Clean `format:check` exits 0 and writes nothing; drift exits nonzero, names files, and writes nothing. |
| Documentation and agents | Inspect during phase four and afterwards. | Check README and `AGENTS.md` links/instructions. | One authoritative `docs/coding-standards.md` location; agents are required to load it before write/review. |
| VS Code tasks | Inspect or run the tasks after phase five. | Parse task `cwd`, command, dependency, and `isBackground` values. | Three development tasks and four root verification tasks exist; all commands run from root; development tasks are background. |
| Rollback | Record rollback file snapshots before each phase. | Intentionally treat any nonzero verification as a stop condition. | At most 50 listed non-data files restore exactly; baseline passes before resuming. |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties bridge the requirements and machine-verifiable guarantees. The acceptance-criteria testability analysis shows that repository configuration, CLI integrations, Electron, SQLite I/O, and IDE task wiring are predominantly smoke, example, or integration checks; property testing is therefore intentionally not used for this feature.*

### Property 1: Protected SQLite data is invariant across tooling operations

For every protected SQLite Data file in the configured backend data location and for every Unified Root Script or documented Migration Phase verification command, the post-command relative file set, byte length, and SHA-256 digest shall equal the corresponding pre-command values, whether the command exits successfully or fails.

**Validates: Requirements 4.1, 4.2, 4.3, 8.5**

This is implemented as a table-driven integration check over the finite command list and protected file manifest, not as a randomized property-based test: it verifies external processes and file I/O, where random generation adds risk and no additional assurance.

All other criteria are static configuration, finite documentation, CLI integration, or UI/process verification contracts and use smoke, example, or integration testing as described below.

## Testing Strategy

- **Smoke tests:** package-manager declaration, workspace manifest, root script keys, formatter configuration uniqueness, coding-guidance authority, IDE task presence/background flags, five phases/order, and rollback manifest counts.
- **Example tests:** documentation contents; clean/drift formatter behavior using a tooling-only fixture; the failed-phase rollback procedure; and no-exception/explicit-exception registry content.
- **Integration tests:** pnpm frozen installation; root command fan-out and status propagation; existing frontend/backend development, build, and test commands; exact database delegate; Electron launch/smoke/packaged smoke; formatter scope; and pre/post SQLite manifest protection.
- **Property testing:** no randomized PBT is appropriate. Property 1 is a universal invariant executed as a finite, table-driven integration check because its subject is external process and file-system behavior.

The test plan must use non-watch forms for automated commands, must not run development servers as blocking test steps, and must never point database tests at real `backend/data/` without the documented snapshot gate. The only test configuration parameter permitted to vary database location is an explicitly isolated test location already supported by the existing application; it must never alter the production configured location.
