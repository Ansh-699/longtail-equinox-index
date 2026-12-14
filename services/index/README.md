# Equinox Index

One price per company, built from every issuer's token for that company.

SpaceX, Anthropic and OpenAI trade on chain through several tokenized-stock
and pre-IPO wrappers: xStocks, bStocks, Ondo, Robinhood, Backpack, Republic,
PreStocks, Tessera and others. Each one is a different legal claim with its own
liquidity, and any one of them can print a bad price. A perp that reads one of
them inherits that risk. Elsewhere, one bad print from a single source
liquidated 484 traders. Equinox delisted SPACEX-PERP in October because its
only source had no SpaceX token.

This service reads every issuer at once, drops the stale and the outliers, and
publishes one price with its spread, its age and the issuers it used. The v2
keeper checks all four companies before posting prices on the rollup.

Built from 1 Dec 2026 for the Solana Foundation and CoinGecko hackathons. All
code under `services/index`, and its use in the market maker, the health check
and the trading terminal, was written in that window.

## How the index is computed

For each company, `baskets.json` lists a **listed** basket (tokens backed by
listed shares) and a **locked** basket (pre-IPO wrappers and claims on locked
shares), each with a weight cap, a quorum and a maximum source age.

1. Drop issuers with no price, or whose CoinGecko `last_updated_at` is older
   than the basket's `maxAgeS`.
2. Multiply by the issuer's `unit` (tokens per share).
3. Reject outliers: further from the median than 3 scaled median absolute
   deviations and more than 1% away.
4. Take the volume-weighted median, no issuer weighing more than `weightCap`.
5. Fewer issuers than `quorum` marks the index **degraded**.

Each result carries `price`, `spread` (half the range of the issuers used),
`confidence`, `asOf` (the oldest issuer used), `degraded`, its reasons, and
every issuer with its weight, the age of its quote, or the reason it was
dropped.

### Confidence

`confidence` is the largest absolute distance between the index and any issuer
price it used, after the stale filter, the outlier filter and the weights
above. It is in the unit of the price and nothing caps it. Half the range
would understate it: with two issuers the weighted median can sit on one of
them, a full range away from the other.

With fewer than two issuers there is nothing to measure, so `confidence` is
0.5% of the price. That figure is a policy haircut, and `confidenceBasis` says
which case applies: `"max deviation"` or `"single-source floor"`. `sources` is
the number of issuers used and `confidencePct` is the confidence as a
percentage of the price.

The v2 program refuses a price whose confidence is above 1% of it
(`programs/equinox-v2/src/oracle.rs`). `tradable` is true when the index is
not degraded and its confidence is at most 1% of the price. Otherwise
`pauseReason` gives the cause in a sentence, such as
`Issuers disagree by 12.4% (limit 1.0%)` or
`Index degraded (quorum: 3 of 4 issuers)`. Earlier versions clamped the
figure to 0.9% of the price, so the program's check could never trip.

For a scheduled conversion the confidence of the blend is the weighted sum of
the two baskets' confidences, with the same weights as the price. It is a
single-source floor only when every basket that counts is one.

Anthropic's PreStocks token is a claim on locked shares that converts 1:1 when
the lockup ends, about 27 May 2027. The Anthropic index tracks the locked
claim and ramps linearly to the
listed basket over the last 30 days (`conversion` in `baskets.json`). The
dashboard shows the discount.

OpenAI has five pre-IPO wrappers. Their spread reflects
real disagreement about different claims, so the index publishes it instead of
averaging it away. While they are more than 1% from the index, OpenAI is
reported as not tradable.

An unusually high past price for Anthropic PreStocks could reflect a
unit change or a bad print. Its `unit` is flagged in `baskets.json` and on the dashboard.

## How CoinGecko API is used

- One batched [`/simple/price`](https://docs.coingecko.com/reference/simple-price)
  call per poll for every token in every basket (25 ids), with
  `vs_currencies=usd`, `include_24hr_vol=true` and `include_last_updated_at=true`.
  `usd` is the price, `usd_24h_vol` weights the median, `last_updated_at`
  decides staleness and `asOf`.
- `/search` and the `tokenized-pre-ipo-stocks` category were used once to find
  the ids in `baskets.json`.
- Plans: no key uses `https://api.coingecko.com/api/v3/` (keyless, about 5
  calls a minute per IP). `COINGECKO_API_KEY` alone is a demo key, sent as the
  `x-cg-demo-api-key` header to the same base. `COINGECKO_PLAN=pro` sends it as
  `x-cg-pro-api-key` to `https://pro-api.coingecko.com/api/v3/`. The key only
  travels in its header and is never logged.
- Polling defaults keep each plan inside its quota: 60 s keyless, 300 s demo
  (8,640 calls in 30 days against 10,000), 30 s pro.
- 429 and 5xx responses are retried with exponential backoff, honouring
  `Retry-After`. On failure the last prices are kept, they age, and the index
  turns degraded when they pass `maxAgeS`.
- The in-memory cache expires quotes and history at 24 hours. Expiration
  runs on reads and after polling, including after failures.
- Every page and response that shows CoinGecko data carries
  "Powered by CoinGecko" linked to coingecko.com.

## How Solana is used

[The v2 keeper](../keeper-v2/README.md) reads each configured market from
this API. It skips degraded, stale or overly wide quotes and sends
`PostPrice` to the MagicBlock rollup. The program limits each price move.
A checkpoint currently commits the board to Solana devnet, where the
transaction stays, and a closed market's last price stays on the board
until the next post. So the 24-hour expiry above is this service's own:
the devnet exchange keeps index prices longer. Data rights and independent
settlement pricing remain open before real-money use.

The API and the dashboard show the price the v2 exchange trades on beside the
index.

- `v2.json` names the rollup RPC, the price board account, the price scale
  and each market's slot on the board.
- `src/board.ts` reads the board with one `getAccountInfo` and decodes it by
  offset: a 16-byte header, then 56-byte slots with the price at 0, the
  confidence at 8, the publish time at 16, the sequence at 24 and the mode at
  38. The test checks these against `clients/equinox-v2/fixtures/v2.json`.
- The server reads the board every 2 seconds in its own loop. The Worker
  reads it per request and keeps each read for 2 seconds. The browser never
  calls the rollup.
- Each response carries `board` with `price`, `confidence`, `publishedAt`,
  `ageS`, `stale`, `sequence`, `mode`, `diffPct` (board over index),
  `account` and an `explorer` link. `mode` is `active`, `reduce-only`,
  `halted` or `closed`. The link asks Solana Explorer to read from
  MagicBlock's public devnet rollup RPC (`devnet-as.magicblock.app`), so
  the Explorer first asks "Connect to an unknown RPC server?". Choose
  Connect.
- `board` is null when the slot holds no price, or when no read has
  succeeded for 10 seconds.
- `publishedAt` is the time of the keeper's post. The issuer quotes behind
  the index are older, and `ageS` on the company and on each issuer gives
  their age.
- `stale` is true once the post is more than 10 seconds old, the program's
  maximum price age. The program opens no position on a stale price.
- A closed market's last post stays on the board. The API returns its
  `price` at any age. The dashboard's "v2 board price" card prints "No
  current price" once `ageS` is 86,400 (24 hours) or more.
- History points keep the board price of their moment, and null where it was
  unread or stale.

## Try a replay offline

With Node 24.10 or later, run `npm run demo` inside `services/index` and open [the local dashboard](http://127.0.0.1:8791/sample/). All four companies use invented quotes and a fixed clock. Choose SpaceX, pick bStocks and select **Inject** to multiply its price by 1.45. The issuer loses its weight as an outlier. Reload the page to repeat the comparison, then select **Clear**. The sample server listens only on loopback, serves data under `/sample/` and leaves the reporter’s normal price endpoint unavailable.

Use **Exclude** on three of the six listed SpaceX issuers to drop below the four-source minimum. **Restore** adds one back. Each basket shows its own quorum, age cutoff and weight cap. The URL records exclusions and the multiplier. Neither action changes the reporter feed or price history.

The sample chart uses 288 invented five-minute observations with the last value anchored to the quote fixture. Pick a window and use the pointer or focus the chart and press the arrow keys. The live service only displays its own in-memory history.

From the repository root, `node scripts/e2e/index.mts` checks the offline replay and all four companies at desktop and phone widths. It requires `npm ci` and Chrome.

## Run

Node 24 or later, no dependencies to install.

```sh
cd services/index
node --test "test/*.test.ts"        # unit and HTTP tests
node src/server.ts                  # http://127.0.0.1:8787
```

Configuration is in `.env.example` (every variable is optional). For a
service, `deploy/equinox-index.service` is a systemd unit, and
`deploy/Caddyfile.snippet` routes `/v1/index*` and `/index` on the market
maker's host to it, which is where the terminal looks
(`NEXT_PUBLIC_EQUINOX_INDEX_URL`).

## API

Each company detail response includes `baseline` with the unchanged price and quorum status, plus `outages` with the price and status after removing each contributing issuer separately. Zero-weight baskets stay outside the test. Each row starts from the original quote set even if the URL already contains a replay. The Worker uses the same timestamps for every calculation and makes one request to the reporter for the company.

The multiplier accepts 0.01 through 100. Position impact uses equal USD exposure at each starting price. For a short, the result is the notional multiplied by one minus the ratio of ending to starting price. A long reverses the sign. If the price is unavailable the corresponding result stays blank. A below-quorum result is indicative only. No data enters the order or settlement paths.

| Route | Returns |
|---|---|
| `GET /v1/index` | every company: price, spread, confidence, confidencePct, confidenceBasis, sources, tradable, pauseReason, asOf, ageS, degraded, board |
| `GET /v1/index/:symbol` | one company (`SPACEX` or `SPACEX-PERP`), with the same fields, both baskets and every issuer |
| `GET /v1/index/:symbol?omit=<id>&omit=<id>` | Remove selected feeds from this view. An unknown issuer or conflicting injection returns HTTP 400. |
| `GET /v1/index/:symbol?inject=<id>:<factor>` | the same, with one token's price multiplied: a replayed bad print. The live index is untouched |
| `GET /v1/index/:symbol/history` | the last `INDEX_HISTORY` polls, none older than 24 hours: index, spread, asOf, degraded, board price |
| `GET /healthz` | 200 while CoinGecko answered within three polls, else 503 |
| `GET /`, `GET /index` | Dashboard. Share a replay with `/index?symbol=SPACEX&inject=spacex-bstocks-tokenized-stock:1.45`. Clear restores live prices. |

Data by [CoinGecko API](https://www.coingecko.com/en/api).

## Cloudflare dashboard

[Equinox Index](https://equinox.ansht.in) reads the four markets from the existing reporter at `api.ansht.in`. The Worker evaluates exclusions, bad prints and confidence with the same index code, and reads the v2 board itself. On the summary route it passes the reporter's rows through and adds the board. It rejects snapshots after three minutes, drops history at the 24-hour boundary and sends no user parameters to the reporter. Run `node scripts/e2e/index-live.mts` from the repository root to check replay, an interrupted poll and recovery in Chrome. [Sample replay](https://equinox.ansht.in/sample/?symbol=SPACEX&inject=spacex-bstocks-tokenized-stock:1.45) uses invented data and a fixed clock. The terminal link opens the existing Solana devnet app.

Run from `services/index` with Node 24 and the repository dependencies installed. The scoped config targets only `longtail-equinox`. It has no secrets or signing credentials.

```sh
npm test
../../node_modules/.bin/wrangler deploy --config wrangler.json --dry-run
../../node_modules/.bin/wrangler deploy --config wrangler.json
```
