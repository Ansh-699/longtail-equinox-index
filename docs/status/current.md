# Equinox status (2026-12-14)

The state of the devnet deployment. The v2 design is in
[`docs/v2/architecture.md`](../v2/architecture.md) and the v1 design in
[`docs/architecture.md`](../architecture.md). Earlier status history lives in
git (`git log -- docs/status`).

## Deployed state (14 Dec 2026, 11:35 UTC)

This block is the only part of this file that says what is running today.
The sections after it are dated records. Replace this block whole when the
deployment changes.

- **Live:** the v2 terminal at <https://equinox.ansht.workers.dev/v2> and
  the index dashboard at <https://equinox.ansht.in>. Program
  `CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ`, four markets (OpenAI,
  Anthropic, SpaceX, Tesla), all in mode active.
- **Not deployed:** commits `0e1630e` (keeper refuses a confidence above the
  program's limit), `799b9f2` (index confidence by largest deviation, the
  board on the dashboard) and `22583c5` (terminal wording, home page on v2,
  `V1_JOBS`, the smaller faucet amount). The order to deploy them is in
  [`docs/v2/runbook.md`](../v2/runbook.md), "Roll out the 14 Dec changes".
  No step has been run.
- **So today:** the index service caps confidence at 0.9% of the price.
  OpenAI's farthest issuer was 25.2% from the index at 11:47 UTC, its board
  slot carried 0.900%, and the market is open to new positions with no open
  interest. Anthropic's confidence is posted as 0. The site's home page
  reads v1 and its navigation links to `/trade`.
- **VM** (from the operator's deploy notes of 14 Dec; the host was not read
  for this block): `equinox-keeper-v2` at commit `bd4ebd1`, cadence 12
  hours. The unit files in `deploy/vm/` have not been compared with it.
- **Rollup, read at 11:35 UTC:** the fee payer holds 493,265,600 lamports.
  The last checkpoint finished at 08:03:52 UTC. Eight accounts hold
  positions, all in Anthropic: 480 lots (4.8 shares) long and 480 short.
  They are the quote bot (short 480), the admin (long 200), one more test
  wallet (long 30) and five wallets left by aborted runs of
  `scripts/e2e/v2.mts` (long 50 each). The quote bot rests one bid and one
  ask in each market, and four of the five abandoned wallets rest a bid in
  Anthropic.
- **v1 is running.** `https://api.ansht.in/v1/mm/status` answered
  `running: true` at 11:30 UTC.
- **No liquidation has happened on devnet yet.** The keeper's wallet
  `CT7Kew8ve8cD5mHWtfvVmxf32UCyRCMHMLZwBCSKPoY4` has an exchange account,
  which a liquidation needs, and holds 0.0906 SOL on Solana. The insurance
  fund and the LP vault hold no collateral.
- **No withdrawal has needed a checkpoint yet.** Every withdrawal so far was
  covered by its wallet's own deposits and paid at once. The keeper's
  payout after a checkpoint has run only in tests and in a dry run.
- **Keeper public status** is not served: `https://api.ansht.in/v2/status`
  answers 404.

## v2 record

- **2026-12-14.** The fee payer had run dry twice at the 30-minute cadence:
  the Solana history of the checkpoint account shows 48 checkpoints a day on
  9 to 11 Dec, then no checkpoint from 12 Dec 20:24 to 13 Dec 11:13 UTC and
  from 13 Dec 12:14 to 14 Dec 08:03 UTC. The payer was topped up with
  0.5 SOL and the cadence set to 12 hours. The 08:03:52 checkpoint cost
  14,000,000 lamports: 8 users, 4 markets, the board and the checkpoint.
  Keeper hotfix `b16befc` went out at 08:44 UTC: it had started a checkpoint
  on every tick for a withdrawal no checkpoint could cover. `bd4ebd1`
  followed: payouts by the keeper, a daily budget for early checkpoints, and
  a health check that covers v2.
- **2026-12-12.** The live browser check opened a new account with faucet
  funds, deposited 200 test USDC, traded Anthropic, placed and cancelled a
  one-click order and verified payment of 25 test USDC on Solana.
- **2026-12-08.** v2 went live at `/v2` with `equinox-keeper-v2` and
  `equinox-quote-bot-v2` on the market-maker VM. A new wallet went from the
  faucet to a withdrawal paid on Solana in 22.7 s (`scripts/e2e/v2.mts`,
  run against production). Design, measured cost and the runbook:
  [`docs/v2`](../v2/runbook.md).

## v1 record (written 26 Nov to 8 Dec 2026)

Everything from here to "Checks" describes v1 as it ran when each note was
written. The site at this commit treats v1 as retired on devnet. Whether
its services still run is in "Deployed state".

- **2026-11-26 recovery.** The market-maker host died, taking the keeper key
  `7JuUhGG…` with it. The service runs on a new Azure host in
  `southeastasia` behind `api.ansht.in`. The market authority named a new
  keeper, `WFgD69Q6KGaDPxJxMHeHazUG5Lp3G4ey9HA4gyVcgdN`, on all three cores
  (opcode 64) and as reporter on OPENAI- and ANTHROPIC-PERP (opcode 66), and
  the market API got a new Pyth Pro key. All three markets quote, the reporters
  post and the keeper commits again.

- **Program** `8Ucdsd3ejSEFFTpUivfK84eZv2q6aAe83A9zwSBcxFZ`, deployed build
  recorded in `config/equinox-deployment.json`
  (`deployedArtifactSha256`). Rollup cost per order: replace ~90k CU, taker
  order ~53k CU.
- **Markets** (all delegated to MagicBlock `devnet-as`):
  TSLA-PERP (Pyth), OPENAI- and ANTHROPIC-PERP (PreStocks via the
  bounded reporter). Every market must also be registered with the market
  API (`scripts/preipo-market.sh` does it); otherwise the terminal cannot
  locate its book.
- **SPACEX-PERP is hidden from the v1 list** (Dec 8 2026) until its relist:
  revert the commit that removed its block from `config/equinox-deployment.json`,
  then it is priced by the Equinox
  Index (`services/index`, six issuers' SpaceX tokens on CoinGecko) through
  the reporter's `index` source. Its 27 accounts still exist and are
  delegated, and its core holds about 0.75 SOL in the rollup, but its keeper
  and reporter are still the lost key `7JuUhGG…`. `scripts/relist-market.sh
  SPACEX` (dry run by default) names `WFgD69…` on the core and runs one full
  commit; until then its price stays at the October snapshot.
- **Trading**: one wallet signature derives the in-app trading key; faucet,
  margin account, deposit (inbox 60/61), orders, position close and
  withdrawal (outbox 62/63) are then signed silently.
- **Market-maker service** (Singapore VM, `services/market-maker`): 20
  post-only rungs a side per market, keeper (commits, funding, liquidation
  scans) and the PreStocks/Meteora price reporter.
- **Launchpad**: Meteora DBC curves priced in USDC, Pulse view (new, final
  stretch, graduated), graduation to DAMM v2, perp listing via
  `scripts/list-market.sh … meteora`.
- **Frontend**: the order book streams zstd-compressed account pushes from
  the rollup (~100 KB/s per terminal) and renders at most every 50 ms;
  execution status comes from the market API (placed in
  `azure:southeastasia`).

## v1 operating note (2026-11-28)

The devnet keeper `WFgD69Q6KGaDPxJxMHeHazUG5Lp3G4ey9HA4gyVcgdN` pays Solana
fees and tops up each market core. MagicBlock then charges commit fees from
that core. A stale price and an empty book mean this key is empty, not that
the program is broken. The same outage happened on 27 Nov and cleared as soon
as the key was funded again.

Two different clocks:

- The program refuses a price older than 10 seconds (`V3_MAX_ORACLE_AGE_SECONDS`).
  OPENAI and ANTHROPIC are posted by the reporter and stay inside that window.
  TSLA uses Pyth. On a weekend Pyth's last print is the Friday close, the
  program rejects it, and the book stays empty until the US session reopens.
  That is the market calendar, not a failed keeper.
- The keeper's snapshot commit is the whole commit burn. Measured on 2 Dec in
  the rollup (`devnet-as`), sampling every core each minute from 18:53 to
  19:24 UTC: all three cores stayed flat until the 19:18 keeper cycle, then
  each dropped exactly 27,000,000 lamports. One cycle is 27 transactions (26
  child shards, then the core), each charging the core 0.001 SOL. Nothing
  else charged them, so the 30 second `commit_frequency_ms` set at delegation
  shows no cost here.

The burn is 0.027 SOL per market per keeper cycle, and the cycle interval
(`MM_COMMIT_EVERY_S`) is the only lever without a program upgrade: the core
cannot commit unless all 26 children are in the same snapshot
(`programs/equinox/src/magicblock.rs`). At 1800 s that is about 3.9 SOL/day
for three markets; at 21600 s (6 h, now the code default) about 0.32 SOL/day.
Slowing it does not slow withdrawals, which commit their own seat shard, and
does not touch prices, which the reporter and the Pyth refresh post directly.
The periodic commit is a recovery checkpoint for the rest of the rollup state.

The keeper also remembers when its last cycle landed (`MM_KEEPER_STATE_DIR`,
reported as `lastCommitLandedAt`), so a restart no longer commits again 20 s
later, which cost 0.027 SOL per market per restart.

This note used to blame a 30 s MagicBlock auto-commit and say not to change
`MM_COMMIT_EVERY_S`. The 2 Dec measurement shows that was wrong. For the
record, on 28 Nov at 14:16 UTC the keeper held 5.80 SOL and each core
received 0.3 SOL roughly every 5.5 hours at the 1800 s cadence.

- **Latency, measured (2026-11-28).** 554 market-maker transactions sampled from
  `/v1/mm/stream` over 100 s, from a bot about 2 ms from the rollup: send to the
  rollup's "processed" push p50 3 ms, p99 6 ms; send to the rollup block that holds it
  (10 ms slots) p50 8 ms, p90 17 ms, p99 20 ms, max 21 ms. A browser adds its own
  round trip: about 77 ms to the rollup RPC from India on a kept-alive connection, so a
  click to a confirmed order is roughly 110-130 ms. Those are rollup confirmations;
  settlement to Solana L1 happens at the next keeper commit (every 6 hours) or
  with the trader's own withdrawal, which commits its seat shard.

## Checks

Browser specs, run headless in Chrome on 14 Dec 2026 against this commit's
code (`npm run test:browser -- <file>`):

| Spec | Result |
| --- | --- |
| `tests/browser/v2-preview.spec.ts` (the one CI runs) | 2 of 2 pass |
| `tests/browser/wallet-selection.spec.ts` | 4 of 5 pass |
| `tests/browser/trading.spec.ts` | 6 of 20 pass |

The 15 failures are v1 fixture tests. They drive screens the v1 terminal
stopped rendering when it was reworked between 25 Sep and 12 Oct 2026
(`eee1c19`, `b794e76`, `f02d24c`): the session panel with "Authorize
session", the old open-orders panel, "Advanced order tools", and a deposit
against the fixture market. The terminal now takes its market from the
deployment manifest, so the fixture market is never shown. The other six
spec files in `tests/browser/` were not run on 14 Dec.

| What | Command |
| --- | --- |
| Unit tests (frontend, client) | `npm test` |
| Market API tests | `cd workers && npx vitest run` |
| Index service tests | `cd services/index && node --test "test/*.test.ts"` |
| Keeper tests | `npx vitest run services/keeper-v2` |
| v2 program tests (needs `target/deploy/equinox_v2.so`) | `cargo test -p equinox-v2 --features runtime-tests` |
| /v2 order checks in Chrome with fixture RPC (the browser spec CI runs) | `npm run test:browser -- tests/browser/v2-preview.spec.ts` |
| /v2 with a new wallet: what the terminal says, faucet, account, deposit, trade, one-click, withdraw (`FUND=script` skips the faucet) | `SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts` |
| Health check (read only; `V1_CHECKS=0` skips the v1 half) | `node scripts/health-check.mjs` |
| Script tests | `node --test scripts/*.test.mjs` |
| v1 program tests (needs `target/deploy/equinox.so`) | `cargo test --manifest-path programs/equinox/Cargo.toml` |
| v1 market-maker tests | `cd services/market-maker && cargo test` |
| v1 live end-to-end (needs the v1 services running) | `npx tsx scripts/e2e/{onboarding,deposit,far-order,close-position,preipo,basket}.mts`, `SITE=…/launch npx tsx scripts/e2e/launch.mts` |
| v1: deployed program matches the build | `node scripts/verify-deployment.mjs` |
| v1: full lifecycle (setup → delegate → trade → commit → restore → withdraw) | `scripts/v3-e2e-run.sh <state-name>`; evidence of the 2026-09-23 run: `devnet-e2e-lifecycle-20260923.json` |
