-- KENNIX: INFINITE CITY — follow-up hardening for the online game schema.
-- Apply after 202611220001_online_accounts_and_kx.sql on the dedicated game project.
-- Does not touch any unrelated application tables.

-- Trigger-only account bootstrap must never be callable as a public RPC.
revoke all on function public.handle_new_player() from public, anon, authenticated;

-- Make per-user policies use an init-plan so auth.uid() is evaluated once per
-- statement rather than repeatedly for every candidate row.
drop policy if exists "Players read their own profile" on public.player_profiles;
create policy "Players read their own profile" on public.player_profiles
for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Players update their own profile" on public.player_profiles;
create policy "Players update their own profile" on public.player_profiles
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Players manage their own save" on public.player_saves;
create policy "Players manage their own save" on public.player_saves
for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Players read their own wallet" on public.kx_wallets;
create policy "Players read their own wallet" on public.kx_wallets
for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Players read transactions involving them" on public.kx_transactions;
create policy "Players read transactions involving them" on public.kx_transactions
for select to authenticated
using ((select auth.uid()) = sender_user_id or (select auth.uid()) = recipient_user_id);

-- Explicit privileges are required for Data API access on newly created tables.
-- RLS still determines which rows each signed-in player can see or change.
grant usage on schema public to authenticated;
revoke all on public.player_profiles from anon;
revoke all on public.player_saves from anon;
revoke all on public.kx_wallets from anon;
revoke all on public.kx_transactions from anon;
grant select, update on public.player_profiles to authenticated;
grant select, insert, update, delete on public.player_saves to authenticated;
revoke all on public.kx_wallets from anon, authenticated;
grant select on public.kx_wallets to authenticated;
revoke all on public.kx_transactions from anon, authenticated;
grant select on public.kx_transactions to authenticated;

-- Reassert the only intended browser-callable wallet RPC permissions.
revoke all on function public.get_my_kx_balance() from public, anon;
grant execute on function public.get_my_kx_balance() to authenticated;
revoke all on function public.transfer_kx(uuid, bigint, text) from public, anon;
grant execute on function public.transfer_kx(uuid, bigint, text) to authenticated;
