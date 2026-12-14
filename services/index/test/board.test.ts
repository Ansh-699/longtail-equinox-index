import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { boardView, decodeBoard, readBoard, type BoardConfig } from "../src/board.ts";

// The program's own layouts and a board built by its runtime harness.
const fixture = JSON.parse(readFileSync(new URL("../../../clients/equinox-v2/fixtures/v2.json", import.meta.url), "utf8"));
const config: BoardConfig = JSON.parse(readFileSync(new URL("../v2.json", import.meta.url), "utf8"));
const bytes = Buffer.from(fixture.samples.priceBoard.hex, "hex");

test("decodes the program's price board by offset", () => {
  const { PriceSlot, PriceBoard } = fixture.layouts;
  assert.deepEqual([PriceBoard.fields.slots, PriceSlot.size], [16, 56]);
  const { price, confidence, publish_time, sequence, mode } = PriceSlot.fields;
  assert.deepEqual({ price, confidence, publish_time, sequence, mode }, { price: 0, confidence: 8, publish_time: 16, sequence: 24, mode: 38 });

  const slots = decodeBoard(bytes, 10_000)!;
  assert.equal(slots.length, 64);
  const { slot0, slot1Mode } = fixture.samples.priceBoard.values;
  assert.deepEqual(slots[0], { price: Number(slot0.price) / 10_000, confidence: 0, publishedAt: Number(slot0.publishTime), sequence: 16, mode: slot0.mode });
  assert.equal(slots[0].price, 93);
  assert.equal(slots[1].mode, slot1Mode);
  // The bytes the sample does not name, read independently: a confidence and a sequence that are not zero.
  const edited = Uint8Array.from(bytes);
  new DataView(edited.buffer).setBigUint64(16 + 8, 4_650n, true);
  assert.equal(decodeBoard(edited, 10_000)![0].confidence, 0.465);

  assert.equal(decodeBoard(bytes.subarray(0, 71), 10_000), null);
  assert.equal(decodeBoard(Uint8Array.from(bytes, (b, i) => (i ? b : 0)), 10_000), null);
});

test("v2.json names the board the client derives", () => {
  assert.equal(config.board, fixture.pdas.priceBoard);
  assert.deepEqual(Object.keys(config.markets), ["OPENAI-PERP", "ANTHROPIC-PERP", "SPACEX-PERP", "TSLA-PERP"]);
});

test("a slot beside its index: age, staleness at the program's 10 s, mode in words", () => {
  const read = { slots: decodeBoard(bytes, 10_000)!, readAt: 1_000_020 };
  const one = { ...config, markets: { "A-PERP": 0, "B-PERP": 1, "C-PERP": 2 } };
  const fresh = boardView(one, read, "A-PERP", 92.5, 1_000_026)!;
  assert.deepEqual(fresh, {
    price: 93, confidence: 0, publishedAt: 1_000_016, ageS: 10, stale: false, sequence: 16, mode: "active",
    diffPct: (93 / 92.5 - 1) * 100, account: config.board,
    explorer: "https://explorer.solana.com/address/86Rz6xuTKUbTxrtQ4uXgQdkbkSRPSpYSe3NZhXsBbFNM?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app",
  });
  assert.equal(boardView(one, read, "A-PERP", null, 1_000_027)!.stale, true);
  assert.equal(boardView(one, read, "A-PERP", null, 1_000_027)!.diffPct, null);
  const modes = [0, 1, 2, 3, 9].map((mode) => {
    const edited = Uint8Array.from(bytes);
    edited[16 + 38] = mode;
    return boardView(one, { slots: decodeBoard(edited, 10_000)!, readAt: 1_000_020 }, "A-PERP", 93, 1_000_026)!.mode;
  });
  assert.deepEqual(modes, ["active", "reduce-only", "halted", "closed", "unknown (9)"]);
  // No price in the slot, no slot for the symbol, no read, or a read too old to speak for the board.
  assert.equal(boardView(one, read, "B-PERP", 93, 1_000_026), null);
  assert.equal(boardView(one, read, "C-PERP", 93, 1_000_026), null);
  assert.equal(boardView(one, read, "D-PERP", 93, 1_000_026), null);
  assert.equal(boardView(one, null, "A-PERP", 93, 1_000_026), null);
  assert.equal(boardView(null, read, "A-PERP", 93, 1_000_026), null);
  assert.equal(boardView(one, read, "A-PERP", 93, 1_000_031), null);
});

test("one getAccountInfo to the rollup; a missing account is null and an RPC error throws", async () => {
  const calls: { url: string; body: { method: string; params: unknown[] } }[] = [];
  const rpc = (result: unknown, status = 200) => async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init!.body)) });
    return Response.json(result, { status });
  };
  const slots = await readBoard(config, rpc({ result: { value: { data: [bytes.toString("base64"), "base64"] } } }));
  assert.equal(slots![0].price, 93);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://devnet-as.magicblock.app");
  assert.equal(calls[0].body.method, "getAccountInfo");
  assert.equal(calls[0].body.params[0], config.board);
  assert.equal(await readBoard(config, rpc({ result: { value: null } })), null);
  await assert.rejects(readBoard(config, rpc({ error: { message: "node is behind" } })), /node is behind/);
  await assert.rejects(readBoard(config, rpc({}, 502)), /HTTP 502/);
});
