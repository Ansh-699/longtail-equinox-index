/**
 * v1 is retired on devnet. What this Worker still does for it on its own (the cron's ingestion and
 * keeper jobs) or with the v1 keeper key on a visitor's request (the v1 faucet) runs only while
 * V1_JOBS is "on". Unset means off, so bringing v1 back is one variable, not a code change:
 * `"V1_JOBS": "on"` under `vars` in wrangler.jsonc, or `wrangler deploy --var V1_JOBS:on`.
 * D1 housekeeping and the v2 faucet do not depend on it.
 */
export const v1JobsOn = (env: Pick<Env, "V1_JOBS">): boolean => env.V1_JOBS === "on";

/** What `POST /v1/faucet` answers for a v1 claim while v1 is off. Shown to the visitor as it is. */
export const V1_FAUCET_OFF = "the v1 faucet is switched off because v1 is retired on devnet; get v2 test funds on /v2";

export interface ScheduledJobs {
  /** D1 housekeeping: expired sessions, rate limits and operation keys. Touches no chain. */
  cleanup(): Promise<unknown>;
  /** v1: index the L1 custody events of the v1 markets. */
  ingestion(): Promise<unknown>;
  /** v1: the six keeper jobs, which submit transactions signed by the v1 keeper key. */
  keepers(): Promise<unknown>;
}

/**
 * The minute cron. Housekeeping always runs. The v1 jobs need V1_JOBS=on and then, as before,
 * their own opt-in each; a failure in one never stops the other.
 */
export async function runScheduled(env: Pick<Env, "DB" | "SOLANA_RPC_URL" | "V1_JOBS" | "INGESTION" | "KEEPER_ORCHESTRATION">, jobs: ScheduledJobs): Promise<void> {
  if (!env.DB) return;
  await jobs.cleanup();
  if (!v1JobsOn(env) || !env.SOLANA_RPC_URL) return;
  // Opt-in: on the Workers Free plan a cron run gets 10 ms of CPU and ingestion
  // never finished inside it (exceededCpu every minute; 4 of ~5,500 runs completed).
  // A lease or idempotency conflict just means another instance is already ticking.
  if (env.INGESTION === "on") await jobs.ingestion().catch(() => {});
  // Opt-in: these jobs submit transactions, so they never start just because a cron trigger exists.
  if (env.KEEPER_ORCHESTRATION === "on") await jobs.keepers().catch(() => {});
}
