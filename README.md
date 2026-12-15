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
  Each market is priced by one index per company, built from the issuers' tokens for that company on the CoinGecko API.
</p>

<p align="center">
  <a href="https://equinox.ansht.workers.dev/v2"><b>Trade on devnet</b> <sup>↗</sup></a> ·
  <a href="https://equinox.ansht.in"><b>Open the index</b> <sup>↗</sup></a> ·
  <a href="https://equinox.ansht.in/index?symbol=SPACEX&amp;inject=spacex-bstocks-tokenized-stock:1.45">Replay an outlier <sup>↗</sup></a> ·
  <a href="services/index/README.md">Pricing method <sup>→</sup></a> ·
  <a href="docs/v2/architecture.md">Architecture <sup>→</sup></a> ·
  <a href="https://youtu.be/QnaHSmG_bPk"><b>Demo video</b> <sup>↗</sup></a> ·
  <a href="docs/v2/README.md"><b>Docs</b> <sup>→</sup></a> ·
  <a href="https://equinox.ansht.in/docs">Docs on the site <sup>↗</sup></a> ·
  <a href="#how-it-works-in-short">How it works <sup>↓</sup></a>
</p>

<p align="center">
  <img src="docs/v2/media/banner.jpg" alt="Equinox: one price for SpaceX" width="860">
</p>

<p align="center">
  <img alt="Solana devnet" src="https://img.shields.io/badge/Solana-devnet-9945FF">
  <img alt="MagicBlock Ephemeral Rollup" src="https://img.shields.io/badge/MagicBlock-Ephemeral%20Rollup-111">
  <img alt="Data by CoinGecko API" src="https://img.shields.io/badge/Data-CoinGecko%20API-8DC63F">
</p>

Docs: [the end-to-end docs](docs/v2/README.md), with diagrams of every part of the system.

Several issuers sell a token for the same company, and their prices
disagree. A perp that reads one of them inherits that issuer's bad prints.
The Equinox Index reads the tokens in its baskets, drops stale quotes and
outliers, and takes a volume-weighted median in which no issuer weighs more
than a cap.
Everything in this entry runs on Solana devnet with test tokens that have
no value. One page of the older v1 exchange, `/launch/mainnet`, is a real
mainnet launchpad. It is not part of the entry and no page links to it.

## How it works, in short

1. **Index.** The index service polls CoinGecko's `/simple/price` for 25 issuer tokens, weights each by its 24 hour volume, drops stale and outlying quotes, and publishes one price per company with a confidence: the gap between the index and the furthest issuer it used.
2. **Post.** keeper-v2 posts the index to a price board in the MagicBlock rollup. Above 1% confidence the program refuses the price, and that market takes no new positions.
3. **Fund.** A trader takes test USDC from the faucet, then opens an account and deposits into the vault of the equinox-v2 program on Solana devnet.
4. **Trade.** Orders match on a book in the rollup. One approval turns on one-click trading with a session key that cannot withdraw, and required margin rises with confidence, from 10% at zero to 100% at 1%.
5. **Settle.** Checkpoints commit accounts, markets and the board back to Solana, and withdrawals are paid there.

```mermaid
flowchart TB
  WAL["Trader wallet"]
  TERM["/v2 terminal"]
  DASHB["Dashboard and docs"]
  subgraph CF["Cloudflare Workers"]
    SITE["equinox"]
    MAPI["stockstream-market-api"]
    DASH["longtail-equinox"]
  end
  CG["CoinGecko API"]
  subgraph VM["Azure VM, Singapore"]
    IDX["Index service"]
    KEEP["keeper-v2"]
    BOTS["Quote bot and flow bot"]
  end
  subgraph ER["MagicBlock rollup devnet-as"]
    BOARD["Price board"]
    BOOK["Markets, books, accounts"]
  end
  subgraph L1["Solana devnet"]
    PROG["equinox-v2 and the vault"]
  end
  WAL -- "connects" --> TERM
  TERM -- "pages" --> SITE
  TERM -- "test funds" --> MAPI
  DASHB -- "pages" --> DASH
  DASH -- "/v1/index" --> IDX
  CG -- "/simple/price" --> IDX
  IDX -- "index quote" --> KEEP
  KEEP -- "PostPrice" --> BOARD
  KEEP -- "fills, funding, checkpoints" --> BOOK
  BOTS -- "test orders" --> BOOK
  WAL -- "orders, withdrawals" --> BOOK
  WAL -- "account, deposit, session" --> PROG
  BOOK -- "commits, payouts" --> PROG
```

More diagrams, covering the user journey, the data path, the program and the deployment, are in [the docs hub](docs/v2/README.md) and on the site at https://equinox.ansht.in/docs.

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
  legal claims. On 14 Dec 2026 at 11:47 UTC the farthest issuer was 25.2%
  from the index. The keeper posts a confidence as the index quotes it or
  not at all, so it posts no OpenAI price, and the terminal says "Closed to
  new positions: issuers disagree by N%".
- **OpenAI's index has two levels, and the earlier cap hid that.** In the
  24 hours before the rollout of 14 Dec 2026 its 1,428 one-minute points
  fell in two groups, 821 in the lower and 607 in the upper, with 11 moves
  from one group to the other. The upper group lies 16% to 27% above the
  lower. After the rollout the index rose 23% within a minute at 14:11 UTC
  (five issuers, then three) and was back by 14:16 UTC. At 14:32 UTC two
  issuers quoted within 0.2% of each other and the other three quoted 21%
  to 26% above them, so the weighted median can land in either group.
  Until the rollout the index service capped the confidence it reported at
  0.9% of the price. The gap never showed, and the market stayed tradable.
  Uncapped, the same gap reads 26% and the market is closed.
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
  default is 150 test USDC a side). All open interest belongs to operator
  test wallets. The LP vault is not used: it takes no public deposits until the
  program enforces post-only for its strategy key.
- **No liquidation has happened on devnet yet.** The rule is in the
  program and its tests: when equity falls below maintenance margin, anyone
  may close half of the position for a fee of up to 1% of what is closed.
- **The fee payer is topped up by hand.** Each checkpoint costs the
  exchange 0.001 SOL per account it commits. A withdrawal request charges
  the same payer directly, so anyone can drain it with small requests, and
  an automatic refill would only feed that. The operator's health check
  reports a payer that falls faster than the keeper's budget explains. The
  fix needs a program upgrade.
- **Five abandoned test accounts** from aborted runs of the live check each
  hold a small Anthropic position. Their keys were not saved, so they are
  written, and paid for, at every checkpoint.

## Deployed state (14 Dec 2026, 23:25 UTC)

This block is the only part of this page that says what is running. The
rest describes the code at this commit. Each reading below was taken from
the public endpoints, the rollup or Solana devnet at the time it names.
Every time in this block is on 14 Dec 2026 unless it names another day.
Which commit each service runs, the times of the deployments, the Worker
versions and the rollback ids are the operator's record. They are kept in
the working repository's runbook and were not read again for this block.

- **The site** at <https://equinox.ansht.workers.dev> serves the build of
  the working repository's commit `de685a3`, by the operator's record of a
  deployment at 23:07 UTC, the fourth site deployment of the day. At
  23:25 UTC `/v2` loaded the chunk `v2-terminal-DmvN9qGx.js`. Read on
  the live pages at 23:16 UTC and in headless Chrome at 23:19 UTC: the
  navigation lists one page, "Trade". A phone's menu adds "Settings" and
  "Docs". Both "Equinox Index" links on `/v2` open the dashboard at
  <https://equinox.ansht.in/index>. The price line ends with "Data by
  CoinGecko API". The market header says "settles in test USDC". The
  header's Explorer icon opens the v2 program, and "Docs" opens the public
  repository's README. `/launch` carries "v1 is retired on devnet" and no
  link to `/launch/mainnet`. The terminal's chunk holds the payout
  sentence that begins "Paid in seconds when the last checkpoint and your
  deposits since cover it", and no longer "After the next checkpoint".
- **The index dashboard and the v1 docs site** were last deployed at 18:23
  UTC, by the operator's record. At 23:17 UTC the dashboard's page was
  `services/index/public/index.html` of this commit, byte for byte. It
  holds the rule that prints "No current price" for a board post 24 hours
  old or older. At 23:17 UTC the docs site said that it documents v1, and
  its "Open app" went to `/v2`.
- **OpenAI is closed to new positions.** At 23:16 UTC the index service
  reported "Issuers disagree by 33.8% (limit 1.0%)" and `tradable: false`,
  and the board's mode was reduce-only. The keeper posts no OpenAI price,
  so the board still holds the post of 14:08:28 UTC, with a confidence of
  0.90%, and it is stale. That post is 24 hours old at 14:08 UTC on
  15 Dec 2026. If the market is still closed then, the terminal's market
  header, the home page and the dashboard's board card stop showing it as
  a price. The site's rule for that was read in its live bundle at 23:20
  UTC.
- **Anthropic carries the 0.5% single-source haircut**
  (`confidenceBasis: "single-source floor"` at 23:16 UTC), which makes its
  initial margin 20% (5x).
- **SpaceX and Tesla are posted as before.** At 23:16 UTC their board
  posts were 0 to 1 s old, and their index confidences were 0.08% and
  0.17% of the price.
- **Charts hold the hours since 14:08:29 UTC on 14 Dec 2026.** Restarting
  the index service then emptied its history. It refills at one point a
  minute: at 23:17 UTC the history route returned 546 points for a market,
  the first at 14:08:29 UTC. The service keeps 24 hours at most, so that
  first point leaves the history at 14:08 UTC on 15 Dec 2026, and a chart
  read later starts 24 hours before its reading.
- **A live run with a new wallet** (`scripts/e2e/v2.mts`) passed at 23:13
  UTC against this build, by its log: 29.8 seconds and 8 wallet prompts
  from a new wallet to a paid withdrawal, with OpenAI read as "Closed to
  new positions: issuers disagree by 35.1%". The operator ran it. Its
  transactions were read again at 23:18 UTC on Solana devnet and on the
  rollup, and each is finalized without an error. The wallet is
  [`9yGd4bsg…`](https://explorer.solana.com/address/9yGd4bsgVs1Y4tZGRCXvudxmrRFhygn9wX8B2yowdvPS?cluster=devnet).
  The
  [faucet sent 1,000 test USDC](https://explorer.solana.com/tx/5w6MnRhak6pEBLGUeG7HBbd8cb3fXCyPBgMKrZhvLqatGW85j2FjVUkLxnBGUEiWDpm8FJB3khauzTjRD7Zaz3BA?cluster=devnet)
  and 0.015 SOL at 23:13:35 UTC, the wallet
  [opened its account](https://explorer.solana.com/tx/3gydFqzYz4iDLBXuf6amcaKENy66mX48HPRHjkBSKLwwfmzogsF5Fejjdmhww5BKqevvamDDBUpT6ToQVstohHZ4?cluster=devnet)
  and
  [deposited 200 test USDC](https://explorer.solana.com/tx/KkwCJw7W1Q3uDUj9hYpkLaBHmiaoHAuj3hVoGHKkZDi3roM2aYf6Ln1dVaNRWWvGVNNWyYohnptbWV3QMP8vRSC?cluster=devnet),
  and a
  [withdrawal of 25 test USDC was paid](https://explorer.solana.com/tx/5rW8kvweqSFaa894nVfM8b1gq7ww1W1W1ETb4mHpuqjcDEC1sRSWScyRVavPVWEZCyNCEWtRpT4zUJhDTHAHZWFh?cluster=devnet)
  at 23:13:51 UTC in a transaction signed by the rollup's validator. The
  wallet's token balance went from 800 to 825 test USDC. The two trades,
  the one-click order and cancel, and the withdrawal request are five
  rollup transactions. Earlier runs passed at 14:22 UTC and at 18:25 UTC
  against earlier site builds of that day.
- **v1 still runs.** `api.ansht.in/v1/mm/status` answered `running: true`
  at 23:17 UTC. `/pre-ipo` reads it, so stopping it waits until after the
  hackathon deadline.
- **The keeper's public status** is not served:
  `https://api.ansht.in/v2/status` answered 404 at 23:17 UTC.
- **An older index page is still served** at `https://api.ansht.in/index`,
  on the index service's host. Neither `/v2` nor the home page links to
  it now. At 23:19 UTC it printed "healthy" for OpenAI while the market
  was closed.
  The current dashboard is <https://equinox.ansht.in/index>. Redirecting
  the older page is a change on that host, and it is not done.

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
  before its lockup ends, about 27 May 2027. That is 23 ids. The other 2
  are SpaceX pre-IPO wrappers, which the dashboard shows beside the index
  and the SpaceX index does not use. The baskets leave out Tessera's SpaceX
  token, because its share-to-token ratio is unknown. The dashboard says so
  under the SpaceX tables.
- An issuer more than 3 scaled median absolute deviations and more than 1%
  from the median is rejected. Below quorum the index is marked degraded
  and the keeper stops posting it.
- The key stays on the server, travels only in its header and is never
  logged. Polling defaults keep each plan inside its quota: 60 s without a
  key, 300 s on a demo key (8,640 calls in 30 days against 10,000), 30 s on
  a paid key.
- The index service keeps quotes and history in memory for 24 hours at
  most. That limit is the service's own. On devnet the keeper also posts
  the index to the rollup's price board, and each checkpoint commits the
  board to Solana, where the transaction stays. A closed market's last
  price stays on the board until the next post: OpenAI's is from 14 Dec
  2026, 14:08 UTC. Positions, PnL and funding are computed from those
  prices and kept in the accounts. The terminal's market header, the home
  page and the dashboard's "v2 board price" card show a board price for
  24 hours after its post and not after. The card then reads "No current
  price". The API's `board.price` field still returns the number at any
  age, with `ageS` and `stale` beside it. A held position's index price
  and PnL still use the board.
- Attribution: the dashboard's footer reads "Data by CoinGecko API", linked
  to coingecko.com, and each card that lists quotes carries a "Powered by
  CoinGecko" link. The terminal reads "Data by CoinGecko API" on its price
  line, which wraps and stays in view at every width. The home page reads
  it in the first screen. Every API response carries both strings in
  `attribution`.

The maths, the HTTP routes and an offline replay are in
[`services/index/README.md`](services/index/README.md).

Data by [CoinGecko API](https://www.coingecko.com/en/api).

## How Solana is used

- **A Pinocchio program on Solana devnet**
  ([`programs/equinox-v2`](programs/equinox-v2/README.md),
  `CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ`). It holds one vault of
  test USDC for the exchange and one cross-margin account per trader.
- **Deposits** are Solana token transfers into the vault. **Withdrawals**
  are requested in the rollup and paid on Solana by `PayWithdrawal`, capped
  by the last complete checkpoint plus deposits since. The rollup sends it
  as an action after it commits the request. Anyone can send it again, and
  the keeper does after a checkpoint.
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

The design is in [`docs/v2/architecture.md`](docs/v2/architecture.md) and
the measured cost in [`docs/v2/cost.md`](docs/v2/cost.md).

## Setup

Requires Node **24.10+** and npm **11.19+**.

```bash
npm install
npm run dev
```

`npm run dev` serves <http://localhost:3000>, and the terminal is at `/v2`.

Local development talks to the devnet deployment. It starts no validator
and no rollup. The `/v2` terminal needs no configuration: its endpoints
default to devnet ([`features/v2/config.ts`](features/v2/config.ts)), and
orders are enabled outside production builds.

The index service has no dependencies to install:

```bash
cd services/index
node src/server.ts
npm run demo
```

`node src/server.ts` serves <http://127.0.0.1:8787> and uses CoinGecko
without a key. `npm run demo` runs an offline replay with invented quotes.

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

- `npm run dev` starts the Next.js development server.
- `npm run lint` runs ESLint.
- `npm test` runs the unit tests of the frontend, the clients and the keeper.
- `npm run check:secrets` scans tracked files and bundles for secret patterns.

```bash
npm run dev
npm run lint
npm test
npm run check:secrets
```

| Check | Command |
|---|---|
| Index service tests | `cd services/index && node --test "test/*.test.ts"` |
| Keeper tests | `npx vitest run services/keeper-v2` |
| v2 program tests (needs `target/deploy/equinox_v2.so`, built by `npm run build:equinox-v2`) | `cargo test -p equinox-v2 --features runtime-tests` |
| Live check of `/v2`: new wallet, faucet to paid withdrawal | `SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts` |
| Offline index replay in Chrome | `node scripts/e2e/index.mts` |

The live check of `/v2` writes a new wallet key under
`~/.config/solana/eqv2-journey` on the machine that runs it, draws test
funds from the operator's faucet and sends devnet transactions.

The working repository also runs browser specs of the terminal on canned
replies, the market API's tests and the deployment commands. The public
copy leaves those out.

## Screenshots

| The v2 terminal, priced by the index | The index: the issuers' tokens, their weights and what was left out |
|---|---|
| ![Equinox v2 terminal on ANTHROPIC-PERP](docs/screenshots/08-terminal.png) | ![The live SpaceX index on the dashboard, 1,280 px wide](docs/screenshots/09-index-live.png) |
| | ![The live SpaceX index on a phone screen, 390 px wide](docs/screenshots/10-index-live-phone.png) |

The terminal screenshot is the live site at
<https://equinox.ansht.workers.dev/v2>, signed out, in a window of 1,440
by 900 px, taken on 14 Dec 2026 at 23:19 UTC. Its chart's time axis is in
UTC. The two index screenshots are the live dashboard at
<https://equinox.ansht.in/index?symbol=SPACEX>, taken in headless Chrome
on 14 Dec 2026 at 22:32 UTC: the whole page at 1,280 px wide, and the
first screen of a window of 390 by 844 px. Their prices are the CoinGecko
quotes the index held at that minute.

## Built from 1 Dec 2026

At its commit `22583c5` of 14 Dec 2026 the working repository had 725
commits. 633 are from 15 Sep to 28 Nov 2026 and built the original exchange
(v1). The other 92, from 3 to 14 Dec 2026, are the hackathon work
(`git log --since=2026-12-01` there). The public copy carries the files and
not that history. None of the paths in the first list existed on 28 Nov,
apart from the health-check script, whose v2 half is new.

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
  `services/keeper-v2`, from 3 Dec): price posts from the index, fills,
  funding, liquidations, checkpoints with a daily budget, and payouts.
- **The `/v2` terminal** (`features/v2`, from 8 Dec): the order preview,
  one-click trading, the v2 faucet in the market API, and the live check
  `scripts/e2e/v2.mts`.
- **Operations** (`scripts/v2`, and in the working repository the VM unit
  files and the v2 half of the health-check script): deploy and close
  scripts, the health check that reads the fee payer from the rollup, and
  tracked unit files.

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
| **Price source** | Pyth for TSLA, one issuer (PreStocks) for the others | the issuers' tokens, through the index |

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
site at this commit treats it as retired on devnet. The home page and the
navigation do not link to `/trade`. The navigation lists one page, "Trade"
(`/v2`): not `/launch`, `/pre-ipo`, `/portfolio` or `/activity`. The home
page's footer links `/launch` as "Launchpad (v1, retired)". The v1 pages
that remain (`/trade`, `/launch`, `/pre-ipo`, `/portfolio`, `/activity`,
`/settings`) open by their address and carry a notice. Some still link to
each other: the header's gear opens `/settings`, a signed-in wallet's
drawer opens `/portfolio` and `/activity`, and `/portfolio`, `/settings`
and `/pre-ipo` link to `/trade`. The market API's v1 jobs and v1 faucet run
only while `V1_JOBS` is `on`. The numbers below were measured while it ran.

| | |
|---|---|
| **Order lands in a rollup block** | 10 ms blocks; median 8 ms, 99% under 20 ms (measured on 28 Nov 2026 at the market maker, beside the rollup) |
| **Settled on Solana** | at the keeper's commit, every 6 hours, or with a withdrawal |
| **Wallet prompts** | one, to derive the trading key |
| **Markets** | TSLA-PERP (Pyth) · OPENAI-, ANTHROPIC-PERP (PreStocks) |
| **Accounts delegated per market** | 27: core, 18 book pages, 4 seat shards, 4 event shards |
| **Also in v1** | token launches on Meteora Dynamic Bonding Curves, pre-IPO baskets, sign-in through Privy |

- **`/launch` lists leftover test tokens.** They are devnet tokens from
  v1's test runs, priced in test USDC, and the page says so.
- **`/launch/mainnet` is a real mainnet page.** It is v1's launchpad on
  Solana mainnet, and anything signed there spends real SOL and USDC. It is
  not part of this entry. It stays reachable by its address, carries a
  notice, and no page links to it.
- **The [v1 docs site](https://equinox-docs.ansht.workers.dev)** describes
  v1 only.

Its checks: `cargo test --manifest-path programs/equinox/Cargo.toml` and
`cd services/market-maker && cargo test`.

## Repository map

| Path | Owns |
|---|---|
| [`services/index/`](services/index/README.md) | Equinox Index: one price per company from the issuers' tokens (CoinGecko), API and dashboard. |
| [`programs/equinox-v2/`](programs/equinox-v2/README.md) | The v2 program: one vault, cross-margin accounts, rollup-only book, checkpoints, funding, liquidation, LP vault, sessions. |
| `services/keeper-v2/`, `clients/equinox-v2/` | The keeper (prices, fills, funding, liquidations, checkpoints, payouts) and the TypeScript client. |
| `features/v2/`, `app/`, `components/`, `lib/` | The `/v2` terminal, the home page, wallet and sign-in. |
| `workers/` | Market API on Cloudflare Workers and D1: the v2 faucet, and the v1 routes. The public copy holds a few of its source files, not the whole Worker. |
| `scripts/v2/`, `scripts/e2e/` | Operator scripts (dry run unless `--send`) and the live checks. |
| [`docs/v2/`](docs/v2/architecture.md) | The v2 architecture and the [measured cost](docs/v2/cost.md). |
| `programs/equinox/`, `clients/equinox/`, `services/market-maker/`, `features/trading/` | v1: the program, its client, the market maker and the terminal. |
| [`config/`](config/equinox-deployment.json) | v1: the deployment manifest. |

The public copy of this repository, `longtail-equinox-index`, is a subset.
It leaves out the operator's runbook and status record, the VM unit files,
the browser specs, the v1 documents and the v1 docs site.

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

The price board, the order book and the rollup's transactions are read
from MagicBlock's public devnet rollup RPC. An Explorer link into the
rollup, such as the dashboard's "account" link, first asks "Connect to an
unknown RPC server?" and names `devnet-as.magicblock.app`. Choose Connect.
