# Player accounts

Accounts are the arcade's own code (`server/`, from [madmallard-auth-starter](https://github.com/drakeg/madmallard-auth-starter)): passwords are stored as scrypt hashes, and the session is a cookie that scripts can't read. No login company is involved. With an account, players keep their tokens on every device, appear on the [leaderboards](../leaderboards/) and can buy tokens. Everyone else plays as a guest.

## Switch it on

1. Host the arcade somewhere that runs its server: Vercel (import the repo) or `docker compose up -d`. GitHub Pages only serves guests.
2. Set `DATABASE_URL` to any PostgreSQL 15+. A free [Neon](https://neon.tech) database works. The tables are created on the first request.
3. Open the site **straight away** and create the admin account. The form shows until an admin exists, so whoever gets there first is the admin.

Admins play for free and get a **Give tokens** form in the account menu.

## Optional: email

Set `SMTP_URL`, `MAIL_FROM` and `APP_URL` (see [`.env.example`](../.env.example)). New players then confirm their address, and anyone can reset their own password. Without it, make a one-time link for someone:

```bash
DATABASE_URL=... npm run reset-link -- player@example.com https://your-arcade.example
```

## More admins

```sql
update public.wallets set is_admin = true
where user_id = (select id from app_auth.users where lower(email) = lower('someone@example.com'));
```

Players can't do this themselves. Never commit anyone's email to the repo.

## Bringing over the old Supabase database

Only needed to keep existing players, wallets or scores. For a fresh start, use a new database and skip this.

1. In the Supabase dashboard, restore the `quarter-alley` project.
2. Back it up. **Connect** shows the *Session pooler* address:
   ```bash
   read -rs URL   # paste the address, press Enter
   docker run --rm -e URL="$URL" postgres:17 sh -c 'pg_dump "$URL" -Fc -n public -n auth' > arcade-before.dump
   docker run --rm -i postgres:17 pg_restore -l < arcade-before.dump | grep -c 'TABLE DATA'
   ```
   Keep the file private.
3. On the new host, set `DATABASE_URL` to the *Transaction pooler* address plus `?sslmode=no-verify`, and `CONVERT_SUPABASE_AUTH=yes`. Deploy and open `/api/health`. The conversion finishes completely or changes nothing. Then remove `CONVERT_SUPABASE_AUTH`.
4. Create the admin account right away if there wasn't one before.

Players used emailed links, Google or GitHub before, so they have no password yet. With email set up they choose one through **Forgot password?**; otherwise send them a `reset-link`. Old 30-token wallets become 5 free and 25 bonus tokens.

## How it fits together

| Piece | Where |
|---|---|
| Sign-in window, account menu, coin slot, score saving | `assets/arcade.js` |
| Accounts, sessions, access to tables | `server/api.js`, `server/data.js` |
| Tables, security rules, token and score functions | `db/migrations/` |
| Which tables and functions a browser may reach | `server.config.js` |
| Public leaderboards | `leaderboards/index.html` |

- **Tokens:** guests hold up to 2 browser tokens. Signed-in players hold up to 5 free tokens, reset each Monday, plus any bonus tokens. Admins never spend tokens.
- **Scores** are reported by the player's browser, so a determined cheater could fake one. Server-side replay checks are a possible later step.
- **Selling tokens:** see [PAYMENTS.md](PAYMENTS.md).
