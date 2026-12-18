# AGENTS.md — Outreach Desk

Standing instructions for any AI coding agent (Codex, etc.) working in this repository.
Read this before changing code. When a rule here conflicts with a request, follow the
rule and flag the conflict.

## 1. What this is
A **standalone, local Node 24 app** for researching companies and managing outbound
outreach worklists. Single-user, loopback-only by default (see §4.1 for the opt-in
exception). Vanilla-JS browser frontend, no framework, no build step.

**Dependencies:** Node built-ins plus exactly **one approved exception** — `pg`, used only
when `DATABASE_URL` selects the Neon/Postgres backend. The default SQLite path uses the
built-in `node:sqlite` and loads nothing external at runtime. Full rule in §5.

- Server + logic: `*.mjs` at the repo root.
- Browser code: `public/*.js` (ES modules loaded directly by the page).
- Data: `data/outreach.sqlite` by default (set `OUTREACH_DATA_DIR` to relocate; `PORT` to
  rebind). With `DATABASE_URL` set the same state document lives in the Neon `workspace_state`
  table instead — one document either way, see `db.mjs`.

## 2. Commands
- `npm start` — run the server on http://localhost:8282/ (Node 24+).
- `npm run check` — syntax-parse every module (`node --check`). Necessary, not sufficient.
- `npm test` — behaviour tests (`node --test`, auto-discovers `test/`).
- `npm run verify` — `check` + `test`. **Run this after every change and before declaring done.**

## 3. Architecture map (who owns what)
- `server.mjs` — HTTP layer only: routing, auth gate, request size limits, CSP/CSRF,
  optimistic-concurrency commits, the Jev one-record guard. No business rules here.
- `model.mjs` — the **reducer**. `perform(state, type, input)` is the *single* mutation
  path for `/api/action`. Also owns `createState`, `generate` (worklist builder),
  `runDaily`, `reconcileAssignments`, validation helpers, and PII `erase`.
- `public/eligibility.js` — shared handle/eligibility rules (`handleKey`, `isSuppressed`,
  `contactAllowed`). Imported by BOTH the browser and `model.mjs`. Keep it browser-safe:
  no Node-only APIs, no DOM-only APIs.
- `jev.mjs` — TypeSafe/Jev scoring client. `jevInput` (evidence + basis hash),
  `scoreWithJev` (call + validate + tier).
- `firecrawl.mjs`, `research-providers.mjs` — third-party research clients.
- **ICP Research Agent** (`icp*.mjs`, see §9): `icp.mjs` (pure engine core: config
  validation, hashing, dedup, `confidence`), `icpPump.mjs` (QStash signature verify +
  budgeted slice + worker tick), `icpTools.mjs` (tool registry + cost governor),
  `icpInvoke.mjs` (real provider invokers), `icpScore.mjs` (ensemble voters),
  `icpEvaluate.mjs` (per-candidate evaluate), `icpDiscover.mjs` (candidate seeding),
  `icpEnqueue.mjs` (registration decision + promote payload). State lives in the
  `icp_*` tables + `cost_ledger` (`db.mjs`); admin UI in `public/workspace.js`.
- `auth.mjs` — password hashing + in-memory sessions.
- `score-nordic.mjs`, `reset-password.mjs` — operator CLIs.
- `Jev_Scoring_Logic.md` — the authoritative tier/criteria spec. `jev.mjs` must match it.

## 4. Hard invariants — do not weaken these (tests enforce some)
1. **Loopback only, unless explicitly opted in.** Default: requests whose `Host` is not
   `127.0.0.1:<port>` or `localhost:<port>` must be rejected, and the server binds
   `127.0.0.1`. The single exception is the opt-in `OUTREACH_MODE=server`
   (`docs/SERVER-MODE.md`), which binds `0.0.0.0` and validates `Host` against
   `OUTREACH_ALLOWED_HOSTS`, failing closed when that list is empty. Server mode is **not**
   yet safe for public exposure — see `docs/SECURITY.md` §1.1. Never weaken the default path.
2. **CSRF + content-type.** Every mutating endpoint goes through `requirePost`: JSON
   `content-type` and an `Origin` that equals `<scheme>://<host>`, where the scheme is
   `http` locally and is taken from `X-Forwarded-Proto` (default `https`) in server mode.
3. **Response headers.** Keep the CSP (`default-src 'self'`, `script-src 'self'`,
   `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'self'`),
   `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`.
4. **Auth.** scrypt-hashed password (constant-time compare), min 10 chars. Session cookie
   stays `HttpOnly; SameSite=Strict; Path=/`. Do not move to token-in-URL or localStorage auth.
5. **Data minimisation / PII.** Before any evidence leaves the app to TypeSafe, emails are
   redacted (`jev.mjs` `clean`). `erase` requires the literal `ERASE` token and must wipe
   contacts, channels, notes, drafts, description, source, fitReview and jevFit.
6. **Jev one-record rule.** Exactly one lead per scoring request; reject arrays/batches;
   reject a second request while one is in flight; commit before scoring the next. Never
   convert an API failure into a low score. Tier math must match `Jev_Scoring_Logic.md`.
7. **Optimistic concurrency.** State is one JSON document with a `revision`. Writes must
   compare-and-swap on `revision` and return 409 on conflict. Do not drop the guard.
8. **Provider clients.** Keep `redirect:'error'`, an `AbortSignal.timeout`, the busy/lock
   guards, and the credit floors (Firecrawl 105-credit reserve; LimaData >=4 credits for
   `find/email_work`).
    Outcomes must be reviewed before saving; deliverability stays labelled unverified.
9. **TLS verification and store choice are never left to the ambient environment.** Startup
     calls `enforceTlsVerification()` (`db.mjs`) before any provider or database connection, so an
     inherited `NODE_TLS_REJECT_UNAUTHORIZED=0` cannot silently disable certificate verification on
     requests carrying lead PII. Do not add a flag to re-disable it. The startup line names the
     active store, and `OUTREACH_REQUIRE_NEON=1` makes a missing `DATABASE_URL` fatal instead of
     falling back to a SQLite document that may be stale.
 10. **ICP agent invariants.** It is **dormant by default** (`icpConfig.enabled=false`) and only
     runs event-driven off `project-add`/`targeting` — never cron. The **50 credits/day ceiling is
     enforced through `cost_ledger`**, not an in-memory counter, so it must hold across ticks and
     runs; every committed provider call writes a ledger row. A qualifying candidate is **never
     auto-verified** — it lands in `PENDING_REVIEW` for a human to promote/dismiss. The worker
     callback trusts only a valid **QStash HMAC signature**. Provider/registry **secrets and
     endpoints come from env, never the DB or the admin panel**, and an unconfigured source must
     **abstain and refund** (no spend, no fabricated evidence). Do not weaken any of these.

## 5. Coding conventions
- Match the existing compact style: no spaces inside `{}`/`()` for short helpers, arrow
  function helpers, `const` by default. Prefer editing the right module over adding new ones.
- Validation lives in `model.mjs` helpers (`tidy`, `cleanDomain`, `normalizeEmail`,
  `cleanHandle`, `count`, `list`, `byId`, `invalid`). Reuse them; do not re-implement parsing.
- Errors are `Object.assign(new Error(message),{status})`. Set a meaningful `status`;
  a statusless error becomes a generic 500 and logs the stack.
- **Do not add npm dependencies** or a build step. This is deliberate, and it is a rule with
  one recorded exception rather than an absolute: `pg@^8.23.1` is approved for the
  Neon/Postgres backend and is imported lazily in `db.mjs` so the SQLite path stays
  package-free. That is the complete list. If you think another dependency is unavoidable,
  stop and raise it instead of silently installing — and if it is approved, update §1,
  `CHECKLIST.md`, `docs/SECURITY.md` and `docs/CI-SECRETS.md` in the same change so the
  exception is never stated one way in one file and another way elsewhere.
- New server logic goes in `model.mjs` (pure, testable), not in `server.mjs` (thin HTTP).

## 6. Making a change (workflow)
1. Locate the owning module from §3; keep the change there.
2. If you touch a behaviour in §4, update or add a test in `test/` that locks it.
3. Run `npm run verify`. It must pass before you report completion.
4. Commit on a focused branch once `npm run verify` is green; this repository is the git root.
   Do not push or open a pull request unless the operator asks for it.

## 7. Testing notes
- Tests use Node's built-in runner (`node --test`, `node:assert/strict`). No test framework.
- `createState()` is deterministic enough to seed fixtures; deep-clone it per test to avoid
  cross-test mutation. Stub `globalThis.fetch` for provider/Jev paths (see `test/jev.test.mjs`).
- On Windows, run `node --test` with **no path argument** (a trailing-slash folder arg fails).

## 8. Known limits (context, not TODOs)
Gmail syncing, shared login, email digests, and "Coming soon" integrations need separate
provider/deployment work and are intentionally unimplemented. Do not fake them.

## 9. ICP Research Agent
An autonomous, in-app sourcing engine (not a separate service). Flow: a `project-add`/`targeting`
edit (with the agent enabled) enqueues a run → a QStash **self-rescheduling pump** drains one
budgeted slice of candidates per tick → each candidate is **discovered** (one budget-guarded search
seeds domain+name candidates, deduped account-wide) and **evaluated** (routed registries + Exa
through the tool registry/cost governor → graded evidence → a `Jev + Liquid + rule` ensemble →
`PENDING_REVIEW` / `Needs-more-evidence` / `Rejected`). Admins review in the account-menu
**ICP Research Agent → Queue** tab: **Promote** a pending finding into a real lead, or **Dismiss**.

- **Modules** (all pure + `node --test`-covered; wiring lives in `server.mjs`): see §3.
- **Routes:** `POST /api/icp/worker` (public, QStash-signed, before the session gate);
  `GET /api/icp/queue`, `POST /api/icp/promote`, `POST /api/icp/dismiss` (session + `requirePost`).
  Enqueue fires inside `/api/action` after a successful CAS save, and never fails the user's action.
- **Env keys** (Render dashboard only): `EXA_API_KEY`, `PERPLEXITY_API_KEY`, `LIQUID_API_KEY`
  (+ `LIQUID_MODEL`, default `d1.2-ultra`), `ABR/ASIC/SAILIS_API_KEY` + `_ENDPOINT` (AU registries),
  `OPENCORPORATES_API_KEY` (+ optional `OPENCORPORATES_ENDPOINT`, default `https://api.opencorporates.com/v0.4`)
  for US/CA/EU, `COMPANIES_HOUSE_API_KEY` (UK), `SIRENE_API_KEY` (France), `GBIZINFO_API_KEY` (Japan),
  `FYLINGS_API_KEY` (pan-African, ~21 markets), `CIPC_API_KEY` (South Africa, OAuth bearer), `CAC_API_KEY`
  (Nigeria), `BRS_API_KEY` (Kenya), `RGD_API_KEY` (Ghana) and `BRELA_API_KEY` (Tanzania) — all route
  national-first with aggregators (Fylings/OC) as fallback, `TYPESAFE_API_KEY` (Jev), `QSTASH_TOKEN` + `QSTASH_CURRENT_SIGNING_KEY`/`QSTASH_NEXT_SIGNING_KEY`.
  Registries/OC are opt-in: unset key/endpoint/cap ⇒ the source abstains and refunds.
  SIRENE/CIPC/CAC/BRS/RGD/BRELA accept EITHER a pre-minted `<NAME>_API_KEY` bearer OR OAuth app-credentials
  `<NAME>_APP_KEY`+`<NAME>_APP_SECRET` (token auto-exchanged + cached). SIRENE's token URL is
  defaulted; CIPC/CAC/BRS/RGD/BRELA need `<NAME>_TOKEN_URL` (their endpoints vary by portal/integrator).
- **Tables:** `icp_runs`, `icp_candidates` (unique `dedup_key`), `icp_evidence`, `icp_votes`,
  `icp_findings`, `cost_ledger`, `source_scores`, `icp_tasks` (`db.mjs`). Schema is appended to the
  base with an explicit `;` separator at both exec points — do not drop it (it breaks boot).
- **Known limits:** global dedup judges each company once ever; two concurrent runs can briefly
  overshoot the daily cap (no atomic reserve yet); a live QStash smoke test is still pending.
  If multi-user auth is ever added, gate the four ICP routes server-side by role/ownership.

## 10. Deployment & operations (Render + Neon)

### Hosting
- **Platform:** Render.com, service name `vitalise` (id `srv-dbqpprm7bikc73aqa4mg`).
- **Domain:** app.vitalise.io.
- **Deploy branch:** `main`. Pushing to `main` triggers automatic deploy.
- **Build command:** none needed (no build step). Start command: `node server.mjs`.
- **Runtime:** Node 24+.
- **Port:** Render supplies `PORT`; the app reads it (`process.env.PORT ?? 8282`).
- **Mode:** `OUTREACH_MODE=server` with `OUTREACH_ALLOWED_HOSTS=app.vitalise.io` must be set
  in Render env, otherwise the loopback guard rejects all requests.

### Required environment variables (Render → Environment)

| Variable | Purpose | Notes |
|----------|---------|-------|
| `DATABASE_URL` | Neon Postgres connection string | The app stores workspace state, mail settings, ICP data, email tracking here. Without it the app falls back to local SQLite (ephemeral on Render). |
| `OUTREACH_SECRET` | AES-256-GCM key for encrypting the mailbox password | Must be identical across deploys. If changed or missing, any previously saved SMTP password becomes unreadable and must be re-entered. |
| `OUTREACH_MODE` | Set to `server` to bind 0.0.0.0 and enable public access | Without it the app binds 127.0.0.1 and rejects non-loopback Host headers. |
| `OUTREACH_ALLOWED_HOSTS` | Comma-separated list of valid Host values | Required when `OUTREACH_MODE=server`. |
| `OUTREACH_ADMIN_PASSWORD` | Seeds the admin login on first boot if no password exists | Optional. If unset, use `node reset-password.mjs` to set one manually. |
| `OUTREACH_REQUIRE_NEON` | Set to `1` to make a missing `DATABASE_URL` fatal at startup | Prevents silent fallback to stale local SQLite. |
| `MAIL_RELAY_URL` | Outbound SMTP relay endpoint (DreamHost PHP relay) | Required for the send feature. |
| `MAIL_RELAY_SECRET` | Shared key for the relay | Required for the send feature. |
| `PORT` | HTTP port | Supplied automatically by Render. |

Provider API keys (optional per feature): `TYPESAFE_API_KEY`, `FIRECRAWL_API_KEY`, `EXA_API_KEY`, `PERPLEXITY_API_KEY`, `LIMADATA_API_KEY`, `FULLENRICH_API_KEY`, `REOON_API_KEY`, `LIQUID_API_KEY`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, and various registry keys (see §9).

### User login / authentication
- **Username:** hardcoded `admin`.
- **Password:** scrypt-hashed, stored in `auth.json` inside the data directory.
- **Sessions:** in-memory `Map`, persisted to `sessions.json` in the data directory.
  Sessions last ~1 year. A restart reloads from the file.
- **Cookie:** `outreach_session=<token>; HttpOnly; SameSite=Strict; Path=/`.
  Adds `Secure` when behind HTTPS (detected via `X-Forwarded-Proto`).
- **Persistence caveat:** `auth.json` and `sessions.json` are file-based. On Render without a
  persistent disk, they are wiped on redeploy. `OUTREACH_ADMIN_PASSWORD` re-seeds the password
  automatically on boot. Sessions are lost (users must log in again).
- **Reset:** `node reset-password.mjs` (local) or set `OUTREACH_ADMIN_PASSWORD` env var (Render).

### SMTP / mailbox settings persistence
- **Storage:** `mail_settings` table in the database (Neon or SQLite). One row (`id=1`).
- **Encryption:** the mailbox password is AES-256-GCM encrypted at rest using a key derived
  from `OUTREACH_SECRET` via scrypt. The ciphertext (`sealed` JSON string) and `salt` are stored
  in the table; the plaintext password never leaves the server.
- **Flow:** user enters SMTP details in Settings → `POST /api/mail/save` → `saveMailSettings(store, input)`
  encrypts and upserts into `mail_settings`. On use → `loadMailSettings(store)` reads and decrypts.
- **Persistence guarantee:** because it lives in Neon, settings survive redeploys, restarts and
  disk wipes. No persistent Render disk is needed for this feature.
- **If `OUTREACH_SECRET` is missing or changed:** `loadMailSettings` catches the decryption failure
  and returns an empty password — the UI shows "not configured" and the user must re-enter it.
- **If `DATABASE_URL` is missing:** the app falls back to local SQLite on the ephemeral filesystem;
  settings are lost on next redeploy. Ensure `OUTREACH_REQUIRE_NEON=1` to fail loudly.

### Database schema
- All tables are created automatically at startup via `PG_SCHEMA` (Postgres) or `SQLITE_SCHEMA`
  (SQLite) in `db.mjs`. No manual migration needed for new tables added to these constants.
- ICP tables are appended as a separate schema string (`ICP_PG_SCHEMA` / `ICP_SQLITE_SCHEMA`)
  joined with `;` — do not drop the separator (it breaks boot).
- Current tables: `workspace_state`, `verification_audit`, `email_sends`, `email_events`,
  `scheduled_sends`, `mail_settings`, `icp_runs`, `icp_tasks`, `icp_candidates`, `icp_evidence`,
  `icp_votes`, `icp_findings`, `cost_ledger`, `source_scores`, `email_verifications`,
  `contact_attempts`.
