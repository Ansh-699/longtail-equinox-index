# keeper-v2

The crank for [`programs/equinox-v2`](../../programs/equinox-v2/README.md).
One loop against the rollup endpoint, each tick:

1. **Prices.** For each configured market, read `GET {INDEX_URL}/v1/index/:symbol`
   (only `price`, `confidence`, `asOf` and `degraded` are used) and post it
   with `PostPrice`, unless it is degraded, older than `maxQuoteAgeSeconds`
   or too wide. A jump larger than the program's move cap
   (0.5% + 0.1%/s, at most 10%) is followed in capped steps.

   The confidence is posted as the index quotes it or not at all; it is
   never reduced to fit. The program refuses a confidence above 1% of the
   posted price (`oracle.rs`, whole atoms), and the keeper holds a quote to
   that against both its own price and the price being posted. A market that
   is refused goes stale after 10 s: the program then makes it reduce-only,
   pauses its funding, and makes every account holding a position in it wait
   (no withdrawal, no liquidation in any market) until it is posted again.
   To keep a market at the limit from flapping, a stale slot is posted again
   only at or under 0.8%. That rule reads only the slot's age and the quote,
   so it is the same after a restart, and it means any gap in posting longer
   than 10 s (a restart, an index outage) pauses a market whose confidence is
   between 0.8% and 1% until it narrows. The refusal reads
   `confidence 12.40% above the 1.00% limit` in the log and the status.
2. **Fills.** `ConsumeEvents` for every market with unconsumed fills, passing
   the makers named in the ring.
3. **Funding.** `UpdateFunding` every `FUNDING_INTERVAL_SECONDS` while the
   price is fresh, with the pending fills consumed in the same transaction.
4. **Liquidations.** Accounts under maintenance at the index price, worst
   first, get `Liquidate` with the LP vault as backstop. When the program
   answers `InsufficientMargin` (the vault cannot carry what the book left
   over, which reverts the book's fills too), the keeper sends it once more
   in the same tick without the vault, so the book's share still closes.
   The program triggers on the median of book mid, index and last trade, so
   an account it refuses rests for a minute. The keeper's key needs its own
   exchange account (`scripts/v2/open-account.mjs`): the reward is credited
   there, and without it every `Liquidate` fails.
5. **Checkpoint.** Begin when something changed and the cadence
   (`CHECKPOINT_CADENCE_SECONDS`) passed, or earlier when a withdrawal waits
   that a checkpoint would vouch for in full, or the unchecked notional
   reached `CHECKPOINT_NOTIONAL_AT_RISK`; then `CheckpointUser` for every
   account that needs it (including slots of closed markets), then finish.
   A checkpoint found running is resumed. Before starting a new one the keeper checks the rollup payer can cover each changed or exposed user, each open market, the board and the checkpoint at 1,000,000 lamports each, plus 2,000,000 for rent and concurrent activity. Sponsorship can lower the actual charge. This estimate cannot reserve funds against simultaneous changes.

## What early checkpoints may cost

Every checkpoint is paid by the rollup's fee payer (the Checkpoint account):
1,000,000 lamports for each user written, each open market, the board and the
checkpoint itself. The cadence is never held back. A checkpoint asked for by
a waiting withdrawal or by the notional rule runs only when it is at least
`CHECKPOINT_MIN_GAP_SECONDS` after the last one and when the last 24 hours of
checkpoint spend plus its own estimate fit `CHECKPOINT_DAILY_BUDGET_LAMPORTS`.
Otherwise the decision is `idle` with a reason starting `budget:`, the
withdrawal is paid after the next cadence checkpoint, and the status shows
`checkpoint.budgetBlocked` with `withdrawalsWaiting`.

Each begun checkpoint is one `{at, lamports, id}` entry in
`STATE_DIR/spend.json` (written to a temporary file and renamed; `id` is the
checkpoint's pending id, so one found running after a restart is counted
once). The ledger fails closed: missing among other files, unreadable or
unsaveable, it counts as the whole day's budget spent, so only cadence
checkpoints run until a day has passed or it can be saved again. The one
exception is an empty or absent `STATE_DIR` on first start. The systemd unit
needs `StateDirectory=equinox-keeper-v2`.

The budget bounds what the keeper spends. It does not bound the payer:
`RequestWithdrawal` charges it directly, which `scripts/health-check.mjs`
watches. A top-up is never automatic; use
[the top-up procedure](../../docs/v2/runbook.md#initialise-the-exchange).

## Payouts

A second loop, every 15 s, reads the Solana copies of every user the rollup
holds, its receipt, its ticket and the Checkpoint account, and sends
`PayWithdrawal` where it would move tokens. The amount mirrors `custody.rs`:
`min(ticket.requestedTotal, user.ckptLimit + receipt.depositedTotal −
user.ckptDeposits) − receipt.paidTotal`. The program refuses while the
user's record is ahead of the last complete checkpoint and succeeds without
paying when nothing is payable, so the keeper sends only when the amount is
positive, the record is not ahead and withdrawals are not paused. Solana
sends are simulated first (preflight on), so one that would fail costs no
fee. A user whose payout fails waits 15 s, doubling up to 15 minutes; one
just paid rests a minute. The job is `payWithdrawal`. The loop needs
`L1_RPC_URL`; without it nothing is paid out and `keeperL1` is null. Each
payout costs the keeper's Solana wallet 5,000 lamports.

## Status

`GET 127.0.0.1:$STATUS_PORT/status` reports, per job, the last landed
signature, its age in seconds, failure counts and the last error, plus:

* `payer {lamports, required, low, runwayDays}`: the fee payer in the rollup;
  `runwayDays` is its balance over the last 24 hours of checkpoint spend, null
  when there was none.
* `checkpoint {finishedAt, ageSeconds, cadenceSeconds, minGapSeconds,
  usersDue, estimateLamports, spent24hLamports, dailyBudgetLamports,
  budgetBlocked, withdrawalsWaiting}`.
* `keeperL1 {address, lamports, low}`: the keeper's Solana wallet; `low`
  under 20,000,000 lamports.
* `markets {SYMBOL: {posting, reason, confidencePct, limitPct,
  slotAgeSeconds}}`: whether the last tick posted each configured market's
  price, the refusal sentence when it did not, the quote's confidence and the
  limit it was held to (percent of price; 1 while the slot is fresh, 0.8 once
  it is stale), and the age of the slot on the board.
* `frozenAccounts {count, owners}`: owners (the first 20) holding a position
  in a market whose slot is stale. One such position blocks its holder's
  withdrawals and liquidation in every market. Not in `/status/public`.

It answers 503 (`healthy: false`) when the price job has not landed in 30 s,
the payer is low, the budget blocks a waiting withdrawal, or the Solana
wallet is low. `GET /status/public` is the part that may be shown to anyone:
`healthy`, the jobs' ages, counts and last signatures (no error text),
`checkpoint`, `payer`, `keeperL1` and `markets`, and nothing else.

The process exits with code 1 after 60 s without a successful tick, so that
systemd (`Restart=always`) starts a fresh one.

## Why TypeScript on node

It reuses `clients/equinox-v2` (decoders, PDAs, builders, all checked against
the Rust fixtures) and `@solana/kit`, both already in the repository, and
runs with node's built-in type stripping: no build step, no new crate, no
new dependency. The work is I/O-bound, so Rust would buy nothing here. All
decisions are pure functions in `src/decide.ts` with unit tests; the program
re-checks every one of them.

## Run

```sh
ER_RPC_URL=https://devnet-as.magicblock.app \
VALIDATOR=<rollup validator identity> \
KEEPER_KEYPAIR=~/.config/solana/equinox-v2-keeper.json \
L1_RPC_URL=https://api.devnet.solana.com \
INDEX_URL=http://127.0.0.1:8788 \
MARKETS_JSON='[{"index":0,"symbol":"SOL-PERP","scale":1000000,"maxQuoteAgeSeconds":5}]' \
node services/keeper-v2/src/keeper.ts          # decides and logs, sends nothing
# ...same with --send to sign and send
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `ER_RPC_URL` | `http://127.0.0.1:7799` | rollup RPC |
| `VALIDATOR` | unset (local mode) | adds commit tails to checkpoint transactions |
| `L1_RPC_URL` | unset (no payouts) | Solana RPC for `PayWithdrawal` and the keeper's balance |
| `KEEPER_KEYPAIR` | `~/.config/solana/id.json` with `--send`; a throwaway address in a dry run | the exchange's keeper and a reporter; needs its own user account to receive liquidation rewards, and SOL on Solana for payout fees |
| `INDEX_URL` | unset (no price posts) | index service base URL |
| `MARKETS_JSON` | `[]` | `{index, symbol, scale, maxQuoteAgeSeconds}` per market; `scale` is quote atoms per lot at price 1.0 |
| `TICK_MS` | 1000 | loop period |
| `FUNDING_INTERVAL_SECONDS` | 60 | funding crank period |
| `CHECKPOINT_CADENCE_SECONDS` | 43200 | longest gap between checkpoints while anything changed; each checkpoint costs 0.001 SOL per committed account (docs/v2/cost.md) |
| `CHECKPOINT_NOTIONAL_AT_RISK` | 1e12 | unchecked notional (quote atoms) that asks for an early checkpoint |
| `CHECKPOINT_MIN_GAP_SECONDS` | 300 | least time between two checkpoints the cadence did not ask for |
| `CHECKPOINT_DAILY_BUDGET_LAMPORTS` | 60000000 | most the checkpoints of 24 hours may cost before early ones stop |
| `STATE_DIR` | `/var/lib/equinox-keeper-v2` | holds `spend.json`, the checkpoint spend ledger |
| `STATUS_PORT` | 8787 | status endpoint |

`npx vitest run services/keeper-v2` runs the tests.

A dry run reads the rollup, Solana and the ledger and writes nothing. Run
without `KEEPER_KEYPAIR` it reads no key file and reports the Solana balance
of a throwaway address, so its `keeperL1.low` is set and it answers 503.

## Unverified

* `PayWithdrawal` sent by the keeper: no withdrawal has needed a checkpoint
  on devnet yet, so the payout loop has only run against live accounts in a
  dry run and against the fixture accounts in tests.
* The retry of a liquidation without the LP vault, and any liquidation by
  the keeper: none has happened on devnet.
* That the rollup endpoint answers `getProgramAccounts` for delegated user
  accounts; the keeper finds users that way.
* Latency and fees against a real rollup: see `docs/v2/cost.md`.
