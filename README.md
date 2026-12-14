<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/equinox-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="public/brand/equinox-light.png">
    <img src="public/brand/equinox-light.png" alt="Equinox logo" width="160">
  </picture>
</p>

<h1 align="center">Equinox Index</h1>

<p align="center">
  <b>CoinGecko Long Tail · Trading track</b><br>
  Perpetual futures on OpenAI, Anthropic, SpaceX and Tesla on Solana devnet. You sign with your own wallet and trade test USDC.<br>
  Each market is priced by one index per company, built from every issuer's token for that company on the CoinGecko API.
</p>

<p align="center">
  <a href="https://equinox.ansht.workers.dev/v2"><b>Trade on devnet</b> <sup>↗</sup></a> ·
  <a href="https://equinox.ansht.in"><b>Open the index</b> <sup>↗</sup></a> ·
  <a href="https://equinox.ansht.in/index?symbol=SPACEX&amp;inject=spacex-bstocks-tokenized-stock:1.45">Replay an outlier <sup>↗</sup></a> ·
  <a href="https://equinox-docs.ansht.workers.dev/">Docs site <sup>↗</sup></a> ·
  <a href="docs/v2/architecture.md">Architecture <sup>→</sup></a> ·
  <a href="docs/status/current.md">Devnet status <sup>→</sup></a>
</p>

<p align="center">
  <img alt="Solana devnet" src="https://img.shields.io/badge/Solana-devnet-9945FF">
  <img alt="MagicBlock Ephemeral Rollup" src="https://img.shields.io/badge/MagicBlock-Ephemeral%20Rollup-111">
  <img alt="Data by CoinGecko API" src="https://img.shields.io/badge/Data-CoinGecko%20API-8DC63F">
</p>

Several issuers sell a token for the same company, and their prices
disagree. A perp that reads one of them inherits that issuer's bad prints.
The Equinox Index reads all of them, drops stale quotes and outliers, and
takes a volume-weighted median in which no issuer weighs more than a cap.
Everything here runs on Solana devnet with test tokens that have no value.

## What a trader can do today

On [`/v2`](https://equinox.ansht.workers.dev/v2), with a Solana wallet set
to devnet:

1. **Get test funds.** The faucet mints 1,000 test USDC once a day per
   wallet and sends a little devnet SOL to a wallet that has almost none.
2. **Open one trading account** and **deposit** test USDC. Both are Solana
   transactions signed by the wallet. One account margins all four markets.
3. **Trade.** Market, limit and post-only orders from 0.01 share, matched on
   a price-time order book inside a MagicBlock Ephemeral Rollup. The ticket
   shows the projected fill, average price and unfilled amount before the
   wallet signs.
4. **Trade without prompts, if wanted.** One approval creates a session key
   that can place and cancel orders for 24 hours. It can never withdraw.
5. **Close and withdraw.** A withdrawal is requested in the rollup and paid
   to the wallet on Solana.

Four markets are listed: OpenAI, Anthropic, SpaceX and Tesla. Each allows up
to 10x leverage, less when the index is less sure of its price.

### What the numbers mean, and the limits

- **Confidence is the largest issuer deviation.** It is the largest distance
  between the index and any issuer price it used. Nothing caps it. The
  program refuses a price whose confidence is above 1% of it, and allowed
  leverage falls as confidence widens: 10x at zero, 1x at 1%.
- **A single-source market carries a 0.5% policy haircut.** With one issuer
  there is no disagreement to measure, so the index reports 0.5% of the
  price and says so (`confidenceBasis: "single-source floor"`). Anthropic is
  such a market until 27 Apr 2027, when its index starts moving from the
  one PreStocks claim on locked shares to the listed-stock tokens. At 0.5%
  the most leverage is 5x.
- **OpenAI is closed to new positions while its issuers disagree by more
  than the program's 1% limit.** Its five pre-IPO wrappers are different
  legal claims. On 14 Dec 2026 at 11:47 UTC the index stood at 809.31 and
  the farthest issuer at 1013.35, which is 25.2% away. The keeper posts a
  confidence as the index quotes it or not at all, so it posts no OpenAI
  price, and the terminal says "Closed to new positions: issuers disagree by
  N%".
- **OpenAI's index has two levels, and the earlier cap hid that.** In the
  24 hours before the rollout of 14 Dec 2026 its 1,428 one-minute points
  fell in two groups: 821 between 802 and 830, and 607 between 959 and
  1,018, with 11 moves from one group to the other. After the rollout it
  read 804.38 at 14:10 UTC and 992.90 a minute later (five issuers, then
  three), and 804.37 again at 14:16 UTC. At 14:32 UTC two issuers quoted
  803.02 and 804.06 and three quoted 973.67, 1,002.93 and 1,015.64, so the
  weighted median can land in either group. Until the rollout the index
  service capped the confidence it reported at 0.9% of the price. The gap
  never showed, and the market stayed tradable. Uncapped, the same gap
  reads 26% and the market is closed.
- **Two ages.** The board's age is the time of the keeper's post. The
  issuer quotes behind the index are older: a basket accepts quotes up to
  900 s old, or 3,600 s for pre-IPO wrappers. The terminal and the
  dashboard show the issuer quote age next to the board age.
- **A stale price freezes its holders.** When no price is posted for 10 s
  the program takes no new position in that market. An account holding a
  position in it cannot withdraw, open positions or be liquidated until a
  fresh price is posted.
- **Payouts.** A withdrawal covered by what the last checkpoint and later
  deposits vouch for is paid in seconds. Anything above that, such as
  profit made since, is paid after the next checkpoint. Checkpoints for
  withdrawals are at least 5 minutes apart and limited per day; otherwise
  within 12 hours. Every withdrawal on devnet so far was of the first kind
  (14 Dec 2026). The keeper's payout after a checkpoint is covered by tests
  and a dry run, and has not yet paid anyone on devnet.
- **Liquidity is an operator test bot of fixed size.** One post-only bid and
  one post-only ask per market from an operator test wallet (the script's
  default is $150 a side). All open interest belongs to operator test
  wallets. The LP vault is not used: it takes no public deposits until the
  program enforces post-only for its strategy key.
- **No liquidation has happened on devnet yet.** The rule is in the
  program and its tests: when equity falls below maintenance margin, anyone
  may close half of the position for a fee of up to 1% of what is closed.
- **The fee payer is topped up by hand.** Each checkpoint costs the
  exchange 0.001 SOL per account it commits. A withdrawal request charges
  the same payer directly, so anyone can drain it with small requests, and
  an automatic refill would only feed that. `scripts/health-check.mjs`
  reports a payer that falls faster than the keeper's budget explains. The
  fix needs a program upgrade.
- **Five abandoned test accounts** from aborted runs of the live check each
  hold a small Anthropic position. Their keys were not saved, so they are
  written, and paid for, at every checkpoint.

## Deployed state (14 Dec 2026, 14:30 UTC)

This block is the only part of this page that says what is running. The
rest describes the code at this commit.

The 14 Dec changes were rolled out between 14:02 and 14:25 UTC. The v2
terminal at <https://equinox.ansht.workers.dev/v2> is built from `2c41e76`.
The keeper on the VM runs `0e1630e`. The index service and the dashboard at
<https://equinox.ansht.in> run `799b9f2`. Versions, rollback ids and what
each step did are in [`docs/v2/runbook.md`](docs/v2/runbook.md). The
readings behind this block are in
[`docs/status/current.md`](docs/status/current.md).

- **OpenAI is closed to new positions.** Its mode has been reduce-only
  since 14:02 UTC. At 14:32 UTC the index service reported "Issuers disagree
  by 26.3% (limit 1.0%)". The keeper posts no OpenAI price, so the board
  still holds the one from 14:08 UTC and it is stale. Nobody holds OpenAI,
  so no account is frozen.
- **Anthropic carries the 0.5% single-source haircut**, which makes its
  initial margin 20% (5x). All eight accounts that hold it had positive
  free collateral at 14:32 UTC.
- **SpaceX and Tesla are posted as before.** Their confidence was 0.21% and
  0.40% of the price at 14:32 UTC.
- **Charts start at 14:08 UTC.** Restarting the index service emptied its
  24 hours of history. It refills at one point a minute.
- **A live run with a new wallet** (`scripts/e2e/v2.mts`) was started
  against this site after the rollout. Its result is recorded in
  [`docs/status/current.md`](docs/status/current.md) when it has run.

Not done, or not deployed:

- **The terminal's confidence line.** This commit changes it, and the
  change is not deployed. On OpenAI the live terminal reads "confidence
  ±0.90% · largest issuer gap, 5 issuers". The ±0.90% is the board's last
  post, from 14:08 UTC. The issuers' gap is the 26% in the notice beside it.
- **v1 still runs.** `api.ansht.in/v1/mm/status` answered `running: true`
  at 14:32 UTC. `/pre-ipo` reads it, so stopping it waits until after the
  hackathon deadline. The market API was deployed with `V1_JOBS` on, so the
  v1 faucet still works: the devnet Launch page depends on it.
- **The health check on the VM** is still the older v1-only script. It
  fails every minute on v1's stale TSLA oracle and alerts nobody.
- **The keeper's public status** is not served:
  `https://api.ansht.in/v2/status` answers 404.

## How much does one bad quote cost?

[Replay a 45% jump in one SpaceX quote](https://equinox.ansht.in/index?symbol=SPACEX&inject=spacex-bstocks-tokenized-stock:1.45#replay).
A $1,000 short marked to that issuer alone would lose $450. **Position
impact** computes the index result from the same quotes and clock. Change
the size or direction to see how the two outcomes differ. It excludes fees,
funding and liquidation.

**Single issuer outages** tests every active source independently. It
recomputes weights, rejects outliers again and flags losses of quorum.
Select any row to see exactly which quotes remain. Both tests are read-only
and leave the keeper's prices, the order book and history unchanged.

On the [dashboard](https://equinox.ansht.in), each moon is a quote included
in the index. The [sample replay](https://equinox.ansht.in/sample/) uses
invented prices and a fixed clock, and tests a bad print and missing issuers
together.

## How CoinGecko API is used

The index service ([`services/index`](services/index/README.md)) is the only
price source of the four v2 markets.

- One batched [`/simple/price`](https://docs.coingecko.com/reference/simple-price)
  call per poll covers every issuer token in every basket: 25 ids, with
  `include_24hr_vol` and `include_last_updated_at`.
- `usd` is the issuer's price. `usd_24h_vol` weights the median.
  `last_updated_at` decides which quotes are stale and gives the index its
  age.
- `/search` and the `tokenized-pre-ipo-stocks` category were used once, to
  find the 25 ids in [`baskets.json`](services/index/baskets.json).
- Per company: SpaceX uses 6 listed-stock tokens (4 needed). Tesla uses 6
  (4 needed). OpenAI uses 5 pre-IPO wrappers (3 needed). Anthropic uses 1
  PreStocks claim now and ramps to 5 listed-stock tokens over the 30 days
  before its lockup ends, about 27 May 2027.
- An issuer more than 3 scaled median absolute deviations and more than 1%
  from the median is rejected. Below quorum the index is marked degraded
  and the keeper stops posting it.
- The key stays on the server, travels only in its header and is never
  logged. Polling defaults keep each plan inside its quota: 60 s without a
  key, 300 s on a demo key (8,640 calls in 30 days against 10,000), 30 s on
  a paid key.
- History is kept in memory for 24 hours at most.
- Attribution: the dashboard's header reads "Data by CoinGecko API", linked
  to coingecko.com. The terminal, the home page and each dashboard card
  carry a "Powered by CoinGecko" link, and every API response carries both
  strings in `attribution`.

The maths, the HTTP routes and an offline replay are in
[`services/index/README.md`](services/index/README.md).

Data by [CoinGecko API](https://www.coingecko.com/en/api).

## How Solana is used

- **A Pinocchio program on Solana devnet**
  ([`programs/equinox-v2`](programs/equinox-v2/README.md),
  `CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ`). It holds one USDC vault
  for the exchange and one cross-margin account per trader.
- **Deposits** are Solana token transfers into the vault. **Withdrawals**
  are requested in the rollup and paid on Solana by `PayWithdrawal`, capped
  by the last complete checkpoint plus deposits since. Anyone can send it;
  the keeper does.
- **The order book, margin checks, funding and liquidation** run in a
  MagicBlock Ephemeral Rollup. The book exists only there. A rollup reset
  can lose resting orders, never balances.
- **Checkpoints** commit every changed account, each open market and the
  price board from the rollup to Solana. That is 6 fixed commits per
  checkpoint (four markets, the board and the checkpoint account) plus one
  per account with an open position: 14 on 14 Dec 2026.
- **The keeper posts the index into the rollup's price board.** The program
  caps each move (0.5% plus 0.1% a second, at most 10%), refuses a
  confidence above 1%, and turns a market reduce-only when its price is
  more than 10 s old.
- **One-click trading** is a session account on Solana that can place and
  cancel orders and can never withdraw.
- The checkpoint commits the price board, so settlement prices come from
  the index. Mainnet use would need an independent settlement source or an
  agreement covering storage and redistribution of the index.

Design, measured cost and operations are in
[`docs/v2`](docs/v2/architecture.md).

## Setup

Requires Node **24.10+** and npm **11.19+**.

```bash
npm install
npm run dev          # http://localhost:3000, the terminal is at /v2
```

Local development talks to the devnet deployment. It starts no validator
and no rollup. The `/v2` terminal needs no configuration: its endpoints
default to devnet ([`features/v2/config.ts`](features/v2/config.ts)), and
orders are enabled outside production builds.

The index service has no dependencies to install:

```bash
cd services/index
node src/server.ts                  # http://127.0.0.1:8787, keyless CoinGecko
npm run demo                        # offline replay with invented quotes
```

### `.env.example`

- [`.env.example`](.env.example) at the root holds the public defaults and
  the empty names of the web app. Copy what you need into an untracked
  `.env.local`. Sign-in through Privy needs `NEXT_PUBLIC_PRIVY_APP_ID`;
  a browser wallet works without it. Never put a private RPC key or a
  server secret in a `NEXT_PUBLIC_` variable.
- [`services/index/.env.example`](services/index/.env.example) holds the
  index service's names. Every one is optional. `COINGECKO_API_KEY` selects
  the demo plan, and `COINGECKO_PLAN=pro` a paid key.
- The five optional build-time names of the `/v2` terminal
  (`NEXT_PUBLIC_EQV2_WRITES`, `NEXT_PUBLIC_EQV2_FAUCET`,
  `NEXT_PUBLIC_EQV2_L1_RPC`, `NEXT_PUBLIC_EQV2_ER_RPC`,
  `NEXT_PUBLIC_EQV2_VALIDATOR`) are documented where they are read, in
  `features/v2/config.ts`. They are not in `.env.example`.

### Commands

```bash
npm run dev              # Next.js development server
npm run lint             # ESLint
npm test                 # unit tests (frontend, clients)
npm run test:browser -- tests/browser/v2-preview.spec.ts  # /v2 order checks with fixture RPC, the browser spec CI runs
npm run check:secrets    # scan tracked files and bundles for secret patterns
npm run build:vinext     # production build for Cloudflare Workers
npm run deploy:vinext    # REBUILDS, then deploys the app; to ship a build you checked, see docs/v2/runbook.md
```

| Check | Command |
|---|---|
| Index service tests | `cd services/index && node --test "test/*.test.ts"` |
| Keeper tests | `npx vitest run services/keeper-v2` |
| v2 program tests (needs `target/deploy/equinox_v2.so`) | `cargo test -p equinox-v2 --features runtime-tests` |
| Market API tests | `cd workers && npx vitest run` |
| Script tests | `node --test scripts/*.test.mjs` |
| Live check of `/v2`: new wallet, faucet to paid withdrawal | `SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts` |
| Offline index replay in Chrome | `node scripts/e2e/index.mts` |

## Screenshots

| The v2 terminal, priced by the index | The index: every issuer, its weight and what was left out |
|---|---|
| ![Equinox v2 terminal on SPACEX-PERP](docs/screenshots/01-terminal.png) | ![Sample SpaceX quotes on the index dashboard](docs/screenshots/05-sample-index.png) |
| ![A 45% higher bStocks price rejected in the replay](docs/screenshots/06-sample-replay.png) | ![Activity after a one-click order, cancellation and paid withdrawal](docs/screenshots/04-activity.png) |

The terminal and activity screenshots are from the live site and were
committed on 12 Dec 2026. They predate the 14 Dec changes: the navigation
still shows "Trade" and "Trade v2", Anthropic's initial margin reads 10%,
and the lines about price age, confidence, liquidity and liquidation are
not in them. The two dashboard screenshots (13 Dec 2026) use invented
prices. More: [mobile](docs/screenshots/07-sample-mobile.png) ·
[orbit clip, 6 seconds](docs/preview.mp4?raw=1).

[Three-minute walkthrough](docs/equinox-index.mp4) ·
[English captions](docs/equinox-index.srt), committed on 12 Dec 2026. It
shows the interface of that date with synthetic narration. The terminal and
the paid withdrawal came from the deployed devnet app. The dashboard replay
uses the local UI with the live API.

On 12 Dec 2026 the live browser check opened a new account with faucet
funds, deposited 200 test USDC, traded Anthropic, placed and cancelled a
one-click order without a wallet prompt and verified payment of 25 test
USDC on Solana devnet.

## Built from 1 Dec 2026

At commit `22583c5` the repository had 725 commits. 633 are from 15 Sep to
28 Nov 2026 and built the original exchange (v1). The other 92, from 3 to
14 Dec 2026, are the hackathon work (`git log --since=2026-12-01`). None of
the paths in the first list existed on 28 Nov.

**Built in December, for this entry:**

- **The Equinox Index** ([`services/index`](services/index/README.md), from
  3 Dec): the baskets, the stale and outlier filters, the capped
  volume-weighted median, confidence as the largest issuer deviation, the
  API, the dashboard with replay and outage tests, and the Worker at
  `equinox.ansht.in`.
- **The v2 exchange program** ([`programs/equinox-v2`](programs/equinox-v2/README.md),
  3 Dec, 108 test functions including a seeded solvency property test): one
  vault, cross-margin accounts, a rollup-only book, the price board, global
  checkpoints, withdrawals paid on Solana, a two-sided funding crank,
  partial liquidation with insurance, an LP vault and scoped trading
  sessions.
- **The client and the keeper** (`clients/equinox-v2`,
  [`services/keeper-v2`](services/keeper-v2/README.md), from 3 Dec): price
  posts from the index, fills, funding, liquidations, checkpoints with a
  daily budget, and payouts.
- **The `/v2` terminal** (`features/v2`, from 8 Dec): the order preview,
  one-click trading, the v2 faucet in the market API, and the live check
  `scripts/e2e/v2.mts`.
- **Operations** (`scripts/v2`, `deploy/vm`, the v2 half of
  `scripts/health-check.mjs`): deploy and close scripts, the health check
  that reads the fee payer from the rollup, and tracked unit files.

**Built before 1 Dec, not part of this entry:** the v1 exchange
(`programs/equinox`, `clients/equinox`, `services/market-maker`,
`features/trading`, `features/launch`, `features/pre-ipo`), the market API
Worker, the wallet and sign-in code, and the docs site.

**December commits to that older code:**

- For the index (3 Dec): the v1 reporter can post the index, the v1 maker
  stands down while a price walks in or its source is stale, and the v1
  terminal labels its price source.
- Upkeep (3 Dec): a keeper that remembers its last commit across restarts,
  and a 6-hour commit cadence in place of 30 minutes.
- Retirement (14 Dec): the `V1_JOBS` switch and the notices on v1 pages.
- Market halt, close-only and teardown (v1 opcodes 68 to 73) were written
  in October on another branch and ported on 3 Dec. They are not part of
  this entry.

## v2 beside v1

| | v1 (`/trade`, retired) | v2 (`/v2`) |
|---|---|---|
| **Margin** | isolated, one seat per market | one account margins all four markets |
| **Smallest order** | one whole share | 0.01 share |
| **Accounts committed to Solana** | 27 per market per commit | 6 fixed commits per checkpoint plus one per account with an open position (14 on 14 Dec 2026) |
| **Wallet prompts per order** | none after one signed message (in-app trading key) | one per order, or none after one approval (a session key that can place and cancel, never withdraw) |
| **Markets** | TSLA, OPENAI, ANTHROPIC | OpenAI, Anthropic, SpaceX, Tesla, all priced by the Equinox Index |
| **Price source** | Pyth for TSLA, one issuer (PreStocks) for the others | every issuer's token, through the index |

Measured on the live site on 8 Dec 2026 with a new wallet
(`scripts/e2e/v2.mts`). The withdrawal in this run was covered by the
wallet's own deposit:

| Step | Time |
|---|---|
| Test funds from the faucet | under 4 s |
| Open the trading account, then deposit (Solana) | 0.9 s each |
| Market order filled in the rollup, from a browser in India | 0.16 s |
| The same kind of order from a server beside the rollup | 5 to 35 ms |
| Order and cancel with one-click trading | 0.17 s and 0.15 s, no wallet prompt |
| Withdrawal requested, then paid on Solana | 0.3 s, then about 5 s |
| Whole journey, new wallet to paid withdrawal | 22.7 s |

A commit costs 0.001 SOL per account after its first 25 (measured on 2 and
8 Dec 2026). The numbers and how they were taken are in
[`docs/v2/cost.md`](docs/v2/cost.md).

## The original exchange (v1)

v1 was built from September to November 2026, before the hackathon. The
site at this commit treats it as retired on devnet: nothing links to
`/trade`, its pages carry a notice, and the market API's v1 jobs and v1
faucet run only while `V1_JOBS` is `on`. The numbers below were measured
while it ran.

| | |
|---|---|
| **Order lands in a rollup block** | 10 ms blocks; median 8 ms, 99% under 20 ms (measured on 28 Nov 2026 at the market maker, beside the rollup) |
| **Settled on Solana** | at the keeper's commit, every 6 hours, or with a withdrawal |
| **Wallet prompts** | one, to derive the trading key |
| **Markets** | TSLA-PERP (Pyth) · OPENAI-, ANTHROPIC-PERP (PreStocks) |
| **Accounts delegated per market** | 27: core, 18 book pages, 4 seat shards, 4 event shards |
| **Also in v1** | token launches on Meteora Dynamic Bonding Curves, pre-IPO baskets, sign-in through Privy |

Its design is in [`docs/architecture.md`](docs/architecture.md) and the
[docs site](https://equinox-docs.ansht.workers.dev). Its checks:
`cargo test --manifest-path programs/equinox/Cargo.toml` (needs
`target/deploy/equinox.so`), `cd services/market-maker && cargo test`, and
the live scripts `npx tsx scripts/e2e/{onboarding,deposit,far-order,close-position,preipo,basket}.mts`,
which need the v1 services running.

## Repository map

| Path | Owns |
|---|---|
| [`services/index/`](services/index/README.md) | Equinox Index: one price per company from every issuer's token (CoinGecko), API and dashboard. |
| [`programs/equinox-v2/`](programs/equinox-v2/README.md) | The v2 program: one vault, cross-margin accounts, rollup-only book, checkpoints, funding, liquidation, LP vault, sessions. |
| [`services/keeper-v2/`](services/keeper-v2/README.md), `clients/equinox-v2/` | The keeper (prices, fills, funding, liquidations, checkpoints, payouts) and the TypeScript client. |
| `features/v2/`, [`app/`, `components/`, `lib/`](app/README.md) | The `/v2` terminal, the home page, wallet and sign-in. |
| [`workers/`](workers/README.md) | Market API on Cloudflare Workers and D1: the v2 faucet, and the v1 routes. |
| `scripts/v2/`, [`deploy/vm/`](deploy/vm/README.md) | Operator scripts (dry run unless `--send`) and the VM's unit files. |
| [`docs/`](docs/README.md) | Architecture, cost, the runbook and the devnet status. |
| [`programs/equinox/`](programs/equinox/README.md), [`clients/equinox/`](clients/equinox/README.md), [`services/market-maker/`](services/market-maker/README.md), `features/trading/` | v1: the program, its client, the market maker and the terminal. |
| [`docs-site/`](docs-site/public/index.html), [`config/`](config/equinox-deployment.json) | v1: the docs website and the deployment manifest. |

## Devnet deployment

| | |
|---|---|
| Equinox v2 program | `CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ` |
| Price board (in the rollup) | `86Rz6xuTKUbTxrtQ4uXgQdkbkSRPSpYSe3NZhXsBbFNM` |
| Checkpoint account, the rollup's fee payer | `33NLiHTTPVTvQcBqJNzM4MKDtzZ6fNUNFauiybkBxigS` |
| Rollup | MagicBlock `devnet-as` (Singapore), `https://devnet-as.magicblock.app` |
| Site · index dashboard · market API | [equinox.ansht.workers.dev](https://equinox.ansht.workers.dev) · [equinox.ansht.in](https://equinox.ansht.in) · Cloudflare Workers |
| Keeper, index service | Azure VM, Singapore. The index service is served at `api.ansht.in` |
| Liquidity | `scripts/v2/quote-bot.mjs` on the same VM: an operator test bot of fixed size, wallet `4isF48uERx2oFFYpkC7dKfzpMzSNgJ5aTmyDXtrmTf4b` |
| Equinox v1 program | `8Ucdsd3ejSEFFTpUivfK84eZv2q6aAe83A9zwSBcxFZ` |
