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
`confidence` (the spread clamped to 0.9% of the price, because the Equinox
program refuses a confidence above 1%), `asOf` (the oldest issuer used),
`degraded`, its reasons, and every issuer with its weight or the reason it was
dropped.

Anthropic's PreStocks token is a claim on locked shares that converts 1:1 when
the lockup ends, about 27 May 2027. The Anthropic index tracks the locked
claim and ramps linearly to the
listed basket over the last 30 days (`conversion` in `baskets.json`). The
dashboard shows the discount.

OpenAI has five pre-IPO wrappers. Their spread reflects
real disagreement about different claims, so the index publishes it instead of
averaging it away.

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
A checkpoint currently commits the board to Solana devnet. Data rights
and independent settlement pricing remain open before real-money use.

The dashboard also shows legacy v1 snapshots for comparison.

- Each v1 market has a 128-byte oracle snapshot on Solana
  (`programs/equinox/src/oracle_snapshot.rs`) that every order and risk check
  reads.
- The v1 market maker's reporter (`services/market-maker/src/reporter.rs`, source
  `index`) reads this service and posts the price with `ReportPriceV3`
  (opcode 67). The program caps each move at 0.5% plus 0.1% a second (10% at
  most) and refuses prices older than 10 s or with a confidence above 1%.
- The reporter stops posting when the index is degraded or its `asOf` is too
  old. It never re-stamps stale data as fresh, so the market goes quiet
  instead of trading on a dead source, and the health check alerts.
- `src/onchain.ts` reads each market's snapshot over Solana RPC
  (`getAccountInfo`). The API and dashboard only show a v1 price when its
  publication time falls within the 10 seconds before the observation.
  The chart checks each point at its own timestamp and omits legacy
  comparisons from older reporters that lack `onchainPublishedAt`. The
  CoinGecko index and its history remain available independently.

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
| `GET /v1/index` | every company: price, spread, confidence, asOf, ageS, degraded, on-chain price |
| `GET /v1/index/:symbol` | one company (`SPACEX` or `SPACEX-PERP`), with both baskets and every issuer |
| `GET /v1/index/:symbol?omit=<id>&omit=<id>` | Remove selected feeds from this view. An unknown issuer or conflicting injection returns HTTP 400. |
| `GET /v1/index/:symbol?inject=<id>:<factor>` | the same, with one token's price multiplied: a replayed bad print. The live index is untouched |
| `GET /v1/index/:symbol/history` | the last `INDEX_HISTORY` polls: index, spread, asOf, degraded, on-chain price |
| `GET /healthz` | 200 while CoinGecko answered within three polls, else 503 |
| `GET /`, `GET /index` | Dashboard. Share a replay with `/index?symbol=SPACEX&inject=spacex-bstocks-tokenized-stock:1.45`. Clear restores live prices. |

Data by [CoinGecko API](https://www.coingecko.com/en/api).

## Cloudflare dashboard

[Equinox Index](https://equinox.ansht.in) reads the four markets from the existing reporter at `api.ansht.in`. The Worker evaluates exclusions and bad prints with the same index code. It rejects snapshots after three minutes, drops history at the 24-hour boundary and sends no user parameters to the reporter. Run `node scripts/e2e/index-live.mts` from the repository root to check replay, an interrupted poll and recovery in Chrome. [Sample replay](https://equinox.ansht.in/sample/?symbol=SPACEX&inject=spacex-bstocks-tokenized-stock:1.45) uses invented data and a fixed clock. The terminal link opens the existing Solana devnet app.

Run from `services/index` with Node 24 and the repository dependencies installed. The scoped config targets only `longtail-equinox`. It has no secrets or signing credentials.

```sh
npm test
../../node_modules/.bin/wrangler deploy --config wrangler.json --dry-run
../../node_modules/.bin/wrangler deploy --config wrangler.json
```
