import { describe, expect, it } from "vitest";
import { ARCHITECTURE_URL, COINGECKO_CREDIT, DOCS_URL, indexDashboardUrl, V2_CONFIG } from "./config";

describe("public links", () => {
  it("opens the index dashboard on its own host, one page per market", () => {
    expect(indexDashboardUrl()).toBe("https://equinox.ansht.in/index");
    expect(indexDashboardUrl("OPENAI-PERP")).toBe("https://equinox.ansht.in/index?symbol=OPENAI");
    for (const market of V2_CONFIG.markets) {
      expect(indexDashboardUrl(market.symbol)).toBe(`https://equinox.ansht.in/index?symbol=${market.symbol.slice(0, -"-PERP".length)}`);
    }
  });

  it("never sends a person to the API host, which serves an older index page", () => {
    // The API calls stay on indexUrl. A link built from it opened the old page (audit of 14 Dec 2026).
    expect(new URL(V2_CONFIG.dashboardUrl).host).not.toBe(new URL(V2_CONFIG.indexUrl).host);
    expect(indexDashboardUrl("SPACEX-PERP").startsWith(V2_CONFIG.indexUrl)).toBe(false);
  });

  it("sends Docs and the architecture link to the entry's public repository", () => {
    expect(V2_CONFIG.repoUrl).toBe("https://github.com/Ansh-699/longtail-equinox-index");
    expect(DOCS_URL).toBe("https://github.com/Ansh-699/longtail-equinox-index#readme");
    expect(ARCHITECTURE_URL).toBe("https://github.com/Ansh-699/longtail-equinox-index/blob/main/docs/v2/architecture.md");
  });

  it("credits CoinGecko in the wording the hackathon asks for", () => {
    expect(COINGECKO_CREDIT).toBe("Data by CoinGecko API");
  });
});
