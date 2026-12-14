import { afterEach, expect, it, vi } from "vitest";
import { requestTestFunds } from "./faucet-client";

afterEach(() => vi.unstubAllGlobals());

const signedIn = { privyAuthenticated: true, getAccessToken: async () => "test-token", signMessage: async () => new Uint8Array() };

it("reports the SOL the faucet says it sent, and no figure when it does not say", async () => {
  const answer = (body: object, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));
  answer({ sol: true, lamports: "15000000" });
  expect(await requestTestFunds(signedIn, "wallet", "v2")).toEqual({ ok: true, message: "Sent 1,000 test USDC and 0.015 SOL to your wallet." });
  answer({ sol: false, lamports: "0" });
  expect((await requestTestFunds(signedIn, "wallet", "v2")).message).toBe("Sent 1,000 test USDC to your wallet.");
  answer({ sol: true }); // a market API deployed before the amount was reported
  expect((await requestTestFunds(signedIn, "wallet", "v2")).message).toBe("Sent 1,000 test USDC and SOL to your wallet.");
});

it("passes on why the retired v1 faucet sent nothing", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "the v1 faucet is switched off because v1 is retired on devnet; get v2 test funds on /v2" }, { status: 503 })));
  expect(await requestTestFunds(signedIn, "wallet")).toEqual({ ok: false, message: "No test funds sent: the v1 faucet is switched off because v1 is retired on devnet; get v2 test funds on /v2." });
});

it("explains a daily faucet limit without reporting a successful claim", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(
    { error: "already claimed today", retryAfterSeconds: 3_600 },
    { status: 429 },
  )));

  const result = await requestTestFunds({
    privyAuthenticated: true,
    getAccessToken: async () => "test-token",
    signMessage: async () => new Uint8Array(),
  }, "trading-account");

  expect(result.ok).toBe(false);
  expect(result.message).toContain("already claimed its daily test funds");
  expect(result.message).toContain("about 1 hour");
});
