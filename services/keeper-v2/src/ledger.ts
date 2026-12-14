/**
 * What the keeper's checkpoints cost the fee payer, kept in
 * `STATE_DIR/spend.json` so the daily budget survives a restart. Each begun
 * checkpoint is one `{at, lamports, id}` entry; `id` is the checkpoint's
 * pending id, so a begin that landed without being seen is still counted
 * once when the keeper finds it running.
 *
 * It fails closed: a ledger that is missing, unreadable or cannot be saved
 * counts as the whole day's budget spent, so only cadence checkpoints run
 * until it works again. The one exception is an empty or absent directory
 * on first start, which begins an empty ledger.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeSync } from "node:fs";
import { join } from "node:path";

export type Spend = { at: number; lamports: number; id?: string; note?: string };

const DAY = 86_400;

/** The entries of a ledger file, or null when it is not one. */
export function parseLedger(text: string): Spend[] | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return null;
    for (const e of parsed) {
      if (typeof e !== "object" || e === null) return null;
      const { at, lamports } = e as Record<string, unknown>;
      if (typeof at !== "number" || typeof lamports !== "number") return null;
      if (!Number.isSafeInteger(at) || !Number.isSafeInteger(lamports) || at < 0 || lamports < 0) return null;
    }
    return parsed as Spend[];
  } catch {
    return null;
  }
}

/** Lamports recorded in the 24 hours up to `now`. An entry dated in the future counts. */
export function spentSince(entries: Spend[], now: number, windowSeconds = DAY): bigint {
  return entries.reduce((sum, e) => (e.at > now - windowSeconds ? sum + BigInt(e.lamports) : sum), 0n);
}

export interface SpendLedger {
  /** Lamports to count against the daily budget at `now`. */
  spent24h(now: number): bigint;
  /** Lamports of recorded checkpoints alone, for the runway estimate. */
  recorded24h(now: number): bigint;
  has(id: string): boolean;
  record(entry: Spend): void;
  /** Why the ledger counts the budget as spent, or null while it works. */
  readonly problem: string | null;
}

/** A ledger in memory only: for tests and local runs. */
export class MemoryLedger implements SpendLedger {
  entries: Spend[] = [];
  problem: string | null = null;
  spent24h = (now: number) => spentSince(this.entries, now);
  recorded24h = (now: number) => spentSince(this.entries.filter((e) => e.id !== undefined), now);
  has = (id: string) => this.entries.some((e) => e.id === id);
  record(entry: Spend) {
    this.entries.push(entry);
  }
}

export class FileLedger implements SpendLedger {
  private entries: Spend[] = [];
  private unsaved = false;
  problem: string | null = null;

  readonly path: string;
  readonly dailyLamports: bigint;
  readonly write: boolean;

  /**
   * `write` false (a dry run) reads the ledger and never touches the disk.
   * Otherwise a missing directory is created, an empty one gets an empty
   * ledger, and a ledger that is missing among other files or does not
   * parse is replaced by one entry worth the whole budget, dated `now`.
   */
  constructor(dir: string, dailyLamports: bigint, now: number, write: boolean) {
    this.path = join(dir, "spend.json");
    this.dailyLamports = dailyLamports;
    this.write = write;
    let text: string | null = null;
    let first = false;
    try {
      text = readFileSync(this.path, "utf8");
    } catch {
      try {
        first = readdirSync(dir).length === 0;
      } catch (error) {
        first = (error as NodeJS.ErrnoException).code === "ENOENT";
      }
    }
    const parsed = text === null ? null : parseLedger(text);
    if (parsed) {
      this.entries = parsed;
    } else if (first) {
      this.entries = [];
      this.save();
    } else {
      const why = text === null ? "missing" : "corrupt";
      console.error(`spend ledger ${this.path} is ${why}: counting today's early-checkpoint budget as spent`);
      if (write && text !== null) {
        try {
          renameSync(this.path, `${this.path}.corrupt`);
        } catch {
          // The replacement below overwrites it either way.
        }
      }
      this.entries = [{ at: now, lamports: Number(dailyLamports), note: `ledger ${why}: budget counted as spent` }];
      this.save();
      if (!write) this.problem = `ledger ${why}`;
    }
  }

  spent24h(now: number): bigint {
    if (this.unsaved) this.save();
    const spent = spentSince(this.entries, now);
    return this.problem && spent < this.dailyLamports ? this.dailyLamports : spent;
  }

  recorded24h(now: number): bigint {
    return spentSince(this.entries.filter((e) => e.id !== undefined), now);
  }

  has(id: string): boolean {
    return this.entries.some((e) => e.id === id);
  }

  record(entry: Spend) {
    this.entries = [...this.entries.filter((e) => e.at > entry.at - 2 * DAY), entry];
    this.save();
  }

  /** Temporary file, fsync, rename: a crash leaves the old ledger or the new one, never half of either. */
  private save() {
    if (!this.write) return;
    const tmp = `${this.path}.tmp`;
    try {
      mkdirSync(join(this.path, ".."), { recursive: true });
      const fd = openSync(tmp, "w", 0o600);
      try {
        writeSync(fd, `${JSON.stringify(this.entries)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.path);
      this.unsaved = false;
      this.problem = null;
    } catch (error) {
      if (!this.unsaved) console.error(`spend ledger ${this.path} not saved: ${error}`);
      this.unsaved = true;
      this.problem = `ledger not saved: ${(error as NodeJS.ErrnoException).code ?? "error"}`;
    }
  }
}
