import "server-only";
import type { Address } from "viem";
import { LAUNCHPAD_API } from "../config";
import { kvSAdd, kvSMembers } from "./store";

/**
 * Launch data comes from the launchpad's own public indexer (read only, no key), which reads
 * Elysium and serves tokens, trades, candles, holders and wallets. Kekr adds only what it
 * owns itself: which tokens were launched through Kekr.
 */

export interface Launch {
  token: Address;
  /** The token's Uniswap v4 pool id (kept as `curve` for older callers). */
  curve: string;
  poolId: string;
  creator: Address;
  pairToken: Address;
  quoteSymbol: string;
  quoteDecimals: number;
  name: string;
  symbol: string;
  logo: string;
  description: string;
  socials: { twitter: string; telegram: string; discord: string; website: string; farcaster: string };
  /** Seconds since 1970. */
  timestamp: number;
  block: string;
  txHash: string;
  supply: string;
  /** The pool's hook (detail reads only). */
  hook?: Address;
  /** Launched through this app (web, agent, API, socials). */
  viaApp?: boolean;
}

export interface LiveState {
  graduated: boolean;
  stage: "new" | "graduating" | "graduated";
  /** Total trading fee in pips (1,000,000 = 100%). */
  feePips: number;
  holders: number;
  swaps: number;
}

export interface Trade {
  side: "buy" | "sell";
  trader: Address;
  /** Quote amount in its smallest unit: paid on a buy (fee included), received on a sale. */
  quote: string;
  tokens: string;
  fee: string;
  block: string;
  txHash: string;
  /** Seconds since 1970. */
  timestamp: number;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const cache = new Map<string, { at: number; v: unknown }>();

/** GET against the launchpad API with a small in-memory cache. */
export async function api<T>(path: string, maxAgeMs = 10_000): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.v as T;
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(LAUNCHPAD_API + path, { cache: "no-store", signal: AbortSignal.timeout(12_000), headers: { accept: "application/json" } });
      if (r.status === 404) throw new ApiError(404, "Not found");
      if (r.status === 400) throw new ApiError(400, ((await r.json().catch(() => ({}))) as { error?: string }).error || "Bad request");
      if (!r.ok) throw new ApiError(r.status, `Launchpad data unavailable (${r.status})`);
      const v = (await r.json()) as T;
      cache.set(path, { at: Date.now(), v });
      if (cache.size > 2000) cache.delete(cache.keys().next().value!);
      return v;
    } catch (e) {
      last = e;
      if (e instanceof ApiError && e.status < 500 && e.status !== 429) throw e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  if (hit) return hit.v as T;
  throw last instanceof Error ? last : new Error("Launchpad data unavailable");
}

/**
 * Records a token as launched through Kekr (durable). For wallet launches this is the predicted
 * address; it only shows up if a launch with that address actually lands on chain.
 */
export async function markViaApp(token: string) {
  await kvSAdd("app-launches", token.toLowerCase());
  appSet = undefined;
}

let appSet: { at: number; set: Set<string> } | undefined;

/** The durable "launched via Kekr" set (refreshed every 30s). */
export async function viaAppSet() {
  if (appSet && Date.now() - appSet.at < 30_000) return appSet.set;
  const set = new Set(await kvSMembers("app-launches").catch(() => [] as string[]));
  appSet = { at: Date.now(), set };
  return set;
}
