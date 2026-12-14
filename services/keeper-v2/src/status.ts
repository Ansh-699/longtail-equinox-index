/** Landed-transaction ages per job, for `GET /status`. */
export type JobStatus = {
  lastLandedAt: number | null;
  lastSignature: string | null;
  lastError: string | null;
  landed: number;
  failed: number;
};

export class Status {
  readonly startedAt: number;
  private jobs = new Map<string, JobStatus>();

  constructor(now: number) {
    this.startedAt = now;
  }

  private job(name: string): JobStatus {
    let job = this.jobs.get(name);
    if (!job) this.jobs.set(name, (job = { lastLandedAt: null, lastSignature: null, lastError: null, landed: 0, failed: 0 }));
    return job;
  }

  landed(name: string, signature: string, now: number) {
    const job = this.job(name);
    Object.assign(job, { lastLandedAt: now, lastSignature: signature, lastError: null, landed: job.landed + 1 });
  }

  failed(name: string, error: string) {
    const job = this.job(name);
    Object.assign(job, { lastError: error.slice(0, 300), failed: job.failed + 1 });
  }

  /**
   * `ageSeconds` is null until a job lands. `healthy` needs every job in
   * `required` (the ones that run on a clock, like price posts) to have
   * landed within `maxAgeSeconds`; event-driven jobs only report.
   */
  report(now: number, maxAgeSeconds: number, required: string[]) {
    const jobs = Object.fromEntries(
      [...this.jobs].map(([name, j]) => [name, { ...j, ageSeconds: j.lastLandedAt === null ? null : now - j.lastLandedAt }]),
    );
    const healthy = required.every((name) => {
      const age = jobs[name]?.ageSeconds;
      return age !== null && age !== undefined && age <= maxAgeSeconds;
    });
    return { startedAt: this.startedAt, uptimeSeconds: now - this.startedAt, healthy, jobs };
  }
}

type Report = ReturnType<Status["report"]>;

/**
 * What `GET /status/public` may show of a full report: health, job ages,
 * counts and last signatures, and the named sections. Error text, start
 * time and anything added to the full report later stay out.
 */
export function publicStatus<T extends Report & { checkpoint: unknown; payer: unknown; keeperL1: unknown; markets: unknown }>(full: T) {
  return {
    healthy: full.healthy,
    jobs: Object.fromEntries(
      Object.entries(full.jobs).map(([name, j]) => [
        name,
        { ageSeconds: j.ageSeconds, landed: j.landed, failed: j.failed, lastSignature: j.lastSignature },
      ]),
    ),
    checkpoint: full.checkpoint as T["checkpoint"],
    payer: full.payer as T["payer"],
    keeperL1: full.keeperL1 as T["keeperL1"],
    markets: full.markets as T["markets"],
  };
}

/** True once no tick has succeeded for `limitMs`: the process then exits and systemd restarts it. */
export function stalled(lastOkMs: number, nowMs: number, limitMs = 60_000): boolean {
  return nowMs - lastOkMs > limitMs;
}
