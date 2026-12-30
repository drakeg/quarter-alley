-- Quarter Alley's own server takes over sign-in. Runs on new installs and on a converted database.

-- What the browser may touch. Row-level security decides which rows. Everything else goes through functions.
revoke all on all tables in schema public from app_anon, app_user;
grant select on public.profiles, public.wallets, public.purchases to app_user;
grant update (display_name) on public.profiles to app_user;
revoke all on function public.handle_new_user() from public, app_anon, app_user;
revoke all on function public.top_scores(text, integer), public.send_message(text, text, text, text, text) from public;
grant execute on function public.top_scores(text, integer), public.send_message(text, text, text, text, text) to app_anon, app_user;

-- Lets the site offer "create the admin account" until there is one. Returns a boolean, nothing else.
create or replace function public.admin_exists() returns boolean
language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.wallets where is_admin) $$;
revoke all on function public.admin_exists() from public;
grant execute on function public.admin_exists() to app_anon, app_user;

-- New players get a profile and a wallet. The server marks the first-run account with setup_admin
-- (browsers can't set it); the lock makes simultaneous setups take turns, so one wins.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare base text; candidate text; n int := 0; make_admin boolean := false;
begin
  if new.raw_user_meta_data->>'setup_admin' = 'true' then
    perform pg_advisory_xact_lock(hashtext('starter_first_admin'));
    make_admin := not exists (select 1 from public.wallets where is_admin);
  end if;
  -- Names are public on the leaderboards, so never fall back to part of the email address.
  base := btrim(left(regexp_replace(coalesce(new.raw_user_meta_data->>'name', ''), '[^A-Za-z0-9 _-]', '', 'g'), 16));
  if char_length(base) < 2 then base := 'Player ' || (1000 + floor(random() * 9000))::int; end if;
  candidate := base;
  while exists (select 1 from public.profiles where display_name = candidate) loop
    n := n + 1; candidate := base || n::text;
  end loop;
  insert into public.profiles (id, display_name) values (new.id, candidate) on conflict do nothing;
  insert into public.wallets (user_id, is_admin) values (new.id, make_admin) on conflict do nothing;
  return new;
end $$;
