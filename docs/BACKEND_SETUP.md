# KENNIX Infinite City — Backend Setup

**Purpose:** provision the game's separate Supabase backend.  
**Status:** source and migration files are prepared; no game schema has been applied to a live project.

## Important project separation

The currently connected Supabase account exposes a project named **Datova**. It contains financial application tables and wallet/PIN/payment data. It is not the KENNIX game database.

**Do not apply either KENNIX game migration to Datova.** Create or select a dedicated Supabase project named `kennix-infinite-city` (or another clearly game-specific name) before enabling online services. This keeps game accounts and fictional KX balances separate from financial customer records.

No project was created, billed, modified or migrated as part of this repository work.

## 1. Create the dedicated Supabase project

1. In Supabase, create a separate project for KENNIX Infinite City.
2. Select the organisation and region that you intend to use. Check the displayed cost/plan before confirming.
3. Wait until the new project reports that it is healthy.
4. Open **SQL Editor** in that new project only.

## 2. Apply migrations in order

Run the complete SQL files, one at a time, in this order:

1. `supabase/migrations/202611220001_online_accounts_and_kx.sql`
2. `supabase/migrations/20261213100200_game_backend_hardening.sql`

The first creates player profiles, cloud saves, fictional KX wallets, the transaction ledger, account bootstrap and wallet RPCs. The second tightens the RLS policy expressions and limits execution of the trigger-only account bootstrap function.

Do not run these files in Datova or in any KENNIX commerce/payment project.

## 3. Configure GitHub Pages

In the KENNIX Infinite City GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret name | Value |
|---|---|
| `KENNIX_GAME_SUPABASE_URL` | Project URL from the dedicated game project |
| `KENNIX_GAME_SUPABASE_PUBLISHABLE_KEY` | The project's publishable key (`sb_publishable_...`) |

The Pages workflow reads these values only during the build. It supports the modern publishable key; the legacy anon key is accepted by the client for compatibility.

**Never add a Supabase secret/service-role key.** Never place it in a `VITE_*` variable, repository file, browser bundle, or GitHub Pages secret consumed by the frontend.

After adding both secrets, rerun the **Deploy KENNIX Infinite City to GitHub Pages** workflow. Until these values are supplied, the game remains playable offline and the online account interface correctly reports that the backend is not configured.

## 4. Configure Supabase Auth

In the dedicated game project:

- Enable Email/password authentication.
- Set the site's URL to `https://kennixstore.github.io/kennix-infinite-city/`.
- Add the same URL to the allowed redirect URLs.
- Configure email confirmation and password recovery templates/settings.
- Enable leaked-password protection if available on the selected plan.

## 5. Verify the database

After migrations are applied, confirm the following:

- Tables `player_profiles`, `player_saves`, `kx_wallets`, and `kx_transactions` exist in `public`.
- RLS is enabled on all four tables.
- A new test account creates one profile, one empty save, one 5,000 KX welcome wallet and one welcome-ledger entry.
- A signed-in player can read their own profile/save/wallet and cannot read another player's private save or wallet.
- Browser clients cannot directly insert/update/delete wallet balances or ledger entries.
- `get_my_kx_balance()` returns only the caller's balance.
- `transfer_kx()` rejects unauthenticated calls, self-transfers, invalid amounts, insufficient balances and reused transfer references; a valid transfer updates both wallets and the ledger atomically.
- A repeated transfer reference returns the already-processed result and does not debit twice.

Run Supabase database/security advisors on the dedicated game project after applying the migrations. Resolve any game-schema findings before inviting players.

## 6. Honest feature boundaries

- Cloud saves are personal game progress, not a trusted record for competitive rewards.
- KX is fictional in-game currency. It has no cash value and no cash-out.
- Do not grant valuable rewards based solely on browser XP, race snapshots or localStorage.
- The current Realtime room is a casual presence/chat prototype, not an authoritative race server. Ranked competition and prize-bearing events require a trusted server-side simulation and validation.
- No real Supabase account creation, cloud save, KX transfer or Android online acceptance test has been claimed by this repository change; those tests require the dedicated project and the setup above.
