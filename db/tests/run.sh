#!/usr/bin/env bash
# Usage: PGHOST=... PGUSER=postgres npm run test:db
# Needs a disposable local Postgres 15+. Drops and recreates the database arcade_test.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PGUSER="${PGUSER:-postgres}" PGOPTIONS="-c client_min_messages=warning"
P="psql -v ON_ERROR_STOP=1 -qX -d arcade_test"
L=db/tests/legacy
ASSERT="create function public.qa_assert(ok boolean, message text) returns void language plpgsql as \$\$ begin if not coalesce(ok, false) then raise exception 'wallet test failed: %', message; end if; end \$\$"
fresh() { psql -v ON_ERROR_STOP=1 -qX -d postgres -c 'drop database if exists arcade_test' -c 'create database arcade_test'; }
migrate() { node -e "
  const { migrate } = await import(process.cwd() + '/server/migrate.js'); const { default: pg } = await import('pg')
  const pool = new pg.Pool({ database: 'arcade_test', host: process.env.PGHOST || '/var/run/postgresql' })
  try { await migrate(pool, { log() {} }) } finally { await pool.end() }" --input-type=module; }
rules() {
  $P -c "$ASSERT" -o /dev/null -f db/tests/check-wallets.sql
  $P -o /dev/null -1 -f db/migrations/0005_token_tiers.sql -f db/tests/check-idempotency.sql
}

fresh; migrate
$P -c "insert into app_auth.users (id, email) values ('00000000-0000-4000-8000-000000000001', 'legacy@example.invalid'), ('00000000-0000-4000-8000-000000000002', 'buyer@example.invalid')" \
   -c "update public.wallets set tokens = 30, bonus_tokens = 25 where user_id::text like '%1'" \
   -c "update public.wallets set tokens = 45, bonus_tokens = 40, has_purchased = true where user_id::text like '%2'" \
   -c "insert into public.purchases (user_id, stripe_session, pack, tokens, amount_cents) values ('00000000-0000-4000-8000-000000000002', 'legacy-purchase', 'pocket', 15, 199)"
rules; migrate
echo "ok: new install"

# The old Supabase database, as each stage of the setup guide left it.
for stage in "schema" "schema payments support" "schema payments support token-tiers"; do
  fresh
  $P -f $L/supabase-stub.sql
  for f in $stage; do
    $P -f $L/$f.sql >/dev/null
    [ "$f" = support ] && $P -f $L/legacy-wallets.sql
  done
  [ "$stage" = schema ] && $P -c "insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000001', 'legacy@example.invalid')"
  if migrate 2>/dev/null; then echo "converted without permission FAILED"; exit 1; fi
  CONVERT_SUPABASE_AUTH=yes migrate
  left=$($P -tA -c "select (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ '\mauth\.')
    + (select count(*) from pg_constraint where confrelid = 'auth.users'::regclass) + (select count(*) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal)
    + (select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated'))")
  [ "$left" = 0 ] || { echo "Supabase leftovers FAILED ($left)"; exit 1; }
  if [ "$stage" = schema ]; then [ "$($P -tA -c 'select free_tokens, bonus_tokens from public.wallets')" = '5|25' ]; else rules; fi
  echo "ok: converted from: $stage"
done
echo "ALL DB TESTS PASSED"
