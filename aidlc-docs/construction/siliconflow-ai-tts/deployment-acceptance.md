# SiliconFlow TTS — Deployment & Acceptance Runbook (non-deployment)

> This runbook **inspects and produces evidence only**. No step creates or
> modifies a cloud resource, deploys anything, or runs `git commit` / `git push`.
> SiliconFlow stays **off** (`SILICONFLOW_TTS_ENABLED=false`) until every gate
> below passes with a rotated Secret. When it is off — or misconfigured — Edge
> TTS and the browser SpeechSynthesis fallback keep working unchanged.

## 0. Preconditions (operator, out of band)

1. Treat any API key ever pasted into a chat/log as **compromised**. Revoke it
   at the SiliconFlow **international (.com)** console before anything else.
2. Rotate to a new key. Inject it **only** through the backend process
   environment or a cloud secret store as `SILICONFLOW_API_KEY`. Never place it
   in a Git-tracked file, a `VITE_*` variable, a frontend build, a log, a metric
   label, cache metadata, or a cache identity.
3. Record the rotation as a non-secret attestation (see
   `rotation-attestation.example.json`) and reference it via
   `SILICONFLOW_ROTATION_ATTESTATION_REF`.

## 1. Configuration review (no deployment)

- Review `backend/config/tts-deployment.example.json` against the target
  environment: kill switch, host allowlist (`api.siliconflow.com` only, no
  `.cn`), routing version, timeout, request/audio limits, all five cost
  thresholds, cache + log destinations, secret resource reference, rotation
  attestation reference.
- Confirm `backend/.env.example` / `desktop/env.example` carry only placeholders.
- Run the loader dry-run and the delivery gate (section 5). Both must be clean.

## 2. Runtime acceptance matrix (fake providers / no live key first)

| Area | Expected |
| --- | --- |
| Absence | Secret/attestation/frozen-route missing → SiliconFlow unavailable, Edge serves, no error to client |
| Five languages | ja / yue / de / it / ko each route to their fixed model+voice only when enabled |
| Edge fallback | Any bounded SiliconFlow failure or cost denial → Edge in the same request |
| Browser fallback | 400/401/403 never fall back; network/5xx may fall back (frontend) |
| Cache | Hit precedes any quota/concurrency reservation; hit grants the user then returns |
| Range | full / `start-end` / `start-` / `-suffix`; multiple/malformed/unsatisfiable → 416 `bytes */size` |
| Timeline | valid word timeline, else Edge word-boundary timeline; invalid → typed fallback |
| Quota/concurrency | short-window + daily request/char + global concurrency enforced atomically; charged once on markStarted |
| Redaction | no secret / learner text / upstream body / path / stack in any response, log, metric label, or cache entry |
| Security headers / CORS | nosniff / frame / referrer / same-origin unchanged; no wildcard ACAO on `/api` |
| Kill-switch rollback | `SILICONFLOW_TTS_ENABLED=false` + restart → Edge-only immediately; no cache/quota deletion needed |

## 3. Cloud condition checks (inspect only)

- **Logging**: access + TTS event logs land in a centralized, tamper-evident
  sink with ≥ 90-day retention. Config-change audit enabled.
- **Storage**: cache store encrypted at rest; single-instance SQLite is the
  documented limit — a multi-instance deployment is **blocked** until a shared
  transactional store backs quota + grants.
- **Network**: TLS 1.2+ egress to `api.siliconflow.com:443` only; no inbound
  exposure of the backend beyond the app tier.
- **IAM**: the TTS runtime identity reads the Secret resource and nothing else;
  it is distinct from the deployment/approval identity (least privilege).

Each check is a condition to **verify and attest**, not to provision here.

## 4. Multi-instance blocking condition

The current quota + grant store is single-instance SQLite. Running more than one
backend instance against separate SQLite files would let cost limits and grants
diverge. Multi-instance rollout is blocked until a shared transactional store is
in place; document this as an explicit exception if ever waived.

## 5. Delivery gate (machine-readable, non-deployment)

```bash
# Fast static gate (no tests/build): secret scan, VITE_ scan, audit, SBOM,
# manifest digest, security headers, no-deployment audit.
npm run verify:tts-delivery -- --dry-run

# Full gate before sign-off: adds `npm test` and backend+frontend build.
npm run verify:tts-delivery
```

- The gate exits non-zero on any blocking failure and prints a JSON summary.
- A SiliconFlow credential, the configured canary
  (`TTS_SECRET_SCAN_CANARY`), or a `VITE_*` secret anywhere in tracked sources,
  build output, config, or recent history **blocks**; hits are reported redacted
  (never the full value).
- The gate itself performs no deploy / commit / push and asserts the delivery
  path contains none.

## 6. Evidence format

Acceptance evidence (under `acceptance-evidence/<run-id>.json`, created only
after all five languages pass online in task 9.25) records routing/evidence IDs,
pass/fail, timestamps, and aggregate metrics **only**. It must never contain a
secret, an Authorization header, learner text, a full upstream body, or audio
bytes. The rotation attestation (section 0) is referenced, never inlined.

## 7. Frozen routing version promotion (task 9.25, gated)

Only after all five languages pass the explicit online acceptance with the
rotated key may a new immutable `Frozen_Routing_Version` candidate be set. That
step is out of scope for this runbook and never runs here.
