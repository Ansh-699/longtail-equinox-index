import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FileLedger, MemoryLedger, parseLedger, spentSince } from "./ledger.ts";

const BUDGET = 60_000_000n;
const NOW = 1_800_000_000;
const fresh = () => mkdtempSync(join(tmpdir(), "eq-ledger-"));
const stored = (dir: string) => JSON.parse(readFileSync(join(dir, "spend.json"), "utf8"));

describe("spend ledger", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it("sums the last 24 hours only", () => {
    const entries = [{ at: NOW - 86_400, lamports: 5 }, { at: NOW - 86_399, lamports: 7 }, { at: NOW, lamports: 11 }];
    expect(spentSince(entries, NOW)).toBe(18n);
    expect(spentSince([], NOW)).toBe(0n);
  });

  it("accepts only a list of {at, lamports} with whole, non-negative numbers", () => {
    expect(parseLedger('[{"at":1,"lamports":2,"id":"9"}]')).toEqual([{ at: 1, lamports: 2, id: "9" }]);
    expect(parseLedger("[]")).toEqual([]);
    for (const bad of ["", "{}", "[1]", '[{"at":1}]', '[{"at":"1","lamports":2}]', '[{"at":1,"lamports":-2}]', '[{"at":1.5,"lamports":2}]', '[{"at":1,"lamports":2}']) {
      expect(parseLedger(bad)).toBeNull();
    }
  });

  it("starts empty in an empty or absent directory and writes the file", () => {
    const dir = fresh();
    const empty = new FileLedger(dir, BUDGET, NOW, true);
    expect(empty.spent24h(NOW)).toBe(0n);
    expect(empty.problem).toBeNull();
    expect(stored(dir)).toEqual([]);
    const absent = join(dir, "not", "yet");
    expect(new FileLedger(absent, BUDGET, NOW, true).spent24h(NOW)).toBe(0n);
    expect(stored(absent)).toEqual([]);
  });

  it("keeps each begun checkpoint across a restart, once per id, and leaves no temporary file", () => {
    const dir = fresh();
    const ledger = new FileLedger(dir, BUDGET, NOW, true);
    ledger.record({ at: NOW, lamports: 14_000_000, id: "41" });
    expect(ledger.has("41")).toBe(true);
    expect(ledger.has("42")).toBe(false);
    ledger.record({ at: NOW + 400, lamports: 12_000_000, id: "42" });
    const again = new FileLedger(dir, BUDGET, NOW + 500, true);
    expect(again.spent24h(NOW + 500)).toBe(26_000_000n);
    expect(again.recorded24h(NOW + 500)).toBe(26_000_000n);
    expect(again.has("42")).toBe(true);
    expect(again.spent24h(NOW + 86_400)).toBe(12_000_000n);
    expect(readdirSync(dir)).toEqual(["spend.json"]);
    // Entries older than two days are dropped on the next write.
    again.record({ at: NOW + 3 * 86_400, lamports: 1, id: "43" });
    expect(stored(dir)).toEqual([{ at: NOW + 3 * 86_400, lamports: 1, id: "43" }]);
  });

  it("counts a corrupt ledger as the day's budget spent, and recovers a day later", () => {
    const dir = fresh();
    writeFileSync(join(dir, "spend.json"), '[{"at":1,"lamports":');
    const ledger = new FileLedger(dir, BUDGET, NOW, true);
    expect(ledger.spent24h(NOW)).toBe(BUDGET);
    expect(ledger.spent24h(NOW + 86_399)).toBe(BUDGET);
    expect(ledger.spent24h(NOW + 86_400)).toBe(0n);
    // Not a checkpoint: it does not shorten the runway estimate.
    expect(ledger.recorded24h(NOW)).toBe(0n);
    expect(existsSync(join(dir, "spend.json.corrupt"))).toBe(true);
    // The replacement is on disk, so a restart inside the day stays closed.
    expect(new FileLedger(dir, BUDGET, NOW + 60, true).spent24h(NOW + 60)).toBe(BUDGET);
  });

  it("counts a ledger missing from a directory that holds other files as spent", () => {
    const dir = fresh();
    writeFileSync(join(dir, "spend.json.tmp"), "[]");
    expect(new FileLedger(dir, BUDGET, NOW, true).spent24h(NOW)).toBe(BUDGET);
    expect(stored(dir)).toMatchObject([{ at: NOW, lamports: 60_000_000 }]);
  });

  it("counts a ledger it cannot save as spent", () => {
    const dir = fresh();
    writeFileSync(join(dir, "file"), "");
    // A state directory under a regular file can be neither read nor created.
    const ledger = new FileLedger(join(dir, "file", "state"), BUDGET, NOW, true);
    expect(ledger.problem).toMatch(/^ledger not saved/);
    expect(ledger.spent24h(NOW + 2 * 86_400)).toBe(BUDGET);
    ledger.record({ at: NOW + 2 * 86_400, lamports: 70_000_000, id: "7" });
    expect(ledger.spent24h(NOW + 2 * 86_400)).toBe(70_000_000n);
  });

  it("reads but never writes in a dry run", () => {
    const dir = fresh();
    const dry = new FileLedger(dir, BUDGET, NOW, false);
    dry.record({ at: NOW, lamports: 5, id: "1" });
    expect(dry.spent24h(NOW)).toBe(5n);
    expect(readdirSync(dir)).toEqual([]);
    writeFileSync(join(dir, "spend.json"), '[{"at":1800000000,"lamports":9,"id":"3"}]');
    expect(new FileLedger(dir, BUDGET, NOW, false).spent24h(NOW)).toBe(9n);
    writeFileSync(join(dir, "spend.json"), "nonsense");
    const broken = new FileLedger(dir, BUDGET, NOW, false);
    expect(broken.spent24h(NOW + 10 * 86_400)).toBe(BUDGET);
    expect(readFileSync(join(dir, "spend.json"), "utf8")).toBe("nonsense");
  });

  it("has an in-memory form for tests and local runs", () => {
    const ledger = new MemoryLedger();
    ledger.record({ at: NOW, lamports: 3, id: "1" });
    expect([ledger.spent24h(NOW), ledger.recorded24h(NOW), ledger.has("1"), ledger.problem]).toEqual([3n, 3n, true, null]);
  });
});
