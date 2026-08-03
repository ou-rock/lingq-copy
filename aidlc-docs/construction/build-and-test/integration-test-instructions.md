# Integration Test Instructions

## Automated Integration Coverage
The backend Vitest suite includes route-level and service integration coverage for authentication, authorization isolation, discovery, imports, reading aids, review, rewrite, statistics, TTS, and tokenizer flows.

```cmd
npm.cmd run test:backend
```

## Desktop Integration Coverage
The Electron smoke tests start a real Electron process and verify the embedded backend and renderer together.

```cmd
npm.cmd run desktop:test
npm.cmd run desktop:test:packaged
```

## Current Result
- Source Electron smoke test: passed.
- Packaged Electron smoke test: passed.
- Browser-based web journey: blocked because ports 3001 and 5173 were not listening and BrowserAct CLI was unavailable.

## Cleanup
The desktop smoke scripts use temporary user-data directories and clean up their child processes. Existing project data was not used for write-oriented browser testing.
