# Next Focus — Muse × GPT Collaboration Protocol

Homan（何梓睿）is the owner and final decision-maker. Two AI agents work
on this repo in parallel without touching each other's areas. Zones
defined by Homan, 2026-12-24.

- **GPT** — 3D modelling / scene optimisation
- **Muse （管理員）** — UI, login/backend, product logic, deploy

## Ownership zones

### GPT zone — Muse does not modify

- `scene.js` — 3D modelling, scene optimisation, train/station/tunnel/
  footbridge geometry, cameras, doors, in-carriage screen geometry
- `tools/` — modelling/data pipeline tools (train model conversion,
  station atlas, alignment, OSM scenery building)
- `tests/` — 3D geometry regression tests (door geometry, visual
  screenshot regression, performance)
- Modelling data produced by those tools: `data/train-*.json`,
  `data/station-atlas.json`, `data/align-*.json`, `data/osm-*.json`
  and their textures

GPT will not modify the Muse zone.

### Muse zone — GPT does not modify

- `account.js`, `account.css` — login/register/guest/sync UI
  (Lucian 402–408 elements)
- `worker/` — auth backend (`worker/auth-worker.js`,
  `worker/deploy.py`): Cloudflare Worker + D1 account API
- `logic.js` — product logic: routes, tickets, unlock prices,
  duration, session/segment maths
- `audio.js` — announcements and sound
- `data/fragments.json`, `docs/announcement-fragments.md`,
  `docs/announcement-templates.md` — announcement fragments/templates
- `README.md`, `OPEN_SOURCE.md`, `docs/` non-modelling documents
  (this file included; `docs/HANDOVER-MODELLING.md` is the GPT
  handover brief)
- Deploy and GitHub sync (Pages deploy, Worker deploy, repo pushes)
- `tests/logic.test.js` (product logic tests; exception inside
  `tests/`, everything else there is GPT zone)

Note: the auth backend moved from repo-root `auth-worker.js` /
`tools/deploy-auth.py` to `worker/` on 2026-12-24. The old paths on
GitHub are superseded leftovers (snapshot pushes cannot delete);
`worker/` is canonical. Homan/GPT may delete the old copies.

### Shared integration files — small patches, announced

- `app.js`, `index.html`, `styles.css`, `sw.js`

Both sides may need these (GPT: scene wiring, new UI hooks; Muse:
product flow, account UI). Rules:

- Small, surgical patches only; no rewrites of the other side's parts.
- Announce every shared-file change in the PR/commit message and to
  Homan, so the other agent can rebase instead of colliding.
- Version bump (`BUILD` in `app.js`, `CACHE` in `sw.js`, `?v=` asset
  queries in `index.html`) is done **only by the integrator (Muse)**
  at deploy time, never inside a feature branch.

### Locked files — neither side edits without Homan's OK

- `LICENSE`, `THIRD_PARTY_NOTICES.md` (licence/attribution)
- `audio/fragments/*` (announcement clips; rights caveat in
  `THIRD_PARTY_NOTICES.md`)
- `vendor/*` (three.js), `.gitignore`

## Branches and pull requests

- `main` is always the deployed version. Nobody pushes feature work
  directly to `main` except the integrator syncing a release.
- Branch naming: `gpt/<topic>` for modelling, `muse/<topic>` for
  UI/backend/product (e.g. `gpt/tunnel-detail`, `muse/login-sync`).
- One topic per branch/PR. PR description states: what changed, which
  zone, shared files touched, how it was verified (tests/screenshots),
  what is unverified.
- PRs touching shared files or interface contracts get reviewed by the
  other agent; zone-internal PRs can merge after checks pass.
- Deploy (Muse, integrator): merge to `main`, bump version, deploy
  Pages (+ Worker if `worker/` changed), verify live, push GitHub,
  commit message carries the version
  (e.g. `v46: login system + cross-device sync`).

## Interface contracts (change only by agreement)

1. **Scene API**: `scene.js` exports `createScene(...)`; `app.js`
   calls it. Signature or behaviour changes need a PR both sides
   review.
2. **State events**: `app.js` dispatches `nf-state-changed` on
   `window` after ticket/session/settings writes; `account.js`
   listens and syncs. Do not rename.
3. **Sync snapshot keys** (`account.js` `SYNC_KEYS`): tickets,
   sessions, sound, route, mode, duration, seat, quality, weather —
   one JSON document per user server-side (`/api/sync`, versioned,
   409 on conflict). Adding a key is Muse-zone; changing an existing
   value's shape needs migration care.
4. **Account API**: `/api/auth/*` + `/api/sync` on
   `nextfocus.homanho.top` (Worker `next-focus-auth`, D1
   `next-focus`). Access token in memory only; refresh token is a
   rotating HttpOnly cookie. Frontend must never store passwords or
   tokens in localStorage.
5. **Hard product rules** (both zones): no emoji in any code; doors
   fully closed before departure and locked while moving; MTR PIDS
   route-strip layout vs HSR next-station card stay separate; no
   orange track outline; top-left arrival screen layout unchanged;
   update prompt never interrupts a focus session; reload resumes
   the session; announcements Cantonese → Putonghua → English with
   language-matched voices; never present placeholder/simulated
   content as real; third-party assets only with clear licence +
   attribution (MTR mod MIT, OSM ODbL).

## Conflict rules

- If a change needs a file in the other zone, stop and ask Homan, or
  open a PR for the owning agent — do not edit directly.
- Shared-file merge conflicts: the integrator resolves, keeping both
  sides' intent, noted in the commit message.
- Whoever deploys verifies the live site (version, login, sync,
  focus flow) before reporting done, and states plainly what remains
  unverified on a real device.
- Secrets never enter the repo: `.secrets.json` (AUTH_SECRET) is
  gitignored; scan before every push.

## Zone exception — platform modelling takeover (2026-12-24)

GPT hit its data-analysis quota mid-task (platform modelling v46
patch unfinished, untested) and cannot retry until 2026-12-25 10:50.
Homan explicitly authorised Muse to take over platform modelling
for this release. Scope of the exception: `scene.js` platform /
half-height gate / ceiling-light-trough geometry only (yellow
safety line, tactile paving, glass reflection sheen, door frames,
platform edge structure), merged-geometry batches, no extra draw
calls. GPT zone ownership otherwise unchanged; GPT resumes
`scene.js` / `tools/` / `tests/` after quota reset and should
rebase on v47 rather than re-applying the unfinished patch.
Update v48 (Homan: platform too complex, simplify, keep only the
yellow line): Muse removed the v47 platform detail excess under the
same exception — clean slab, yellow safety line as the only floor
marking (no white/tactile/mosaic/grout/drainage/queue markings),
minimal half-height gates (plain glass, top rail, kick plate, posts),
single plain ceiling light strip. GPT should rebase on v48.

## Current state (2026-12-24)

- Live: v48 — platform simplified (yellow line only, minimal gates)
  + Google/Apple OAuth backend/UI ready (activates when credentials
  are added to .secrets.json; currently not configured, UI says so),
  real WebAuthn passkey register/login, account settings (display
  name, linked accounts, passkey list/delete, logout all devices,
  delete account). Previous: v47 platform detail (reverted in v48),
  v46 login system. Email password-reset still not configured.
- GPT modelling handover: `docs/HANDOVER-MODELLING.md`.
