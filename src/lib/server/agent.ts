import "server-only";
import { addRule, autopilotEnabled, autopilotOverview, autopilotWallet, cancelRule, describeRule } from "./autopilot";
import Anthropic from "@anthropic-ai/sdk";
import { formatUnits, getAddress, isAddress, parseEther, parseUnits, type Address, type Hex } from "viem";
import { BRAND, CLUB, NATIVE_SYMBOL, txUrl } from "../config";
import { fmtNum } from "../format";
import { deployerEnabled, sponsoredLaunch } from "./deployer";
import { requireClub } from "./accounts";
import { markViaApp } from "./indexer";
import { pinFile, pinFromUrl } from "./ipfs";
import { nativeUsd } from "./price";
import { rpc } from "./rpc";
import { creatorFees, listTokens, platformStats, resolveToken, tokenDetail, walletHoldings, type TokenView } from "./tokens";
import { buildBuy, buildClaim, buildLaunch, buildSell, quote, type TxRequest } from "./tx";
import { tokenAbi } from "../abis";

export type Channel = "web" | "api" | "x";

export interface AgentContext {
  channel: Channel;
  /** Wallet that can sign transactions in this channel (web) or that owns the request. */
  wallet?: Address;
  /** Stable id used for sponsored-launch quotas. */
  identity: string;
  /** Wallets proven to belong to the caller (web: Privy session, api: key owner). */
  verifiedWallets?: Address[];
  /** Optional image attached by the user (ipfs:// or https URL). */
  attachedImage?: string;
}

export type AgentAction =
  | { type: "txs"; title: string; txs: TxRequest[]; summary?: Record<string, string> }
  | { type: "token"; token: Address; symbol: string }
  | { type: "launched"; token?: Address; symbol: string; txHash: string };

export interface AgentResult {
  text: string;
  actions: AgentAction[];
}

/**
 * Two ways to reach the model:
 * - LLM gateway (preferred): LLM_API_KEY + LLM_BASE_URL. The gateway exposes an Anthropic-compatible
 *   /v1/messages endpoint, so the same SDK is used with a different base URL and key.
 * - Direct: ANTHROPIC_API_KEY.
 */
const GATEWAY_KEY = process.env.LLM_API_KEY || "";
const GATEWAY_URL = process.env.LLM_BASE_URL || "https://llm.bankr.bot";
const useGateway = Boolean(GATEWAY_KEY);
const MODEL = process.env.AGENT_MODEL || (useGateway ? "claude-opus-5.5" : "claude-opus-5-5");
const EFFORT = (process.env.AGENT_EFFORT || "low") as "low" | "medium" | "high";
const MAX_TOKENS = Number(process.env.AGENT_MAX_TOKENS || 4096);

export const agentConfigured = () => Boolean(GATEWAY_KEY || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

let anthropic: Anthropic | undefined;
const client = () =>
  (anthropic ??= useGateway ? new Anthropic({ apiKey: GATEWAY_KEY, baseURL: GATEWAY_URL, maxRetries: 1, timeout: 50_000, defaultHeaders: { "x-api-key": GATEWAY_KEY } }) : new Anthropic());

async function callModel(system: string, messages: Anthropic.MessageParam[]): Promise<Anthropic.Message> {
  try {
    if (useGateway) {
      // Plain Messages API shape: gateway-routed providers may not accept Anthropic beta fields.
      return await client().messages.create({ model: MODEL, max_tokens: MAX_TOKENS, system, tools, messages });
    }
    return (await client().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: EFFORT },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools,
      messages,
    } as never)) as unknown as Anthropic.Message;
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      console.error("[agent] model error", e.status, e.message);
      if (e.status === 402) throw new Error("The agent is temporarily unavailable (AI credits exhausted). Please try again later.");
      if (e.status === 401 || e.status === 403) throw new Error("The agent is not configured correctly (AI key rejected).");
      if (e.status === 429) throw new Error("The agent is busy right now. Try again in a minute.");
      throw new Error("The agent hit an error talking to the AI service. Try again.");
    }
    throw e;
  }
}

const tools: Anthropic.Tool[] = [
  {
    name: "search_tokens",
    description: "Search launchpad tokens by name, ticker or address, or list them. sort: trending (default, moving now), latest (most recent launches), mcap (largest market cap), volume (24h volume), progress (closest to the graduation line), graduated, app (launched via Kekr).",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional name/ticker/address filter" },
        sort: { type: "string", enum: ["trending", "latest", "mcap", "volume", "progress", "graduated", "app"] },
        limit: { type: "integer", minimum: 1, maximum: 20 },
      },
      required: [],
    },
  },
  {
    name: "get_token",
    description: "Get full details for one token: price, market cap, progress to the graduation line, 24h volume, holders, fee, creator, socials, recent trades.",
    input_schema: { type: "object", properties: { token: { type: "string", description: "Ticker like $FOO or 0x address" } }, required: ["token"] },
  },
  {
    name: "quote_trade",
    description: "Quote a buy (amount in HYPE) or sell (amount in tokens, or percent like '50%' of the user's balance) without executing.",
    input_schema: {
      type: "object",
      properties: { token: { type: "string" }, side: { type: "string", enum: ["buy", "sell"] }, amount: { type: "string" } },
      required: ["token", "side", "amount"],
    },
  },
  {
    name: "trade",
    description: "Prepare a buy or sell for the user's connected wallet to sign. Buy amount is in HYPE (or '$25' in USD). Sell amount is in tokens or a percentage such as '100%'. Only available when the user has a wallet connected.",
    input_schema: {
      type: "object",
      properties: {
        token: { type: "string" },
        side: { type: "string", enum: ["buy", "sell"] },
        amount: { type: "string" },
        slippage_percent: { type: "number", minimum: 0.1, maximum: 50 },
      },
      required: ["token", "side", "amount"],
    },
  },
  {
    name: "launch_token",
    description: "Launch a new token on the Kekr launchpad. Supply is 1B and all of it goes into a Uniswap v4 pool with liquidity locked forever; it trades from the first block. A logo is required: use the user's attached image, an image URL they provide, or set generate_logo=true to create a simple generated logo. mode 'wallet' prepares a transaction for the user's connected wallet (supports an initial buy); mode 'sponsored' deploys from the platform wallet for free and sends 100% of creator fees to fee_recipient.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        symbol: { type: "string" },
        description: { type: "string" },
        image_url: { type: "string", description: "ipfs:// or https URL of the logo" },
        generate_logo: { type: "boolean" },
        fee_recipient: { type: "string", description: "Address that receives creator fees. Defaults to the user's wallet." },
        fee_percent: { type: "number", enum: [1, 2, 3, 5, 10], description: "Trading fee on every trade, default 1%. The creator earns part of it." },
        anti_snipe_seconds: { type: "number", enum: [0, 5, 10, 30, 60, 300, 900, 1800], description: "Optional anti-snipe window: buys pay up to 99% at launch, falling to the fee. Default 0 (off)." },
        initial_buy_hype: { type: "string", description: "Optional HYPE to buy at launch (wallet mode only)" },
        mode: { type: "string", enum: ["wallet", "sponsored"] },
        twitter: { type: "string" },
        telegram: { type: "string" },
        website: { type: "string" },
      },
      required: ["name", "symbol"],
    },
  },
  {
    name: "get_portfolio",
    description: "Get HYPE balance and launchpad token holdings with USD values for an address (defaults to the user's wallet).",
    input_schema: { type: "object", properties: { address: { type: "string" } }, required: [] },
  },
  {
    name: "autopilot",
    description: "Kekr Autopilot runs trades for the user automatically from their separate Autopilot wallet, within a daily HYPE limit. action=list shows the Autopilot wallet, balance and rules. action=create adds a rule: kind=buy (token, eth_amount in HYPE, metric, op, value), kind=sell (token, percent, metric, op, value) or kind=follow (creator, eth_amount in HYPE, max_buys: buy every token this creator launches). metric is mcapUsd, priceUsd or progress (% to the graduation line, 0 to 100); op is lte (falls to) or gte (reaches). action=cancel with rule_id. Before creating, restate the rule in one line. Setup and funding happen at /autopilot.",
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "cancel"] },
        kind: { type: "string", enum: ["buy", "sell", "follow"] },
        token: { type: "string" },
        creator: { type: "string" },
        eth_amount: { type: "number" },
        percent: { type: "number" },
        max_buys: { type: "number" },
        metric: { type: "string", enum: ["mcapUsd", "priceUsd", "progress"] },
        op: { type: "string", enum: ["lte", "gte"] },
        value: { type: "number" },
        rule_id: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "creator_fees",
    description: "Show claimable creator fees for every token whose fees pay an address (defaults to the user's wallet). Set prepare_claim=true to prepare the claim transactions.",
    input_schema: {
      type: "object",
      properties: { address: { type: "string" }, prepare_claim: { type: "boolean" } },
      required: [],
    },
  },
  {
    name: "market_overview",
    description: "HYPE price and launchpad wide stats (launches, launches in the last 24h, holders, volume, fees).",
    input_schema: { type: "object", properties: {}, required: [] },
  },
];

function summarize(v: TokenView) {
  return {
    name: v.name,
    symbol: v.symbol,
    token: v.token,
    priceUsd: v.priceUsd,
    priceInQuote: v.priceEth,
    quote: v.quoteSymbol,
    marketCapUsd: Math.round(v.marketCapUsd),
    graduationProgressPct: Math.round(v.progress * 10) / 10,
    graduated: v.live.graduated,
    holders: v.holders,
    creator: v.creator,
    launchedAt: new Date(v.timestamp * 1000).toISOString(),
    tradeFeePct: v.live.feePips / 10_000,
    volume24hUsd: Math.round(v.volume24hUsd ?? 0),
    tradableHere: v.isNative,
    change24hPct: v.change24h,
    socials: Object.fromEntries(Object.entries(v.socials).filter(([, x]) => x)),
    page: `/token/${v.token}`,
  };
}

async function parseAmount(side: "buy" | "sell", amount: string, token: { token: Address }, wallet?: Address) {
  const a = amount.trim().toLowerCase().replace(/hype$/, "").trim();
  if (side === "buy") {
    if (a.startsWith("$")) {
      const usd = Number(a.slice(1));
      return parseEther(((usd / (await nativeUsd())).toFixed(18)) as `${number}`);
    }
    return parseEther(a as `${number}`);
  }
  if (a.endsWith("%")) {
    if (!wallet) throw new Error("A wallet is required to sell a percentage of a balance.");
    const pct = Number(a.slice(0, -1));
    const bal = await rpc().readContract({ address: token.token, abi: tokenAbi, functionName: "balanceOf", args: [wallet] });
    return (bal * BigInt(Math.round(pct * 100))) / 10000n;
  }
  return parseUnits(a, 18);
}

function logoSvg(symbol: string) {
  const h = [...symbol].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 360, 7);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},85%,55%)"/><stop offset="1" stop-color="hsl(${(h + 70) % 360},85%,40%)"/></linearGradient></defs><rect width="512" height="512" rx="96" fill="url(#g)"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="800" font-size="${symbol.length > 5 ? 96 : 150}" fill="#fff">$${symbol.slice(0, 8)}</text></svg>`;
}

async function runTool(name: string, input: Record<string, unknown>, ctx: AgentContext, actions: AgentAction[]): Promise<unknown> {
  switch (name) {
    case "search_tokens": {
      const r = await listTokens({ q: input.query as string | undefined, sort: (input.sort as never) ?? "latest", limit: Math.min(Number(input.limit ?? 8), 20) });
      return { total: r.total, tokens: r.items.map(summarize) };
    }
    case "get_token": {
      const d = await tokenDetail(String(input.token));
      if (!d) return { error: "Token not found on the launchpad." };
      actions.push({ type: "token", token: d.token.token, symbol: d.token.symbol });
      return { ...summarize(d.token), recentTrades: d.trades.slice(0, 5).map((t) => ({ side: t.side, quoteAmount: Number(formatUnits(BigInt(t.quote), d.token.quoteDecimals)), tokens: Number(formatUnits(BigInt(t.tokens), 18)), trader: t.trader })) };
    }
    case "quote_trade": {
      const l = await resolveToken(String(input.token));
      if (!l) return { error: "Token not found." };
      const side = input.side as "buy" | "sell";
      const amt = await parseAmount(side, String(input.amount), l, ctx.wallet);
      if (!l.isNative) return { error: `$${l.symbol} is paired with ${l.quoteSymbol}; Kekr trades ${NATIVE_SYMBOL} pairs only.` };
      const q = await quote(l, side, amt, ctx.wallet);
      return side === "buy"
        ? { side, hypeIn: formatUnits(amt, 18), tokensOut: fmtNum(Number(formatUnits(q.amountOut, 18))), buyFeePct: q.feePips / 10_000, antiSnipeActive: q.snipeFee }
        : { side, tokensIn: fmtNum(Number(formatUnits(amt, 18))), hypeOut: formatUnits(q.amountOut, 18), feePct: q.feePips / 10_000 };
    }
    case "trade": {
      if (ctx.channel !== "web" || !ctx.wallet) return { error: "Trading requires a connected wallet in the web app. Ask the user to connect their wallet at the top right." };
      const l = await resolveToken(String(input.token));
      if (!l) return { error: "Token not found." };
      const side = input.side as "buy" | "sell";
      const amt = await parseAmount(side, String(input.amount), l, ctx.wallet);
      if (amt <= 0n) return { error: "Amount must be greater than zero." };
      const slip = Math.round(Number(input.slippage_percent ?? 3) * 100);
      const built = side === "buy" ? await buildBuy(l, amt, ctx.wallet, slip) : await buildSell(l, amt, ctx.wallet, slip);
      const out = built.quote.amountOut;
      actions.push({
        type: "txs",
        title: side === "buy" ? `Buy $${l.symbol}` : `Sell $${l.symbol}`,
        txs: built.txs,
        summary: side === "buy"
          ? { Pay: `${formatUnits(amt, 18)} ${NATIVE_SYMBOL}`, "Receive (est.)": `${fmtNum(Number(formatUnits(out, 18)))} $${l.symbol}`, Slippage: `${slip / 100}%` }
          : { Sell: `${fmtNum(Number(formatUnits(amt, 18)))} $${l.symbol}`, "Receive (est.)": `${Number(formatUnits(out, 18)).toFixed(6)} ${NATIVE_SYMBOL}`, Slippage: `${slip / 100}%` },
      });
      return { prepared: true, note: "A transaction card is shown to the user to confirm in their wallet. Do not claim it is executed." };
    }
    case "launch_token": {
      const symbol = String(input.symbol).replace(/^\$/, "").toUpperCase();
      let feeRecipient: Address | undefined = undefined;
      if (input.fee_recipient && isAddress(String(input.fee_recipient))) feeRecipient = getAddress(String(input.fee_recipient));
      else feeRecipient = ctx.wallet;
      if (!feeRecipient) return { error: "Need a fee recipient address (0x…) to receive creator fees. Ask the user for one." };

      // Only Club members (official token holders) can launch. On social channels, where the sender
      // has no linked wallet, the fee recipient must be the Club wallet.
      const gateWallets = ctx.channel === "web" || ctx.channel === "api" ? ctx.verifiedWallets ?? [] : [feeRecipient];
      try {
        await requireClub(gateWallets);
      } catch (e) {
        return { error: (e as Error).message, clubPage: "/club" };
      }

      let logo = (input.image_url as string | undefined) || ctx.attachedImage;
      try {
        if (logo && logo.startsWith("http") && !logo.includes(".blob.vercel-storage.com")) logo = await pinFromUrl(logo);
        if (!logo && input.generate_logo) logo = await pinFile(new Blob([logoSvg(symbol)], { type: "image/svg+xml" }), `${symbol}.svg`);
      } catch (e) {
        return { error: (e as Error).message };
      }
      if (!logo) return { error: "A logo is required. Ask the user to attach an image, give an image URL, or confirm a generated logo (generate_logo=true)." };

      const mode = (input.mode as string | undefined) ?? (ctx.channel === "web" && ctx.wallet ? "wallet" : "sponsored");
      const launchInput = {
        name: String(input.name),
        symbol,
        logo,
        description: input.description as string | undefined,
        socials: { twitter: (input.twitter as string) ?? "", telegram: (input.telegram as string) ?? "", website: (input.website as string) ?? "" },
        feeRecipient,
        feePct: Number(input.fee_percent ?? 1),
        antiSnipeSec: Number(input.anti_snipe_seconds ?? 0),
        initialBuyEth: input.initial_buy_hype as string | undefined,
      };
      if (mode === "wallet") {
        if (ctx.channel !== "web" || !ctx.wallet) return { error: "Wallet mode needs a connected wallet in the web app; use sponsored mode instead." };
        const built = await buildLaunch(launchInput, ctx.wallet);
        if (built.predicted?.token) await markViaApp(built.predicted.token);
        actions.push({
          type: "txs",
          title: `Launch $${symbol}`,
          txs: [built.tx],
          summary: { Name: launchInput.name, Ticker: `$${symbol}`, "Fee recipient": feeRecipient, "Trading fee": `${launchInput.feePct}%`, "Anti-snipe": launchInput.antiSnipeSec ? `${launchInput.antiSnipeSec}s` : "Off", "First buy": `${launchInput.initialBuyEth ?? "0"} ${NATIVE_SYMBOL}`, "Launch fee": `${formatUnits(BigInt(built.launchFee), 18)} ${NATIVE_SYMBOL}` },
        });
        return { prepared: true, predictedToken: built.predicted?.token, note: "Transaction card shown to the user; it is not launched until they confirm." };
      }
      if (!deployerEnabled()) return { error: "Sponsored launches are disabled on this server. The user can launch from their own wallet at /launch." };
      const r = await sponsoredLaunch(launchInput, ctx.identity);
      actions.push({ type: "launched", token: r.token, symbol: r.symbol, txHash: r.txHash });
      return { launched: true, ...r, explorer: txUrl(r.txHash), page: r.token ? `/token/${r.token}` : undefined };
    }
    case "get_portfolio": {
      const addr = (input.address as string) || ctx.wallet;
      if (!addr || !isAddress(addr)) return { error: "No wallet connected and no address given." };
      const p = await walletHoldings(getAddress(addr));
      return {
        address: p.address,
        hype: formatUnits(BigInt(p.eth), 18),
        hypeUsd: Math.round(p.ethUsd * 100) / 100,
        totalUsd: Math.round(p.totalUsd * 100) / 100,
        positions: p.positions.slice(0, 25).map((x) => ({ symbol: x.token.symbol, token: x.token.token, amount: fmtNum(x.amount), valueUsd: Math.round(x.valueUsd * 100) / 100, graduated: x.token.live.graduated })),
      };
    }
    case "autopilot": {
      const owner = ctx.wallet && ctx.verifiedWallets?.some((w) => w.toLowerCase() === ctx.wallet!.toLowerCase()) ? ctx.wallet : undefined;
      if (!owner) return { error: "Autopilot needs a signed in wallet in the web app." };
      if (!autopilotEnabled()) return { error: "Autopilot is not available yet." };
      if (input.action === "list") {
        const o = await autopilotOverview(owner);
        return { autopilotWallet: o.address ?? "not set up (go to /autopilot)", hypeBalance: o.eth, dailyLimitHype: o.settings.dailyLimitEth, spentTodayHype: o.spentToday, paused: o.settings.paused, rules: o.rules.slice(0, 15).map((r) => ({ id: r.id, status: r.status, rule: r.label, lastError: r.lastError })) };
      }
      if (!(await autopilotWallet(owner))) return { error: "The user has no Autopilot wallet yet. Ask them to set it up and fund it at /autopilot." };
      if (input.action === "cancel") return { cancelled: describeRule(await cancelRule(owner, String(input.rule_id))) };
      const r = await addRule(owner, { kind: input.kind, token: input.token, creator: input.creator, ethAmount: input.eth_amount, percent: input.percent, maxBuys: input.max_buys, metric: input.metric, op: input.op, value: input.value });
      return { created: describeRule(r), id: r.id, note: "Runs automatically about every minute from the Autopilot wallet. Manage it at /autopilot." };
    }
    case "creator_fees": {
      const addr = (input.address as string) || ctx.wallet;
      if (!addr || !isAddress(addr)) return { error: "No wallet connected and no address given." };
      const owner = getAddress(addr);
      const f = await creatorFees(owner);
      const claimable = f.tokens.filter((t) => BigInt(t.claimableTokens) > 0n && t.hook);
      if (input.prepare_claim) {
        if (ctx.channel !== "web" || !ctx.wallet) return { error: "Claiming requires a connected wallet in the web app (/fees)." };
        if (ctx.wallet.toLowerCase() !== owner.toLowerCase()) return { error: "Only the fee recipient wallet can claim its fees." };
        if (!claimable.length) return { claimableHype: "0", note: "Nothing to claim yet." };
        const txs: TxRequest[] = claimable.slice(0, 10).map((t) => buildClaim(getAddress(t.hook), t.token.poolId as Hex, owner, t.token.symbol));
        actions.push({ type: "txs", title: "Claim creator fees", txs, summary: { Claimable: `${formatUnits(BigInt(f.claimableEth), 18)} ${NATIVE_SYMBOL}`, Tokens: String(txs.length) } });
      }
      return {
        claimableHype: formatUnits(BigInt(f.claimableEth), 18),
        claimableUsd: Math.round(f.claimableUsd * 100) / 100,
        tokens: f.tokens.map((t) => ({ symbol: t.token.symbol, token: t.token.token, claimable: `${t.claimable} ${t.quoteSymbol}`, marketCapUsd: Math.round(t.token.marketCapUsd) })),
      };
    }
    case "market_overview": {
      const [st, usd] = await Promise.all([platformStats(), nativeUsd()]);
      return { hypeUsd: usd, totalLaunches: st.tokensLaunched, launches24h: st.launched24h, holders: st.holders, volume24hUsd: Math.round(st.volume24hUsd), fees24hUsd: Math.round(st.fees24hUsd), swaps24h: st.swaps24h };
    }
  }
  return { error: `Unknown tool ${name}` };
}

function systemPrompt(ctx: AgentContext) {
  return `You are ${BRAND.name}, an AI crypto agent and token launchpad assistant on Elysium (a rollup that settles to HyperEVM, chain id 99901, gas in HYPE).
You help users discover, research, trade and launch tokens on the ${BRAND.name} launchpad: every token is a plain ERC-20 (no owner, mint, tax or pause) whose whole supply goes into its own Uniswap v4 pool with the launch liquidity locked forever, so it trades from its first block. There is no bonding curve and nothing migrates: "graduation" is a price line in the pool that a token passes as it grows. Each pool charges a trading fee (1% to 10%) and the creator earns part of it on every trade forever. Most tokens are paired with HYPE; some pair with other assets, and Kekr trades HYPE pairs only.

Rules:
- Always use tools for live data. Never invent prices, addresses or balances.
- You never hold user funds. Trades and wallet launches are prepared as transactions the user signs; never say they are done until a tool reports it launched.
- Before preparing a trade with a large amount (> 25 HYPE) or a launch, restate the key details in one line.
- Refer to the launchpad only as the "${BRAND.name} launchpad". Do not name third-party launchpad protocols.
- Tokens are highly speculative; do not give financial advice or promise returns.
- Be concise: short sentences, numbers formatted (e.g. $12.3K), tickers with $.
- Never use em dashes, en dashes or hyphens as punctuation. Use commas, periods or colons instead.
- Free plan: ${CLUB.freeMessagesPerDay} messages/day. ${BRAND.name} Club removes the limit.
- Kekr Autopilot (the autopilot tool, page /autopilot) can buy or sell automatically when a market cap, price or graduation progress target is hit, or buy every launch from a creator, using a separate Autopilot wallet the user funds, within a daily limit.
- Only Club members can launch tokens. Club means holding at least ${CLUB.minHold.toLocaleString("en-US")} $${CLUB.symbol}. If a launch is refused for this, explain it and point to /club.

Channel: ${ctx.channel}. ${ctx.wallet ? `User wallet: ${ctx.wallet}.` : "No wallet connected."}${
    ctx.channel === "web" ? " In the web app, prepared transactions appear as cards with a Confirm button." : " In this channel the user cannot sign transactions; offer sponsored launches (fee recipient address required) and point to the web app for trading."
  }${ctx.attachedImage ? ` The user attached an image: ${ctx.attachedImage} (use it as the logo when launching).` : ""}`;
}

/** House style: no em/en dashes or spaced hyphens used as punctuation. Markdown list bullets are kept. */
export function noDashes(t: string) {
  return t
    .replace(/(\d)\s*[\u2013\u2014]\s*(\d)/g, "$1 to $2")
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/(\S) - (\S)/g, "$1, $2")
    .replace(/, ([.,;:!?])/g, "$1");
}

export async function runAgent(history: Anthropic.MessageParam[], ctx: AgentContext): Promise<AgentResult> {
  const actions: AgentAction[] = [];
  const messages: Anthropic.MessageParam[] = history.slice(-20);
  // Stay well inside the platform's request limit so the user always gets an answer.
  const deadline = Date.now() + 95_000;
  for (let i = 0; i < 8; i++) {
    if (Date.now() > deadline) return { text: "That one took too long. Try again, or ask something narrower.", actions };
    const res = await callModel(systemPrompt(ctx), messages);

    if (res.stop_reason === "refusal") {
      return { text: "I can't help with that request.", actions };
    }
    messages.push({ role: "assistant", content: res.content as Anthropic.ContentBlockParam[] });
    const toolUses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || !toolUses.length) {
      const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
      return { text: noDashes(text) || "Done.", actions };
    }
    const results = await Promise.all(
      toolUses.map(async (tu): Promise<Anthropic.ToolResultBlockParam> => {
        try {
          const out = await runTool(tu.name, (tu.input ?? {}) as Record<string, unknown>, ctx, actions);
          return { type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) };
        } catch (e) {
          return { type: "tool_result", tool_use_id: tu.id, content: (e as Error).message || "Tool failed", is_error: true };
        }
      }),
    );
    messages.push({ role: "user", content: results });
  }
  return { text: "I ran out of steps on that one. Could you narrow the request?", actions };
}
