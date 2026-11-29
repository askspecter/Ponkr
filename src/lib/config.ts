import { defineChain, type Address } from "viem";

export const BRAND = {
  name: "Kekr",
  tagline: "Your AI trading agent & token launchpad",
  twitter: "kekr_app",
};

/** Ignores the Robinhood Chain $KEKR address if it is still set in the environment. */
const officialToken = (a?: string) => (a && a.toLowerCase() !== "0xacf1d42dcd5f48c724be493bd7cc14b671d1e788" ? a : undefined);

/** Ignores RPC settings left over from the Robinhood Chain deployment. */
export const elysiumRpc = (url?: string) => (url && !/robinhood/i.test(url) ? url : undefined);

export const RPC_URL = elysiumRpc(process.env.NEXT_PUBLIC_RPC_URL) || "https://rpc.montramarkets.xyz";

/** Elysium: a rollup settling to HyperEVM. Gas is paid in HYPE. */
export const elysium = defineChain({
  id: 99901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  contracts: {
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
});

/** Block explorer, when one is configured. Without it, transaction links are hidden. */
export const EXPLORER = (process.env.NEXT_PUBLIC_EXPLORER_URL || "").replace(/\/$/, "");
export const txUrl = (hash: string) => (EXPLORER ? `${EXPLORER}/tx/${hash}` : undefined);
export const addressUrl = (a: string) => (EXPLORER ? `${EXPLORER}/address/${a}` : undefined);

/** The native gas and quote asset. */
export const NATIVE_SYMBOL = "HYPE";
export const NATIVE: Address = "0x0000000000000000000000000000000000000000";

/** Launchpad data API (read only, no key). */
export const LAUNCHPAD_API = process.env.LAUNCHPAD_API_URL || "https://api.montramarkets.xyz";

/**
 * Launchpad contracts on Elysium. The registry is the root of trust; the rest are
 * read from it at runtime and these are only fallbacks.
 */
export const CONTRACTS = {
  registry: "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7",
  factory: "0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15",
  router: "0xc6E9a8E1a99023B67067B8A3605403b8d7B3A157",
  lens: "0xb4c202910C40C3A83F6C55683460790AaEc487d4",
  poolManager: "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1",
} as const satisfies Record<string, Address>;

/**
 * Club = wallets holding at least `minHold` of the official token. Only Club members can launch.
 * Until the official token address is set, only CLUB_ALLOWLIST wallets (server env) count as Club,
 * so the team can launch the official token itself.
 */
export const CLUB = {
  /** $KEKR on Elysium. */
  token: (officialToken(process.env.NEXT_PUBLIC_OFFICIAL_TOKEN_ADDRESS) || "0xadC813F33A3417e3e8c77D1cE27f86810F53F21c") as Address | "",
  symbol: process.env.NEXT_PUBLIC_OFFICIAL_TOKEN_SYMBOL || "KEKR",
  minHold: Number(process.env.NEXT_PUBLIC_CLUB_MIN_HOLD || 1_000_000),
  freeMessagesPerDay: Number(process.env.FREE_MESSAGES_PER_DAY || 5),
  apiDailyFree: 100,
  apiDailyClub: 1000,
};

/** LLM Gateway credits: top ups are paid in HYPE to the treasury and credited in USD. */
export const LLM = {
  treasury: (process.env.NEXT_PUBLIC_TREASURY_ADDRESS || "") as Address | "",
  minTopUpUsd: Number(process.env.NEXT_PUBLIC_LLM_MIN_TOPUP_USD || 1),
};

export const IPFS_GATEWAY =
  process.env.NEXT_PUBLIC_IPFS_GATEWAY || "https://ipfs.io/ipfs/";

/** Public gateways tried in order when an IPFS image fails to load. */
export const IPFS_GATEWAYS = [
  process.env.NEXT_PUBLIC_IPFS_GATEWAY,
  "https://gateway.pinata.cloud/ipfs/",
  "https://ipfs.io/ipfs/",
  "https://dweb.link/ipfs/",
].filter((g, i, a): g is string => !!g && a.indexOf(g) === i);

/** All candidate http URLs for a logo, best first. */
export function logoUrls(uri?: string | null): string[] {
  if (!uri) return [];
  if (uri.startsWith("ipfs://")) {
    const path = uri.slice(7).replace(/^ipfs\//, "");
    return IPFS_GATEWAYS.map((g) => g + path);
  }
  return uri.startsWith("http") ? [uri] : [];
}

export function ipfsToHttp(uri?: string | null): string | undefined {
  if (!uri) return undefined;
  if (uri.startsWith("ipfs://")) return IPFS_GATEWAY + uri.slice(7);
  if (uri.startsWith("http")) return uri;
  return undefined;
}
