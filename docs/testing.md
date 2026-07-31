# LingQ regression testing

The automated regression path does not use BrowserAct. It is split into
deterministic layers so a failed run identifies the broken boundary.

| Gate | Command | What it verifies |
| --- | --- | --- |
| Backend/API | `npm.cmd run test:backend` | Express routes, authorization and data isolation, SQLite services, imports, tokenization, learning workflows, and controlled external-provider failures. |
| Frontend | `npm.cmd run test:frontend` | React component behavior, authentication screens, reader rendering and aids, TTS alignment, mobile layout, and viewport behavior. |
| Desktop source | `npm.cmd run desktop:test` | A real Electron main process, its utility-process backend, the renderer, preload API, secure window settings, and OAuth URL allowlist. |
| Release candidate | `npm.cmd run test:release` | All prior gates plus startup of the packaged `release/win-unpacked/LingQ.exe`. |

## API regression rule

Every new or changed API must have a deterministic test for its success path,
input validation, and authorization boundary where it touches user data.
External providers (LLM, dictionary sites, Google, and WeChat) must be mocked
at their network boundary; a release test must never depend on live credentials
or spend user quota. The OAuth suite additionally verifies PKCE, provider
identity separation, polling, callback handling, and session creation.

When an API handles user-owned resources, add a second-user assertion proving
that another account cannot read or mutate it. This is required even when a
route already has a happy-path test.

## Routine

Run `npm.cmd run test:regression` before merging a functional change. Run
`npm.cmd run test:release` before producing a Windows installer or portable
executable. Do not ship a build merely because it compiles: the packaged-exe
gate must pass as well.
