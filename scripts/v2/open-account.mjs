// Opens an exchange account (OpenAccount on L1) for a wallet that has none.
// The keeper needs one: Liquidate credits the liquidator's own account, so
// every liquidation the keeper sends fails until its key has an account.
// A wallet that already has one is left alone.
//
//   node scripts/v2/open-account.mjs --keypair <k> [--validator <identity>] [--send]
//   node scripts/v2/open-account.mjs --owner <address>      # dry run, no key read
//
// --validator defaults to the validator the exchange was initialised with,
// read from L1; an exchange without one runs in local mode (no delegation).
// The wallet pays the rent of three accounts (about 0.0031 SOL), the L1 fee
// and the delegation deposit. Without --keypair or --owner it only prints
// this usage; no key file is read unless --keypair (or KEYPAIR) names one.
import { address } from "@solana/kit";
import { accountBytes, banner, loadSigner, options, rollupOf, rpcFor, send, v2 } from "./lib.mjs";

const o = options();
const keypair = o.get("keypair") ?? process.env.KEYPAIR;
const named = o.get("owner");
if (!keypair && !named) {
  console.log("usage: open-account.mjs --keypair <k> [--validator <identity>] [--send]   (or --owner <address> for a dry run)");
  process.exit(0);
}
if (o.send && !keypair) throw new Error("--send needs --keypair: OpenAccount is signed by the wallet it opens an account for");

const [l1, er] = [rpcFor(o.l1), rpcFor(o.er)];
const config = await accountBytes(l1, await v2.exchangePda());
if (!config) throw new Error(`no exchange on ${o.l1}`);
const exchange = v2.decodeExchange(config.data);
if (!o.validator && exchange.validator !== v2.ZERO_ADDRESS) o.validator = exchange.validator;
banner(o, "equinox-v2 open account");

const signer = keypair ? await loadSigner(keypair.replace(/^~/, process.env.HOME ?? "~")) : null;
const owner = signer ? signer.address : address(named);
if (signer && named && named !== owner) throw new Error(`--owner ${named} is not the key in --keypair (${owner})`);

const user = await v2.userPda(owner);
const where = async () => {
  const [base, rollup] = [await accountBytes(l1, user), await accountBytes(er, user)];
  const onL1 = !base ? "missing" : base.owner === v2.DELEGATION_PROGRAM_ID ? "delegated" : base.owner === v2.PROGRAM_ID ? "present, not delegated" : `owner ${base.owner}`;
  const onEr = !rollup ? "missing" : rollup.owner === v2.PROGRAM_ID ? "present" : `owner ${rollup.owner}`;
  return { base, rollup, text: `L1 ${onL1}, rollup ${onEr}` };
};
const link = (signature) =>
  `https://explorer.solana.com/tx/${signature}?cluster=${o.l1.includes("devnet.solana.com") ? "devnet" : `custom&customUrl=${encodeURIComponent(o.l1)}`}`;

const before = await where();
console.log(`wallet ${owner}\n  account ${user}: ${before.text}`);
if (before.base) {
  console.log("  already open: nothing to send");
  process.exit(0);
}
const { value: lamports } = await l1.getBalance(owner).send();
console.log(`  wallet holds ${lamports} lamports on L1; OpenAccount creates the receipt, the account and the ticket${o.validator ? " and delegates the last two" : ""}`);
const sent = await send(o, l1, "OpenAccount", [await v2.ix.openAccount({ owner, rollup: rollupOf(o) })], signer);
if (sent) {
  console.log(`  ${link(sent.signature)}`);
  const started = Date.now();
  for (;;) {
    const now = await where();
    if (now.base && (now.rollup || !o.validator)) {
      console.log(`  account ${user}: ${now.text} after ${Date.now() - started} ms`);
      break;
    }
    if (Date.now() - started > 60_000) throw new Error(`OpenAccount landed, but the account is not visible after 60 s: ${now.text}`);
    await new Promise((r) => setTimeout(r, 1_000));
  }
}
