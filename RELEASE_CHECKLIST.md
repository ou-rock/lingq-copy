# LingQ v3.0 Release Candidate — Checklist & Deployment Guide

## 1. v3.0 Key Architecture Changes

- **Multi-User Data Isolation**:
  - All business tables (`lessons`, `words`, `word_definitions`, `word_contexts`, `review_records`, `phrases`, `settings`, `discovery_sources`, `discovery_tasks`, `discovery_inbox`) carry `user_id` scoping.
  - Server endpoints enforce `req.user.id` from HttpOnly session cookies. Client-submitted `user_id` parameters are ignored.
- **Authentication & Security**:
  - Administrator initialization via `/api/auth/register-first-admin`. No public registration.
  - Passwords hashed using PBKDF2 salted slow hash. Session tokens hashed with SHA-256 in memory/DB.
- **Web Content Discovery System**:
  - Subscription sources (Keyword Search, RSS feeds, Site entry points) with background task fetching (`runDiscoveryTask`).
  - SSRF safeguards reject intranet/private IP ranges (127.0.0.0/8, 10.0.0.0/8, 192.168.0.0/16, etc.).
  - Content deduplication via normalized SHA-256 URL hashing.
  - 1-Click Import converts discovery inbox items directly into tokenized LingQ lessons.
- **Mobile & Tablet Responsive Adaptations**:
  - Fully adapted for 6 target viewports: 360x800, 390x844, 430x932 (Phone), 768x1024, 1024x768 (iPad), 1440x900 (Desktop).
  - All touch targets >= 44x44px, safe-area inset paddings, `prefers-reduced-motion` compliance.

---

## 2. Pre-Deployment Verification Checklist

1. **Test Suite Verification**:
   - Run `npm.cmd test`
   - Expect >= 650 passing tests (backend + frontend), 0 skipped, 0 failed.
2. **Build Verification**:
   - Backend TS build: `npm.cmd --prefix backend run build` (tsc zero errors)
   - Frontend Vite build: `npm.cmd --prefix frontend run build` (zero errors)
3. **Automated Release Diagnostics Script**:
   - Run `node tools/verify-v3-release.mjs` to check runtime environment, schema completeness, and documentation.

---

## 3. Deployment & First Admin Initialization Guide

1. **First Startup**:
   - Launch application via `npm run dev` or production server runner.
2. **Register First Admin**:
   - Open browser or execute POST to `/api/auth/register-first-admin` with `{ "username": "admin", "password": "YourSecurePassword" }`.
   - On creation of the first admin, all legacy single-user data (`user_id IS NULL`) is automatically claimed by the admin account in a single atomic transaction.
   - Pre-v3 database backup is saved under `backend/data/backups/lingq-pre-v3-*.db`.
3. **Add Member Accounts**:
   - Admin logs in, navigates to Administrator Panel (`/api/auth/users`), and creates team or family member accounts.

---

## 4. Rollback & Troubleshooting

- **Database Backup Restoration**:
  - In case of deployment rollback, restore pre-migration database file from `backend/data/backups/lingq-pre-v3-*.db` to `backend/data/lingq.db`.
- **Session Reset**:
  - Active sessions can be cleared by removing session records from server memory.
