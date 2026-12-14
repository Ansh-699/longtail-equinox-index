/** Hand-maintained optional operational bindings not inferred from wrangler. */
interface Env {
  /** Market-maker bot keys (devnet; never the market authority). */
  /** services/market-maker's status endpoint, e.g. http://<vm-ip>:8080/v1/mm/status. */
  MM_STATUS_URL?: string;
  /** "on" enables the transaction-submitting keeper jobs in the scheduled handler (v1: also needs V1_JOBS). */
  KEEPER_ORCHESTRATION?: string;
  /** "on" brings back what v1 needs from this Worker: the cron's ingestion and keeper jobs, and the v1 faucet (src/v1-jobs.ts). Unset: off. */
  V1_JOBS?: string;
  /** equinox-v2 test USDC mint and its mint authority (secret), for `POST /v1/faucet {program: "v2"}`. */
  EQV2_COLLATERAL_MINT?: string;
  EQV2_FAUCET_KEYPAIR_JSON?: string;
  INGESTION?: string;
  PYTH_PRO_FEED_ID?: string;
  PYTH_PRO_MIN_CHANNEL?: string;
}
