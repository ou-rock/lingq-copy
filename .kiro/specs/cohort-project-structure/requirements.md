# Requirements Document

## Introduction

The Cohort-Compatible Project Structure will reorganize LingQ developer tooling around a pnpm 9 workspace and root-level conventions comparable to the reference project, while preserving the existing frontend, backend, SQLite, and Electron desktop workflows. This feature changes tooling, documentation, and IDE automation only; it does not alter application behavior or stored SQLite data.

## Glossary

- **Cohort-Compatible Project Structure**: The root-level package-management, automation, quality, documentation, and IDE-task conventions introduced for LingQ.
- **LingQ Workspace**: The repository containing the frontend package, backend package, Electron desktop files, and SQLite data.
- **Project Root**: The top-level directory of the LingQ Workspace.
- **Workspace Package**: The frontend or backend package managed from the Project Root.
- **pnpm 9**: Major version 9 of the pnpm package manager, selected through the root package-manager declaration.
- **Unified Root Script**: A Project Root package script that orchestrates one or more Workspace Package scripts.
- **SQLite Data**: The LingQ database files and associated SQLite journal files used by the backend.
- **Electron Desktop Workflow**: The LingQ commands that build, launch, smoke-test, package, or distribute the desktop application.
- **Code Formatter**: Prettier configuration and commands used to format repository source and configuration files.
- **Coding-Standard Documentation**: Repository documentation that instructs developers and coding agents where to find and apply project conventions.
- **IDE Task**: A task declared in the LingQ Workspace IDE task configuration.
- **Migration Phase**: One documented, independently verifiable step that changes the Cohort-Compatible Project Structure.

## Requirements

### Requirement 1: Package Manager and Workspace Definition

**User Story:** As a contributor, I want one declared package manager and workspace definition, so that dependency installation and package selection are repeatable.

#### Acceptance Criteria

1. THE Cohort-Compatible Project Structure SHALL declare pnpm major version 9 as the Project Root package manager.
2. THE Cohort-Compatible Project Structure SHALL define the directories named `frontend` and `backend` as Workspace Packages in the Project Root workspace manifest.
3. WHEN pnpm major version 9 generates the Project Root dependency lock file, THE Cohort-Compatible Project Structure SHALL record the resolved version of every direct and transitive dependency installed from the Project Root.

### Requirement 2: Unified Root Automation

**User Story:** As a contributor, I want root-level automation commands, so that common repository operations do not require memorizing package-specific commands.

#### Acceptance Criteria

1. THE Cohort-Compatible Project Structure SHALL make Unified Root Scripts named `build`, `typecheck`, `test`, and `db` invocable from the repository root.
2. WHEN a contributor runs the `build` Unified Root Script from the repository root, THE Cohort-Compatible Project Structure SHALL execute the existing build workflow exactly once for each Workspace Package and exit with code 0 if and only if every Workspace Package build workflow completes successfully.
3. WHEN a contributor runs the `typecheck` Unified Root Script from the repository root, THE Cohort-Compatible Project Structure SHALL execute type validation exactly once for each Workspace Package and exit with code 0 if and only if every Workspace Package type-validation workflow completes successfully.
4. WHEN a contributor runs the `test` Unified Root Script from the repository root, THE Cohort-Compatible Project Structure SHALL execute the existing test workflow exactly once for each Workspace Package and exit with code 0 if and only if every Workspace Package test workflow completes successfully.
5. WHEN a contributor runs the `db` Unified Root Script from the repository root, THE Cohort-Compatible Project Structure SHALL execute the existing database workflow exactly once and exit with code 0 if and only if the database workflow completes successfully.

### Requirement 3: Preserved Application Workflows

**User Story:** As a LingQ maintainer, I want existing runtime and desktop capabilities retained, so that tooling migration does not remove supported product workflows.

#### Acceptance Criteria

1. WHILE the Cohort-Compatible Project Structure is active, WHEN a maintainer invokes each documented frontend or backend development, production-build, or test command, THE Cohort-Compatible Project Structure SHALL make the command available and complete its corresponding development startup, production-build, or test-execution workflow without changes to the command or project configuration.
2. WHILE the Cohort-Compatible Project Structure is active, WHEN a maintainer invokes the documented Electron Desktop Workflow command, THE Cohort-Compatible Project Structure SHALL start the Electron desktop application and make the application window available to the maintainer without changes to the command or project configuration.

### Requirement 4: SQLite Data Preservation

**User Story:** As a LingQ maintainer, I want the tooling migration to preserve local learning data, so that the repository change does not endanger existing user information.

#### Acceptance Criteria

1. WHILE the Cohort-Compatible Project Structure is active, THE Cohort-Compatible Project Structure SHALL retain the configured backend location value for SQLite Data exactly as it was immediately before that structure was activated.
2. WHEN a contributor completes a Unified Root Script that builds, typechecks, tests, or formats the LingQ Workspace, THE Cohort-Compatible Project Structure SHALL leave the set of SQLite Data files and the byte content of each such file at the configured backend location identical to their state immediately before the script was run, whether the script succeeds or fails.
3. WHEN a Migration Phase modifies dependency installation metadata, THE Cohort-Compatible Project Structure SHALL exclude SQLite Data at the configured backend location from every dependency cleanup and regeneration operation, and those operations SHALL neither create, delete, rename, move, nor overwrite SQLite Data files.

### Requirement 5: Code Quality and Tooling Conventions

**User Story:** As a contributor, I want shared formatting and tooling conventions, so that repository changes are consistent across Workspace Packages.

#### Acceptance Criteria

1. THE Cohort-Compatible Project Structure SHALL provide exactly one Code Formatter configuration at the Project Root that identifies the file patterns eligible for formatting and the file patterns excluded from formatting.
2. WHEN a contributor runs the root formatting command outside check mode, THE Cohort-Compatible Project Structure SHALL apply the Code Formatter configuration to every file in the LingQ Workspace that matches an eligible file pattern and does not match a documented package-specific formatter-exception pattern.
3. IF the root formatting command in check mode detects one or more eligible files that do not match the Code Formatter configuration, THEN THE Cohort-Compatible Project Structure SHALL return a nonzero command result, identify each nonmatching file in the command output, and leave all files unchanged.
4. WHERE a Workspace Package requires a package-specific formatter exception, THE Cohort-Compatible Project Structure SHALL document the Workspace Package name, the affected file pattern, and whether the pattern is excluded from formatting, check mode, or both.
5. IF the root formatting command in check mode detects no eligible files that do not match the Code Formatter configuration, THEN THE Cohort-Compatible Project Structure SHALL return a zero command result and leave all files unchanged.

### Requirement 6: Developer and Coding-Agent Documentation

**User Story:** As a contributor or coding agent, I want discoverable project guidance, so that repository conventions are applied before changes are made.

#### Acceptance Criteria

1. WHEN a contributor or coding agent accesses the Project Root documentation, THE Cohort-Compatible Project Structure SHALL identify the configured package manager, every Workspace Package, and every Unified Root Script by its declared name and intended use.
2. WHEN a contributor or coding agent accesses the Project Root documentation, THE Cohort-Compatible Project Structure SHALL identify the Code Formatter and its formatting command, describe the SQLite Data handling procedure, and provide the ordered steps and commands for the Electron Desktop Workflow.
3. WHEN a contributor or coding agent accesses the Coding-Standard Documentation, THE Cohort-Compatible Project Structure SHALL designate exactly one documented location as the authoritative source of coding conventions.
4. WHEN a coding agent prepares to write or review LingQ Workspace code, THE Coding-Standard Documentation SHALL explicitly require the coding agent to load the coding conventions from the designated authoritative location before writing or reviewing the code.

### Requirement 7: IDE Task Alignment

**User Story:** As a contributor using an IDE, I want maintained workspace tasks, so that routine development and verification commands can be launched consistently.

#### Acceptance Criteria

1. THE Cohort-Compatible Project Structure SHALL provide three distinct IDE Tasks: one that starts the frontend development workflow, one that starts the backend development workflow, and one that starts both development workflows.
2. WHEN a contributor runs the combined development IDE Task, THE Cohort-Compatible Project Structure SHALL invoke one frontend development workflow and one backend development workflow using commands whose working directory is the Project Root.
3. THE Cohort-Compatible Project Structure SHALL provide four distinct IDE Tasks that each invoke the corresponding Unified Root Script workflow: build, typecheck, test, and formatting.
4. IF an IDE Task invokes a frontend development workflow, a backend development workflow, or both development workflows, THEN THE Cohort-Compatible Project Structure SHALL identify that IDE Task as a background task.

### Requirement 8: Phased Migration and Rollback

**User Story:** As a LingQ maintainer, I want a staged and reversible migration, so that tooling risks can be isolated and recovered without altering application behavior.

#### Acceptance Criteria

1. THE Cohort-Compatible Project Structure SHALL document exactly five ordered Migration Phases: package-manager conversion, root automation, code-quality conventions, documentation, and IDE Task alignment.
2. WHEN a Migration Phase is documented, THE Cohort-Compatible Project Structure SHALL specify from 1 through 5 command-based verification commands for that Migration Phase and identify the Migration Phase as completed only when every specified command exits with status 0.
3. WHEN a Migration Phase is documented, THE Cohort-Compatible Project Structure SHALL specify no more than 50 repository files to restore and require each listed file to be restored to its state immediately before that Migration Phase began.
4. IF a command-based verification for a Migration Phase exits with a nonzero status, THEN THE Cohort-Compatible Project Structure SHALL identify the Migration Phase as failed and direct the contributor to restore every documented repository file for that Migration Phase to its pre-phase state before beginning any subsequent Migration Phase.
5. WHILE a Migration Phase is executed, THE Cohort-Compatible Project Structure SHALL require command-based verification of frontend behavior, backend behavior, SQLite Data, and the Electron Desktop Workflow before and after the Migration Phase, with each verification exiting with status 0 and the SQLite Data contents remaining byte-for-byte identical.
