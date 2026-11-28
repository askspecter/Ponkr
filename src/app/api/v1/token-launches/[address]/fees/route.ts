import { getAddress, isAddress, type Hex } from "viem";
import { creatorFees } from "@/lib/server/tokens";
import { buildClaim } from "@/lib/server/tx";
import { err, handle, json } from "@/lib/server/http";

/** GET claimable creator fees for a fee recipient wallet, with an unsigned claim tx per token. */
export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  return handle(async () => {
    const { address } = await params;
    if (!isAddress(address)) return err("Invalid address");
    const owner = getAddress(address);
    const f = await creatorFees(owner);
    return json({
      ...f,
      claimTxs: f.tokens.filter((t) => BigInt(t.claimableTokens) > 0n && t.hook).map((t) => buildClaim(getAddress(t.hook), t.token.poolId as Hex, owner, t.token.symbol)),
    });
  });
}
