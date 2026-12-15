# Equinox status (2026-12-14)

The state of the devnet deployment. The v2 design is in
[`docs/v2/architecture.md`](../v2/architecture.md) and the v1 design in
[`docs/architecture.md`](../architecture.md). Earlier status history lives in
git (`git log -- docs/status`).

## Deployed state (14 Dec 2026, 23:25 UTC)

This block is the only part of this file that says what is running today.
The sections after it are dated records. It is replaced whole when the
deployment changes. Every time in it is on 14 Dec 2026 unless it names
another day.

The 14 Dec changes (`0e1630e`, `799b9f2`, `22583c5`) were rolled out on
14 Dec 2026 between 14:02 and 14:25 UTC. The site was deployed a second
time at about 15:17 UTC, from `b7fd6c9`, a third time at 18:21 UTC, from
`2b33935`, which holds the fixes for that afternoon's audit, and a fourth
time at 23:07 UTC, from `de685a3`: one page in the navigation, a payout
sentence that says what the program does, the weekday on the one-click
line, and test USDC amounts without a dollar sign. The index dashboard
and the docs site were deployed at 18:23 UTC and not since. The steps
and the rollback commands are in [`docs/v2/runbook.md`](../v2/runbook.md),
"Deployed state" and "Roll out the 14 Dec changes". Program
`CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ`, four markets.

| Piece | Runs | Rollback |
| --- | --- | --- |
| Site, Worker `equinox` | version `ac558ab2-6c39-4527-bd6e-dea39de0bb66`, built from `de685a3`, deployed at 23:07 UTC | version `d6c3b845-013c-49b6-a78a-fb94678c7d4f` (built from `2b33935`) |
| Market API, Worker `stockstream-market-api` | version `d216a102-df6a-4a18-abd8-6b05585a9460`, deployed with `--var V1_JOBS:on` | version `f8350e06-e921-4671-b84d-8132a2604b56` |
| Index dashboard, Worker `longtail-equinox` | version `75b63002-4066-490b-8769-56a64796b067`, deployed at 18:23 UTC | version `5eb05465-540f-47e6-b639-044694487e46` (from `799b9f2`) |
| Docs site, Worker `equinox-docs` | version `4b106495-1455-472c-9108-61fa0abc6564`, deployed at 18:23 UTC | the version before it is not in the operator's record |
| Keeper on the VM, `equinox-keeper-v2` | commit `0e1630e`, cadence 12 hours | the files `*.bak-bd4ebd1` on the VM |
| Index service on the VM, `equinox-index` | commit `799b9f2` on Node 22.23.5 | the files `*.before-799b9f2` on the VM |
| Quote bot on the VM, `equinox-quote-bot-v2` | quotes Anthropic, SpaceX and Tesla (`--markets deploy/vm/quote-bot-markets.json`) | `equinox-quote-bot-v2.service.bak-20261214` on the VM |

The Worker versions, the times of the deployments and the VM rows are the
operator's record. Neither Cloudflare nor the host was read for this
block. The readings below are from the public endpoints, the rollup and
Solana devnet, each at the time it names.

- **OpenAI is closed to new positions.** `SetMarket` put it in reduce-only
  mode at 14:02:05 UTC (rollup transaction
  `52MWsbGoAfUrHix1cE1HZYmuDsvpiwEEEmHdnUMq9zbsGht9Pqjtb4VxhCDipx8X3jUjC5M7A5ksqSgQwXLAxj7y`,
  fee 0, signed by the admin). At 23:16 UTC
  `https://equinox.ansht.in/v1/index` gave OpenAI `tradable: false` and
  "Issuers disagree by 33.8% (limit 1.0%)", and its board mode as
  reduce-only. The keeper posts no OpenAI price. The board's slot was last
  posted at 14:08:28 UTC with a confidence of 0.900% and has been stale
  since. At 14:32 UTC open interest was 0 and no account held OpenAI, so
  the stale slot froze nobody, and the quote bot's last two OpenAI orders
  (18 lots each) still rested on the book. Nothing can fill them.
- **Anthropic carries the single-source floor.** Its confidence was 0.5% of
  the price on the index and on the board at 23:16 UTC, so its initial
  margin is 20% (5x) where it was 10%. Read at 14:32 UTC: eight accounts
  hold it, 480 lots (4.8 shares) long and 480 short: the quote bot (short
  480), the admin (long 200), one more test wallet (long 30) and five
  wallets left by aborted runs of `scripts/e2e/v2.mts` (long 50 each). Each
  had positive free collateral. The smallest was the quote bot's, 357.21
  test USDC. At 23:19 UTC the terminal still showed an open interest of
  4.80 shares.
- **SpaceX and Tesla** are posted as before. Their board slots were 0 to
  2 s old at each read, the last at 23:16 UTC. Their index
  confidence was 0.09% and 0.06% of the price at 14:22 UTC, 0.21% and 0.40%
  at 14:32 UTC, 0.80% and 0.44% at 14:38 UTC, 0.12% and 0.12% at 17:15
  UTC, 0.10% and 0.04% at 18:34 UTC, and 0.08% and 0.17% at 23:16 UTC.
  Above 1% the keeper stops posting a market, as it did with OpenAI. At
  14:32 UTC they had no open interest.
- **Chart history starts at 14:08:29 UTC on 14 Dec 2026.**
  Restarting the index service emptied its 24 hours of history, which the
  `/v2` chart, the home page chart and both dashboards draw. It refills at
  one point a minute: 24 points at 14:32 UTC, 186 at 17:15 UTC, 264 at
  18:34 UTC, 546 at 23:17 UTC. At 23:17 UTC
  `https://equinox.ansht.in/v1/index/<symbol>/history` gave 14:08:29 UTC
  as the first point of each of the four markets, with no gap longer than
  150 s. The service drops a point once it is 24 hours old
  (`MAX_HISTORY_AGE_S` in `services/index/src/server.ts`, the same at
  `799b9f2`). So that first point leaves the history at 14:08 UTC on
  15 Dec 2026, and a chart read later starts 24 hours before its reading.
- **Site, read at 23:16 UTC.** `/v2` loads the chunk
  `v2-terminal-DmvN9qGx.js`, as it did again at 23:25 UTC. `/`, `/v2`,
  `/pre-ipo`, `/portfolio`, `/activity`, `/settings`, `/launch` and
  `/trade` answered 200. What the fourth deployment changed, and the items
  of the afternoon's audit, as the live pages now read:
  - The navigation on `/v2` holds only "Trade" (`/v2`), and no "Pre-IPO"
    or "Launch". A phone's menu adds "Settings" and "Docs". The market
    header says "settles in test USDC". Read in headless Chrome, signed
    out, at 23:19 to 23:20 UTC: at 1,280, 1,366 and 1,440 px the primary
    navigation was the one link, and at 390 px the opened menu read
    "Trade", "Settings", "Docs". `/pre-ipo` showed the same one link.
  - The chunk holds "Paid in seconds when the last checkpoint and your
    deposits since cover it, otherwise after the next checkpoint.", "To be
    paid on Solana" and "Trading account · test USDC", each once, and
    "After the next checkpoint" nowhere. The home page's card on
    collateral ends "in seconds when the last checkpoint and your deposits
    since cover it, otherwise after the next checkpoint." The card beside
    it says "the issuers' tokens".
  - Signed in, by the log of the 23:13 UTC journey: the wallet tile read
    "1,000.00" and later "825.00", where the runs of 14:22 and 18:25 UTC
    read "$1,000.00" and "$825.00". The journey waits for the payout note
    to hold the new sentence, and it passed. It waits only for the first
    words of "One-click trading on until", so the weekday on that line was
    not read on the live site. The chunk holds its format: a short
    weekday, then hour and minute.
  - The two "Equinox Index" links on `/v2` open
    `https://equinox.ansht.in/index?symbol=ANTHROPIC`, and the one on the
    home page opens `https://equinox.ansht.in/index`. Neither page names
    `api.ansht.in/index`.
  - `/v2` carries "Data by CoinGecko API" once, linked to
    `https://www.coingecko.com/en/api`, and no "Powered by CoinGecko". In
    headless Chrome, signed out, at widths of 390, 1,280, 1,366 and 1,440
    px (23:19 to 23:20 UTC), the credit sat on the price line, whole and
    in view without scrolling, and the page did not scroll sideways. On
    the home page at the same four widths the first credit was in the
    first screen, 109 to 136 px from the top.
  - The stats strip is still cut at 1,280 px. Its last item, "Price
    source", showed its value "Equinox Index" in full at 1,366 and 1,440
    px, and as "Equinox Ind" against the "v2 · devnet" chip at 1,280 px.
    The audit noted the cut, and neither `2b33935` nor `de685a3` changed
    the strip.
  - "Docs" opens `https://github.com/Ansh-699/longtail-equinox-index#readme`
    and "How v2 works" opens that repository's `docs/v2/architecture.md`.
    Neither `/v2` nor the home page names the v1 docs site or
    `github.com/Ansh-699/Equinox`.
  - The header's Explorer icon on `/v2` opens the v2 program
    `CyMyBKkjLAxMQ83keByHf1K8WFWf8DvR2qLmFKCjuyNZ`.
  - `/launch`, `/trade`, `/pre-ipo`, `/portfolio`, `/activity` and
    `/settings` carry "v1 is retired on devnet". `/launch` has no link to
    `/launch/mainnet`. The home page has 8 links to `/v2`, none to
    `/trade`, and one to `/launch`, its footer's "Launchpad (v1, retired)".
  - The bundle holds the 24-hour rule for a shown board price (chunk
    `use-v2-CIzmhXtA.js`, read at 23:20 UTC). No board post is 24 hours old
    yet, so the rule has not been seen at work on the live pages. OpenAI's
    post of 14:08:28 UTC is 24 hours old at 14:08 UTC on 15 Dec 2026 if the
    market stays closed.
- **Dashboard, read at 23:17 UTC.** The page at
  `https://equinox.ansht.in/index` is `services/index/public/index.html`
  of `de685a3`, byte for byte (28,590 bytes). The file has not changed
  since `2b33935`. Its "v2 board price" card prints "No current price"
  once the board's post is 24 hours old or older. `GET /v1/index` still
  returns `board.price` at any age, with `ageS` and `stale`. In headless
  Chrome at 23:19 UTC the page for OpenAI read "Not tradable on /v2 now:
  Issuers disagree by 33.8% (limit 1.0%)", and its board card "$804.35
  posted 9 h ago by the keeper, past the 10 s limit".
- **Docs site, read at 23:17 UTC.** `https://equinox-docs.ansht.workers.dev`
  says "This site documents Equinox v1" and "v1 is retired on devnet", and
  its "Open app" goes to `https://equinox.ansht.workers.dev/v2`.
- **Faucet.** At 23:13:35 UTC the faucet key sent 0.015 SOL and minted
  1,000 test USDC to the journey's new wallet in one Solana devnet
  transaction,
  `5w6MnRhak6pEBLGUeG7HBbd8cb3fXCyPBgMKrZhvLqatGW85j2FjVUkLxnBGUEiWDpm8FJB3khauzTjRD7Zaz3BA`.
  It cost the key 15,759,475 lamports (read at 23:18 UTC): 15,000,000 to
  the wallet, 754,475 to one other account, which the runbook counts as
  token-account rent, and a fee of 5,000. The claims of 14:21:20 and
  18:25:26 UTC cost the same.
- **Rollup, read at 14:32 UTC:** the fee payer holds 493,253,600 lamports.
  The last checkpoint finished at 08:03:52 UTC. The quote bot rests one bid
  and one ask in each market (its OpenAI pair is from before the rollout),
  and four of the five abandoned wallets rest a bid in Anthropic. The
  rollup was not read again for this block, except through the index
  service's `board` field and for the journey's five transactions.
- **Live journey on the present build** (`SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts`, new wallet [`9yGd4bsg…`](https://explorer.solana.com/address/9yGd4bsgVs1Y4tZGRCXvudxmrRFhygn9wX8B2yowdvPS?cluster=devnet)): PASS at 23:13 UTC on 14 Dec 2026, in 29.8 seconds with 8 wallet prompts, by its log. The operator ran it after the 23:07 UTC deployment, and it was not run again for this block. The terminal read "Closed to new positions: issuers disagree by 35.1%" on OpenAI and "confidence ±0.50% · policy haircut, one issuer" on Anthropic. The [faucet sent 1,000 test USDC and 0.015 SOL](https://explorer.solana.com/tx/5w6MnRhak6pEBLGUeG7HBbd8cb3fXCyPBgMKrZhvLqatGW85j2FjVUkLxnBGUEiWDpm8FJB3khauzTjRD7Zaz3BA?cluster=devnet). Then: [open account](https://explorer.solana.com/tx/3gydFqzYz4iDLBXuf6amcaKENy66mX48HPRHjkBSKLwwfmzogsF5Fejjdmhww5BKqevvamDDBUpT6ToQVstohHZ4?cluster=devnet), [deposit 200 test USDC](https://explorer.solana.com/tx/KkwCJw7W1Q3uDUj9hYpkLaBHmiaoHAuj3hVoGHKkZDi3roM2aYf6Ln1dVaNRWWvGVNNWyYohnptbWV3QMP8vRSC?cluster=devnet), [buy 0.1 Anthropic](https://explorer.solana.com/tx/5gfcJG1UbWdCeH1jaJoMEgytFmt5ZTPJHGsgoDrayatuhxJnGuremLtcXgKVbzpcMH4LoxLh18fZKnuyZAkqf8cF?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [close](https://explorer.solana.com/tx/4Hzzq5rJVcmRyW5JScAk19jyPEvNLrrDvNGR4gcm1ac8NHX4eb9mq9K9NsaT5vEWntYQowwdZBJnZCSzuSmrwCnG?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [one-click trading on](https://explorer.solana.com/tx/532ybqZaVUswHLA5BCam1jh6jb39xjSzCWtDZ286rVKACsFqddy3feAVZXdW6dLtnQwmbzyBuGX4nFdHgyKpfSJ7?cluster=devnet), [an order with no prompt](https://explorer.solana.com/tx/2bkoTe61EAcUHDEjQzymzAzokaQsv7yrfmEvkBWaKbRezhec6TkRFi5u1S6S2cRUsstrSGGk3tGLumVtYRiHjT47?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [its cancel with no prompt](https://explorer.solana.com/tx/VurSdBf6kANWGm4cAx2geEXfoFELDRo9jpjC3qbegDNo9zoUs9Qh6GFupViePp15Wvq5s6m9HLtJ5mvr8YxmZaP?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [one-click trading off](https://explorer.solana.com/tx/3Ux1nwFXv1qmiSqY3Q34SDu9snZDGYVY7iQEKfantrC3Jf3vHnA514VxC2fNNt49tJ2kdSWNxETX49MwVQEwic32?cluster=devnet), [request a 25 test USDC withdrawal](https://explorer.solana.com/tx/2NHBdid64pLktGr8JvdoRsRfid5syMPQ1DrfgmQVW7JozzAhuySPCrRgsdbAGZFA1nL2CphPtEagBuME2gPAGApw?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app), [payout on Solana](https://explorer.solana.com/tx/5rW8kvweqSFaa894nVfM8b1gq7ww1W1W1ETb4mHpuqjcDEC1sRSWScyRVavPVWEZCyNCEWtRpT4zUJhDTHAHZWFh?cluster=devnet). The withdrawal was paid within seconds, without waiting for a checkpoint, and the wallet ended with 825.00 test USDC. The script checked the receipt and the token balance on chain. By the log's last lines 174.915080 test USDC stays in that trading account, with no open position and no resting order. Read again at 23:18 UTC with `getTransaction` on Solana devnet: the six Solana transactions (faucet, open account, deposit, one-click on, one-click off, payout) are finalized without an error, from 23:13:35 to 23:13:51 UTC. The payout is signed by the rollup's validator `MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57` and moves the wallet's token balance from 800 to 825. The wallet then held 825 test USDC and 5,626,000 lamports. At 23:18 UTC `getSignatureStatuses` on the rollup gave each of the five rollup transactions as finalized without an error. The five links marked `cluster=custom` open rollup transactions. For those, Solana Explorer first asks "Connect to an unknown RPC server?" and names MagicBlock's public devnet rollup RPC, `devnet-as.magicblock.app`. Choose Connect.
- **The journeys before it** passed on 14 Dec 2026 at 18:25 UTC against the site build of `2b33935` (wallet [`DCKn3KrS…`](https://explorer.solana.com/address/DCKn3KrSeVzUeDJZk3uBPQeGYv6ZoJzB1bTF8BtRjy3W?cluster=devnet), 45 seconds, 8 wallet prompts, [payout](https://explorer.solana.com/tx/5u4NA7txadEusWCzZQWhh2dCmuv9yXEipBwLjg6bNmU3K1dNtoMnKUMBv76udkH4WyeHWFD9abCpt3VbyrH15uQ?cluster=devnet)) and at 14:22 UTC against the site build of `2c41e76` (wallet [`7nrkB9se…`](https://explorer.solana.com/address/7nrkB9se8zhazwu4jq8WZmTPEJNEh4zcv1t1p7ubTboS?cluster=devnet), 49 seconds, 8 wallet prompts, [payout](https://explorer.solana.com/tx/2KqxyMnmYRoouyHyNqTyYMazAV5ykVKwV6ekUdR27hJnFhpxwxU28MDzmC9jbGwmZ9LppjYVz4cwht9X8eDyifCD?cluster=devnet)). No run against the build of `b7fd6c9` is recorded.
- **Not done:**
  - **Health check.** The VM still runs the older v1-only
    `scripts/health-check.mjs`. It fails every minute on v1's stale TSLA
    oracle and alerts nobody (read on the VM on 14 Dec before the rollout).
  - **v1 is running.** `https://api.ansht.in/v1/mm/status` answered
    `running: true` at 23:17 UTC. `/pre-ipo` still reads it. Stopping it
    and sweeping its wallets waits until after the hackathon deadline.
  - **The v1 faucet is on.** The market API runs with `V1_JOBS` on because
    the devnet Launch page depends on the v1 faucet. A deploy without
    `--var V1_JOBS:on` switches it off.
  - **Keeper public status** is not served:
    `https://api.ansht.in/v2/status` answered 404 at 23:17 UTC.
  - **The index page on the VM** (`https://api.ansht.in/index`) is the
    older page and is still served, with no redirect. At 23:16 UTC the
    pages served for `/v2`, the home page, `/launch`, `/trade` and
    `/pre-ipo` held no link to it. In headless Chrome at 23:19 UTC it
    printed "healthy" for OpenAI, a chain confidence of ±$272.07 "clamped
    to 0.9%" and the footer "On-chain: Equinox oracle snapshots on Solana
    devnet". Removing or redirecting it is a change on the VM.
- **No liquidation has happened on devnet yet.** The keeper's wallet
  `CT7Kew8ve8cD5mHWtfvVmxf32UCyRCMHMLZwBCSKPoY4` has an exchange account,
  which a liquidation needs, and held 0.0906 SOL on Solana at 14:32 UTC.
  The insurance fund and the LP vault held no collateral.
- **No withdrawal has needed a checkpoint yet.** Every withdrawal so far was
  covered by its wallet's own deposits and paid at once. The keeper's
  payout after a checkpoint has run only in tests and in a dry run.

## v2 record

- **2026-12-14, the fourth site deployment.** At 23:07 UTC the site went
  out from `de685a3`: the navigation lists only "Trade", the payout
  sentence says what the program does, the one-click line carries its
  weekday, and test USDC amounts carry no dollar sign. The dashboard
  Worker and the docs site stayed as deployed at 18:23 UTC. The live
  journey passed at 23:13 UTC. Those times are the operator's record. What
  was read afterwards is in "Deployed state".
- **2026-12-14, the third site deployment.** At 18:21 UTC the site went
  out from `2b33935`, which fixes what the audit below found. The
  dashboard Worker and the docs site followed at 18:23 UTC, and the live
  journey passed at 18:25 UTC. Those times are the operator's record. What
  was read afterwards stood in "Deployed state" until the fourth
  deployment (`git show 16cb101:docs/status/current.md`).
- **2026-12-14, the audit.** A read-only audit of the live site between
  14:55 and 15:45 UTC, confirmed by a second reader, found this on the
  builds of `2c41e76` and `b7fd6c9`. The "Equinox Index" links on `/v2`
  and the home page opened `https://api.ansht.in/index`, the older page on
  the VM. The terminal's credit read "Powered by CoinGecko" at the end of
  a stats strip that scrolls sideways. It was out of view at 390 and 1,280
  px and cut off at 1,366 px, and the home page's first screen had no
  credit. "Docs" opened the v1 docs site, whose "Open app" went to
  `/trade`. The header's Explorer icon opened the v1 program. "Launch" was
  in the navigation, and `/launch` carried no retirement notice and linked
  to `/launch/mainnet`. The market header said "settles in USDC". The
  site's GitHub links opened `github.com/Ansh-699/Equinox`, which presents
  v1. A board price was shown whatever its age. The audit also noted that
  the operator's copy of the index history, described below under "what
  the rollout showed about OpenAI", held points older than 24 hours. The
  operator's record has that copy deleted at 18:24 UTC on 14 Dec. Its
  folder was gone at 18:40 UTC.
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
  restart emptied it held 1,428 one-minute points from 13 Dec 14:08 to
  14 Dec 14:07 UTC. The operator kept it outside this repository and
  deleted it at 18:24 UTC on 14 Dec (the operator's record), so these
  counts can no longer be taken again. 821 lay in a lower group and 607 in
  an upper group, 16% to 27% above it. None lay between the two groups,
  and the index moved from one to the other 11 times. After the restart
  the public history shows a rise of 23% between 14:10:30 and 14:11:30 UTC
  and the earlier level again at 14:16:32 UTC.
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
