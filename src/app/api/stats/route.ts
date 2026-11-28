import { viaAppSet } from "@/lib/server/indexer";
import { nativeUsd } from "@/lib/server/price";
import { platformStats } from "@/lib/server/tokens";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const [s, usd, app] = await Promise.all([platformStats(), nativeUsd(), viaAppSet()]);
    return json({
      totalLaunches: s.tokensLaunched,
      launches24h: s.launched24h,
      appLaunches: app.size,
      nativeUsd: usd,
      /** Kept for older clients: the native asset's USD price (HYPE). */
      ethUsd: usd,
    });
  });
}
