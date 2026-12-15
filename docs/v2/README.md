# Equinox docs

Equinox is a perpetual futures exchange on Solana devnet for four
companies: OpenAI, Anthropic, SpaceX and Tesla. Each market is priced by
the Equinox Index, one price per company built from the issuers' tokens for
that company on the CoinGecko API. Traders sign with their own wallet and
trade test USDC, which has no value. The order book, margin and funding run
in a MagicBlock Ephemeral Rollup, and money stays in one vault on Solana
devnet.

This page is the map of the whole system, end to end. Every fact on it
comes from the code and the documents of this repository. The deeper
documents are listed at the end.

| | |
|---|---|
| Trade on devnet | <https://equinox.ansht.workers.dev/v2> |
| Index dashboard | <https://equinox.ansht.in> |
| Replay an outlier | <https://equinox.ansht.in/index?symbol=SPACEX&inject=spacex-bstocks-tokenized-stock:1.45> |
| Offline sample replay (invented prices) | <https://equinox.ansht.in/sample/> |
| Index API | `https://api.ansht.in/v1/index` |
| Source | <https://github.com/Ansh-699/longtail-equinox-index> |

Data by [CoinGecko API](https://www.coingecko.com/en/api).

## What it is

- **The Equinox Index** (`services/index`) reads every issuer token in each
  company's baskets with one CoinGecko call, drops stale quotes and
  outliers, and takes a volume-weighted median in which no issuer weighs
  more than a cap. Its confidence is the largest distance between the index
  and any issuer it used. Nothing caps it.
- **The v2 program** (`programs/equinox-v2`, Pinocchio) holds one vault of
  test USDC and one cross-margin account per trader on Solana devnet. The
  book, margin checks, funding and liquidation run in the rollup.
  Checkpoints commit the rollup's accounts back to Solana.
- **The keeper** (`services/keeper-v2`) posts the index into the rollup's
  price board, consumes fills, cranks funding, liquidates, runs checkpoints
  and pays out withdrawals that wait for a checkpoint.
- **Two operator test bots** (`scripts/v2/quote-bot.mjs`,
  `scripts/v2/flow-bot.mjs`) give the devnet book liquidity. Every order and
  fill they make is between operator test wallets.
- **The terminal** (`features/v2`, served at `/v2`) is where a trader gets
  test funds, opens an account, deposits, trades and withdraws.

## System overview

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

The browser never calls CoinGecko. The index service on the VM is the only
caller, and the dashboard Worker and the terminal read the index from it
through `api.ansht.in`.

## End to end

### A trader's journey

```mermaid
sequenceDiagram
  autonumber
  actor Trader
  participant Term as Terminal
  participant MAPI as Market API
  participant L1 as Solana devnet
  participant ER as Rollup
  participant Keeper as keeper-v2
  Trader->>Term: Connect a devnet wallet
  Term->>MAPI: POST /v1/faucet
  MAPI-->>Trader: 1,000 test USDC and devnet SOL
  Trader->>L1: OpenAccount, signed
  Trader->>L1: Deposit test USDC, signed
  Trader->>ER: PlaceOrder, signed
  ER-->>Term: Fill, position, margin
  Trader->>L1: OpenSession for 24 hours
  Term->>ER: Orders signed by the session key
  Keeper->>ER: Fills and funding
  Trader->>ER: RequestWithdrawal, signed
  ER->>L1: Commit ticket, then pay
  L1-->>Trader: Test USDC paid
```

- **Test funds.** The faucet mints 1,000 test USDC once a day per wallet
  and sends a little devnet SOL to a wallet that has almost none.
- **One account margins all four markets.** Opening it and depositing are
  Solana transactions signed by the wallet.
- **Orders** are market, limit or post-only, from 0.01 share. The ticket
  shows the projected fill, average price and unfilled amount before the
  wallet signs. `PlaceOrder` matches up to 8 fills. The taker settles at
  once, and makers settle when `ConsumeEvents` applies their fills.
- **One-click trading** is a session account on Solana. Its key can place
  and cancel orders for one owner until it expires. It can never withdraw.
- **Withdrawals** are requested in the rollup and paid on Solana by
  `PayWithdrawal`, capped by the last complete checkpoint plus deposits
  since. Inside that cap the payment lands in seconds. Anything above it,
  such as profit made since, is paid after the next checkpoint.

### From CoinGecko to Solana

```mermaid
sequenceDiagram
  participant CG as CoinGecko
  participant IDX as Index service
  participant Keeper as keeper-v2
  participant Prog as Program in rollup
  participant Board as Price board
  participant L1 as Solana devnet
  loop each poll, 30 to 300 s
    IDX->>CG: /simple/price, 25 ids
    CG-->>IDX: usd, volume, last update
    IDX->>IDX: filter, weighted median
  end
  loop each tick, 1 s
    Keeper->>IDX: GET /v1/index/SYMBOL
    IDX-->>Keeper: price, confidence, asOf
    alt degraded, old or over 1 percent
      Keeper->>Keeper: post nothing
    else fresh and inside the limit
      Keeper->>Prog: PostPrice
      Prog->>Board: write if the checks pass
    end
  end
  Keeper->>Prog: checkpoint
  Prog->>L1: commit accounts, markets, board
```

The keeper uses only `price`, `confidence`, `asOf` and `degraded` from the
index. It posts the confidence as the index quotes it or not at all. A jump
larger than the program's move cap is followed in capped steps.

## On chain

### Program and fixed accounts (devnet)

| | |
|---|---|
| equinox-v2 program | `CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ` |
| Price board (in the rollup) | `86Rz6xuTKUbTxrtQ4uXgQdkbkSRPSpYSe3NZhXsBbFNM` |
| Checkpoint account, the rollup's fee payer | `33NLiHTTPVTvQcBqJNzM4MKDtzZ6fNUNFauiybkBxigS` |
| Rollup | MagicBlock `devnet-as` (Singapore), `https://devnet-as.magicblock.app` |
| Rollup validator | `MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57` |
| Quote bot wallet (operator test wallet) | `4isF48uERx2oFFYpkC7dKfzpMzSNgJ5aTmyDXtrmTf4b` |
| Board slots | OpenAI 0, Anthropic 1, SpaceX 2, Tesla 3 |

The program is Pinocchio, `no_std`, with no allocator. Its id comes from
`build.rs`: `EQUINOX_V2_PROGRAM_ID` if set, else the devnet id above.

### Accounts

| Account | Seeds | Size | Where |
|---|---|---|---|
| `Exchange` | `"exchange"` | 424 | Solana only, read in the rollup |
| vault (SPL token account) | `"vault"` | 165 | Solana, authority `"vault-authority"` |
| `Receipt` | `"receipt", owner` | 96 | Solana only, never delegated |
| `UserAccount` | `"user", owner` | 640 | delegated |
| `WithdrawTicket` | `"ticket", owner` | 80 | delegated, committed on every request |
| `Checkpoint` | `"checkpoint"` | 80 | delegated, also the fee payer for commits |
| `PriceBoard` | `"prices"` | 3,600 | delegated, 64 slots of 56 bytes |
| `Market` | `"market", index u16 LE` | 256 | delegated, sponsors its book accounts |
| book page | `"book", market, side u8, page u8` | 10,184 | rollup only (ephemeral) |
| fill ring | `"fills", market` | 9,920 | rollup only (ephemeral) |
| `LpConfig` | `"lp-config"` | 576 | Solana only, read in the rollup |
| `TradingSession` | `"session", owner, key` | 104 | Solana only, read in the rollup |
| insurance and LP vault | `UserAccount` of the PDA `"insurance"` or `"lp-vault"` | 640 | delegated like any user |

A market is one delegated account plus nine ephemeral ones: 8 book pages
and a fill ring. No balance is stored in the ephemeral accounts, so a
rollup reset can lose resting orders but never balances.

### Instructions

| # | Instruction | Runs on | Signed by | What it does |
|---|---|---|---|---|
| 0 | `InitExchange` | Solana | admin | Creates the exchange and the vault, sets fees and the rollup validator |
| 1 | `SetRoles` | Solana | admin | Sets admin, guardian, two reporters, keeper and fees |
| 2 | `SetPause` | Solana | admin or guardian | Pauses deposits, trading or withdrawals |
| 3 | `InitSingletons` | Solana | admin | Creates the checkpoint and the price board |
| 4 | `OpenAccount` | Solana | owner | Creates the receipt, the account and the withdrawal ticket |
| 5 | `Deposit` | Solana | owner | Moves test USDC into the vault |
| 6 | `ListMarket` | Solana | admin | Lists a market: tick, lot, margins, leverage, open interest cap |
| 7 | `SetMarket` | rollup | admin | Changes a market's mode and risk limits |
| 8 | `CreateBook` | rollup | payer | Creates a book page or the fill ring |
| 9 | `ReinitBook` | rollup | keeper | Moves a book to a new epoch, voiding older orders |
| 10 | `PostPrice` | rollup | reporter | Writes an index price to the board after the checks below |
| 11 | `PlaceOrder` | rollup | owner or its session key | Limit, IOC or post-only, up to 8 fills |
| 12 | `CancelOrder` | rollup | owner or its session key | Cancels a resting order |
| 13 | `ConsumeEvents` | rollup | anyone | Applies maker fills from the ring |
| 14 | `BeginCheckpoint` | rollup | keeper | Locks the books for a checkpoint |
| 15 | `CheckpointUser` | rollup | anyone | Writes one account's withdrawable limit and commits it |
| 16 | `FinishCheckpoint` | rollup | keeper | Commits the board, the markets and the checkpoint last |
| 17 | `RequestWithdrawal` | rollup | owner | Debits collateral, commits the ticket with a payout action |
| 18 | `PayWithdrawal` | Solana | anyone | Pays the owner's token account, capped |
| 19 | `UpdateFunding` | rollup | anyone | Funding crank |
| 20 | `OpenFund` | Solana | admin | Opens the insurance or the LP vault account |
| 21 | `Liquidate` | rollup | anyone (liquidator) | Partial liquidation below maintenance margin |
| 22 | `SetLpConfig` | Solana | admin | Sets the LP strategy key and limits |
| 23 | `LpDeposit` | rollup | owner | Deposits into the LP vault |
| 24 | `LpRequestRedeem` | rollup | owner | Asks to redeem LP shares |
| 25 | `LpRedeem` | rollup | owner | Redeems LP shares after the delay |
| 26 | `OpenSession` | Solana | owner | Creates a session key, at most 7 days, place and cancel only |
| 27 | `CloseSession` | Solana | owner | Ends a session |
| 28 | `ReleaseAccount` | rollup | owner | Commits and undelegates an account |
| 29 | `CloseAccount` | Solana | owner | Closes the account and pays back what it holds |
| 30 | `CloseBooks` | rollup | admin | Closes a market's pages and ring |
| 31 | `CloseMarket` | Solana | admin | Closes a market |

The first data byte is the instruction number. Accounts, data layouts and
compute units are in
[`programs/equinox-v2/README.md`](../../programs/equinox-v2/README.md).

### The checks on every price

- **Confidence.** `PostPrice` refuses a confidence above 1% of the price
  (`src/oracle.rs`, `MAX_CONFIDENCE_DIVISOR`).
- **Move cap.** A post may move the price at most 0.5% plus 0.1% for every
  second since the previous post, and never more than 10%.
- **Publish time.** A post must be newer than the previous one and at most
  2 s ahead of the clock.
- **Staleness.** A price more than 10 s old is stale (`src/risk.rs`,
  `MAX_PRICE_AGE`).
- **Leverage.** Allowed leverage falls as confidence widens: 10x at zero,
  1x at 1%. A single-source market carries a 0.5% policy haircut, so its
  most is 5x.

### A market's price slot

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Fresh: first post
  Fresh --> Fresh: accepted post
  Fresh --> Stale: 10 s without a post
  Stale --> Fresh: post at 0.8 percent or less
  note right of Stale
    No new positions, funding paused.
    Holders cannot withdraw, open positions
    or be liquidated until a fresh post.
  end note
```

The keeper posts a stale slot again only at 0.8% or less, so a market at the
limit does not flap. OpenAI is closed to new positions this way while its
five pre-IPO wrappers disagree by more than 1%.

### A withdrawal

```mermaid
stateDiagram-v2
  [*] --> Requested: RequestWithdrawal debits collateral in the rollup
  Requested --> Committed: the ticket is committed to Solana
  Committed --> Paid: PayWithdrawal, amount inside the cap
  Committed --> Waiting: amount above the cap
  Waiting --> Paid: next checkpoint, then the keeper sends PayWithdrawal
  Paid --> [*]
```

The cap is the last complete checkpoint's limit plus deposits since, less
what was already paid. Anyone may send `PayWithdrawal` again, and it pays
only the owner's token account. Checkpoints asked for by a withdrawal are at
least 5 minutes apart and limited per day; otherwise they run within 12
hours.

## CoinGecko usage

| Endpoint | When | What it decides |
|---|---|---|
| `/simple/price` with `vs_currencies=usd`, `include_24hr_vol=true`, `include_last_updated_at=true` | every poll: 60 s without a key, 300 s on a demo key, 30 s on a paid key | `usd` is each issuer's price. `usd_24h_vol` weights the median. `last_updated_at` drops stale quotes and gives the index its age (`asOf`). |
| `/search` and the `tokenized-pre-ipo-stocks` category | once, by hand | found the 25 ids in [`services/index/baskets.json`](../../services/index/baskets.json) |

- **One call covers everything.** One batched `/simple/price` call per poll
  reads every token in every basket: 25 ids.
- **Baskets.** SpaceX uses 6 listed-stock tokens (4 needed). Tesla uses 6
  (4 needed). OpenAI uses 5 pre-IPO wrappers (3 needed). Anthropic uses 1
  PreStocks claim now and ramps to 5 listed-stock tokens over the 30 days
  before its lockup ends, about 27 May 2027. The other 2 ids are SpaceX
  pre-IPO wrappers that the dashboard shows beside the index.
- **Filters.** A basket accepts quotes up to 900 s old, or 3,600 s for
  pre-IPO wrappers. An issuer more than 3 scaled median absolute deviations
  and more than 1% from the median is rejected. Below quorum the index is
  degraded and the keeper stops posting it.
- **Plans and the key.** No key uses the public API (about 5 calls a minute
  per IP). `COINGECKO_API_KEY` alone is a demo key, sent as the
  `x-cg-demo-api-key` header. `COINGECKO_PLAN=pro` sends it as
  `x-cg-pro-api-key` to the pro base. The key stays on the server, travels
  only in its header and is never logged. The demo default of 300 s is
  8,640 calls in 30 days against a quota of 10,000.
- **Errors.** 429 and 5xx answers are retried with exponential backoff,
  honouring `Retry-After`. On failure the last prices are kept, they age,
  and the index turns degraded when they pass the basket's maximum age.
- **Cache terms.** The index service keeps quotes and history in memory for
  24 hours at most. The dashboard Worker rejects a snapshot from the
  reporter that is more than three minutes old and drops history at the
  24-hour boundary. On devnet the keeper also posts the index to the
  rollup's price board, and each checkpoint commits the board to Solana,
  where the transaction stays. Mainnet use would need an independent
  settlement source or an agreement covering storage and redistribution of
  the index.
- **Attribution.** The dashboard's footer reads "Data by CoinGecko API",
  linked to coingecko.com, and each card that lists quotes carries a
  "Powered by CoinGecko" link. The terminal reads "Data by CoinGecko API" on
  its price line. Every API response carries both strings in
  `attribution`.

## Off-chain services

| Service | What it does | Where it runs | Status |
|---|---|---|---|
| Index service (`services/index/src/server.ts`) | Polls CoinGecko, computes the four indexes, serves the API, reads the board every 2 s | VM unit `equinox-index`, behind Caddy at `api.ansht.in` (`/v1/index*`, `/index`) | `GET /healthz`: 200 while CoinGecko answered within three polls, else 503 |
| Dashboard Worker (`services/index/src/edge.ts`) | Serves the dashboard, the sample replay and these docs at `/docs`. Recomputes exclusions and replays with the same index code and reads the board itself | Cloudflare Worker `longtail-equinox` at `equinox.ansht.in` | `GET /v1/index` |
| keeper-v2 (`services/keeper-v2`) | Prices, fills, funding, liquidations, checkpoints with a daily budget, payouts every 15 s | VM unit `equinox-keeper-v2` | `GET /status` and `GET /status/public` on its status port, local to the VM; 503 when unhealthy |
| Quote bot (`scripts/v2/quote-bot.mjs`) | One post-only bid and one post-only ask per market around the index: 150 test USDC a side, 40 bps, re-quoted every 5 s when the index moved | VM unit `equinox-quote-bot-v2`, markets Anthropic, SpaceX, Tesla | its log |
| Flow bot (`scripts/v2/flow-bot.mjs`) | A post-only ladder outside the quote bot's spread from one operator test wallet, and small IOC orders from three others every 1 to 3 s | VM unit `equinox-flow-bot-v2` | its log |
| Health check (`scripts/health-check.mjs`) | Every minute: keeper down or unhealthy, payer runway under 3 days, a payer falling faster than the keeper's budget explains, an old checkpoint while users are due | VM timer `equinox-health.timer` | alerts to a webhook, or prints |
| Market API (`workers/`) | The v2 faucet, `POST /v1/faucet` | Cloudflare Worker `stockstream-market-api` | |
| Site (`app/`, `features/v2`) | The home page and the `/v2` terminal | Cloudflare Worker `equinox` at `equinox.ansht.workers.dev` | |

The keeper's public status is meant to be served as
`https://api.ansht.in/v2/status`. On 14 Dec 2026 that route answered 404.

## Guards and failure modes

```mermaid
flowchart TD
  POLL["CoinGecko poll, retried on 429 or 5xx"] --> AGE{"Quote too old?"}
  AGE -- "yes" --> DROP["Issuer dropped"]
  AGE -- "no" --> OUT{"Outlier?"}
  OUT -- "yes" --> DROP
  OUT -- "no" --> QUORUM{"Quorum met?"}
  DROP --> QUORUM
  QUORUM -- "no, degraded" --> NOPOST["Keeper posts nothing"]
  QUORUM -- "yes" --> CONF{"Confidence at most 1 percent?"}
  CONF -- "no, not tradable" --> NOPOST
  CONF -- "yes" --> POST["Keeper sends PostPrice"]
  POST --> MOVE{"Inside the move cap?"}
  MOVE -- "yes" --> BOARD["Board updated"]
  MOVE -- "no" --> STEP["Refused, keeper steps toward it"]
  DOWN["Index service or keeper down"] --> NOPOST
  NOPOST -- "after 10 s" --> STALE["Slot stale: reduce only, funding paused, holders wait"]
```

| When | What happens |
|---|---|
| CoinGecko fails | The last prices are kept and age. Past the basket's maximum age the index is degraded and the keeper stops posting. |
| The index service is down | The keeper gets no quote and posts nothing, so after 10 s each market is stale. The dashboard Worker answers that the reporter is unavailable once its snapshot is three minutes old. |
| The keeper is down | No price posts, so the markets go stale after 10 s. The process exits after 60 s without a successful tick and systemd starts a fresh one. The health check reports a keeper that is down. |
| The board cannot be read | The API's `board` is null after 10 s without a successful read. |
| The rollup resets | Balances come back from the last complete checkpoint and later commits. Requested withdrawals are on the committed ticket. `ReinitBook` moves each book to a new epoch, which voids older resting orders. |
| The fee payer runs low | The keeper answers 503 and defers new checkpoints. Nothing refills the payer automatically, because `RequestWithdrawal` charges it directly and a refill would feed a drain. The fix needs a program upgrade. |
| A checkpoint would exceed the daily budget | An early checkpoint waits. The withdrawal is paid after the next cadence checkpoint, and the status shows `budgetBlocked`. |

## Deployment

### Topology

```mermaid
flowchart TB
  USER["Browser"]
  subgraph CF["Cloudflare"]
    SITE["Worker equinox"]
    DASH["Worker longtail-equinox"]
    MAPI["Worker stockstream-market-api"]
  end
  subgraph VM["Azure VM, Singapore"]
    CADDY["Caddy, api.ansht.in"]
    IDX["equinox-index"]
    KEEP["equinox-keeper-v2"]
    BOTS["quote and flow bot units"]
    HEALTH["equinox-health.timer"]
  end
  RPC["Rollup and Solana RPC"]
  USER -- "/ and /v2" --> SITE
  USER -- "/, /index, /docs" --> DASH
  USER -- "faucet" --> MAPI
  USER -- "index history" --> CADDY
  DASH -- "/v1/index" --> CADDY
  CADDY --> IDX
  KEEP -- "INDEX_URL" --> IDX
  HEALTH --> KEEP
  KEEP --> RPC
  BOTS --> RPC
  IDX -- "board reads" --> RPC
```

`equinox.ansht.in/v2` redirects to the terminal at
`equinox.ansht.workers.dev/v2`.

### Configuration

Variable names and what they are for. Values are never tracked.

- **Web app**: [`.env.example`](../../.env.example) at the root holds the
  public defaults and the empty names. `NEXT_PUBLIC_PRIVY_APP_ID` enables
  sign-in through Privy; a browser wallet works without it.
  `NEXT_PUBLIC_EQUINOX_INDEX_URL` is the index API the terminal reads.
- **Terminal, build time**: `NEXT_PUBLIC_EQV2_WRITES` (orders and
  withdrawals on in production), `NEXT_PUBLIC_EQV2_FAUCET` (shows "Get test
  funds"), `NEXT_PUBLIC_EQV2_L1_RPC`, `NEXT_PUBLIC_EQV2_ER_RPC`,
  `NEXT_PUBLIC_EQV2_VALIDATOR`. They are documented where they are read, in
  [`features/v2/config.ts`](../../features/v2/config.ts), and default to
  devnet.
- **Index service**: [`services/index/.env.example`](../../services/index/.env.example).
  `COINGECKO_API_KEY` and `COINGECKO_PLAN` pick the plan, `INDEX_POLL_S`
  the poll period, `HOST` and `PORT` the listener, `INDEX_CORS_ORIGINS` the
  browser origins allowed, `INDEX_HISTORY` the most points kept per company.
  Every one is optional.
- **Keeper**: `ER_RPC_URL` (rollup RPC), `VALIDATOR` (rollup validator),
  `L1_RPC_URL` (Solana RPC for payouts), `KEEPER_KEYPAIR` (the keeper and
  reporter key), `INDEX_URL` (the index API), `MARKETS_JSON` (the markets it
  posts), `TICK_MS`, `FUNDING_INTERVAL_SECONDS`,
  `CHECKPOINT_CADENCE_SECONDS`, `CHECKPOINT_NOTIONAL_AT_RISK`,
  `CHECKPOINT_MIN_GAP_SECONDS`, `CHECKPOINT_DAILY_BUDGET_LAMPORTS`,
  `STATE_DIR` (the spend ledger) and `STATUS_PORT`.
- **Bots**: command-line flags. The quote bot takes `--keypair`,
  `--markets`, `--spread-bps`, `--notional` and `--interval`. The flow bot
  takes `--maker`, `--takers`, `--levels`, `--notional`, `--every` and
  `--max-lots`. Both send nothing without `--send`.
- **Health check**: `KEEPER_V2_STATUS_URL`, `MIN_PAYER_RUNWAY_DAYS`,
  `MAX_CHECKPOINT_AGE_S`, `ALERT_WEBHOOK`, `ALERT_REPEAT_S`, `V1_CHECKS`.

## Run it locally

Requires Node **24.10+** and npm **11.19+**.

```bash
npm install
npm run dev
```

`npm run dev` serves <http://localhost:3000>, and the terminal is at `/v2`.
Local development talks to the devnet deployment. It starts no validator
and no rollup.

The index service has no dependencies to install:

```bash
cd services/index
node src/server.ts
npm run demo
```

`node src/server.ts` serves <http://127.0.0.1:8787> and uses CoinGecko
without a key. `npm run demo` runs an offline replay with invented quotes.

## Tests and CI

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

The live check of `/v2` writes a new wallet key on the machine that runs
it, draws test funds from the operator's faucet and sends devnet
transactions.

CI is the `runtime-v2` job of
`.github/workflows/equinox-runtime.yml`. On a push that touches the v2
program, its client, the terminal, the index or the keeper, it runs the
index tests, the program's host tests, builds the program, runs the
runtime tests against the built `.so`, runs the client, keeper and terminal
tests with vitest, and checks the offline index replay in Chrome.

## Limits

- **Devnet only, test tokens only.** Test USDC has no value.
- **Liquidity is operator test bots.** All open interest belongs to
  operator test wallets. The LP vault takes no public deposits until the
  program enforces post-only for its strategy key, because that key can
  also take.
- **No liquidation has happened on devnet yet.** The rule is in the program
  and its tests: below maintenance margin anyone may close half of the
  position for a fee of up to 1% of what is closed.
- **A payout after a checkpoint has not paid anyone on devnet.** It is
  covered by tests and a dry run. Every devnet withdrawal so far was inside
  the cap and paid in seconds.
- **OpenAI is closed to new positions while its issuers disagree by more
  than 1%.** Its five pre-IPO wrappers are different legal claims.
- **A stale price freezes its holders.** An account holding a position in a
  stale market cannot withdraw, open positions or be liquidated until a
  fresh price is posted.
- **The fee payer is topped up by hand**, and many small withdrawal requests
  can drain it. The fix needs a program upgrade.
- **A rollup reset is reconciled by hand** if it drops a checkpoint after
  some account records landed.
- **Settlement prices come from the index.** Mainnet use would need an
  independent settlement source or an agreement covering storage and
  redistribution of the index.

## Deeper docs

- [`README.md`](../../README.md): what a trader can do, the deployed state
  and the measured times.
- [`services/index/README.md`](../../services/index/README.md): the index
  maths, the HTTP routes, the offline replay and the dashboard Worker.
- [`programs/equinox-v2/README.md`](../../programs/equinox-v2/README.md):
  modes, account layouts, every instruction, flows, invariants and compute
  units.
- [`docs/v2/architecture.md`](architecture.md): the design, what a rollup
  reset does, and the trust and audit boundaries.
- [`docs/v2/cost.md`](cost.md): what commits and checkpoints cost, as
  measured.
- `docs/v2/runbook.md`, `services/keeper-v2/README.md` and
  `deploy/vm/README.md`: the operator's runbook, the keeper's own notes and
  the VM unit files. They are kept in the working repository and are not in
  the public copy.
