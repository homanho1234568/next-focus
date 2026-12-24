# Next Focus — open-source publishing checklist

Status: prepared 2026-12-24. Homan confirmed **public** GitHub repo, and
**every deployment also pushes to GitHub** (每步都部署上 GitHub，公開).
Repo: https://github.com/homanho1234568/next-focus (public, created by Homan
2026-12-24). Every deployment also pushes the same snapshot to this repo;
commit message carries the deployed version (e.g. `v45: ...`). Binary
assets (icons, og-preview, train/station WebP textures, Fish Audio MP3
fragments) cannot go through the connector push and are excluded;
see include/exclude below.

## Decisions

- [x] Visibility: **public** (Homan confirmed 2026-12-24)
- [x] Licence: MIT, Copyright (c) 2026 Homan Ho (homanho) — `LICENSE`
- [ ] Repo name: proposed **`next-focus`** (matches Cloudflare Pages project
      `next-focus` and nextfocus.homanho.top). Alternatives: `nextfocus`,
      `hk-rail-focus`, `next-focus-pwa`. Confirm before creating — renaming
      later breaks links.
- [ ] Audio fragments in public repo? See "Must decide" below.
- [ ] Easter egg (+1000 tickets) stays public? See below.
- [ ] `deploy.py` in public repo? See below.

## Include / exclude

### Include (public)
- App code: `index.html`, `styles.css`, `app.js`, `scene.js`, `logic.js`,
  `audio.js`, `sw.js`, `manifest.webmanifest`
- `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `OPEN_SOURCE.md`,
  `.gitignore`
- `vendor/three.module.min.js` + `vendor/THREE-LICENSE.txt` (MIT, keep both)
- `icons/`, `og-preview.png`
- `data/` — OSM-derived JSON (ODbL, attribution in UI + notices),
  alignment JSON, train models/textures (MTR mod MIT), station atlas,
  `fragments.json` manifest
- `tools/*.mjs`, `tools/*.py`, `tools/package.json`,
  `tools/package-lock.json`, `tools/station-coords.json`
- `tests/` (note: headless tests reference `/opt/hatch/bin/...` and
  `~/workspace/your_files/` — they will not run as-is for outside
  contributors; harmless to publish, or exclude `tests/*-shot.mjs` /
  `perf.mjs` and keep `tests/logic.test.js`)
- `docs/announcement-fragments.md`, `docs/announcement-templates.md`
  (contains Fish Audio voice-model IDs — public model IDs, not secrets;
  keep only if audio fragments are published, else drop the IDs)

### Exclude — must NOT go public
- **Secrets**: `.env*`, `.secrets*`, `*secret*`, `*credential*`, `*.pem`,
  `*.key`, `.dev.vars*`, `.wrangler/` — all gitignored. Secret scan
  2026-12-24 found **no** API keys, tokens, passwords, JWTs or private keys
  in the tree (see scan notes). Re-run before every push.
- **`tools/hong-kong-latest.osm.pbf`** (~37 MB raw Geofabrik extract):
  gitignored (`*.osm.pbf`). Too large for a normal repo and trivially
  re-downloadable; README/OPEN_SOURCE document how to fetch it.
- **`tools/node_modules/`**, `tools/__pycache__/`: gitignored; reinstall
  with `npm install` in `tools/`.
- Any local screenshots / test output (`tests/*.png`, `*.log`): gitignored.

### Must decide before first push
1. **Audio fragments `audio/fragments/*.mp3`** (336 clips, 4.4 MB, Fish
   Audio voice models imitating MTR announcement voices). Rights caveat in
   `THIRD_PARTY_NOTICES.md`: Fish Audio output/redistribution terms and
   voice-imitation risk are not cleared by MIT. Options:
   (a) publish with the caveat notice (accept risk),
   (b) exclude from repo (app falls back to speechSynthesis/text; live site
       keeps clips via deploy), (c) regenerate with a clearly licensed voice.
   Recommendation: (b) for the public repo until terms are checked.
2. **Easter egg**: tapping the ticket balance 10 times within 6 s grants
   +1000 tickets (`app.js`, ticketBalanceBtn handler, ~line 2260).
   Publishing the code makes it trivially discoverable. Options: keep as a
   deliberate public easter egg (harmless — tickets are localStorage-only,
   no server, no real value), remove before publish, or keep code but don't
   document it. Recommendation: keep; it only affects the tapper's own
   browser. **Not removed** — Homan decides.
3. **`deploy.py`**: contains **no embedded credentials** (verified: it gets
   a short-lived Pages upload JWT at runtime via the local Cloudflare
   connector CLI `/opt/hatch/bin/cloudflare`, and reads a local
   `/home/hatch/.../.pylibs` path for blake3). It is not usable by outsiders
   as-is and reveals the Pages project name `next-focus` and domain
   `nextfocus.homanho.top` (already public). Options: publish as-is with a
   "maintainer-only" note, publish a generic wrangler-based deploy script
   instead, or exclude. Recommendation: exclude from public repo (or
   replace with generic instructions in README) to avoid confusion;
   keep locally for deployments.

## Secret scan (2026-12-24, re-run before each push)

Scanned all text files (excluding `node_modules`, `__pycache__`, binaries,
vendored three.js) for: api-key/secret/token/password assignments, Bearer
literals, JWTs, AWS/GitHub/`sk-` keys, 64-hex strings, emails, absolute
local paths, env references.

Findings (no secret values found):
- `deploy.py:2` absolute local path `/home/hatch/workspace/.../.pylibs`
  (maintainer machine layout only)
- `deploy.py:44` local CLI path `/opt/hatch/bin/cloudflare` (no credential;
  auth lives in the connector, JWT fetched at runtime, never stored)
- `tests/*.mjs` `/opt/hatch/bin/hatch-chromium-sandbox` paths and
  `process.env.HOME` / `process.env.SHOT_TAG` (no secrets)
- `README.md:82` public contact `3dmap@landsd.gov.hk` (government address)
- `docs/announcement-templates.md:5-7` Fish Audio voice-model IDs
  (32-hex public model identifiers, not API keys)

## First publish — exact steps (parent agent)

Local git cannot push: no git identity configured, `gh` is not logged in,
no credential helper / `~/.git-credentials`. Use the **GitHub connector**
(account `homanho1234568`, connected). Never paste tokens into chat, code,
or commit messages.

1. Wait for v44 integration to finish; re-run the secret scan on the final
   tree; confirm the three "Must decide" items with Homan.
2. Create the public repo via the GitHub connector:
   owner `homanho1234568`, name `next-focus` (or Homan's chosen name),
   visibility **public**, description e.g.
   "Next Focus — ride a Hong Kong railway line, focus for 25 minutes (PWA)".
   Do NOT initialise with a README/licence on GitHub (we push our own).
3. Build the file list = "Include" above, minus exclusions and minus any
   "Must decide" items Homan opts out of. Verify no `.pbf`, no
   `node_modules`, no `.secrets*` in the list; check total size
   (~8 MB without audio, ~12 MB with audio — fine).
4. Push as the initial commit via the connector's push-files operation
   (single commit, message e.g. `Next Focus: initial open-source release`).
   If the connector caps files per push, push in batches: code+docs first,
   then `data/`, then `audio/` (if included), keeping the same branch
   `main`.
5. Verify on GitHub: LICENSE detected as MIT, README renders, no excluded
   files present, repo is public. Add topics if desired
   (`pwa`, `threejs`, `hong-kong`, `focus`, `mtr`).
6. Update README live/repo links if the repo name differs from
   `next-focus`; record the repo URL here and in memory.

## Repeatable push procedure (every deployment)

Rule (Homan, 2026-12-24): every deployment to Cloudflare Pages also pushes
the same snapshot to the public GitHub repo.

1. Finish the change; run `node tests/logic.test.js`.
2. Re-run the secret scan (patterns above) on changed files; abort the
   push if anything matches — fix first, never push then scrub (public
   history is permanent; a leaked secret must be rotated).
3. Deploy: `python3 deploy.py` (maintainer machine only) and verify the
   live site.
4. Push the identical snapshot to GitHub via the connector push-files
   operation: only changed/added files, delete removed files, commit
   message = version + summary (e.g. `v44: <what changed>`), matching the
   deployed service-worker version so repo and live site correspond.
5. Respect the standing exclusions on every push: no `.pbf`, no
   `node_modules`, no secrets, and audio fragments only if Homan approved
   publishing them.
6. Verify the push landed (connector result / repo page shows new commit)
   before reporting "deployed + pushed".

Alternative if git credentials are ever set up on the maintainer machine
(`gh auth login` by Homan personally, or an SSH key): `git init` once,
commit the include-list, `git remote add origin
git@github.com:homanho1234568/next-focus.git`, then per deployment
`git add -A && git commit -m "vNN: ..." && git push`. The `.gitignore`
already enforces the exclusions. Until then, connector push-files is the
route; do not embed tokens in remote URLs or scripts.

## Questions for Homan

1. Repo name: `next-focus` OK?
2. Audio fragments (336 Fish Audio clips) in the public repo, or
   live-site-only?
3. Easter egg (+1000 tickets, 10 taps): keep public, remove, or keep
   undocumented?
4. `deploy.py`: exclude from public repo (recommended) or publish as-is?
5. Tests with maintainer-only paths: publish all, or only
   `tests/logic.test.js`?
