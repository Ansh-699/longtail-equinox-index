# Equinox v2 architecture

v2 is a perpetuals exchange split across two runtimes. Money and identity
live on Solana (L1); trading lives in a MagicBlock ephemeral rollup (ER).
The rollup is fast but can be reset to its last commit, so the design is
built around one question: what does a reset cost, and who pays? The
answer is "resting orders, never balances".

Field layouts, opcodes and every flow in detail: the program README,
[`programs/equinox-v2/README.md`](../../programs/equinox-v2/README.md).
Cost: [cost.md](cost.md). Operating it: [runbook.md](runbook.md).

## Components

```mermaid
flowchart LR
  subgraph Wallets
    T[Trader wallet]
    SK[Session key]
    LP[LP wallet]
  end

  subgraph L1[Solana L1]
    EX[Exchange]
    V[(USDC vault)]
    RC[Receipt per trader]
    LC[LpConfig]
    TS[TradingSession]
    DLP[Delegation program]
  end

  subgraph ER[MagicBlock rollup]
    U[UserAccount + WithdrawTicket]
    M[Market]
    PB[PriceBoard]
    CK[Checkpoint]
    BK[[Book pages x8 + fill ring<br/>ephemeral]]
    F[Insurance / LP vault users]
  end

  subgraph Off-chain
    IX[Index service<br/>GET /v1/index/:symbol]
    KP[keeper-v2]
    MM[Market maker]
  end

  T -- Deposit --> V
  T -- OpenAccount / OpenSession --> DLP
  T -- PlaceOrder / CancelOrder / RequestWithdrawal --> U
  SK -- PlaceOrder / CancelOrder --> U
  LP -- LpDeposit / LpRedeem --> F
  U <--> BK
  M --- BK
  KP -- PostPrice --> PB
  IX -. quote .-> KP
  KP -- ConsumeEvents / UpdateFunding / Liquidate --> M
  KP -- Begin / CheckpointUser / Finish --> CK
  CK -- commit --> DLP
  U -- commit + PayWithdrawal action --> V
  MM -- quotes from the LP vault --> BK
```

The last arrow is the design. The repository ships no market maker for the
vault. `scripts/v2/quote-bot.mjs` is an operator test bot of fixed size that
trades from an operator test wallet, and the LP vault takes no public
deposits (see "Trust and audit boundaries").

## Accounts

| Where | Accounts | Notes |
| --- | --- | --- |
| L1 only | `Exchange`, USDC vault, `Receipt` per trader, `LpConfig`, `TradingSession` | Read in the rollup as clones; never written there. |
| Delegated (L1 copy plus rollup copy) | `UserAccount`, `WithdrawTicket`, `Market`, `PriceBoard`, `Checkpoint`, insurance and LP-vault user accounts | Written in the rollup, committed back to L1 by checkpoints and withdrawals. |
| Rollup only (ephemeral) | 8 book pages and a fill ring per market | Sponsored by the market at `(len + 60) * 32` lamports; never committed. |

A market is one delegated account on L1 plus nine ephemeral ones. Nothing
about a balance is stored in the ephemeral accounts: losing them loses
resting orders and unconsumed maker fills, which the book epoch rule
voids (see below).

## Flows

1. **Deposit (L1, one signature).** USDC moves into the vault and
   `receipt.deposited_total` rises. The rollup credits the difference the
   next time the account is touched.
2. **Trade (rollup).** `PlaceOrder` matches up to 8 fills; the taker settles
   at once, makers through `FillEvent`s that `ConsumeEvents` applies.
   Session keys may place and cancel, never withdraw.
3. **Prices and funding.** The keeper posts index quotes (refused if
   degraded, stale or wider than 1%; moves capped per second). Funding and
   liquidation trigger on the median of book mid, index and last trade.
   - **Confidence** is the largest distance between the index and any
     issuer price it used. Nothing caps it. The keeper posts it as quoted
     or not at all, and the program refuses a post whose confidence is
     above 1% of the price. A market with one issuer carries 0.5% of the
     price, a policy haircut. Allowed leverage falls with confidence, from
     the market's maximum at 0 to 1x at 1%.
   - **A refused market goes stale after 10 s.** The program then takes no
     new position in it, pauses its funding, and holds every account with
     a position in it: no withdrawal, no new or larger position in any
     market, no liquidation. So the runbook closes a market whose issuers
     disagree by more than 1% to new positions first, while its open
     interest is 0. OpenAI, with five pre-IPO wrappers that are different
     legal claims, is the case in point. A stale slot is posted again only
     at or under 0.8%, so a market at the limit does not flap.
   - **Board age is the keeper's post time.** The keeper stamps each post
     with its own clock. The issuer quotes behind it are older: a basket
     accepts quotes up to 900 s old, or 3,600 s for pre-IPO wrappers. The
     terminal and the dashboard show the issuer quote age next to the
     board age.
4. **Checkpoint.** The keeper begins (books locked, rings empty); anyone
   sends one `CheckpointUser` per changed account (writes the withdrawable
   limit, commits the account); the keeper finishes (commits board,
   markets, `Checkpoint` last).
5. **Withdrawal (one signature).** `RequestWithdrawal` debits collateral in
   the rollup and commits the ticket with a post-commit action that runs
   `PayWithdrawal` on L1. Payout is capped by the last complete checkpoint
   plus deposits since, and can be re-sent by anyone. A withdrawal inside
   that cap is paid in seconds. The rest is paid after the next checkpoint:
   the keeper sends `PayWithdrawal` itself once the checkpoint lands.
   Checkpoints for withdrawals are at least 5 minutes apart and limited per
   day; otherwise within 12 hours.
6. **Liquidation.** Permissionless and partial. Losses go to insurance
   first, then the LP vault up to what its margin allows; anything left is
   bad debt on the account. When the vault cannot carry what the book left
   over, the program answers `InsufficientMargin` and reverts the book's
   fills too; the keeper then sends the liquidation once more without the
   vault, so the book's share still closes. No liquidation has happened on
   devnet yet. On 14 Dec 2026 the insurance fund and the LP vault held no
   collateral, and `LpConfig` did not exist.
7. **Close.** Accounts release (commit and undelegate) and close on L1 for
   their rent. Markets go Closing, close their books (rent back to the
   market), undelegate, then close on L1.

## What a rollup reset does

The rollup can come back at its last commit. Then:

* Balances are whatever the last complete checkpoint and later commits
  say. A user record never claims more than its own committed limit.
* Withdrawals already requested are on the committed ticket, which re-debits
  them before anything else runs.
* Book pages may survive with orders from a lost future, or vanish.
  `ReinitBook` moves the market to a new epoch (the clock keeps epochs from
  repeating), which voids every resting order and reservation from older
  epochs. Missing pages are created again.
* Checkpoint ids also carry the clock, so a replayed id cannot match an old
  record.

Known limit: if a reset drops a checkpoint after some user records landed,
those users hold newer state than their counterparties. The payout cap
still bounds each user by its own record; the two sides of the book stay
out of step until an operator reconciles them. There is no automatic
reconciliation.

Unverified limit: `FinishCheckpoint` commits the board, every market and
the `Checkpoint` in one intent. v1 found MagicBlock's scheduler rejecting a
27-account intent (`0xa0000002`, `scripts/v3-sharded-commit.mjs`), so many
markets may need the finish split. Not tested with more than one market.

## Trust and audit boundaries

| Party | Can | Cannot |
| --- | --- | --- |
| Trader wallet | trade, withdraw to its own token account, open and close sessions, close its account | move anyone else's balance |
| Session key | place and cancel for one owner until expiry | withdraw, deposit, open sessions |
| Reporter (1 or 2 keys) | post prices within the move cap | trade, move funds |
| Keeper | begin and finish checkpoints, reinit books | move funds; the program re-checks every keeper action |
| Anyone | consume events, checkpoint users, crank funding, liquidate, `PayWithdrawal` | pay to anyone but the owner's ATA, or more than the cap |
| Admin | list, halt, close markets; set roles, fees, LP limits; pause | take from the vault: there is no admin withdrawal path |
| Guardian | pause deposits or trading | anything else |
| LP strategy key | place and cancel orders for the LP vault inside its band and position caps. It can take as well as post | withdraw LP funds |
| MagicBlock validator | order and execute rollup transactions, delay or drop commits | forge signatures; it can censor and reorder, and a reset rolls back unpaid state |
| Index service | supply prices | bypass the confidence, staleness and move-cap checks |

Two limits that are open today:

* **The LP strategy key can take.** A stolen key could trade the vault
  empty against a wallet the thief controls. The vault therefore takes no
  public deposits until the program enforces post-only for that key.
* **The fee payer can be drained.** `RequestWithdrawal` charges the
  `Checkpoint` account directly, about 0.001006 SOL once an account has
  used its 25 sponsored commits. Many small requests empty it. Nothing
  refills it automatically, because a refill would feed the drain. The
  keeper caps its own checkpoint spend per day and a health check watches
  the balance. The fix needs a program upgrade.

Audit scope, in order of risk:

1. Custody: `Deposit`, `PayWithdrawal`, `CloseAccount` (the only paths that
   move USDC) and the payout cap.
2. Checkpoint protocol: `ckpt_limit`, ids, the ordering assumption (records
   land before `Checkpoint`), dirty-user accounting.
3. Risk engine: margin, liquidation waterfall, funding clamp, open-interest
   caps, the median trigger.
4. MagicBlock glue: the hand-written bincode encodings in
   `src/magicblock.rs` (checked against the upstream crates in
   `tests/encodings.rs`), the undelegate callback, ephemeral-account
   sponsorship.
5. Off-chain: keeper-v2 and the scripts sign with hot keys but cannot move
   funds the program would refuse.

Open questions the spikes answer on devnet (runbook, "Spikes"): whether a
failed post-commit action reverts its commit, and whether ephemeral books
survive 24 hours and a rollup restart.
