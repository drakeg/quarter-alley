# Agent operating instructions

Applies to people and AI agents working in this repository. Follows the [Mad Mallard repository standards](https://github.com/drakeg/madmallard-repository-standards); the project rules below take precedence where they are stricter.

## Before you change anything

1. Read README, [SPRINTS.md](SPRINTS.md), [BACKLOG.md](BACKLOG.md), [CONTRIBUTING.md](CONTRIBUTING.md), [RELEASES.md](RELEASES.md), [SECURITY.md](SECURITY.md) and the workflows in `.github/workflows/`.
2. Tie the change to the current sprint or a backlog item. Urgent fixes may go first, then get recorded.
3. Work on a branch and open a pull request. `main` deploys straight to the live site, so changes should pass CI before merging; a separate human review is optional unless explicitly required by repository protections.

## Project rules (non-negotiable)

- **Originality.** Every game is an original design with its own name, characters, story and art. Classics, films and shows may inspire gameplay, but their names, characters and catchphrases never appear in code, page text, docs, commit messages, PRs or issues.
- **No personal data in the repo.** Never commit anyone's email address. The first account on a new arcade is the admin; others are granted with SQL ([docs/LOGIN.md](docs/LOGIN.md)).
- **Own authentication.** Never add a vendor's sign-in service, or code that only runs on one database host.
- **Secrets stay out of the site.** The database address and Stripe secrets live only in the host's settings. `npm run lint` fails if one leaks.
- **Static pages.** Games and pages have no build step and must work with no server, for guests. `npm run build` only copies them to `public/` for Vercel.
- **Prices live on the server.** Token packs are defined in `server/shop.js`.

## Adding a game

1. Create `games/<slug>/index.html`, fully self-contained, with the link back (`href="../../"`), `../../assets/arcade.js`, and a start that goes through `Arcade.insertCoin(...)`.
2. Guard the frame loop against odd first frames: `const dt = Math.max(0, Math.min(.033, (now - last) / 1000));`
3. Register it: a card in the `GAMES` list in `index.html`; the `games` list in `assets/arcade.js` if it calls `Arcade.submitScore`; the dropdown in `.github/ISSUE_TEMPLATE/bug_report.yml`; the README table and file tree; [BACKLOG.md](BACKLOG.md).
4. `npm test` checks the wiring and runs every game in a real browser.

## Testing

```bash
npm ci
npm run lint        # syntax, registration, leaked secrets (no browser)
npm run e2e         # every game + hub + coin slot, desktop and phone
npm run test:db     # wallets, conversion (disposable PostgreSQL)
npm run test:api    # sign-in, tokens, payments (needs TEST_DATABASE_URL)
docker compose up -d   # LAN test server on :8080 (see README)
```

Report test failures accurately; never mark a check as passing without running it.

## Badges and docs

- Badges sit directly under the README's H1. The block between the `madmallard-badges` markers is generated: run the standards repo's `scripts/badges.py --repo . --mode write`, never hand-edit it. Project badges go on the line after the block and must point at live, dynamic sources.
- Update SPRINTS, BACKLOG and RELEASES in the same PR as the work.

## Database and functions

- Schema changes are new files in `db/migrations/`, applied by the server on its first request. Never edit one that has shipped. Use `app_auth.uid()`, grant to `app_user` or `app_anon`, name new tables and functions in `server.config.js`, and add a test. Back up before a change to a live database.
- `server/` comes from madmallard-auth-starter. The arcade's own code is `app.js`, `shop.js` and the file serving in `index.js`; `migrate.js` also needs `CONVERT_SUPABASE_AUTH=yes` before it converts an old database.
- `/api/stripe-webhook` takes no cookie; it verifies Stripe's signature instead.

## PR merging

Repository-owned, non-draft PRs are eligible for automatic squash merge through `.github/workflows/merge-after-checks.yml` after the CI site/browser, Docker Compose, standards and CodeQL jobs all succeed for the exact head commit. The trusted workflow never checks out or runs PR code with write permissions. Failing, pending, conflicting, fork-origin and draft PRs are not merged. GitHub branch protections still apply. Do not mark PRs merged until GitHub confirms the merge.

## Free-play development switch

The `?freeplay` URL parameter and `CONFIG.freePlay` bypass token spending only on loopback development hosts. Do not enable unrestricted free play on production domains or GitHub Pages. Keep a browser regression test for a simulated public hostname.
