// Live check of /v2 with a brand-new wallet: what the terminal says about the market, test funds
// from the faucet, open an account, deposit, buy and close, rest and cancel an order with one-click
// trading, withdraw. Headless Chrome; it signs devnet transactions with a key it generates.
//   SITE=https://equinox.ansht.workers.dev/v2 node scripts/e2e/v2.mts
// FUND=script funds the wallet with scripts/v2/fund-wallet.mjs (operator keys) instead of
// the faucet button, for a build whose market API has no v2 faucet yet.
// JOURNEY_DIR (default ~/.config/solana/eqv2-journey) is where the wallet's key is saved before
// it is funded, so that a run that dies half way leaves an account someone can still close.
// REDUCE_ONLY_MARKET (default OpenAI) names the market expected to be closed to new positions;
// set it empty to skip that check. PAYOUT_WAIT_S (default 600) is how long to wait for the payout.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { address } from "@solana/kit";
import * as v2 from "../../clients/equinox-v2/src/index.ts";
import { launch } from "./harness.mts";

// The harness opens the v1 terminal unless SITE says otherwise, and every check below is about /v2.
if (!/\/v2\/?$/.test(process.env.SITE ?? "")) {
  console.error("Set SITE to the /v2 page to check, for example SITE=https://<host>/v2");
  process.exit(2);
}
const L1 = new Connection("https://rpc.magicblock.app/devnet", "confirmed");
/** What the faucet gives a new wallet (workers/src/faucet.ts, FAUCET_LAMPORTS). */
const START_LAMPORTS = 15_000_000;
const PAYOUT_WAIT_S = Number(process.env.PAYOUT_WAIT_S ?? 600);
const PAYOUT_RULE = "Paid in seconds when the last checkpoint and your deposits since cover it, otherwise after the next checkpoint. Checkpoints for withdrawals are at least 5 minutes apart and limited per day; otherwise within 12 hours.";
const wallet = Keypair.generate();
// Runs of this script that died after funding left five accounts with open positions and no key
// (the keeper writes each at every checkpoint). The key goes to disk before any money does.
const journeyDir = process.env.JOURNEY_DIR ?? join(homedir(), ".config", "solana", "eqv2-journey");
mkdirSync(journeyDir, { recursive: true, mode: 0o700 });
const keyFile = join(journeyDir, `${wallet.publicKey.toBase58()}.json`);
writeFileSync(keyFile, JSON.stringify(Array.from(wallet.secretKey)), { mode: 0o600 });
const { page, prompts, step, connect, close } = await launch(wallet);
step(`wallet key saved to ${keyFile}`);
// Set CAPTURE_DIR to an existing directory to save the successful demo steps.
const capture = async (name: string) => {
  if (process.env.CAPTURE_DIR) await page.screenshot({ path: `${process.env.CAPTURE_DIR}/${name}.png`, animations: "disabled" });
};
const stat = (label: string) => page.locator(`[data-stat="${label}"] span`).nth(1);
const dollars = async (label: string) => Number((await stat(label).innerText()).replace(/[$,]/g, ""));

/** Waits for the newest activity row with `label` to settle; throws with its error if it failed. */
async function landed(label: RegExp) {
  await page.getByRole("tab", { name: /^Activity/ }).click();
  const row = page.getByTestId("activity-row").filter({ hasText: label }).first();
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await page.waitForTimeout(250)) {
    const status = await row.getAttribute("data-status").catch(() => null);
    if (status === "ok") {
      const link = await row.getByRole("link").getAttribute("href");
      if (!link) throw new Error("Missing transaction receipt");
      return step(`  ok: ${label.source} ${link}`);
    }
    if (status === "failed") throw new Error(`failed: ${(await row.innerText()).replace(/\s+/g, " ")}`);
  }
  throw new Error(`timed out waiting for ${label}`);
}

let exitCode = 0;
try {
  if (await L1.getGenesisHash() !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("Expected Solana devnet");
  if (process.env.FUND === "script") {
    execFileSync("node", ["scripts/v2/fund-wallet.mjs", "--to", wallet.publicKey.toBase58(), "--sol", String(START_LAMPORTS / 1e9), "--usdc", "1000", "--l1", "https://rpc.magicblock.app/devnet", "--send"], { stdio: "ignore" });
    step("funded by script");
  }
  await connect();
  await page.getByText("Wallet SOL").waitFor({ timeout: 60_000 });
  await capture("wallet");

  // What the terminal says about the market, before any money moves.
  await page.getByTestId("liquidity-note").filter({ hasText: "Liquidity: operator test bot, fixed size. All open interest belongs to operator test wallets." }).waitFor({ timeout: 30_000 });
  await page.getByTestId("liquidation-note").filter({ hasText: "No liquidation has happened on devnet yet" }).waitFor({ timeout: 30_000 });
  // Two ages side by side: when the keeper posted the price, and how old the issuers' quotes are.
  const shown = async (id: string) => (await page.getByTestId(id).innerText()).trim();
  for (const deadline = Date.now() + 60_000; !/^\d+ (s|min|h|d) ago$/.test(await shown("board-age")) || !/^\d+ (s|min|h|d) old$/.test(await shown("issuer-age")); await page.waitForTimeout(500)) {
    if (Date.now() > deadline) throw new Error(`the keeper's post age and the issuer quote age are not both shown: "${await shown("board-age")}" and "${await shown("issuer-age")}"`);
  }
  step(`market: ${await shown("market-status")}; keeper posted ${await shown("board-age")}; issuer quotes ${await shown("issuer-age")}; confidence ${await shown("confidence")}`);

  // A market the board marks reduce-only says so and why, and its order form takes no new position.
  const closedMarket = process.env.REDUCE_ONLY_MARKET ?? "OpenAI";
  if (closedMarket) {
    await page.getByRole("button", { name: /Change market/ }).click();
    const option = page.getByRole("option", { name: new RegExp(closedMarket, "i") });
    await option.getByTestId("market-mode").filter({ hasText: "Reduce only" }).waitFor({ timeout: 15_000 });
    await option.click();
    const notice = page.getByTestId("market-notice").filter({ hasText: /^Closed to new positions/ }).first();
    await notice.waitFor({ timeout: 15_000 });
    step(`${closedMarket}: ${await notice.innerText()}`);
    const ticket = page.getByRole("region", { name: "Place order" });
    await ticket.getByRole("tab", { name: "Market" }).click();
    await ticket.getByLabel("Size", { exact: true }).fill("0.1");
    await ticket.getByRole("status").filter({ hasText: "Closed to new positions. Only an order that reduces a position you hold is accepted." }).waitFor({ timeout: 15_000 });
    if (await ticket.getByRole("button", { name: new RegExp(`^Buy ${closedMarket}`, "i") }).isEnabled()) throw new Error(`${closedMarket} is reduce-only, yet the order form would send a buy`);
    await page.getByRole("button", { name: /Change market/ }).click();
    await page.getByRole("option", { name: /Anthropic/i }).click();
  }

  if (process.env.FUND !== "script") {
    await page.getByRole("button", { name: "Get test funds" }).click();
    const status = page.getByRole("status").filter({ hasText: /Sent|No test funds|already claimed|rate limited/ }).first();
    await status.waitFor({ timeout: 60_000 });
    const message = await status.innerText();
    step(`faucet: ${message}`);
    if (!message.startsWith("Sent")) throw new Error(message);
    if (!message.includes(`and ${START_LAMPORTS / 1e9} SOL`)) throw new Error(`the faucet should say it sent ${START_LAMPORTS / 1e9} SOL: ${message}`);
  }
  // A new wallet starts on 0.015 test SOL, and everything below has to fit inside it.
  const started = await L1.getBalance(wallet.publicKey);
  if (started === 0 || started > START_LAMPORTS) throw new Error(`a new wallet should start with ${START_LAMPORTS / 1e9} test SOL, this one has ${started / 1e9}`);
  for (const deadline = Date.now() + 60_000; (await dollars("Wallet USDC").catch(() => 0)) < 1000; await page.waitForTimeout(500)) {
    if (Date.now() > deadline) throw new Error("test USDC never showed up in the wallet");
  }
  step(`wallet: ${await stat("Wallet SOL").innerText()}, ${await stat("Wallet USDC").innerText()} (prompts so far: ${prompts.length})`);

  const owner = address(wallet.publicKey.toBase58());
  const exchange = await L1.getAccountInfo(new PublicKey(await v2.exchangePda()));
  if (!exchange || exchange.owner.toBase58() !== v2.PROGRAM_ID) throw new Error("Missing devnet exchange");
  const mint = v2.decodeExchange(exchange.data).collateralMint;
  const ata = new PublicKey(await v2.ataPda(owner, mint));
  const tokens = async () => BigInt((await L1.getTokenAccountBalance(ata)).value.amount);
  const funded = await tokens();
  await page.getByRole("button", { name: "Open trading account" }).click();
  await landed(/Open trading account/);
  await page.getByLabel("Deposit (L1)").fill("200");
  await page.getByRole("button", { name: "Deposit", exact: true }).click();
  await landed(/Deposit 200 USDC/);
  if (await tokens() !== funded - 200_000_000n) throw new Error("Wrong token balance after deposit");
  await capture("deposit");

  await page.getByRole("tab", { name: "Market" }).click();
  await page.getByLabel("Size").fill("0.1");
  await page.getByRole("button", { name: /^Buy Anthropic/ }).click();
  await landed(/Buy 0.1 Anthropic/);
  await page.getByRole("tab", { name: /^Positions/ }).click();
  await page.getByTestId("position-row").filter({ hasText: "Long 0.10" }).waitFor({ timeout: 30_000 });
  await capture("fill");
  await page.getByTestId("position-row").getByRole("button", { name: "Close" }).click();
  await landed(/Close Anthropic/);

  const beforeSession = prompts.length;
  await page.getByTestId("session-control").getByRole("button", { name: "Enable" }).click();
  await landed(/Enable one-click trading/);
  await page.getByTestId("session-control").filter({ hasText: "One-click trading on until" }).waitFor({ timeout: 30_000 });
  const withSession = prompts.length;
  await page.getByRole("tab", { name: "Post-only" }).click();
  const index = Number((await page.getByLabel("Limit price", { exact: true }).getAttribute("placeholder")) ?? "0");
  await page.getByLabel("Limit price", { exact: true }).fill((index * 0.9).toFixed(2));
  await page.getByLabel("Size").fill("0.1");
  await page.getByRole("button", { name: /^Buy Anthropic/ }).click();
  await landed(/Buy 0.1 Anthropic/);
  await page.getByRole("tab", { name: /^Open orders/ }).click();
  await page.getByTestId("open-order-row").first().waitFor({ timeout: 30_000 });
  await capture("one-click");
  await page.getByTestId("open-order-row").first().getByRole("button", { name: "Cancel" }).click();
  await landed(/Cancel order/);
  step(`one-click: enabling took ${withSession - beforeSession} prompt(s), the order and cancel took ${prompts.length - withSession}`);
  if (withSession !== beforeSession + 1) throw new Error("expected one approval for the session");
  if (prompts.length !== withSession) throw new Error("one-click trading still asked the wallet");
  await page.getByTestId("session-control").getByRole("button", { name: "End" }).click();
  await landed(/End one-click trading/);

  const paidBefore = await dollars("Withdrawn");
  await page.getByLabel(/^Withdraw/).fill("25");
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();
  await landed(/Withdraw 25 USDC/);
  // While the payout waits, the terminal says when it comes. A payout that lands within a second or two can beat this check.
  await page.getByTestId("payout-note").filter({ hasText: PAYOUT_RULE }).waitFor({ timeout: 15_000 });
  await capture("request");
  // The keeper spaces checkpoints for withdrawals at least 5 minutes apart and budgets them per day, so 2 minutes is not enough.
  for (const deadline = Date.now() + PAYOUT_WAIT_S * 1_000; (await dollars("Withdrawn")) < paidBefore + 25; await page.waitForTimeout(1_000)) {
    if (Date.now() > deadline) throw new Error(`the withdrawal was not paid on L1 within ${PAYOUT_WAIT_S} s (${PAYOUT_RULE})`);
  }
  step(`withdrawal paid on L1; wallet now ${await stat("Wallet USDC").innerText()}, ${(await L1.getBalance(wallet.publicKey)) / 1e9} SOL`);
  const receiptKey = new PublicKey(await v2.receiptPda(owner));
  const data = await L1.getAccountInfo(receiptKey);
  if (!data || data.owner.toBase58() !== v2.PROGRAM_ID) throw new Error("Missing deposit receipt");
  const receipt = v2.decodeReceipt(data.data);
  if (receipt.owner !== owner || receipt.depositedTotal !== 200_000_000n || receipt.paidTotal !== 25_000_000n
    || await tokens() !== funded - receipt.depositedTotal + receipt.paidTotal) throw new Error("L1 balances do not reconcile");
  step(`verified receipt ${receiptKey} and token balance, payout https://explorer.solana.com/tx/${(await L1.getSignaturesForAddress(ata, { limit: 1 }))[0].signature}?cluster=devnet`);
  await capture("activity");
  step(`PASS: ${prompts.length} wallet prompts in all (${prompts.join(", ")})`);
} catch (error) {
  exitCode = 1;
  step(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  await page.screenshot({ path: "/tmp/equinox-v2-e2e-failure.png" }).catch(() => undefined);
} finally {
  await close();
  // Whatever happened above, leave nothing resting or open: a flat account is not written at every checkpoint.
  // The account itself stays open with its test USDC; scripts/v2/close.mjs releases and closes it with the saved key.
  try {
    execFileSync("node", ["scripts/v2/flatten.mjs", "--keypair", keyFile, "--send"], { stdio: "inherit" });
  } catch {
    step(`flatten did not finish (no account yet, or a position is still open): node scripts/v2/flatten.mjs --keypair ${keyFile} --send`);
  }
}
process.exit(exitCode);
