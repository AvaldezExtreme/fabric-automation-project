# FACE - rules for working in this repo

FACE (Fabric Auto Configuration Engine) is live for customers. Railway deploys
`main` automatically on every push, so a push to `main` IS a production release.
The owner is Claudio (Alex) Valdez.

## Release rules
- **Never commit or push without Claudio's explicit approval for that release.**
  Build and verify locally first, then show him what changed.
- **`npm run check` must pass before every push.** The `.githooks/pre-push` hook
  runs it (`git config core.hooksPath .githooks` enables it per clone). Never
  use `--no-verify`.
- The check compares every generated config, Site Engine file, CSV, parse and
  validator result against `origin/main` (what is live). A difference fails
  the check. Only after Claudio approves the exact output change, push with
  `FACE_CONFIG_CHANGE_OK=1`.
- The check runs the old and new engine on the SAME installed packages, so it
  cannot see a library upgrade. Upgrading a library that touches parsing,
  generation or sign-in (xlsx, exceljs, jsonwebtoken, ...) needs its own
  old-vs-new comparison (v2.20.4 compared xlsx 0.18.5 vs 0.20.3 cell by cell).
- Before deploying, tag the current live commit `vX.Y-stable` as a rollback point.
- Stamp the version on every release: `frontend/src/App.jsx` (footer and
  `appVersion`), `frontend/src/pages/Login.jsx` and `DOCS_VERSION` in
  `frontend/public/docs/docs.js`, format `vX.Y (VYYMMDDseq)`. Add the release to
  `frontend/public/docs/whats-new.html`.
- Other Claude sessions may work here too: `git fetch` and `git log origin/main`
  before assuming what is live.

## Things that broke production before
- **Content-Security-Policy** (`backend/server.js`, helmet): any new outside
  script, font or API must be allowed there. The check scans the frontend for
  outside resources and fails if the CSP blocks one (v2.20.1 blocked JSZip and
  broke the download).
- **Rate limits**: the general limiter is for `/api` only; the login limiter
  for `/api/auth/login` only. Page files must never be rate limited.

## Fabric Engine output
- Verify every generated command against the Fabric Engine 9.4 documentation.
- Comments in generated configs use `#`, never `!` (FE 9.4 treats `!<n>` as
  history recall; it broke the Site Engine SOAR flow).

## Customer data
- Never commit customer Excel files or generated customer configs. Real files
  for the check are listed in `scripts/check.local.json` (gitignored).
- Projects are saved to the user's PC; the server does not store network data.

## Authorship
- FACE's creator and copyright holder is Claudio Alexander Valdez; Claude is
  credited as the AI pair-programmer (AUTHORS.md, LICENSE).
- The wording lives in `backend/services/attribution.js` (generated files,
  Excel template) and `frontend/src/utils/about.js` (footer, sign-in, Help >
  About, topology PDF). Change both together; configs use ASCII "(c)".
