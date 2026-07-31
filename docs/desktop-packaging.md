# LingQ desktop packaging

The desktop application keeps the current source layout intact:

- `frontend/` remains the React/Vite renderer and has no Electron or Node API access.
- `backend/` remains the Express/SQLite API and owns all business logic.
- `desktop/main.cjs` is the Electron main process. It creates the window and starts `backend/dist/desktop.js` as an Electron utility process.

The utility process binds only to an ephemeral `127.0.0.1` port. It serves the built React files and `/api` from the same origin, so the existing session cookie and same-origin checks continue to apply. No terminal window is opened.

## Windows build

Install dependencies once, then create both Windows artifacts:

```powershell
npm.cmd install
npm.cmd run desktop:dist:win
```

Artifacts are written to `release/`:

- `LingQ-Setup-<version>-x64.exe` is the normal installer with Start-menu and desktop shortcuts.
- `LingQ-<version>-portable-x64.exe` is a portable, single-file executable for direct use.

To test the actual unpacked Windows executable without creating installers:

```powershell
npm.cmd run desktop:test:packaged
```

`desktop:dev` is available for desktop development. It prepares the
Electron-native SQLite module in an isolated operating-system temporary
directory, leaving the repository's normal Node ABI untouched. The same staged
binary is copied into packaged artifacts.

## Electron test API

Electron is verified with its own process-level test driver rather than browser
automation:

```powershell
npm.cmd run desktop:test
```

The command builds both workspaces, prepares the Electron-native SQLite addon,
then starts the real Electron executable with a test-only IPC-over-stdio
channel. The driver checks backend health, the real BrowserWindow and renderer,
the preload API contract, the 500 px responsive window boundary, denied
permissions, sandbox/context isolation, and the OAuth URL allowlist.

The driver is enabled only when `LINGQ_DESKTOP_TEST_DRIVER=1` is set by
`desktop/test-driver.cjs`. It exposes a fixed command set to the parent test
process; it is not a renderer API and cannot execute arbitrary code supplied by
the page.

## Regression gates

BrowserAct is deliberately not part of the regression path. Use deterministic
HTTP, component, and Electron-process tests instead:

```powershell
# API/service and React component regression, then the source Electron app
npm.cmd run test:regression

# Everything above, plus a real win-unpacked LingQ.exe startup check
npm.cmd run test:release
```

The backend tests use isolated temporary SQLite databases and call the Express
API through Supertest. They cover authentication and OAuth, imports, lessons,
vocabulary, phrases, reviews, statistics, immersion settings, discovery,
reading aids, TTS, tokenizers, and external-provider failure handling. The
frontend suite covers browser-visible component state and responsive layouts.
Live third-party credentials are intentionally not used by automated tests;
their adapters are mocked so tests are repeatable and do not spend API quota.

## User data and settings

The installed app keeps writable data outside the installation directory:

- Windows: `%APPDATA%\LingQ\data\lingq.db` and TTS cache
- macOS: `~/Library/Application Support/LingQ/data/lingq.db`

This means an upgrade does not overwrite user data. On first launch LingQ creates `%APPDATA%\LingQ\.env` from `desktop/env.example`; place API keys there if AI features are needed. The desktop menu includes **LingQ → 打开数据目录**.

Google desktop login uses a system browser, a loopback redirect and PKCE. Put a
Google **Desktop app** client ID in `.env`; the renderer never receives provider
tokens or the client secret. WeChat website QR login additionally requires an
approved public HTTPS callback domain. A purely local Electron process cannot
serve as that public WeChat callback, so configure `WECHAT_REDIRECT_URI` only
for a reachable LingQ deployment or relay.

To move an existing development database, close both applications first and copy `backend/data/lingq.db` together with any matching `lingq.db-wal` and `lingq.db-shm` files into the desktop `data` directory. A clean shutdown of the source backend before copying avoids a pending WAL file.

## macOS and mobile path

Build the macOS artifacts on a Mac:

```bash
npm run desktop:dist:mac
```

Production macOS distribution still requires an Apple Developer signing certificate and notarization. Windows distribution similarly benefits from a code-signing certificate; neither signing credential is configured in this repository.

Electron supports desktop platforms, not Android or iOS. Keeping UI code in `frontend/` and APIs in `backend/` preserves the useful source split for a later mobile client. The practical mobile route is to add Capacitor around the React frontend, then either use a hosted Express API or replace the local SQLite/Node layer with a mobile-native persistence adapter. Do not import Electron APIs into React components; that is what keeps the future Capacitor/React Native migration viable.
