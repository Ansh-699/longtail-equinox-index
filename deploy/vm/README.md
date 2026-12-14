# VM unit files

Tracked copies of the systemd units for the v2 services on the Azure VM
(`138.91.41.33`, see [`docs/v2/runbook.md`](../../docs/v2/runbook.md)).

**Two things here were compared with the VM on 14 Dec 2026 and corrected:
the quote bot unit (its command line and its environment file) and the Node
version. Nothing else has been compared.** The files were written on
14 Dec 2026 from the repository alone: the unit files already tracked under
`services/*/deploy/`, the runbook and each service's README. Each file says
at its top what was compared. Compare each one with the host before
trusting or installing it.

| File | Runs | Working directory | Environment file |
| --- | --- | --- | --- |
| `equinox-keeper-v2.service` | `services/keeper-v2/src/keeper.ts --send` | `/opt/equinox-v2` | `/etc/stockstream/keeper-v2.env` |
| `equinox-quote-bot-v2.service` | `scripts/v2/quote-bot.mjs --markets deploy/vm/quote-bot-markets.json --keypair <path> --send` | `/opt/equinox-v2` | none on the VM; `/etc/stockstream/quote-bot-v2.env` is optional |
| `equinox-index.service` | `services/index/src/server.ts` | `/opt/equinox/services/index` | `/etc/stockstream/index.env` |
| `equinox-health.service`, `equinox-health.timer` | `scripts/health-check.mjs`, every minute | `/opt/equinox` | `/etc/stockstream/health.env` |
| `quote-bot-markets.json` | the markets the quote bot quotes: Anthropic, SpaceX, Tesla | | |

The variable names each service reads are listed at the top of its unit
file. No value is tracked here. Keys, RPC URLs and the alert webhook stay in
the environment files on the VM (mode 600, owned by root).

## Compare with the VM first

For each unit run `systemctl cat <unit>` on the VM and check these points.
Each is a guess made from the repository, except points 2 and 6.

1. **Paths.** `WorkingDirectory`, the `EnvironmentFile` path and `User`. The
   runbook names `/opt/equinox-v2` and `/etc/stockstream/keeper-v2.env` for
   the keeper. The index and health units keep `/opt/equinox` from the
   older tracked copies.
2. **Quote bot command line (compared on 14 Dec 2026).** The host's unit
   has no environment file. It passes the key path with `--keypair` and,
   since the rollout of 14 Dec 2026, `--markets deploy/vm/quote-bot-markets.json`,
   which leaves OpenAI out. This copy now does the same. The host passes no
   `--notional`, `--spread-bps` or `--interval`, so the script's defaults
   apply: 150 dollars a side, 40 bps and 5 s. The unit as it was before the
   rollout is kept on the VM as `equinox-quote-bot-v2.service.bak-20261214`.
3. **Ports.** The keeper's `STATUS_PORT` must match the health check's
   `KEEPER_V2_STATUS_URL` (default `http://127.0.0.1:8791/status`). The
   index's `PORT` must match the keeper's `INDEX_URL` and the Caddy routes
   for `/v1/index*` and `/index`.
4. **State directories.** `StateDirectory=equinox-keeper-v2` gives the keeper
   `/var/lib/equinox-keeper-v2` for `spend.json`. Under `ProtectSystem=strict`
   the keeper cannot write the ledger without it, and then only cadence
   checkpoints run. `StateDirectory=equinox-health` holds the health check's
   `state.json`.
5. **Key paths.** `ProtectHome=true` hides `/home` and `/root`. `KEEPER_KEYPAIR`
   and `KEYPAIR` must name files outside them.
6. **Node (compared on 14 Dec 2026).** The VM runs Node 22.23.5, not the
   Node 24 the repository asks for. The keeper and the index, which run
   `.ts` files directly, run on it. Since the rollout of 14 Dec 2026 the
   index service at `799b9f2` runs on that version; the keeper at `0e1630e`
   runs on the same host. `/opt/equinox-v2` needs the repository's
   runtime dependencies in `node_modules` (`@solana/kit` and the packages
   `clients/equinox-v2` imports). How they were installed on the host is not
   recorded.

If the host differs, change the file here to match the host, or change the
host on purpose. Then delete the "NOT COMPARED" or "PARTLY COMPARED" lines
from that file.

## Install

Run on the VM by the operator. Nothing here was run while writing this note.

```sh
# From a checkout or archive of this commit on the VM:
sudo install -m 644 deploy/vm/equinox-keeper-v2.service deploy/vm/equinox-quote-bot-v2.service \
  deploy/vm/equinox-index.service deploy/vm/equinox-health.service deploy/vm/equinox-health.timer \
  /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now equinox-index equinox-keeper-v2 equinox-quote-bot-v2 equinox-health.timer
systemctl is-active equinox-index equinox-keeper-v2 equinox-quote-bot-v2 equinox-health.timer
curl -s 127.0.0.1:8791/status          # the keeper: 200 and "healthy": true
sudo systemctl start equinox-health && journalctl -u equinox-health -n 5 --no-pager   # prints "ok"
```

`systemd-analyze verify deploy/vm/*.service deploy/vm/*.timer` checks the
syntax on any machine with systemd.

The keeper's status for the public is `GET /status/public` on the same port.
To serve it, add this inside the existing site block for `api.ansht.in` in
the Caddyfile, before its catch-all `reverse_proxy`. The snippet was not run
through `caddy validate`:

```
	handle /v2/status {
		rewrite * /status/public
		reverse_proxy 127.0.0.1:8791
	}
```

## Older copies

`services/index/deploy/equinox-index.service` and
`services/market-maker/deploy/equinox-health.service` and `.timer` are the
files the index and health units here were copied from. The copies here add
only the header and, for the index, `StartLimitIntervalSec=0`. Keep the two
sets identical or delete the older ones.
