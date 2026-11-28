/** A launchpad token as the API returns it. `...Eth` amounts are in the token's quote asset (HYPE for native pairs). */
export interface TokenView {
  token: `0x${string}`;
  /** The token's Uniswap v4 pool id. */
  curve: string;
  poolId: string;
  creator: `0x${string}`;
  pairToken: `0x${string}`;
  quoteSymbol: string;
  quoteDecimals: number;
  block: string;
  txHash: string;
  timestamp: number;
  name: string;
  symbol: string;
  logo: string;
  description: string;
  supply: string;
  hook?: `0x${string}`;
  socials: { twitter: string; telegram: string; discord: string; website: string; farcaster: string };
  viaApp?: boolean;
  live: { graduated: boolean; stage: "new" | "graduating" | "graduated"; feePips: number; holders: number; swaps: number };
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

export interface Trade {
  side: "buy" | "sell";
  trader: `0x${string}`;
  /** Quote asset amount in its smallest unit. */
  quote: string;
  tokens: string;
  fee: string;
  block: string;
  txHash: string;
  timestamp: number;
}
