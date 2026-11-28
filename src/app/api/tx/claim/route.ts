import { getAddress, isAddress, type Hex } from "viem";
import { tokenSummary } from "@/lib/server/tokens";
import { buildClaim } from "@/lib/server/tx";
import { err, handle, json } from "@/lib/server/http";

/** Prepares a creator fee claim for one token, paid to `wallet` (the pool's fee recipient). */
export async function POST(req: Request) {
  return handle(async () => {
    const b = (await req.json()) as { token?: string; wallet?: string };
    if (!b.token || !isAddress(b.token)) return err("token required");
    if (!b.wallet || !isAddress(b.wallet)) return err("wallet required");
    const t = await tokenSummary(b.token);
    if (!t || !t.hook) return err("Token not found", 404);
    return json({ txs: [buildClaim(t.hook, t.poolId as Hex, getAddress(b.wallet), t.symbol)] });
  });
}
