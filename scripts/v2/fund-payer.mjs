// Tops up the Checkpoint PDA, the exchange's delegated fee payer, with
// lamports in the rollup. MagicBlock sponsors a delegated account's first
// commits; after that every committed account is charged 1,000,000 lamports
// to the payer, and a payer holding only its rent-exempt minimum cannot
// pay (the rollup refuses with InsufficientFundsForRent). Run it before the
// first checkpoint or withdrawal and whenever `delegate.mjs` shows the
// payer's rollup balance close to its rent.
//
//   node scripts/v2/fund-payer.mjs [--sol 0.05] [--send]
//
// The lamports travel through the ephemeral SPL token program on L1 (a
// one-shot delegated lamports account the rollup merges into the payer), so
// the sender pays the amount plus the L1 fee and the rollup balance rises a
// moment later.
import { lamportsDelegatedTransferIx } from "@magicblock-labs/ephemeral-rollups-kit";
import { accountBytes, banner, loadSigner, options, rpcFor, send, v2 } from "./lib.mjs";

const o = options({ sol: "0.05" });
banner(o, "equinox-v2 fund the commit fee payer");
const admin = await loadSigner(o.keypair);
const [l1, er] = [rpcFor(o.l1), rpcFor(o.er)];
const payer = await v2.checkpointPda();
const amount = BigInt(Math.round(Number(o.sol) * 1e9));

if (amount <= 0n) throw new Error("A positive top-up is required");
const initial = await accountBytes(er, payer);
if (!initial || initial.owner !== v2.PROGRAM_ID) throw new Error("Checkpoint not loaded on this rollup");
const before = initial.lamports;
console.log(`checkpoint ${payer}: ${before} lamports in the rollup, topping up ${amount}`);
const salt = crypto.getRandomValues(new Uint8Array(32));
await send(o, l1, "TopUp checkpoint (L1)", [await lamportsDelegatedTransferIx(admin.address, payer, amount, salt)], admin);
if (o.send) {
  const started = Date.now();
  // The keeper can spend the top-up on a stalled checkpoint between RPC reads.
  for (;;) {
    const current = await accountBytes(er, payer);
    if (current && current.lamports >= before + amount) {
      console.log(`rollup balance ${before} -> ${current.lamports} after ${Date.now() - started} ms`);
      break;
    }
    if (current && current.lamports > before && v2.decodeCheckpoint(current.data).completeId > v2.decodeCheckpoint(initial.data).completeId) {
      console.log(`Checkpoint advanced during funding. Net balance ${before} -> ${current.lamports}. Check the L1 signature before sending more.`);
      break;
    }
    if (Date.now() - started > 60_000) throw new Error(`L1 confirmed. Could not verify the full increase of ${amount} within 60 s. Check the balance and concurrent commits before retrying`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
