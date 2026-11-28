import { isAddress } from "viem";
import { candles } from "@/lib/server/tokens";
import { err, handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;

export async function GET(req: Request, { params }: { params: Promise<{ address: string }> }) {
  return handle(async () => {
    const { address } = await params;
    if (!isAddress(address)) return err("Invalid address");
    const iv = new URL(req.url).searchParams.get("interval") as (typeof INTERVALS)[number];
    return json({ candles: await candles(address, INTERVALS.includes(iv) ? iv : "5m", 400) });
  });
}
