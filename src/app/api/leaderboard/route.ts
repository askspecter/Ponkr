import { listTokens } from "@/lib/server/tokens";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const [mcap, vol] = await Promise.all([listTokens({ sort: "mcap", limit: 100 }), listTokens({ sort: "volume", limit: 100 })]);
    const seen = new Set<string>();
    const all = [...mcap.items, ...vol.items].filter((t) => (seen.has(t.token) ? false : (seen.add(t.token), true)));
    // Creators ranked by the combined market cap of their tokens among the leaders.
    const byCreator = new Map<string, { creator: string; launches: number; marketCapUsd: number; volume24hUsd: number; best?: string }>();
    for (const t of all) {
      const c = byCreator.get(t.creator) ?? { creator: t.creator, launches: 0, marketCapUsd: 0, volume24hUsd: 0 };
      c.launches++;
      c.marketCapUsd += t.marketCapUsd;
      c.volume24hUsd += t.volume24hUsd ?? 0;
      if (!c.best) c.best = t.symbol;
      byCreator.set(t.creator, c);
    }
    const creators = [...byCreator.values()].sort((a, b) => b.marketCapUsd - a.marketCapUsd).slice(0, 50);
    return json({ tokens: mcap.items.slice(0, 50), creators });
  });
}
