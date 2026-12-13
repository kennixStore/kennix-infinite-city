import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("../supabase/migrations/20261213100200_game_backend_hardening.sql", import.meta.url);
const sql = await readFile(migrationUrl, "utf8");

test("game backend migration revokes anonymous and public access to wallet data", () => {
  assert.match(sql, /revoke all on public\.kx_wallets from anon, authenticated/i);
  assert.match(sql, /grant select on public\.kx_wallets to authenticated/i);
  assert.match(sql, /revoke all on public\.kx_transactions from anon, authenticated/i);
  assert.match(sql, /grant select on public\.kx_transactions to authenticated/i);
});

test("trigger-only bootstrap and wallet RPCs have explicit execute grants", () => {
  assert.match(sql, /revoke all on function public\.handle_new_player\(\) from public, anon, authenticated/i);
  assert.match(sql, /revoke all on function public\.get_my_kx_balance\(\) from public, anon/i);
  assert.match(sql, /grant execute on function public\.get_my_kx_balance\(\) to authenticated/i);
  assert.match(sql, /revoke all on function public\.transfer_kx\(uuid, bigint, text\) from public, anon/i);
  assert.match(sql, /grant execute on function public\.transfer_kx\(uuid, bigint, text\) to authenticated/i);
});

test("all player-owned policies use auth.uid and update policies have WITH CHECK", () => {
  assert.match(sql, /for select to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\)/i);
  assert.match(sql, /for update to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\)\s+with check \(\(select auth\.uid\(\)\) = user_id\)/i);
  assert.match(sql, /for all to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\)\s+with check \(\(select auth\.uid\(\)\) = user_id\)/i);
});

test("migration does not grant anonymous access to game player data", () => {
  assert.doesNotMatch(sql, /grant\s+[^;]*\s+to\s+anon/i);
});
