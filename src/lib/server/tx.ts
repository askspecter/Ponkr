import "server-only";
import { decodeErrorResult, encodeFunctionData, erc20Abi, getAddress, keccak256, maxUint256, parseEther, parseEventLogs, toHex, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { CONTRACTS, LAUNCHPAD_API, NATIVE, NATIVE_SYMBOL, elysium } from "../config";
import { factoryAbi, hookAbi, lensAbi, routerAbi } from "../launchpadAbis";
import { rpc } from "./rpc";
import type { TokenView } from "./tokens";

export interface TxRequest {
  to: Address;
  data: Hex;
  value: string;
  chainId: number;
  description: string;
}

const tx = (to: Address, data: Hex, value: bigint, description: string): TxRequest => ({
  to,
  data,
  value: value.toString(),
  chainId: elysium.id,
  description,
});

type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

/** A token's pool, read live: its key, which side the quote is on and what a buy pays now. */
export async function poolOf(token: Address) {
  const v = await rpc().readContract({ address: CONTRACTS.lens, abi: lensAbi, functionName: "tokenView", args: [token] }).catch(() => {
    throw new Error("This is not a launchpad token.");
  });
  return {
    key: v.key as PoolKey,
    quoteIsCurrency0: v.config.quoteIsCurrency0,
    quote: (v.config.quoteIsCurrency0 ? v.key.currency0 : v.key.currency1) as Address,
    buyFeePips: Number(v.buyFee),
    totalFeePips: Number(v.totalFee),
  };
}

/** Turns a refused quote or swap into a readable reason. */
function reason(e: unknown): string {
  const data = (e as { data?: Hex; cause?: { data?: Hex } }).cause?.data ?? (e as { data?: Hex }).data;
  if (data && data.length > 10) {
    try {
      let r = decodeErrorResult({ abi: [...routerAbi, ...hookAbi], data });
      if (r.errorName === "UnexpectedRevert") r = decodeErrorResult({ abi: [...routerAbi, ...hookAbi], data: (r.args as readonly Hex[])[0] });
      return r.errorName;
    } catch { /* fall through */ }
  }
  return (e as { shortMessage?: string }).shortMessage ?? (e as Error).message;
}

/**
 * Exact-input quote after every fee, from the router (it runs the swap and undoes it).
 * side "buy": amountWei is the quote asset in; "sell": the tokens in.
 */
export async function quote(t: Pick<TokenView, "token" | "symbol">, side: "buy" | "sell", amountWei: bigint, account?: Address) {
  const p = await poolOf(t.token);
  const zeroForOne = side === "buy" ? p.quoteIsCurrency0 : !p.quoteIsCurrency0;
  try {
    const { result } = await rpc().simulateContract({
      address: CONTRACTS.router,
      abi: routerAbi,
      functionName: "quoteExactIn",
      args: [p.key, zeroForOne, amountWei],
      account,
    });
    return { side, amountIn: amountWei, amountOut: result, feePips: side === "buy" ? p.buyFeePips : p.totalFeePips, snipeFee: side === "buy" && p.buyFeePips > p.totalFeePips, zeroForOne, key: p.key, quote: p.quote };
  } catch (e) {
    throw new Error(`Quote refused: ${reason(e)}`);
  }
}

const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 300);

export async function buildBuy(t: Pick<TokenView, "token" | "symbol" | "pairToken">, quoteIn: bigint, recipient: Address, slippageBps = 300) {
  if (t.pairToken !== NATIVE) throw new Error(`Only ${NATIVE_SYMBOL} paired tokens can be traded in this app.`);
  const q = await quote(t, "buy", quoteIn, recipient);
  if (q.snipeFee && q.feePips > 100_000) throw new Error(`$${t.symbol} is in its anti-snipe window (buy fee ${(q.feePips / 10_000).toFixed(0)}%). Try again in a minute.`);
  const minOut = (q.amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
  const data = encodeFunctionData({ abi: routerAbi, functionName: "swapExactIn", args: [{ key: q.key, zeroForOne: q.zeroForOne, amountIn: quoteIn, minAmountOut: minOut, recipient, deadline: deadline() }] });
  return { quote: q, txs: [tx(CONTRACTS.router, data, quoteIn, `Buy $${t.symbol} with ${Number(quoteIn) / 1e18} ${NATIVE_SYMBOL}`)] };
}

export async function buildSell(t: Pick<TokenView, "token" | "symbol" | "pairToken">, tokensIn: bigint, owner: Address, slippageBps = 300) {
  if (t.pairToken !== NATIVE) throw new Error(`Only ${NATIVE_SYMBOL} paired tokens can be traded in this app.`);
  const q = await quote(t, "sell", tokensIn, owner);
  const minOut = (q.amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
  const txs: TxRequest[] = [];
  const allowance = await rpc().readContract({ address: t.token, abi: erc20Abi, functionName: "allowance", args: [owner, CONTRACTS.router] });
  if (allowance < tokensIn) {
    txs.push(tx(t.token, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [CONTRACTS.router, maxUint256] }), 0n, `Approve $${t.symbol} for selling`));
  }
  const data = encodeFunctionData({ abi: routerAbi, functionName: "swapExactIn", args: [{ key: q.key, zeroForOne: q.zeroForOne, amountIn: tokensIn, minAmountOut: minOut, recipient: owner, deadline: deadline() }] });
  txs.push(tx(CONTRACTS.router, data, 0n, `Sell ${Number(tokensIn) / 1e18} $${t.symbol}`));
  return { quote: q, txs };
}

// ---------------------------------------------------------------------------
// Launch

/** Fee tiers, in pips, and anti-snipe windows, in seconds, in the factory's native rows. */
export const FEE_TIERS = [10_000, 20_000, 30_000, 50_000, 100_000] as const;
export const SNIPE_WINDOWS = [0, 5, 10, 30, 60, 300, 900, 1800] as const;

export interface LaunchInput {
  name: string;
  symbol: string;
  logo: string; // ipfs:// URI or https URL of stored logo
  description?: string;
  socials?: Partial<{ twitter: string; telegram: string; discord: string; website: string; farcaster: string }>;
  feeRecipient: Address;
  /** Trading fee in percent: 1, 2, 3, 5 or 10. */
  feePct?: number;
  /** Anti-snipe window in seconds (0 for none). */
  antiSnipeSec?: number;
  /** First buy in HYPE, made in the launch transaction. */
  initialBuyEth?: string;
}

export function validateLaunch(i: LaunchInput) {
  const name = i.name?.trim();
  const symbol = i.symbol?.trim().replace(/^\$/, "").toUpperCase();
  if (!name || name.length > 32) throw new Error("Name is required (max 32 chars).");
  if (!symbol || !/^[A-Z0-9]{1,10}$/.test(symbol)) throw new Error("Symbol must be 1 to 10 letters or numbers.");
  if (!i.logo || !/^(ipfs:\/\/|https:\/\/)/.test(i.logo)) throw new Error("A logo is required. Upload an image first.");
  const tier = FEE_TIERS.indexOf(Math.round((i.feePct ?? 1) * 10_000) as (typeof FEE_TIERS)[number]);
  if (tier < 0) throw new Error("Trading fee must be 1, 2, 3, 5 or 10%.");
  const win = SNIPE_WINDOWS.indexOf((i.antiSnipeSec ?? 0) as (typeof SNIPE_WINDOWS)[number]);
  if (win < 0) throw new Error("Anti-snipe must be off, 5s, 10s, 30s, 1m, 5m, 15m or 30m.");
  return { name, symbol, feeRecipient: getAddress(i.feeRecipient), configId: BigInt(win * FEE_TIERS.length + tier), feePips: FEE_TIERS[tier], window: SNIPE_WINDOWS[win] };
}

/** Stores the token's metadata document (name, image, links) and returns its URI. */
async function metadataUri(i: LaunchInput, name: string, symbol: string) {
  const s = i.socials ?? {};
  try {
    const r = await fetch(`${LAUNCHPAD_API}/api/metadata`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, symbol, description: (i.description ?? "").slice(0, 500), image: i.logo, ...(s.website && { website: s.website }), ...(s.twitter && { twitter: s.twitter }), ...(s.telegram && { telegram: s.telegram }), ...(s.discord && { discord: s.discord }) }),
      signal: AbortSignal.timeout(10_000),
    });
    const j = (await r.json()) as { uri?: string; error?: string };
    if (!r.ok || !j.uri) throw new Error(j.error || `metadata ${r.status}`);
    return j.uri;
  } catch (e) {
    console.error("[launch] metadata upload failed", (e as Error).message);
    return "";
  }
}

export async function buildLaunch(i: LaunchInput, sender: Address) {
  const v = validateLaunch(i);
  const client = rpc();
  const [fee, row] = await Promise.all([
    client.readContract({ address: CONTRACTS.factory, abi: factoryAbi, functionName: "launchFee" }),
    client.readContract({ address: CONTRACTS.factory, abi: factoryAbi, functionName: "getConfig", args: [v.configId] }),
  ]);
  // The menu can change: confirm the row is the one we expect before using it.
  if (!row.enabled || row.quote !== zeroAddress || row.totalFeePips !== v.feePips || row.earlyBuyFeeWindow !== v.window) {
    throw new Error("That fee and anti-snipe combination is not offered right now.");
  }
  const s = i.socials ?? {};
  const buy = i.initialBuyEth && Number(i.initialBuyEth) > 0 ? parseEther(i.initialBuyEth as `${number}`) : 0n;
  const params = {
    name: v.name,
    symbol: v.symbol,
    metadataURI: await metadataUri(i, v.name, v.symbol),
    profile: {
      logo: i.logo,
      description: (i.description ?? "").slice(0, 500),
      socials: { telegram: s.telegram ?? "", twitter: s.twitter ?? "", discord: s.discord ?? "", website: s.website ?? "", extra: s.farcaster ?? "" },
    },
    configId: v.configId,
    supply: 0n,
    salt: keccak256(toHex(`${sender}:${v.symbol}:${Date.now()}:${Math.random()}`)),
    feeRecipients: v.feeRecipient.toLowerCase() === sender.toLowerCase() ? [] : [v.feeRecipient],
    feeShares: v.feeRecipient.toLowerCase() === sender.toLowerCase() ? [] : [10_000],
    firstBuyAmount: buy,
    firstBuyMinOut: 0n,
    permit: { deadline: 0n, v: 0, r: zeroHash, s: zeroHash },
  };
  const value = fee + buy;
  const data = encodeFunctionData({ abi: factoryAbi, functionName: "launch", args: [params] });
  const t = tx(CONTRACTS.factory, data, value, buy > 0n ? `Launch $${v.symbol} and buy ${i.initialBuyEth} ${NATIVE_SYMBOL}` : `Launch $${v.symbol}`);
  // Simulate so a refusal shows before the user signs. Elysium's RPC serves no balance
  // overrides, so when the sender can't cover the first buy yet, check the launch without it.
  let predicted: { token: Address; poolId: Hex } | undefined;
  const simulate = (p: typeof params, val: bigint) =>
    client.simulateContract({ address: CONTRACTS.factory, abi: factoryAbi, functionName: "launch", args: [p], value: val, account: sender });
  try {
    const { result } = await simulate(params, value);
    predicted = { token: getAddress(result[0]), poolId: result[1] };
  } catch (e) {
    const msg = reason(e);
    if (buy > 0n && /insufficient funds|exceeds the balance|funds/i.test(msg)) {
      try {
        const { result } = await simulate({ ...params, firstBuyAmount: 0n }, fee);
        predicted = { token: getAddress(result[0]), poolId: result[1] };
      } catch (e2) {
        throw new Error(`Launch simulation failed: ${reason(e2)}`);
      }
    } else {
      throw new Error(`Launch simulation failed: ${msg}`);
    }
  }
  return { tx: t, predicted, launchFee: fee.toString(), params: { ...params, configId: params.configId.toString(), initialBuyWei: buy.toString(), feePct: v.feePips / 10_000, antiSnipeSec: v.window } };
}

/** Reads the launched token from a confirmed launch transaction. */
export function launchedFrom(logs: { address: Address; data: Hex; topics: [Hex, ...Hex[]] | [] }[]) {
  const [ev] = parseEventLogs({ abi: factoryAbi, eventName: "TokenLaunched", logs: logs as never });
  return ev ? { token: getAddress(ev.args.token), poolId: ev.args.poolId } : undefined;
}

// ---------------------------------------------------------------------------
// Creator fees

/** Claims a pool's creator fees to `to`. Only the pool's fee recipient can send it. */
export function buildClaim(hook: Address, poolId: Hex, to: Address, symbol: string): TxRequest {
  return tx(hook, encodeFunctionData({ abi: hookAbi, functionName: "claim", args: [poolId, to] }), 0n, `Claim creator fees for $${symbol}`);
}
