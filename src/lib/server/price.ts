import "server-only";
import { api } from "./indexer";

/** USD prices of the quote assets, from the launchpad's config (priced from HyperCore). */
let cached = { native: Number(process.env.FALLBACK_HYPE_USD || 40), quotes: new Map<string, number>(), at: 0 };

async function refresh() {
  if (Date.now() - cached.at < 60_000) return;
  try {
    const c = await api<{ quotes: { address: string; native: boolean; usd: number | null }[] }>("/api/config", 60_000);
    const quotes = new Map<string, number>();
    let native = cached.native;
    for (const q of c.quotes) {
      if (q.usd) quotes.set(q.address.toLowerCase(), q.usd);
      if (q.native && q.usd) native = q.usd;
    }
    cached = { native, quotes, at: Date.now() };
  } catch {
    cached.at = Date.now() - 30_000; // retry in 30s
  }
}

/** USD per HYPE. */
export async function nativeUsd(): Promise<number> {
  await refresh();
  return cached.native;
}

/** Kept for older callers: the native asset's USD price (HYPE). */
export const ethUsd = nativeUsd;

export async function quoteUsd(address: string): Promise<number | undefined> {
  await refresh();
  return cached.quotes.get(address.toLowerCase());
}
