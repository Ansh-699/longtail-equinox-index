# Equinox v2 runbook

Every script in `scripts/v2/` prints what it would send and sends nothing
unless given `--send`. Run each command once without `--send`, read the
output, then repeat it with `--send`. Common options: `--l1 devnet|localnet|<url>`,
`--er er-devnet|er-local|<url>`, `--keypair <path>` (default
`~/.config/solana/id.json`), `--validator <rollup identity>` (rollup mode;
without it everything runs in local mode).

## Deployed state (14 Dec 2026, 23:25 UTC)

This block is the only place in this file that says what is running. It is
replaced whole when that changes. Every time in it is on 14 Dec 2026 unless
it names another day.

"Roll out the 14 Dec changes" below was run on 14 Dec 2026 between 14:02
and 14:25 UTC, except its steps 6 and 10. The site was deployed a second
time at about 15:17 UTC, from `b7fd6c9`, a third time at 18:21 UTC, from
`2b33935`, and a fourth time at 23:07 UTC, from `de685a3`. The dashboard
Worker and the docs site were deployed at 18:23 UTC and not since. No
rollback has been run.

| Piece | Live | Rollback |
| --- | --- | --- |
| OpenAI's mode | reduce-only since 14:02:05 UTC: rollup transaction `52MWsbGoAfUrHix1cE1HZYmuDsvpiwEEEmHdnUMq9zbsGht9Pqjtb4VxhCDipx8X3jUjC5M7A5ksqSgQwXLAxj7y`, fee 0 | `node scripts/v2/close.mjs mode 0 0 --markets scripts/v2/markets.devnet.json --send` with the admin key |
| Quote bot, `equinox-quote-bot-v2` | `--markets deploy/vm/quote-bot-markets.json`: Anthropic, SpaceX and Tesla | on the VM: copy `/etc/systemd/system/equinox-quote-bot-v2.service.bak-20261214` over the unit, `systemctl daemon-reload`, restart the unit |
| Keeper, `equinox-keeper-v2` | commit `0e1630e`: its `decide.ts` and `keeper.ts` in `/opt/equinox-v2/services/keeper-v2/src`, `CHECKPOINT_CADENCE_SECONDS=43200` | on the VM: copy the two `*.bak-bd4ebd1` files in that directory back, restart the unit |
| Index service, `equinox-index` | commit `799b9f2` on Node 22.23.5: its `src/board.ts`, `src/conversion.ts`, `src/index.ts`, `src/server.ts` and `v2.json` in `/opt/equinox/services/index` | on the VM: copy the three `src/*.before-799b9f2` files back, restart the unit |
| Index dashboard, Worker `longtail-equinox` | version `75b63002-4066-490b-8769-56a64796b067`, deployed at 18:23 UTC | in `services/index/`: `../../node_modules/.bin/wrangler rollback 5eb05465-540f-47e6-b639-044694487e46 --name longtail-equinox` (the page of `799b9f2`; the one before it is `4d218ebe-4daf-449f-97f3-6a8597488272`) |
| Site, Worker `equinox` | version `ac558ab2-6c39-4527-bd6e-dea39de0bb66`, built from `de685a3`, deployed at 23:07:34 UTC | `npx wrangler rollback d6c3b845-013c-49b6-a78a-fb94678c7d4f --name equinox` (the build from `2b33935`; the one before it is `95842fcf-e851-4439-9f6c-2e821b1a2083`, from `b7fd6c9`) |
| Docs site, Worker `equinox-docs` | version `4b106495-1455-472c-9108-61fa0abc6564`, deployed at 18:23 UTC | the version before it is not in the operator's record |
| Market API, Worker `stockstream-market-api` | version `d216a102-df6a-4a18-abd8-6b05585a9460`, deployed with `--var V1_JOBS:on` | in `workers/`: `npx wrangler rollback f8350e06-e921-4671-b84d-8132a2604b56 -c wrangler.jsonc --env ""` |

The Worker versions, the times of the deployments and the VM rows are the
operator's record. Neither Cloudflare nor the host was read for this block.

- **Before rolling back.** Restoring the index service empties the chart
  history again. The older index reports OpenAI at 0.9%, and the keeper at
  `0e1630e` resumes a stale slot only at or under 0.8%, so OpenAI stays
  unposted until the keeper is restored as well. Rolling the site back to
  `d6c3b845` brings back "Pre-IPO" in the navigation, the dollar sign on
  test USDC amounts and the payout note "Paid after the next checkpoint".
  `scripts/e2e/v2.mts` at this commit waits for the newer payout sentence,
  so by its source it fails against that build. One build further back,
  `95842fcf` brings back what the audit of 14 Dec found: "Equinox Index"
  links to the older page on the VM, the credit out of view, "Launch" in
  the navigation and `/launch` without its notice.
- **The 23:07 UTC site build** passed the check of "Deploying the site",
  step 2, by the operator's record: `writes:!0,faucet:!0` printed once and
  no file lacked the Privy app id. At 23:20 UTC the live chunk
  `config-D77IoPwf.js` held `writes:!0,faucet:!0` once.
- **`V1_JOBS` is on by a deploy flag, not in `wrangler.jsonc`.** The v1
  faucet works because the devnet Launch page depends on it. A deploy of
  the market API without `--var V1_JOBS:on` switches it off.
- **Not done:**
  - Step 6. The VM still runs the older v1-only `scripts/health-check.mjs`
    (read on the VM on 14 Dec, before the rollout). It fails every minute
    on v1's stale TSLA oracle and alerts nobody. `V1_CHECKS=0` alone
    changes nothing there: that script does not read it, so the script at
    this commit goes in with it.
  - Step 10. `stockstream-mm` runs and `/pre-ipo` still reads it. Stopping
    it and sweeping the v1 wallets waits until after the hackathon
    deadline.
  - The keeper's `/status/public` is not published through Caddy.
  - The VM's `services/index/public/` was not replaced, because the newer
    page needs files that Caddy does not route. `https://api.ansht.in/index`
    is the older page, still served with no redirect. Its footer still
    reads "On-chain: Equinox oracle snapshots on Solana devnet", and in
    headless Chrome at 23:19 UTC it printed "healthy" for OpenAI. Since
    the 18:21 UTC deployment neither `/v2` nor the home page links to it.
    Redirect the exact path `/index` to `https://equinox.ansht.in/index`,
    keeping the query, or stop serving it. `/v1/index` must stay. Then
    remove this item and the one in
    [`docs/status/current.md`](../status/current.md).
- **Step 9, the live journey,** passed at 23:13 UTC against the site build
  of `de685a3`, in 29.8 seconds with 8 wallet prompts, by the log of the
  operator's run. It had passed at 18:25 UTC against the build of
  `2b33935` and at 14:22 UTC against the build of `2c41e76`. No run
  against the build of `b7fd6c9` is recorded. The transactions are in
  [`docs/status/current.md`](../status/current.md).
- **Read from public endpoints at 23:16 and 23:17 UTC:**
  - `https://api.ansht.in/v1/index` and
    `https://equinox.ansht.in/v1/index`: every row has `board`,
    `confidenceBasis` and `tradable`, and none has `onchain`. OpenAI:
    `tradable: false`, "Issuers disagree by 33.8% (limit 1.0%)", board slot
    posted at 14:08:28 UTC with a confidence of 0.900%, `stale: true`, mode
    `reduce-only`. Anthropic: `confidencePct` 0.5, `confidenceBasis`
    "single-source floor". SpaceX 0.08% and Tesla 0.17%, both tradable.
  - `https://equinox.ansht.in/v1/index/<symbol>/history`: 546 points for a
    market, the first at 14:08:29 UTC. The service drops a point once it
    is 24 hours old, so that first point leaves at 14:08 UTC on
    15 Dec 2026.
  - `https://equinox.ansht.workers.dev/v2`: loads the chunk
    `v2-terminal-DmvN9qGx.js`, which holds "Paid in seconds when the last
    checkpoint and your deposits since cover it" and "To be paid on
    Solana", and not "After the next checkpoint". The page has one
    navigation link, "Trade", two links to
    `https://equinox.ansht.in/index?symbol=ANTHROPIC`, "Data by CoinGecko
    API" once and one Explorer link, to the v2 program. `/launch` has "v1
    is retired" once. The home page has no `api.ansht.in/index`, links to
    `/v2` and not to `/trade`. `/`, `/v2`, `/pre-ipo`, `/portfolio`,
    `/activity`, `/settings`, `/launch` and `/trade` answered 200.
  - `https://equinox.ansht.in/index`: the page is
    `services/index/public/index.html` of `de685a3`, byte for byte. The
    file has not changed since `2b33935`.
  - `https://equinox-docs.ansht.workers.dev`: says it documents v1, and
    "Open app" goes to `/v2`.
  - `https://api.ansht.in/v1/mm/status`: `running: true`.
  - `https://api.ansht.in/v2/status`: 404.
- **Read from the rollup at 14:32 UTC:** OpenAI is in mode 1 (reduce-only)
  with open interest 0 and no holder. The other three are in mode 0 with
  slots 0 to 2 s old. Anthropic's slot carries a confidence of 0.50%, and
  eight accounts hold it (480 lots long, 480 short), each with positive
  free collateral. Open interest in SpaceX and Tesla is 0. The quote bot's
  wallet rests one bid and one ask in each of the four markets. Its OpenAI
  pair is from before the rollout and nothing can fill it. The fee payer
  holds 493,253,600 lamports. The last checkpoint finished at 08:03:52 UTC.
  The keeper's wallet `CT7Kew8ve8cD5mHWtfvVmxf32UCyRCMHMLZwBCSKPoY4` has an
  exchange account and holds 0.0906 SOL on Solana. The insurance fund and
  the LP vault hold no collateral, and `LpConfig` does not exist.
- **Unit files in `deploy/vm/`.** The quote bot unit and the Node version
  were compared with the VM on 14 Dec 2026 and corrected. Nothing else in
  them has been compared.

The devnet rollup used below is `https://devnet-as.magicblock.app`; its
identity is whatever `getIdentity` returns there
(`MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57` on 2026-12-03):

```sh
curl -s https://devnet-as.magicblock.app -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getIdentity"}'
```

## Deploy

```sh
npm run build:equinox-v2                      # target/deploy/equinox_v2.so
node scripts/v2/deploy.mjs --l1 devnet        # size, rent, payer balance, the exact command
node scripts/v2/deploy.mjs --l1 devnet --send
```

The program keypair stays outside the repository at
`~/.config/solana/equinox-v2-program.json`; the program id is
`CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ`. The 179,952-byte build locks
0.464 SOL on devnet and 0.915 SOL on mainnet (cost.md). A first deploy also
holds a write buffer of about the same size until it completes; a failed
deploy leaves it to recover with `solana program close --buffers`.

## Initialise the exchange

`InitExchange` is first-come, so run this straight after the deploy:

```sh
node scripts/v2/init-exchange.mjs --l1 devnet --mint <USDC mint> \
  --validator MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57 \
  --keeper <keeper key> --reporter <reporter key> --send
```

This sends `InitExchange`, `InitSingletons` (creates and delegates the
checkpoint and the price board), `SetRoles`, and `OpenFund` for insurance
and the LP vault. The LP strategy is set later with `SetLpConfig`.

The script can be run again after a failure: every step whose account
already exists is skipped. The public devnet RPC rate-limits (HTTP 429) a
burst like this; `--l1 https://rpc.magicblock.app/devnet` did not.

**Then fund the commit fee payer.** The `Checkpoint` PDA pays for commits
and starts with only its rent in the rollup, so the first charge (a
withdrawal's 6,000-lamport action fee, later the per-commit fee) is refused
with `InsufficientFundsForRent`:

```sh
node scripts/v2/fund-payer.mjs --l1 devnet --sol 0.05 --send
```

Watch the payer's rollup balance (cost.md, "Running cost: commits") and top
it up before it nears its rent plus a day's fees.

## List a market

1. Describe it in a JSON file like `scripts/v2/markets.example.json` (the four
   devnet markets are in `markets.devnet.json`)
   (`index`, `symbol`, `tick`, `lot`, `imrBps`, `mmrBps`, `maxLeverage`,
   `maxOpenInterest`; `0` means no cap).
2. Create it on L1 (it is delegated in the same transaction):
   ```sh
   node scripts/v2/list-markets.mjs --markets markets.json --validator <identity> --send
   ```
3. Check the delegation, read-only. Every line must say `delegated` and
   `present`; the rollup clones an account on first use, so give it a few
   seconds:
   ```sh
   node scripts/v2/delegate.mjs --markets markets.json
   ```
   There is no separate delegate step: the program delegates each account
   when it creates it.
4. Create its book in the rollup (8 pages and a fill ring, sponsored by the
   market) and set it active:
   ```sh
   node scripts/v2/init-books.mjs --markets markets.json --send
   ```
5. Add it to the keeper's `MARKETS_JSON` and restart the keeper.

## Run the keeper

See `services/keeper-v2/README.md`. Devnet:

```sh
ER_RPC_URL=https://devnet-as.magicblock.app VALIDATOR=<identity> \
KEEPER_KEYPAIR=<keeper keypair> INDEX_URL=<index service URL> \
L1_RPC_URL=<Solana RPC> \
MARKETS_JSON='[{"index":0,"symbol":"SOL-PERP","scale":1000000,"maxQuoteAgeSeconds":5}]' \
node services/keeper-v2/src/keeper.ts --send
curl -s 127.0.0.1:8787/status    # 8787 is the default STATUS_PORT; on the VM the status is read at 8791
```

`/status` answers 503 when the price job has not landed for 30 s, the fee
payer is low, the daily budget blocks a waiting withdrawal, or the keeper's
Solana wallet is under 0.02 SOL. `/status/public` on the same port is the
part that may be shown to anyone: no error text and no account owners.

Without `L1_RPC_URL` the keeper pays no withdrawal. Without
`StateDirectory=equinox-keeper-v2` (or a writable `STATE_DIR`) it cannot keep
its spend ledger, and then only cadence checkpoints run.

The keeper's own wallet also needs an opened user account to receive
liquidation rewards. Without one every `Liquidate` it sends fails:

```sh
node scripts/v2/open-account.mjs --owner <keeper address>           # dry run, reads no key
node scripts/v2/open-account.mjs --keypair <keeper keypair> --send
```

The tracked unit files are in [`deploy/vm/`](../../deploy/vm/README.md).

## Checkpoint

The keeper checkpoints on its own, by three rules:

1. **Cadence.** Every `CHECKPOINT_CADENCE_SECONDS` while anything changed.
   The default is 43,200 s (12 hours). Nothing holds a cadence checkpoint
   back.
2. **A waiting withdrawal.** Earlier, when a withdrawal waits that the
   checkpoint would vouch for in full.
3. **Notional.** Earlier, when the unchecked notional passes
   `CHECKPOINT_NOTIONAL_AT_RISK`.

Rules 2 and 3 are limited twice. An early checkpoint starts only when the
last checkpoint is at least `CHECKPOINT_MIN_GAP_SECONDS` old (default
300 s). And the last 24 hours of checkpoint spend plus the next estimate
must fit `CHECKPOINT_DAILY_BUDGET_LAMPORTS` (default 60,000,000, which is
0.06 SOL).
When the budget refuses, `/status` shows `checkpoint.budgetBlocked` with
`withdrawalsWaiting`, the keeper answers 503, and the withdrawal is paid
after the next cadence checkpoint.

The spend is a ledger, `spend.json` in `STATE_DIR` (default
`/var/lib/equinox-keeper-v2`): one `{at, lamports, id}` entry per begun
checkpoint. It fails closed. A ledger that is unreadable, or missing beside
other files, or that cannot be saved, counts as the whole day's budget spent.
Only cadence checkpoints then run until a day has passed or the ledger can
be saved again.

A second loop, every 15 s, sends `PayWithdrawal` on Solana for every user
it would pay, which is how a withdrawal that waited for a checkpoint gets
paid. Each payout costs the keeper's Solana wallet 5,000 lamports. No
withdrawal on devnet had needed a checkpoint by 14 Dec 2026, so this loop
has run only in tests and in a dry run against the live accounts.

Pick the cadence from the commit-fee table in cost.md.

To force a checkpoint now, stop the service (two keepers with one key would
both send), run the keeper once with a zero cadence, and stop it as soon as
`/status` shows a fresh `finishCheckpoint`. With a zero cadence every tick
that finds a change starts another checkpoint, and each one costs 0.001 SOL
per account it commits:

```sh
sudo systemctl stop equinox-keeper-v2
CHECKPOINT_CADENCE_SECONDS=0 ... node services/keeper-v2/src/keeper.ts --send
sudo systemctl start equinox-keeper-v2
```

A checkpoint found half done (begun, not finished) is resumed: the keeper
sends `CheckpointUser` for the accounts still owed and then finishes.
Checkpoints refuse to begin while fills are unconsumed; the keeper consumes
them first.

## Recover from a rollup reset

Signs: the rollup's slot goes backwards (`spike-ephemeral.mjs --check`
says so), accounts read older than what the keeper last saw, or book
pages are missing.

1. Stop the keeper and the market maker.
2. See what survived, read-only:
   ```sh
   node scripts/v2/delegate.mjs --markets markets.json
   node scripts/v2/spike-ephemeral.mjs --check --markets markets.json
   ```
3. Move every market to a new book epoch and recreate missing pages, with
   the keeper key. `ReinitBook` voids every order and reservation from
   older epochs; it refuses while maker fills are unconsumed, in which case
   start the keeper for one tick first.
   ```sh
   node scripts/v2/init-books.mjs --markets markets.json --reinit --keypair <keeper keypair> --send
   ```
   `SetMarket` at the end of that script needs the admin key: rerun without
   `--reinit` as the admin if the keeper is not the admin.
4. Start the keeper. It resumes or starts a checkpoint; each account's first
   rollup touch re-debits withdrawals its committed ticket has.
5. The keeper's payout loop pays withdrawals whose L1 payout did not
   happen. Anyone can also send one by hand, once per ticket:
   ```sh
   node scripts/v2/pay-withdrawal.mjs --owner <wallet> --mint <mint> --send
   ```
6. Known limit (architecture.md): if the reset dropped a checkpoint after
   some user records landed, those users hold newer state than their
   counterparties. Payouts stay capped per user; reconcile by hand before
   reopening.

## Close a v2 market or account

Market (admin key):

```sh
node scripts/v2/close.mjs mode <index> 3 --markets markets.json --send   # Closing: no new orders
#   ...positions go to zero; the keeper checkpoints...
node scripts/v2/spike-ephemeral.mjs --refund --index <index> --validator <identity> --send
#   CloseBooks: pages and ring close, their sponsorship returns to the market,
#   the market is committed and undelegated; prints the refund
node scripts/v2/close.mjs market <index> --send                          # L1: the market's rent back
```

`close.mjs books <index>` is the same `CloseBooks` without the refund
report.

Account (trader key; flat, no orders, nothing owed):

```sh
node scripts/v2/close.mjs release --validator <identity> --send   # rollup: commit and undelegate
node scripts/v2/close.mjs account --mint <mint> --send            # L1: uncredited deposits and all rent back
```

## Close the v1 markets

v1 markets are closed with the index lane's teardown opcodes 68 to 72 and
its script `scripts/v3-teardown.ts` (branch `overhaul/v2-index`; bundle it
as its header says). Per market, with `V3_LIFECYCLE_STATE_PATH` pointing at
the market's state file:

```sh
node v3-teardown.mjs ledger                 # SOL held before
node v3-teardown.mjs mode 1 --rollup        # close-only: reduce-only orders, withdrawals continue
#   ...traders close and withdraw...
node v3-teardown.mjs mode 2 --rollup        # halted
node v3-teardown.mjs settle                 # settle flat seats, losers first
node scripts/v3-sharded-commit.mjs undelegate   # back to L1 (burns the delegation deposit)
node v3-teardown.mjs fees all
node v3-teardown.mjs insurance all
node v3-teardown.mjs close-market           # closes the market; vault leftovers and rent to the authority
node v3-teardown.mjs close-receipts <trader keypair>   # each trader, for their receipts
node v3-teardown.mjs close-lookup           # twice: deactivate, then close after cool-down
node v3-teardown.mjs ledger                 # SOL held after
```

Then point traders at v2: they deposit again there. Nothing migrates
balances between v1 and v2 on chain.

Stopping the v1 services without closing the markets is step 10 of "Roll
out the 14 Dec changes". The site keeps `/trade` and `/launch` reachable
with a notice that v1 is retired. The home page and the navigation do not
link to `/trade`. The other v1 pages still do.

## Spikes (devnet, spend SOL, user-run)

(a) Ephemeral books over time and restarts:

```sh
node scripts/v2/spike-ephemeral.mjs --record --markets markets.json --state ~/eqv2-books.json
# 24 h later, and again after any rollup restart:
node scripts/v2/spike-ephemeral.mjs --check  --markets markets.json --state ~/eqv2-books.json
```

The 10 MiB size ceiling is from the validator source; only a program can
create an ephemeral account, so it is not probed.

(b) A post-commit action that fails (a trader with an open delegated
account and free collateral, who closes their L1 token account first):

```sh
node scripts/v2/spike-failed-action.mjs --mint <mint> --amount 1000000 \
  --keypair <trader keypair> --validator <identity> [--sink <token account>] --send
```

It prints whether the commit landed although the payout failed (on devnet it
did land, 1.8 s later: the debit stands). Then recreate the token account and
send `pay-withdrawal.mjs`; that recovery worked.

An end-to-end run on devnet, with keeper-v2 running and the payer funded:

```sh
node scripts/v2/devnet-e2e.mjs --send --l1 https://rpc.magicblock.app/devnet
```

It needs the keypairs `eqv2-mint-authority`, `eqv2-alice` and `eqv2-bob`
under `~/.config/solana`, tops up their SOL and test USDC itself, trades one
market and withdraws, and writes each step's latency to `--out`.

## Local rollup

Both validators ship in the `@magicblock-labs/ephemeral-validator` npm
package (2.0.3 here):

```sh
mb-test-validator --reset --ledger /path/ledger \
  --bpf-program CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ target/deploy/equinox_v2.so
ephemeral-validator --remotes http://127.0.0.1:8899 --remotes ws://127.0.0.1:8900 -l 127.0.0.1:7799
node scripts/v2/local-e2e.mjs --send --out /tmp/equinox-v2-e2e.json
```

`local-e2e.mjs` creates a mint and two funded traders, lists a market,
trades, checkpoints and withdraws, and writes every step's latency and fee.
The ephemeral validator needs several GB of free disk at start-up (cost.md
explains the failed attempt on the dev machine).

## Trading app (`/v2`)

`app/v2/page.tsx` renders `features/v2/v2-terminal.tsx`: live book and account
from the rollup (1 s) and L1 (4 s), signed with the wallet the app already
uses. Endpoints and markets are in `features/v2/config.ts`.

- Orders and deposits are on everywhere except production builds. Set
  `NEXT_PUBLIC_EQV2_WRITES=true` at build time to enable them there.
- Margin estimates mirror `risk::initial_margin_bps`: the market rate, or
  1 / leverage, where leverage shrinks as the index confidence widens (up to
  1x at 1% of the price). Wide confidence therefore needs more free collateral.
  A single-source market carries a confidence of 0.5% of the price, so a
  10x market allows 5x and asks for 20% initial margin.
- In-app faucet: `POST /v1/faucet` on the market API with `"program": "v2"`
  mints 1,000 v2 test USDC once a day per wallet (claims are counted apart from
  v1 as `v2:<wallet>`). A wallet under 0.01 SOL also gets 0.015 SOL, as long
  as the faucet key would keep more than 0.02 SOL after sending it
  (`workers/src/faucet.ts`, `workers/src/index.ts`). A whole journey spent
  about 0.0094 SOL when measured on 14 Dec 2026. To turn the faucet on:
  `npx wrangler secret put EQV2_FAUCET_KEYPAIR_JSON` (the
  `eqv2-mint-authority` keypair, EEDijs5mSdfjwwtgpL3352V784SWv95JUNpwcevKo5h7;
  fund it with SOL for token-account rent), deploy the worker, then build the
  app with `NEXT_PUBLIC_EQV2_FAUCET=true` to show "Get test funds". A claim
  without `"program": "v2"` is a v1 claim and answers 503 unless `V1_JOBS=on`.
  Checked locally Dec 8 2026 against devnet with the earlier amounts: 1,000
  USDC landed, the second claim got 429. The 0.015 SOL amount is covered by
  `workers/src/faucet.test.ts`. On 14 Dec 2026 at 14:21:20 UTC the faucet
  key sent 0.015 SOL and 1,000 test USDC to a new wallet in one devnet
  transaction with this file's instructions
  (`2mKh1GcCN4yJhdF3FAHcenZemrn35Hs5qDL5CbzoPjkiUATrSczb1p7BRg6AYUcEkNwj1oyVjopvGk9MrV8niA3`).
- Test funds from operator keys:
  `node scripts/v2/fund-wallet.mjs --to <address> --sol 0.015 --usdc 1000 --send`
  (the script's own default is still `--sol 0.05`).
- One-click trading (`features/v2/session.ts`): Enable sends OpenSession on L1
  (one wallet prompt, 24 h, place and cancel only). The key is generated
  non-extractable and lives in memory, so a reload ends it; the next Enable
  also closes the orphaned session and returns its rent. Measured on devnet
  Dec 8 2026: OpenSession 1.0 s, visible in the rollup about 2 s later, then
  PlaceOrder 0.33 s and CancelOrder 0.17 s signed by a key holding no lamports
  (fee 0).
- Liquidity: `node scripts/v2/quote-bot.mjs --keypair ~/.config/solana/eqv2-alice.json --send`
  keeps one post-only bid and one post-only ask (`--notional` dollars each,
  `--spread-bps`) on every market in its `--markets` file. It is a test
  fixture run from an operator test wallet: fixed size, fixed spread, no
  inventory management. The terminal says "Liquidity: operator test bot,
  fixed size. All open interest belongs to operator test wallets."
  `deploy/vm/quote-bot-markets.json` leaves OpenAI out.
- The LP vault holds no collateral and takes no public deposits. Its
  strategy key can take as well as post (`trade.rs`), so a stolen key could
  trade the vault empty against itself. Deposits wait until the program
  enforces post-only for that key.

### What the terminal tells the trader

Read from `features/v2/v2-terminal.tsx` and `features/v2/model.ts`:

- **Two ages.** "keeper posted N s ago" is the board's publish time, which
  is the time of the keeper's post. "issuer quotes N old" is the age of the
  oldest issuer quote the index used, from the index service. They sit side
  by side because a fresh post can carry an old quote: a basket accepts
  issuer quotes up to 900 s old, or 3,600 s for locked baskets.
- **Confidence.** The board's confidence as a percentage of the price, with
  what it measures: "largest issuer gap, N issuers" or "policy haircut, one
  issuer". When the board's price is stale, or the index service reports
  the market not tradable, the board's figure is only the keeper's last
  post. The line then leads with the index service's figure and labels the
  board's with its age: "±26.3% at the index service (largest issuer gap, 5
  issuers) · board last posted ±0.90%, 8 min ago". Without an answer from
  the index service it shows only "board last posted ±0.90%, 8 min ago".
- **A market in reduce-only mode.** "Closed to new positions: issuers
  disagree by N%" when the index measures more than 1%. Otherwise "Closed
  to new positions by the operator". An order that reduces a held position
  is still accepted.
- **A stale price.** The post is older than 10 s. The notice says the market
  takes no new positions, and that an account holding a position in it
  cannot withdraw, open positions or be liquidated until a fresh price is
  posted. The Withdraw button is disabled for such an account.
- **Payouts.** "Paid in seconds when the last checkpoint and your deposits
  since cover it, otherwise after the next checkpoint. Checkpoints for
  withdrawals are at least 5 minutes apart and limited per day; otherwise
  within 12 hours." The tile above it reads "To be paid on Solana".
- **Liquidation.** "No liquidation has happened on devnet yet."
- **A board price older than 24 hours** is not shown in the market header
  or on the home page (`shownPrice` in `features/v2/model.ts`). The
  dashboard's "v2 board price" card prints "No current price" at the same
  age (`boardCard` in `services/index/public/index.html`). The API's
  `board.price` still returns the number at any age. The index service
  keeps CoinGecko data for 24 hours, and the board keeps a closed market's
  last post until the next one.
- **The credit.** "Data by CoinGecko API", linked to coingecko.com, ends
  the price line under the market header. That line wraps, so the credit
  is in view at every width.

### Browser test

Opt-in, runs against live devnet. Needs keeper-v2, the quote bot and the
operator keys above. Build or run the app with
`NEXT_PUBLIC_E2E_TEST_MODE=1 NEXT_PUBLIC_EQV2_WRITES=true` (use `next dev`;
the test-mode session bypass is off in production builds), then:

```sh
EQV2_APP_URL=http://127.0.0.1:4173 npx playwright test -c playwright.v2.config.ts
```

It uses test wallet 3, because wallets 0 to 2 become durable-nonce accounts in
the v1 specs and a nonce account cannot pay the System transfer that opens an
account.

## Roll out the 14 Dec changes

Commits `0e1630e`, `799b9f2` and `22583c5` change what the keeper posts, what
the index reports and what the site says. The order below matters for one
reason. A market whose price goes stale (no post for 10 s) freezes the whole
account of every trader who holds a position in it: no withdrawal
(`custody.rs`), no new or larger position in any market (`trade.rs`) and no
liquidation (`liquidation.rs`). So a market must be empty and closed to new
positions before its price is allowed to go stale.

Each step ends with what happened to it. The steps marked done were run on
14 Dec 2026 between 14:02 and 14:25 UTC, in the order 1, 2, 3, 8, 7, 4, 5.
Steps 6 and 10 are open.

1. **Check that OpenAI is empty.** Its open interest must be 0 (the
   terminal's "Open interest", or `openInterestLong` on the market). If it
   is not, flatten each holder first with `scripts/v2/flatten.mjs`.
   **Done, 14:02 UTC:** open interest 0, no holder.
2. **Close OpenAI to new positions** with the admin key. `SetMarket`
   rewrites the market's other parameters from the file, so use the file
   the market was listed from:
   ```sh
   node scripts/v2/close.mjs mode 0 1 --markets scripts/v2/markets.devnet.json          # prints, sends nothing
   node scripts/v2/close.mjs mode 0 1 --markets scripts/v2/markets.devnet.json --send
   ```
   In reduce-only mode an order must reduce a position its sender holds
   (`trade.rs`, `ReduceOnly`). With no open interest no order is accepted.
   **Done, 14:02:05 UTC:** the transaction is in "Deployed state".
3. **Stop the quote bot quoting OpenAI.** Restart `equinox-quote-bot-v2`
   with `--markets deploy/vm/quote-bot-markets.json`. Its two resting OpenAI
   orders stay in the book. Nothing can fill them.
   **Done, between 14:02 and 14:25 UTC.**
4. **Deploy the site** ("Deploying the site"). The home page and the
   navigation then point to `/v2`, and the terminal explains a reduce-only
   or stale market. It reads `confidencePct`, `confidenceBasis`, `asOf` and
   `pauseReason` from the index service and treats a missing field as
   unknown, so it works against the older index service too.
   **Done, between 14:02 and 14:25 UTC,** from `2c41e76`.
5. **Deploy the market API** ("Deploying the market API") with `V1_JOBS`
   unset. The cron's v1 jobs and the v1 faucet stop, and the v2 faucet sends
   0.015 SOL. One public route still signs with the v1 keeper key:
   `POST /v1/oracle/refresh`, the v1 terminal's TSLA price refresh, is not
   behind the switch (`workers/src/index.ts`, `workers/src/oracle-runner.ts`).
   It fails once that wallet is empty (step 10).
   **Done before 14:21 UTC, with one change:** it was deployed with
   `--var V1_JOBS:on`, because the devnet Launch page depends on the v1
   faucet. The v1 faucet therefore still works. The v2 faucet sent 0.015
   SOL at 14:21:20 UTC.
6. **Set `V1_CHECKS=0`** in `/etc/stockstream/health.env`.
   **Open.** The VM's health check is an older script that does not read
   the variable, so this step also installs `scripts/health-check.mjs` from
   this commit.
7. **Deploy the index service and the dashboard Worker**
   (`services/index/README.md`). Check that
   `curl -s https://api.ansht.in/v1/index/OPENAI` carries `confidenceBasis`
   and a non-null `board`. From this point the index reports OpenAI's full
   disagreement, the keeper refuses to post it, and OpenAI's slot goes
   stale. Anthropic's confidence becomes 0.5% of its price (one issuer), so
   its initial margin rises from 10% to 20%.
   **Done, about 14:08 UTC,** after step 8. The restart emptied the chart
   history. OpenAI's slot was last posted at 14:08:28 UTC. The VM's
   `public/` page was left as it was.
8. **Deploy the keeper**: a `git archive` of the commit into
   `/opt/equinox-v2`, then restart `equinox-keeper-v2`. `/status` shows
   `markets.OPENAI-PERP.posting: false` with a reason such as
   `confidence 12.40% above the 1.00% limit`, and `frozenAccounts.count: 0`.
   Steps 7 and 8 can run in either order: the keeper at `bd4ebd1` also
   refuses a confidence above 1%.
   **Done, between 14:02 and 14:25 UTC,** before step 7, by copying
   `decide.ts` and `keeper.ts` of `0e1630e` over the tree already there,
   not by a new archive.
9. **Run the live journey**:
   `SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts`.
   **Done, 14:22 UTC:** it passed. It passed again at 18:25 UTC, after the
   site deployment of 18:21 UTC, and at 23:13 UTC, after the site
   deployment of 23:07 UTC. The transactions of the last run are in
   [`docs/status/current.md`](../status/current.md).
10. **Only then stop v1.** `sudo systemctl disable --now stockstream-mm`,
    then sweep the v1 keeper, maker and taker wallets to the admin. `/trade`
    then shows no quotes, and `/v1/mm/*` and the v1 candle routes answer
    502. The home page ran on `/v1/mm/status` before step 4 and the Worker's
    cron and faucet signed with the v1 key before step 5, which is why this
    step is last.
    **Open.** `/pre-ipo` still reads v1's prices, so this waits until after
    the hackathon deadline. While the market API runs with `V1_JOBS` on,
    the v1 faucet still signs with the v1 key.
11. **Replace the "Deployed state" block** in this file, in the root
    `README.md` and in `docs/status/current.md`.
    **Done at 14:30 UTC, at 17:15 UTC, at 18:41 UTC and at 23:25 UTC,** the
    last after the site deployment of 23:07 UTC. Replace the three again
    after the next deployment and after steps 6 and 10.

OpenAI opens again when its issuers agree to within 0.8% of the index (the
keeper posts a stale slot only at or under 0.8%, so a market at the limit
does not flap) and the admin sets its mode back to 0.

## Production (devnet, since Dec 8 2026)

Where each piece runs. Which commit each one runs is in "Deployed state" at
the top.

| Piece | Where | Notes |
| --- | --- | --- |
| Site (`/v2`, home page, v1 pages) | Cloudflare Worker `equinox` | see "Deploying the site" |
| Market API (v2 faucet; v1 jobs and v1 faucet behind `V1_JOBS`) | Cloudflare Worker `stockstream-market-api` | `cd workers && npx wrangler deploy -c wrangler.jsonc --env ""` |
| Index dashboard at `equinox.ansht.in` | Cloudflare Worker `longtail-equinox` | `services/index/README.md`, "Cloudflare dashboard" |
| v1 docs site at `equinox-docs.ansht.workers.dev` | Cloudflare Worker `equinox-docs` | `npx wrangler deploy --config docs-site/wrangler.jsonc` |
| keeper-v2, quote bot | `138.91.41.33`: `equinox-keeper-v2`, `equinox-quote-bot-v2` | code in `/opt/equinox-v2` (a `git archive`), status `curl 127.0.0.1:8791/status` |
| Index service, health check | the same VM: `equinox-index`, `equinox-health.timer` | behind `api.ansht.in` (Caddy) |
| v1 market maker | the same VM: `stockstream-mm` | stopped last when v1 is retired |

The unit files are tracked in [`deploy/vm/`](../../deploy/vm/README.md).
They were written from the repository. On 14 Dec 2026 the quote bot unit
and the Node version were compared with the VM and corrected. The rest must
still be compared.

GitHub's `Deploy` workflow skips itself until the repository has the three
Cloudflare secrets it names, so a push to `main` deploys nothing.

### Deploying the site

`vinext-cloudflare deploy` (`npm run deploy:vinext`) **rebuilds the app**
unless it is given `--skip-build`. A rebuild sees only what is in the
project directory at that moment: on Dec 8 one ran without the Privy app id
and without the `/v2` flags and shipped `/v2` read-only with Privy off. So:

1. The `/v2` flags live in `.env.production` (tracked). The Privy app id
   lives in the untracked `.env`/`.env.local` of the main checkout; a build
   in another worktree needs them linked in for the build.
2. Build, then check the build before it goes anywhere:
   `grep -rho 'writes:[^,]*,faucet:[^,}]*' dist/client/_next/static/chunks/`
   must print `writes:!0,faucet:!0` once, and
   `grep -rl '{}.NEXT_PUBLIC_PRIVY_APP_ID' dist/client` must print nothing.
   The flags move between chunks as imports change, so the check searches
   every chunk. They were in `v2-terminal-*.js`, then in `use-v2-*.js`, and
   since the header and the home page read `features/v2/config.ts` (14 Dec)
   they are in `config-*.js`. A pattern that names one chunk can print
   nothing on a good build.
3. Upload exactly that build:
   `npx vinext-cloudflare deploy --config dist/server/wrangler.json --skip-build`.
4. `SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts`
   runs the whole flow with a new wallet (what the terminal says about the
   market, faucet, account, deposit, trade, one-click, withdrawal paid on
   L1). It saves the wallet's key under `JOURNEY_DIR` (default
   `~/.config/solana/eqv2-journey`) before funding it, so an aborted run
   leaves an account that can still be closed. `REDUCE_ONLY_MARKET` (default
   OpenAI) names the market it expects to be closed to new positions; set
   it empty while OpenAI is open. `PAYOUT_WAIT_S` (default 600) is how long
   it waits for the payout.

### Deploying the market API

`cd workers && npx wrangler deploy -c wrangler.jsonc --env ""`. The Worker's
v1 work is behind one variable, `V1_JOBS`, read only in
`workers/src/v1-jobs.ts`:

- Unset (the default in `wrangler.jsonc`): the minute cron runs D1
  housekeeping only, and a v1 faucet claim answers 503 with "the v1 faucet
  is switched off because v1 is retired on devnet; get v2 test funds on
  /v2". Neither signs anything with the v1 keeper key.
- `on`: the cron also runs v1 ingestion (if `INGESTION=on`) and the six v1
  keeper jobs (if `KEEPER_ORCHESTRATION=on`), and the v1 faucet works.
  Uncomment `"V1_JOBS": "on"` under `vars`, or deploy with
  `--var V1_JOBS:on`.

The v2 faucet and D1 housekeeping do not depend on it. Neither does
`POST /v1/oracle/refresh`: that public route signs a TSLA price refresh with
the v1 keeper key whatever `V1_JOBS` says.

Which of the two the live Worker runs is in "Deployed state". If it runs
with the flag, a deploy without the flag switches the v1 faucet off.

Roll back with `npx wrangler rollback <version-id> --name equinox` (the
last v1-only version is `52dfdee0-5ac4-44ee-b5c0-479364b96bec`) or, for the
market API, `npx wrangler rollback <version-id> -c wrangler.jsonc --env ""`
in `workers/` (before the v2 faucet: `28afc763-cb5c-4c84-90d4-a803ba52d054`).

### Keeping it running

- **Commit fee payer.** The keeper checkpoints every 12 hours while
  anything changed, and earlier for a waiting withdrawal or the notional
  rule (see "Checkpoint"). Budget 0.001 SOL per exposed or changed user, per
  open market and for each of the board and checkpoint. The checkpoint of
  14 Dec 08:03 UTC cost 0.014 SOL: 8 users, 4 markets, the board and the
  checkpoint.
  Check `curl -s http://127.0.0.1:8791/status` on the VM: `payer {lamports,
  required, low, runwayDays}` and `checkpoint {ageSeconds, usersDue,
  estimateLamports, spent24hLamports, dailyBudgetLamports, budgetBlocked,
  withdrawalsWaiting}`. If `payer.low` is true, the keeper returns HTTP 503
  and defers new checkpoints. Existing ones still resume. A concurrent fee
  can still leave a market waiting for funds.
- **No automatic top-up.** Top the payer up by hand with
  `scripts/v2/fund-payer.mjs --sol <n> --send`. The keeper never does it.
  `RequestWithdrawal` charges the payer directly: about 1,006,000 lamports
  once an account has used its 25 sponsored commits (`custody.rs`, measured
  in cost.md). Anyone can therefore drain the payer with small withdrawal
  requests, and an automatic refill would only feed that. The keeper's
  daily budget bounds what the keeper spends, not what the payer loses.
  The health check alerts when the payer falls faster than the budget
  allows. Closing the hole needs a program upgrade.
- **Health check.** `scripts/health-check.mjs`, run every minute by
  `equinox-health.timer`. For v2 it reports a keeper that is down or
  unhealthy, payer runway under `MIN_PAYER_RUNWAY_DAYS` (3), a payer
  falling faster than the keeper's budget explains, and a checkpoint older
  than `MAX_CHECKPOINT_AGE_S` (50,400 s) while users are due. It reads the
  payer and the last checkpoint from the rollup itself, so a keeper that
  lies or is down is still caught. An alert goes out when the set of
  problems changes, every `ALERT_REPEAT_S` (21,600 s) while it lasts, and
  once on recovery. With no `ALERT_WEBHOOK` it only prints. `V1_CHECKS=0`
  in `/etc/stockstream/health.env` skips every v1 check; set it before
  `stockstream-mm` is stopped, or each run reports v1 as down.
- **Public status.** `GET /status/public` on the keeper's port returns
  `healthy`, the jobs' ages, counts and last signatures, `checkpoint`,
  `payer`, `keeperL1` and `markets`, and nothing else. `deploy/vm/README.md`
  has the Caddy route that serves it as `https://api.ansht.in/v2/status`.
- **Abandoned test accounts.** Five accounts from aborted runs of
  `scripts/e2e/v2.mts` each hold a 50-lot Anthropic long, and four of them
  rest a bid. Their keys were not saved. Each is written at every
  checkpoint, 0.001 SOL apiece. The script now saves its key before
  funding. `scripts/v2/flatten.mjs --keypair <k> --send` flattens an
  account whose key exists.
- **v2 faucet key** `EEDijs5mSdfjwwtgpL3352V784SWv95JUNpwcevKo5h7`: each new
  wallet costs it about 0.0158 SOL (0.015 SOL sent, 754,475 lamports of
  token-account rent, a 5,000-lamport fee). The claim of 14 Dec 2026,
  14:21:20 UTC cost it exactly that, 15,759,475 lamports. At 0.035 SOL or
  less it sends USDC only.
- **RPC.** The market API's `SOLANA_RPC_URL` is
  `https://rpc.magicblock.app/devnet`. `GET /v1/v3/markets/<core>?domain=l1`
  uses only that RPC and `?domain=er` only the rollup, which tells a
  rate-limited L1 RPC from a rollup problem (for a delegated market the
  `l1` answer is a 404 by design: its accounts belong to the delegation
  program there).
