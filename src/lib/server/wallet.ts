import "server-only";
import { formatUnits, getAddress, type Address } from "viem";
import { nativeUsd } from "./price";
import { position, walletHoldings, walletTrades } from "./tokens";

export interface WalletActivity {
  side: "buy" | "sell";
  token: Address;
  symbol: string;
  name: string;
  logo: string;
  /** Quote asset moved (HYPE for native pairs). */
  eth: number;
  quoteSymbol: string;
  tokens: number;
  timestamp: number;
  txHash: string;
}

const cache = new Map<string, { at: number; data: Awaited<ReturnType<typeof build>> }>();

async function build(owner: Address) {
  const [holdings, trades, usd] = await Promise.all([walletHoldings(owner), walletTrades(owner).catch(() => []), nativeUsd()]);

  // PnL per position from what this wallet bought and sold, valued at the quote's price now.
  const pnls = await Promise.all(
    holdings.positions.slice(0, 40).map(async (p) => {
      if (!p.token.isNative) return null;
      const pos = await position(p.token.token, owner).catch(() => undefined);
      if (!pos || BigInt(pos.bought.quote) === 0n) return null;
      const spent = Number(formatUnits(BigInt(pos.bought.quote), 18));
      const got = Number(formatUnits(BigInt(pos.sold.quote), 18));
      const pnlNative = p.valueEth + got - spent;
      return { pnlUsd: pnlNative * usd, pnlPct: spent > 0 ? (pnlNative / spent) * 100 : 0, costUsd: spent * usd };
    }),
  );
  const positions = holdings.positions.map((p, i) => ({ ...p, pnl: pnls[i] ?? null }));

  const logos = new Map(holdings.positions.map((p) => [p.token.token.toLowerCase(), p.token.logo]));
  const activity: WalletActivity[] = trades.slice(0, 100).map((t) => ({
    side: t.isBuy ? "buy" : "sell",
    token: getAddress(t.token),
    symbol: t.symbol,
    name: t.symbol,
    logo: logos.get(t.token.toLowerCase()) ?? "",
    eth: Number(formatUnits(BigInt(t.quoteAmount), t.quote?.decimals ?? 18)),
    quoteSymbol: t.quote?.symbol ?? "HYPE",
    tokens: Number(formatUnits(BigInt(t.tokenAmount), 18)),
    timestamp: Math.floor(t.t / 1000),
    txHash: t.txHash,
  }));

  const nativeAmt = Number(formatUnits(BigInt(holdings.eth), 18));
  return {
    address: owner,
    ethUsdPrice: usd,
    eth: { amount: nativeAmt, valueUsd: holdings.ethUsd },
    positions,
    activity,
    totalUsd: holdings.totalUsd,
    totalPnlUsd: positions.reduce((s, p) => s + (p.pnl?.pnlUsd ?? 0), 0),
  };
}

export async function walletOverview(owner: Address) {
  const key = owner.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15_000) return hit.data;
  const data = await build(owner);
  cache.set(key, { at: Date.now(), data });
  return data;
}
