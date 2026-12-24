# Next Focus — Muse × GPT Collaboration Protocol

Homan（何梓睿）is the owner and final decision-maker. Two AI agents work
on this repo in parallel without touching each other's areas:

- **GPT** — modelling engineering (handed over 2026-12-24, see
  `docs/HANDOVER-MODELLING.md`)
- **Muse （管理員）** — login/backend, UI, product logic, deploy

## Ownership zones

### GPT zone (modelling) — Muse does not edit

- `scene.js` (3D scene, train/station/tunnel/footbridge modelling,
  cameras, doors, in-carriage screens geometry)
- `data/train-*.json`, `data/station-atlas.json` and their textures
- `data/align-*.json`, `data/osm-*.json` (alignment + OSM scenery data)
- `tools/build-train-models.py`, `tools/build-station-atlas.py`,
  `tools/build-alignment.mjs`, `tools/build-osm.mjs`,
  `tools/fix-train-alignment.py`, `tools/station-coords.json`
- Modelling tests: `tests/door-*.mjs`, `tests/door-geometry.test.py`,
  `tests/*-shot.mjs` (visual regression), `tests/perf.mjs`

### Muse zone (product/backend) — GPT does not edit

- `auth-worker.js`, `tools/deploy-auth.py` (account API: Worker + D1)
- `account.js`, `account.css` (login/register/guest/sync UI, Lucian
  402–408 elements)
- `app.js`, `logic.js`, `audio.js` (product flow, tickets, sessions,
  announcements, real-time data)
- `index.html`, `styles.css`, `sw.js`, `manifest.webmanifest` (UI shell)
- `deploy.py`, `OPEN_SOURCE.md`, `README.md`, `docs/` (deploy + docs)
- `tests/logic.test.js`, `tests/headless.mjs`

### Shared / locked files — neither side edits without Homan's OK

- `LICENSE`, `THIRD_PARTY_NOTICES.md` (licence/attribution)
- `data/fragments.json`, `audio/fragments/*` (announcement clips;
  rights caveat in `THIRD_PARTY_NOTICES.md`)
- `vendor/*` (three.js)
- `.gitignore`, this file, `docs/HANDOVER-MODELLING.md`
- Version numbers: `BUILD` in `app.js`, `CACHE` in `sw.js`, `?v=` asset
  queries in `index.html` — bumped only by whoever deploys, in the
  deploy commit, never in a feature branch.

## Branches and pull requests

- `main` is always the deployed version. Nobody pushes feature work
  directly to `main` except the deployer syncing a release.
- Branch naming: `gpt/<topic>` for modelling, `muse/<topic>` for
  product/backend (e.g. `gpt/tunnel-detail`, `muse/login-sync`).
- One topic per branch/PR. PR description states: what changed, which
  zone, how it was verified (tests/screenshots), what is unverified.
- The other agent reviews PRs that touch interface contracts (below)
  or shared files; zone-internal PRs can be merged by Homan or the
  owning agent after checks pass.
- Deploy = merge to `main`, bump version, deploy Pages (+ Worker if
  backend changed), verify live, commit message carries the version
  (e.g. `v46: login system + cross-device sync`).

## Interface contracts (change only by agreement)

1. **Scene API**: `scene.js` exports `createScene(...)`; `app.js` calls
   it. Signature or behaviour changes need a PR both sides review.
2. **State events**: `app.js` dispatches `nf-state-changed` on
   `window` after ticket/session/settings writes; `account.js` listens
   and syncs. Do not rename.
3. **Sync snapshot keys** (`account.js` `SYNC_KEYS`): tickets,
   sessions, sound, route, mode, duration, seat, quality, weather —
   stored server-side as one JSON document per user (`/api/sync`,
   versioned, 409 on conflict). Adding a key is Muse-zone; changing
   the shape of an existing value needs migration care.
4. **Account API**: `/api/auth/*` + `/api/sync` on
   `nextfocus.homanho.top` (Worker `next-focus-auth`, D1 `next-focus`).
   Access token in memory only; refresh token is a rotating HttpOnly
   cookie. Frontend must never store passwords or tokens in
   localStorage.
5. **Hard product rules** (both zones): no emoji in any code; doors
   fully closed before departure and locked while moving; MTR PIDS
   route-strip layout vs HSR next-station card stay separate; no
   orange track outline; top-left arrival screen layout unchanged;
   update prompt never interrupts a focus session; reload resumes the
   session; announcements Cantonese → Putonghua → English with
   language-matched voices; never present placeholder/simulated
   content as real; third-party assets only with clear licence +
   attribution (MTR mod MIT, OSM ODbL).

## Conflict rules

- If a change needs a file in the other zone, stop and ask Homan, or
  open a PR and let the owning agent review — do not edit directly.
- Merge conflicts in shared files: the deployer resolves, keeping
  both sides' intent, and notes it in the commit message.
- Whoever deploys verifies the live site (version, login, sync,
  focus flow) before reporting done, and states plainly what remains
  unverified on a real device.
- Secrets never enter the repo: `.secrets.json` (AUTH_SECRET) is
  gitignored; scan before every push.

## Current state (2026-12-24)

- Live: v46 — login system (register/login/guest, PBKDF2 hash,
  rotating HttpOnly refresh, rate limit, auth-guarded sync of
  tickets/unlocks/sessions/settings). Social login, passkey and
  email password-reset are not configured and say so in the UI.
- GPT modelling handover: `docs/HANDOVER-MODELLING.md`.
