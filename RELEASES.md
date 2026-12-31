# Releases and versioning

Quarter Alley uses [Semantic Versioning](https://semver.org) for tagged GitHub releases of the site:

- **MAJOR:** a change players or saved data can't carry across (e.g. a wallet or score reset, removing a game).
- **MINOR:** new games, features or platform capabilities.
- **PATCH:** fixes, balance tweaks and doc corrections worth announcing.

`main` is always live; a merge publishes it. A release is a named, tested snapshot, cut when a meaningful set of player-facing changes is ready — not on every merge.

**Release checklist:** changes reviewed and merged · CI green on `main` · no secrets or protected names · badges accurate · SPRINTS and BACKLOG updated · release notes below · tag `vX.Y.Z` and publish a GitHub release with the same notes.

## Unreleased

- **Breaking: own sign-in and server**, replacing Supabase. Players use an email and password; emailed links, Google and GitHub sign-in are gone. A new arcade asks its first visitor to create the admin account. On GitHub Pages, which can't run the server, everyone plays as a guest until the arcade moves ([docs/LOGIN.md](docs/LOGIN.md)).
- Nameless players are no longer named after their email address on the leaderboards.
- Back It In: an original campsite parking cabinet with three courses, articulated trailer physics, keyboard/touch/gamepad controls, and leaderboard scoring (pending CI).

- Guest wallets use a two-token cap (#19, merged).
- Tiered signed-in wallets (five regenerating free tokens, separate bonus credits, persistent paid status and refund debt) apply to every new database, and to the old one when it is converted.
- Expanded PostgreSQL wallet lifecycle coverage in CI (#21).
- Restricted `?freeplay` to loopback test hosts so public arcade URLs cannot bypass the token wallet (pending PR).

## [v1.0.0](https://github.com/drakeg/quarter-alley/releases/tag/v1.0.0) — 2026-11-20

First tagged release, cut from `main` after #12.

- 24 original games, playable on desktop and phone, with gamepad and touch support where it fits
- Token wallet and coin slot; sign-in with server-side wallets, admins and leaderboards
- Token shop on Stripe Checkout (hidden until Stripe is connected)
- Terms of use, Privacy and Refund policy pages; contact page with a private inbox (#8)
- Refunds and disputes in Stripe take back tokens automatically; purchase history in the account menu (#8)
- Quality gates: static checks with a broken-link check, browser tests for every game, CI, CodeQL, Docker Compose test server (#2)
- Renovate for dependency updates; Playwright 1.65.1 (#12)
