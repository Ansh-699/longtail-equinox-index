# Equinox status (2026-12-14)

The state of the devnet deployment. The v2 design is in
[`docs/v2/architecture.md`](../v2/architecture.md) and the v1 design in
[`docs/architecture.md`](../architecture.md). Earlier status history lives in
git (`git log -- docs/status`).

## Deployed state (14 Dec 2026, 17:15 UTC)

This block is the only part of this file that says what is running today.
The sections after it are dated records. Replace this block whole when the
deployment changes.

The 14 Dec changes (`0e1630e`, `799b9f2`, `22583c5`) were rolled out on
14 Dec 2026 between 14:02 and 14:25 UTC. The site was deployed a second
time at about 15:17 UTC, from `b7fd6c9`. The steps and the rollback
commands are in [`docs/v2/runbook.md`](../v2/runbook.md), "Deployed state"
and "Roll out the 14 Dec changes". Program
`CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ`, four markets.

| Piece | Runs | Rollback |
| --- | --- | --- |
| Site, Worker `equinox` | version `95842fcf-e851-4439-9f6c-2e821b1a2083`, built from `b7fd6c9`, deployed at about 15:17 UTC | version `45f9e1bc-6827-490c-be4f-3cf2add4b530` (built from `2c41e76`) |
| Market API, Worker `stockstream-market-api` | version `d216a102-df6a-4a18-abd8-6b05585a9460`, deployed with `--var V1_JOBS:on` | version `f8350e06-e921-4671-b84d-8132a2604b56` |
| Index dashboard, Worker `longtail-equinox` | version `5eb05465-540f-47e6-b639-044694487e46`, from `799b9f2` | version `4d218ebe-4daf-449f-97f3-6a8597488272` |
| Keeper on the VM, `equinox-keeper-v2` | commit `0e1630e`, cadence 12 hours | the files `*.bak-bd4ebd1` on the VM |
| Index service on the VM, `equinox-index` | commit `799b9f2` on Node 22.23.5 | the files `*.before-799b9f2` on the VM |
| Quote bot on the VM, `equinox-quote-bot-v2` | quotes Anthropic, SpaceX and Tesla (`--markets deploy/vm/quote-bot-markets.json`) | `equinox-quote-bot-v2.service.bak-20261214` on the VM |

The Worker versions and the VM rows are the operator's record of the
rollout. Neither Cloudflare nor the host was read again for this block.
The readings below are from the public endpoints, the rollup and Solana
devnet, each at the time it names.

- **OpenAI is closed to new positions.** `SetMarket` put it in reduce-only
  mode at 14:02:05 UTC (rollup transaction
  `52MWsbGoAfUrHix1cE1HZYmuDsvpiwEEEmHdnUMq9zbsGht9Pqjtb4VxhCDipx8X3jUjC5M7A5ksqSgQwXLAxj7y`,
  fee 0, signed by the admin). At 17:15 UTC
  `https://equinox.ansht.in/v1/index` gave OpenAI `tradable: false` and
  "Issuers disagree by 26.4% (limit 1.0%)", and its board mode as
  reduce-only. The keeper posts no OpenAI price. The board's slot was last
  posted at 14:08:28 UTC with a confidence of 0.900% and has been stale
  since. At 14:32 UTC open interest was 0 and no account held OpenAI, so
  the stale slot froze nobody, and the quote bot's last two OpenAI orders
  (18 lots each) still rested on the book. Nothing can fill them.
- **Anthropic carries the single-source floor.** Its confidence was 0.5% of
  the price on the index and on the board at 17:15 UTC, so its initial
  margin is 20% (5x) where it was 10%. Read at 14:32 UTC: eight accounts
  hold it, 480 lots (4.8 shares) long and 480 short: the quote bot (short
  480), the admin (long 200), one more test wallet (long 30) and five
  wallets left by aborted runs of `scripts/e2e/v2.mts` (long 50 each). Each
  had positive free collateral. The smallest was the quote bot's, 357.21
  test USDC.
- **SpaceX and Tesla** are posted as before. Their board slots were 0 to
  2 s old at each read, the last at 17:15 UTC. Their index
  confidence was 0.09% and 0.06% of the price at 14:22 UTC, 0.21% and 0.40%
  at 14:32 UTC, 0.80% and 0.44% at 14:38 UTC, and 0.12% and 0.12% at 17:15
  UTC. Above 1% the keeper stops posting a market, as it did with OpenAI.
  At 14:32 UTC they had no open interest.
- **Chart history starts at 14:08:29 UTC.** Restarting the index service
  emptied its 24 hours of history, which the `/v2` chart, the home page
  chart and both dashboards draw. It refills at one point a minute: 24
  points at 14:32 UTC, 186 at 17:15 UTC.
- **Site, read at 17:15 UTC:** `/v2` loads the chunk
  `v2-terminal-DvI1VNEn.js`. At 16:44 UTC the earlier chunk
  `v2-terminal-DQYJDIFg.js` answered 404, and the bundle carried the price
  line of `b7fd6c9` ("at the index service", "last posted"). The home page
  has 8 links to `/v2` and none to `/trade`. `/trade` and
  `/pre-ipo` carry "Equinox v1 is retired on devnet". `/launch` does not.
- **Faucet.** At 14:21:20 UTC the faucet key sent 0.015 SOL and minted
  1,000 test USDC to a new wallet in one Solana devnet transaction,
  `2mKh1GcCN4yJhdF3FAHcenZemrn35Hs5qDL5CbzoPjkiUATrSczb1p7BRg6AYUcEkNwj1oyVjopvGk9MrV8niA3`.
  Its instructions are those of `workers/src/faucet.ts`. It cost the key
  15,759,475 lamports.
- **Rollup, read at 14:32 UTC:** the fee payer holds 493,253,600 lamports.
  The last checkpoint finished at 08:03:52 UTC. The quote bot rests one bid
  and one ask in each market (its OpenAI pair is from before the rollout),
  and four of the five abandoned wallets rest a bid in Anthropic. The
  rollup was not read again for this block, except through the index
  service's `board` field.
- **Live journey after the rollout** (`SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts`, new wallet [`7nrkB9se…`](https://explorer.solana.com/address/7nrkB9se8zhazwu4jq8WZmTPEJNEh4zcv1t1p7ubTboS?cluster=devnet)): PASS at 14:22 UTC on 14 Dec 2026, in 49 seconds with 8 wallet prompts. The terminal read "Closed to new positions: issuers disagree by 26.3%" on OpenAI and "confidence ±0.50% · policy haircut, one issuer" on Anthropic. The faucet sent 1,000 test USDC and 0.015 SOL. Then: [open account](https://explorer.solana.com/tx/65iKnL2g9suGacTU8Bw8D7g73CGRXn5YYFWfa4xrEvSJxvYQUbYh5Bmk8scb1ZqqaAeZX4Ftdd4KFLTG3jEzPGBF?cluster=devnet), [deposit 200 test USDC](https://explorer.solana.com/tx/5HEF8KdkHvWMEpWtmqBRSY8RU6hK3Ys6pkVBZxWVM2yoVkM28MZFQ5SRCE5QXpKRsYFa93e797oaJPeE6Vnvorc?cluster=devnet), [buy 0.1 Anthropic](https://explorer.solana.com/tx/2LRopvWrgAF72be9QZrrVFDpx2HiWqAFn5KCcqKcdBHtpNyWcei8rp4pFJZjbtPQwERDzstggYDSqnAN49HQL4ay?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [close](https://explorer.solana.com/tx/5vk8XZDiaMsKQNKDdZmVt9itjLG4DU7EoBs3DkLpo7hhn27wACwsh2wx2abhzSsGPJL6iaAEQDvccwM7W4oPiBya?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [one-click trading on](https://explorer.solana.com/tx/2ScAeJXxkbvWUW1V3vPgFBC3Nk8Yzf6N7THCwWvBTryWURb3Y3QCWr5xVH3BDU23PgNrsZNq6UnXVqXDpXrPUsu7?cluster=devnet), [cancel a resting order with no prompt](https://explorer.solana.com/tx/5ubyZmK9b9rrwQVPeMR1DqBdqFrnnTEZAe86Y5Vo6WSPwf9dQsbEeVEtvDDvAnnFXkjMyshHdpsaa3mXxLBUYxwF?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [one-click trading off](https://explorer.solana.com/tx/VkN9ecW6zLARMmTpppxp6ReYQZUoL8uVFqfW9qtwnQ2MPvfKdzpEdFHJYMnqZsKBdnEKQSFSoRXayrwyw4U7k9t?cluster=devnet), [request a 25 test USDC withdrawal](https://explorer.solana.com/tx/4fSLdUEw7Pf7695bUbTFFHRCQc3bN52nWpG3kwxsyKufpu5W3JPmzAfoLw1BHvj7sLZEATsjHEYLFpM6PopwY5nq?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [payout on Solana](https://explorer.solana.com/tx/2KqxyMnmYRoouyHyNqTyYMazAV5ykVKwV6ekUdR27hJnFhpxwxU28MDzmC9jbGwmZ9LppjYVz4cwht9X8eDyifCD?cluster=devnet). The withdrawal was paid within seconds, without waiting for a checkpoint, and the wallet ended with 825.00 test USDC. The script checked the receipt and the token balance on chain. About 175 test USDC stays in that trading account. That run was against the site build before the present one. The four Solana devnet transactions with a token or account effect (faucet, open account, deposit, payout) were read again at 17:09 UTC with `getTransaction`: each is finalized without an error, the payout is signed by the rollup's validator `MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57`, and it moves the wallet's token balance from 800 to 825. The four links marked `cluster=custom` open rollup transactions. For those, Solana Explorer first asks "Connect to an unknown RPC server?" and names MagicBlock's public devnet rollup RPC, `devnet-as.magicblock.app`. Choose Connect.
- **Not deployed: the site changes of the commit after `b7fd6c9`.** Read on
  the live site at 17:15 UTC, each of these is what that commit changes:
  - The "Equinox Index" links on `/v2` (twice) and on the home page open
    `https://api.ansht.in/index`, the older page on the VM. At 17:16 UTC it
    printed "healthy" for OpenAI, a chain confidence "clamped to 0.9%" and
    the footer "On-chain: Equinox oracle snapshots on Solana devnet". The
    commit points them at `https://equinox.ansht.in/index`.
  - The terminal's credit reads "Powered by CoinGecko" at the end of the
    stats strip, which scrolls sideways. The audit of 14 Dec found it out
    of view at 390 and 1,280 px and cut off at 1,366 px. The home page's
    first screen has no credit. The commit puts "Data by CoinGecko API" on
    the terminal's price line and in the home page's first screen.
  - "Docs" opens `https://equinox-docs.ansht.workers.dev`, which describes
    v1 only and whose "Open app" goes to `/trade`. The commit points "Docs"
    at the public repository's README, and gives the docs site a notice and
    an "Open app" that goes to `/v2`. The docs site is its own Worker,
    `equinox-docs`, and needs its own deployment.
  - The header's Explorer icon opens the v1 program `8Ucdsd3e…`. The commit
    makes it the v2 program on `/v2`.
  - "Launch" is in the navigation, `/launch` carries no retirement notice
    and links to `/launch/mainnet`, and the market header says "settles in
    USDC". The commit changes all four.
  - The site's GitHub links open `github.com/Ansh-699/Equinox`, which
    presents v1. The commit points them at
    `github.com/Ansh-699/longtail-equinox-index`.
  - The site shows a board price whatever its age. The commit shows none
    in the market header and on the home page once the post is 24 hours
    old, which OpenAI's will be at 14:08 UTC on 15 Dec 2026 if the market
    stays closed.
- **Not done:**
  - **Health check.** The VM still runs the older v1-only
    `scripts/health-check.mjs`. It fails every minute on v1's stale TSLA
    oracle and alerts nobody (read on the VM on 14 Dec before the rollout).
  - **v1 is running.** `https://api.ansht.in/v1/mm/status` answered
    `running: true` at 17:15 UTC. `/pre-ipo` still reads it. Stopping it
    and sweeping its wallets waits until after the hackathon deadline.
  - **The v1 faucet is on.** The market API runs with `V1_JOBS` on because
    the devnet Launch page depends on the v1 faucet. A deploy without
    `--var V1_JOBS:on` switches it off.
  - **Keeper public status** is not served:
    `https://api.ansht.in/v2/status` answered 404 at 17:15 UTC.
  - **The index page on the VM** (`https://api.ansht.in/index`) is the
    older page and is still served. No link will open it once the site is
    deployed. Removing or redirecting it is a change on the VM.
- **No liquidation has happened on devnet yet.** The keeper's wallet
  `CT7Kew8ve8cD5mHWtfvVmxf32UCyRCMHMLZwBCSKPoY4` has an exchange account,
  which a liquidation needs, and held 0.0906 SOL on Solana at 14:32 UTC.
  The insurance fund and the LP vault held no collateral.
- **No withdrawal has needed a checkpoint yet.** Every withdrawal so far was
  covered by its wallet's own deposits and paid at once. The keeper's
  payout after a checkpoint has run only in tests and in a dry run.

## v2 record

- **2026-12-14, the audit.** A read-only audit of the live site between
  14:55 and 15:45 UTC, confirmed by a second reader, found the items now
  listed under "Not deployed" above. It also noted that the copy of the
  index history described below, under "what the rollout showed about
  OpenAI", holds points older than 24 hours. That copy is the operator's
  to delete.
- **2026-12-14, the second site deployment.** At about 15:17 UTC the site
  went out again from `b7fd6c9`, with the price line that does not show a
  stale board confidence as current. The audit saw the chunk change from
  `v2-terminal-DQYJDIFg.js` to `v2-terminal-DvI1VNEn.js` between 15:14:43
  and 15:19:02 UTC.
- **2026-12-14, the rollout.** Between 14:02 and 14:25 UTC the 14 Dec
  changes went live in this order: OpenAI to reduce-only (14:02:05 UTC),
  the quote bot off OpenAI, the keeper at `0e1630e`, the index service at
  `799b9f2` (about 14:08 UTC), the dashboard Worker, the site, the market
  API. The health check and the v1 shutdown were left for later.
- **2026-12-14, what the rollout showed about OpenAI.** Its index has two
  levels. A copy of `GET /v1/index/OPENAI/history` taken just before the
  restart emptied it (kept by the operator, not in this repository) holds
  1,428 one-minute points from 13 Dec 14:08 to 14 Dec 14:07 UTC. 821 lie in
  a lower group and 607 in an upper group, 16% to 27% above it. None lies
  between the two groups, and the index moved from one to the other 11
  times. After the restart the public history shows a rise of 23% between
  14:10:30 and 14:11:30 UTC and the earlier level again at 14:16:32 UTC.
  The operator's record of the rollout has five issuers behind the first
  reading and three behind the second. At 14:32 UTC two issuers quoted
  within 0.2% of each other and three quoted 21% to 26% above them. The two
  low ones held 55% of the weight, so the weighted median sat on the lower
  level, and it can land on the upper one when a low quote drops out. Until the rollout the index
  service capped the confidence it reported at 0.9% of the price. That hid
  the gap and kept the market tradable. Uncapped, the same gap reads 26%
  and closes the market. It had no open interest when it was closed.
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
| `tests/browser/v2-preview.spec.ts` (the one CI runs) | 5 of 5 pass |
| `tests/browser/wallet-selection.spec.ts` | 4 of 5 pass |
| `tests/browser/trading.spec.ts` | 6 of 20 pass |

`v2-preview.spec.ts` now also walks `/v2` at 390, 1,280 and 1,366 px, the
home page and `/launch` on canned replies. The CoinGecko credit is in view
without scrolling. No link on `/v2` or the home page opens the older index
page, the v1 repository, the v1 docs site, `/trade` or `/launch/mainnet`.
`/launch` carries its notice.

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
| Script tests, with the check that every link of the top README exists in the public copy | `node --test scripts/*.test.mjs` |
| v1 program tests (needs `target/deploy/equinox.so`) | `cargo test --manifest-path programs/equinox/Cargo.toml` |
| v1 market-maker tests | `cd services/market-maker && cargo test` |
| v1 live end-to-end (needs the v1 services running) | `npx tsx scripts/e2e/{onboarding,deposit,far-order,close-position,preipo,basket}.mts`, `SITE=…/launch npx tsx scripts/e2e/launch.mts` |
| v1: deployed program matches the build | `node scripts/verify-deployment.mjs` |
| v1: full lifecycle (setup → delegate → trade → commit → restore → withdraw) | `scripts/v3-e2e-run.sh <state-name>`; evidence of the 2026-09-23 run: `devnet-e2e-lifecycle-20260923.json` |
