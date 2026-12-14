import { expect, it, vi } from "vitest";
import { runScheduled, v1JobsOn } from "./v1-jobs";

// Mock bindings: the cron only asks whether D1 and an RPC URL are bound.
const bound = { DB: {} as D1Database, SOLANA_RPC_URL: "https://l1.fixture.test", INGESTION: "on", KEEPER_ORCHESTRATION: "on" };
const jobs = () => ({ cleanup: vi.fn(async () => undefined), ingestion: vi.fn(async () => undefined), keepers: vi.fn(async () => undefined) });

it("the cron with V1_JOBS unset runs no v1 job, even with both v1 opt-ins on", async () => {
  for (const V1_JOBS of [undefined, "", "off", "true", "ON"]) {
    const ran = jobs();
    await runScheduled({ ...bound, V1_JOBS }, ran);
    expect(ran.cleanup).toHaveBeenCalledTimes(1); // housekeeping is not a v1 job
    expect(ran.ingestion).not.toHaveBeenCalled();
    expect(ran.keepers).not.toHaveBeenCalled();
  }
});

it("the cron with V1_JOBS=on runs the v1 jobs again, each still behind its own opt-in", async () => {
  const ran = jobs();
  await runScheduled({ ...bound, V1_JOBS: "on" }, ran);
  expect([ran.cleanup, ran.ingestion, ran.keepers].map((job) => job.mock.calls.length)).toEqual([1, 1, 1]);

  const keepersOnly = jobs();
  await runScheduled({ ...bound, V1_JOBS: "on", INGESTION: undefined }, keepersOnly);
  expect([keepersOnly.ingestion, keepersOnly.keepers].map((job) => job.mock.calls.length)).toEqual([0, 1]);

  const neither = jobs();
  await runScheduled({ ...bound, V1_JOBS: "on", INGESTION: undefined, KEEPER_ORCHESTRATION: undefined }, neither);
  expect([neither.cleanup, neither.ingestion, neither.keepers].map((job) => job.mock.calls.length)).toEqual([1, 0, 0]);
});

it("a failing v1 job does not stop the other, and nothing runs without D1 or without an RPC URL", async () => {
  const failing = { ...jobs(), ingestion: vi.fn(async () => { throw new Error("keeper lease unavailable"); }) };
  await runScheduled({ ...bound, V1_JOBS: "on" }, failing);
  expect(failing.keepers).toHaveBeenCalledTimes(1);

  const noDb = jobs();
  await runScheduled({ ...bound, V1_JOBS: "on", DB: undefined }, noDb);
  expect(noDb.cleanup).not.toHaveBeenCalled();

  const noRpc = jobs();
  await runScheduled({ ...bound, V1_JOBS: "on", SOLANA_RPC_URL: undefined }, noRpc);
  expect([noRpc.cleanup, noRpc.ingestion, noRpc.keepers].map((job) => job.mock.calls.length)).toEqual([1, 0, 0]);
});

it("only the exact value on switches v1 back on", () => {
  expect(v1JobsOn({ V1_JOBS: "on" })).toBe(true);
  expect(v1JobsOn({})).toBe(false);
});
