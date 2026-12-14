/** Where the v2 exchange lives. Everything here is public and overridable at build time. */
export interface V2Market {
  index: number;
  symbol: string;
  name: string;
  /** Price atoms per lot at an index price of 1.0 (keeper-v2's `scale`). */
  scale: number;
}

export const V2_CONFIG = {
  cluster: "devnet" as const,
  l1Rpc: process.env.NEXT_PUBLIC_EQV2_L1_RPC ?? "https://rpc.magicblock.app/devnet",
  erRpc: process.env.NEXT_PUBLIC_EQV2_ER_RPC ?? "https://devnet-as.magicblock.app",
  validator: process.env.NEXT_PUBLIC_EQV2_VALIDATOR ?? "MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57",
  /** The Equinox Index service's API: price history for the chart and what the index says about each market. */
  indexUrl: (process.env.NEXT_PUBLIC_EQUINOX_INDEX_URL ?? "https://api.ansht.in").replace(/\/+$/, ""),
  /** The index dashboard a person opens. Its own host: the API host above also serves an older page at /index. */
  dashboardUrl: "https://equinox.ansht.in",
  /** The entry's public repository. Its README documents the index and this terminal. */
  repoUrl: "https://github.com/Ansh-699/longtail-equinox-index",
  /** Orders and withdrawals are off on the public site until this is "true". */
  writes: process.env.NEXT_PUBLIC_EQV2_WRITES === "true" || process.env.NODE_ENV !== "production",
  /** Show "Get test funds"; needs the market API deployed with the v2 faucet (EQV2_FAUCET_KEYPAIR_JSON). */
  faucet: process.env.NEXT_PUBLIC_EQV2_FAUCET === "true",
  /** With a 6-decimal collateral, a scale of 10,000 prices one share at 100 lots of a hundredth of a dollar each. */
  markets: [
    { index: 0, symbol: "OPENAI-PERP", name: "OpenAI", scale: 10_000 },
    { index: 1, symbol: "ANTHROPIC-PERP", name: "Anthropic", scale: 10_000 },
    { index: 2, symbol: "SPACEX-PERP", name: "SpaceX", scale: 10_000 },
    { index: 3, symbol: "TSLA-PERP", name: "Tesla", scale: 10_000 },
  ] as readonly V2Market[],
};

/** The dashboard page of one market ("OPENAI-PERP" opens ?symbol=OPENAI), or of all of them. */
export const indexDashboardUrl = (symbol?: string) => `${V2_CONFIG.dashboardUrl}/index${symbol ? `?symbol=${symbol.replace(/-PERP$/, "")}` : ""}`;
/** What "Docs" opens: the public README, which documents the index and the v2 terminal. */
export const DOCS_URL = `${V2_CONFIG.repoUrl}#readme`;
export const ARCHITECTURE_URL = `${V2_CONFIG.repoUrl}/blob/main/docs/v2/architecture.md`;
export const COINGECKO_URL = "https://www.coingecko.com/en/api";
/** The credit, in the wording the hackathon asks for. Shown wherever an index price is. */
export const COINGECKO_CREDIT = "Data by CoinGecko API";

export const explorerTx = (signature: string, rollup: boolean) =>
  rollup
    ? `https://explorer.solana.com/tx/${signature}?cluster=custom&customUrl=${encodeURIComponent(V2_CONFIG.erRpc)}`
    : `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
