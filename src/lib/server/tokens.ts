import "server-only";
import { formatUnits, getAddress, isAddress, type Address } from "viem";
import { CONTRACTS, NATIVE } from "../config";
import { lensAbi } from "../launchpadAbis";
import { api, ApiError, viaAppSet, type Launch, type LiveState, type Trade } from "./indexer";
import { nativeUsd } from "./price";
import { rpc } from "./rpc";

/**
 * A token as the UI shows it. Amounts named `...Eth` are in the token's quote asset
 * (HYPE for native pairs); the names are kept for older callers.
 */
export interface TokenView extends Launch {
  live: LiveState;
  priceEth: number;
  priceUsd: number;
  marketCapEth: number;
  marketCapUsd: number;
  /** Progress to the graduation line, 0 to 100. */
  progress: number;
  isNative: boolean;
  volume24hEth?: number;
  volume24hUsd?: number;
  change24h?: number;
  trades24h?: number;
  holders?: number;
}

/** The launchpad API's token card. */
export interface Card {
  address: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  creator: string;
  poolId: string;
  quote: { address: string; symbol: string; decimals: number; native: boolean; usd: number | null };
  supply: string;
  burned?: string;
  price: string;
  priceUsd: number | null;
  marketCap: string;
  marketCapUsd: number | null;
  volume24h?: string;
  volume24hUsd?: number | null;
  change24hPct?: number | null;
  holders?: number;
  swaps?: number;
  launchedAt: number;
  totalFeePips?: number;
  graduation?: { stage: "new" | "graduating" | "graduated"; progressBps: number; graduatedAt: number | null };
  // Detail only
  description?: string;
  metadata?: { twitter?: string; telegram?: string; discord?: string; website?: string; description?: string } | null;
  launchTx?: string;
  launchBlock?: number;
  pool?: { hook: string; quoteIsCurrency0: boolean; totalFeePips: number };
}

const n = (s: string | number | null | undefined) => (s === null || s === undefined ? 0 : Number(s));

export function toView(c: Card, appSet?: Set<string>): TokenView {
  const dec = c.quote?.decimals ?? 18;
  const stage = c.graduation?.stage ?? "new";
  const meta = c.metadata ?? {};
  return {
    token: getAddress(c.address),
    curve: c.poolId,
    poolId: c.poolId,
    creator: getAddress(c.creator),
    pairToken: getAddress(c.quote?.address ?? NATIVE),
    quoteSymbol: c.quote?.symbol ?? "HYPE",
    quoteDecimals: dec,
    name: c.name,
    symbol: c.symbol,
    logo: c.imageUrl ?? "",
    description: c.description ?? meta.description ?? "",
    socials: { twitter: meta.twitter ?? "", telegram: meta.telegram ?? "", discord: meta.discord ?? "", website: meta.website ?? "", farcaster: "" },
    timestamp: Math.floor(n(c.launchedAt) / 1000),
    block: String(c.launchBlock ?? 0),
    txHash: c.launchTx ?? "",
    supply: c.supply,
    hook: c.pool?.hook ? getAddress(c.pool.hook) : undefined,
    viaApp: appSet?.has(c.address.toLowerCase()) || undefined,
    live: { graduated: stage === "graduated", stage, feePips: n(c.totalFeePips ?? c.pool?.totalFeePips), holders: n(c.holders), swaps: n(c.swaps) },
    priceEth: n(c.price),
    priceUsd: n(c.priceUsd),
    marketCapEth: n(c.marketCap),
    marketCapUsd: n(c.marketCapUsd),
    progress: stage === "graduated" ? 100 : Math.min(100, n(c.graduation?.progressBps) / 100),
    isNative: Boolean(c.quote?.native),
    volume24hEth: c.volume24h ? Number(formatUnits(BigInt(c.volume24h), dec)) : 0,
    volume24hUsd: n(c.volume24hUsd),
    change24h: c.change24hPct ?? undefined,
    trades24h: undefined,
    holders: c.holders,
  };
}

export type SortKey = "new" | "latest" | "mcap" | "progress" | "graduated" | "app" | "volume" | "trending" | "holders";

interface Page { tokens: Card[]; total: number; page: number; pages: number }

export async function listTokens(opts: { sort?: SortKey; q?: string; limit?: number; offset?: number; creator?: string; nativeOnly?: boolean }) {
  const set = await viaAppSet();
  const limit = Math.min(Math.max(1, opts.limit ?? 50), 100);
  const sort = !opts.sort || opts.sort === "latest" ? "new" : opts.sort;

  if (sort === "app") {
    const addrs = [...set].slice(-400).reverse();
    const page = addrs.slice(opts.offset ?? 0, (opts.offset ?? 0) + limit);
    const cards = (await Promise.all(page.map((a) => api<Card>(`/api/tokens/${a}`, 30_000).catch(() => undefined)))).filter((c): c is Card => !!c);
    return { total: addrs.length, items: cards.map((c) => toView(c, set)) };
  }

  const qs = new URLSearchParams();
  qs.set("limit", String(limit));
  // The API pages in fixed pages; map our offset onto them.
  qs.set("page", String(Math.floor((opts.offset ?? 0) / limit) + 1));
  if (sort === "progress") { qs.set("sort", "progress"); qs.set("stage", "graduating"); }
  else if (sort === "graduated") { qs.set("sort", "graduated"); qs.set("stage", "graduated"); }
  else qs.set("sort", sort);
  if (opts.q) qs.set("search", opts.q.replace(/^\$/, ""));
  if (opts.creator && isAddress(opts.creator)) qs.set("creator", opts.creator.toLowerCase());
  if (opts.nativeOnly) qs.set("quote", NATIVE);
  const p = await api<Page>(`/api/tokens?${qs}`, sort === "new" ? 5_000 : 15_000);
  return { total: p.total, items: p.tokens.map((c) => toView(c, set)) };
}

/** Finds a token by address, or by ticker (largest market cap wins). */
export async function resolveToken(query: string): Promise<TokenView | undefined> {
  const q = query.trim();
  if (isAddress(q)) return tokenSummary(q);
  const s = q.replace(/^\$/, "");
  if (!s) return undefined;
  const { items } = await listTokens({ q: s, sort: "mcap", limit: 25 });
  const exact = items.filter((t) => t.symbol.toLowerCase() === s.toLowerCase());
  return exact[0] ? tokenSummary(exact[0].token) : undefined;
}

/** One token in full (no trades). */
export async function tokenSummary(address: string): Promise<TokenView | undefined> {
  if (!isAddress(address)) return undefined;
  try {
    const [c, set] = await Promise.all([api<Card>(`/api/tokens/${address.toLowerCase()}`, 8_000), viaAppSet()]);
    return toView(c, set);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) return undefined;
    throw e;
  }
}

interface ApiTrade { id: number; block: number; txHash: string; t: number; sender: string; isBuy: boolean; quoteAmount: string; tokenAmount: string; hookFee?: string }

const toTrade = (t: ApiTrade): Trade => ({
  side: t.isBuy ? "buy" : "sell",
  trader: getAddress(t.sender),
  quote: t.quoteAmount,
  tokens: t.tokenAmount,
  fee: t.hookFee ?? "0",
  block: String(t.block ?? 0),
  txHash: t.txHash,
  timestamp: Math.floor(t.t / 1000),
});

export async function tokenDetail(query: string) {
  const view = await resolveToken(query);
  if (!view) return undefined;
  const { trades } = await api<{ trades: ApiTrade[] }>(`/api/tokens/${view.token.toLowerCase()}/trades?limit=200`, 4_000);
  return { token: view, trades: trades.map(toTrade) };
}

export interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number }

export async function candles(token: string, interval: "1m" | "5m" | "15m" | "1h" | "4h" | "1d" = "5m", limit = 300): Promise<Candle[]> {
  const r = await api<{ candles: { t: number; open: string; high: string; low: string; close: string; volumeQuote?: string }[] }>(
    `/api/tokens/${token.toLowerCase()}/candles?interval=${interval}&limit=${limit}`,
    10_000,
  );
  return (r.candles ?? []).map((c) => ({ time: Math.floor(c.t / 1000), open: n(c.open), high: n(c.high), low: n(c.low), close: n(c.close), volume: c.volumeQuote ? Number(formatUnits(BigInt(c.volumeQuote), 18)) : 0 }));
}

export async function walletHoldings(owner: Address) {
  const [h, bal, usd, set] = await Promise.all([
    api<{ holdings: (Card & { balance: string; value: string; valueUsd: number | null })[] }>(`/api/wallets/${owner.toLowerCase()}/holdings`, 10_000),
    rpc().getBalance({ address: owner }),
    nativeUsd(),
    viaAppSet(),
  ]);
  const positions = h.holdings.map((c) => {
    const token = toView(c, set);
    const amount = Number(formatUnits(BigInt(c.balance), 18));
    return { token, balance: c.balance, amount, valueEth: n(c.value), valueUsd: n(c.valueUsd) };
  });
  positions.sort((a, b) => b.valueUsd - a.valueUsd);
  const native = Number(formatUnits(bal, 18));
  return {
    address: owner,
    eth: bal.toString(),
    ethUsd: native * usd,
    positions,
    totalUsd: native * usd + positions.reduce((s, p) => s + p.valueUsd, 0),
  };
}

/** Creator fees: every pool whose fees pay this wallet, with what a claim would pay now. */
export async function creatorFees(owner: Address) {
  const [lanes, usd, set] = await Promise.all([
    api<{ tokens: Card[] }>(`/api/wallets/${owner.toLowerCase()}/lanes`, 15_000).catch(() => ({ tokens: [] as Card[] })),
    nativeUsd(),
    viaAppSet(),
  ]);
  const cards = lanes.tokens.slice(0, 60);
  const details = await Promise.all(cards.map((c) => api<Card>(`/api/tokens/${c.address}`, 30_000).catch(() => c)));
  const claim = await rpc().multicall({
    allowFailure: true,
    contracts: details.map((d) => ({ address: CONTRACTS.lens, abi: lensAbi, functionName: "creatorClaimable", args: [d.pool?.hook as Address, d.poolId as `0x${string}`] }) as const),
  });
  let claimableNative = 0n;
  const tokens = details.map((d, i) => {
    const amt = claim[i]?.status === "success" ? (claim[i].result as bigint) : 0n;
    if (d.quote?.native) claimableNative += amt;
    return { token: toView(d, set), claimableTokens: amt.toString(), claimable: Number(formatUnits(amt, d.quote?.decimals ?? 18)), quoteSymbol: d.quote?.symbol ?? "HYPE", hook: d.pool?.hook ?? "" };
  });
  return {
    address: owner,
    claimableEth: claimableNative.toString(),
    claimableUsd: Number(formatUnits(claimableNative, 18)) * usd,
    tokens,
  };
}

export interface Stats { tokensLaunched: number; launched24h: number; holders: number; volumeUsd: number; volume24hUsd: number; feesUsd: number; fees24hUsd: number; swaps: number; swaps24h: number }
export const platformStats = () => api<Stats>("/api/stats", 30_000);
export const dailyStats = () => api<{ days: { day: string; quote: string; launches: number; swaps: number; volume: string; fees: string }[] }>("/api/stats/daily", 60_000);

export async function walletTrades(owner: Address) {
  const r = await api<{ trades: (ApiTrade & { token: string; symbol: string; quote: { decimals: number; symbol: string; native: boolean } })[] }>(`/api/wallets/${owner.toLowerCase()}/trades`, 10_000);
  return r.trades;
}

export async function position(token: string, owner: string) {
  return api<{ balance: string; bought: { quote: string; tokens: string; count: number }; sold: { quote: string; tokens: string; count: number } }>(`/api/tokens/${token.toLowerCase()}/position/${owner.toLowerCase()}`, 10_000);
}

export async function holders(token: string, limit = 20) {
  return api<{ holders: { address: string; balance: string; pct: number }[]; count: number; top10Pct: number; creatorPct: number }>(`/api/tokens/${token.toLowerCase()}/holders?limit=${limit}`, 30_000);
}
