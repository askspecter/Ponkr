import { viaAppSet } from "@/lib/server/indexer";
import { nativeUsd } from "@/lib/server/price";
import { dailyStats, platformStats } from "@/lib/server/tokens";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const [s, daily, usd, app] = await Promise.all([platformStats(), dailyStats(), nativeUsd(), viaAppSet()]);
    // The daily report is per quote asset: add each day's quotes together.
    const byDay = new Map<string, { launches: number; swaps: number }>();
    for (const d of daily.days) {
      const x = byDay.get(d.day) ?? { launches: 0, swaps: 0 };
      x.launches += d.launches;
      x.swaps += d.swaps;
      byDay.set(d.day, x);
    }
    const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([day, v]) => ({ day: day.slice(5), ...v }));
    return json({
      totalTokens: s.tokensLaunched,
      launches24h: s.launched24h,
      holders: s.holders,
      volumeUsd: s.volumeUsd,
      volume24hUsd: s.volume24hUsd,
      feesUsd: s.feesUsd,
      swaps24h: s.swaps24h,
      appLaunches: app.size,
      nativeUsd: usd,
      days,
    });
  });
}
