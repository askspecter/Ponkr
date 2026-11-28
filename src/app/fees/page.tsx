"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { formatUnits } from "viem";
import { ExplorerLink } from "@/components/ExplorerLink";
import { EmptyState, PageHeader, PageShell } from "@/components/Page";
import { SignInButton } from "@/components/Providers";
import { TokenAvatar } from "@/components/TokenBits";
import { useAuth } from "@/hooks/useAuth";
import { useTxRunner, type TxReq } from "@/hooks/useTxRunner";
import { NATIVE_SYMBOL } from "@/lib/config";
import { fmtNum, fmtUsd } from "@/lib/format";
import type { TokenView } from "@/lib/types";

interface F { claimableEth: string; claimableUsd: number; tokens: { token: TokenView; claimableTokens: string; claimable: number; quoteSymbol: string }[] }

export default function Fees() {
  const { address } = useAuth();
  const { run, status } = useTxRunner();
  const [err, setErr] = useState<string>();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["fees", address],
    enabled: !!address,
    queryFn: async () => {
      const r = await fetch(`/api/fees/${address}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      return j as F;
    },
    refetchInterval: 30_000,
  });

  async function claim(tokens: string[]) {
    setErr(undefined);
    try {
      const txs: TxReq[] = [];
      for (const token of tokens) {
        const r = await fetch("/api/tx/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, wallet: address }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        txs.push(...j.txs);
      }
      await run(txs);
    } catch (e) {
      setErr((e as { shortMessage?: string }).shortMessage || (e as Error).message);
    }
    void refetch();
  }

  if (!address) {
    return (
      <PageShell>
        <PageHeader eyebrow="Creator fees" title="Your earnings" description="Every trade on your tokens pays you. Track and claim it all here." />
        <EmptyState title="Sign in to see your fees" description="Use the wallet that receives creator fees for your tokens." action={<SignInButton />} />
      </PageShell>
    );
  }
  const busy = status.state === "signing" || status.state === "pending";
  const owed = (data?.tokens ?? []).filter((x) => BigInt(x.claimableTokens) > 0n);
  return (
    <PageShell>
      <PageHeader eyebrow="Creator fees" title="Your earnings" description="Every token you launched pays you a share of its trading fee on every trade. It builds up in the token's pool, and you can claim it at any time." />
      <div className="card-hard flex flex-wrap items-center justify-between gap-4 p-6">
        <div>
          <div className="label">Claimable now</div>
          <div className="display text-4xl font-bold">{data ? `${fmtNum(Number(formatUnits(BigInt(data.claimableEth), 18)), 6)} ${NATIVE_SYMBOL}` : "…"}</div>
          <div className="text-sm text-muted">{data && fmtUsd(data.claimableUsd)}</div>
        </div>
        <button className="btn btn-primary" disabled={busy || !owed.length} onClick={() => claim(owed.slice(0, 10).map((x) => x.token.token))}>
          {status.state === "signing" ? `Confirm in wallet (${status.step}/${status.total})` : status.state === "pending" ? "Claiming" : owed.length > 1 ? `Claim all (${Math.min(owed.length, 10)})` : "Claim"}
        </button>
      </div>
      {status.state === "done" && <ExplorerLink hash={status.hash} className="mt-2 block text-sm text-up underline" fallback="Claimed.">Claimed. View transaction</ExplorerLink>}
      {(err || status.state === "error") && <p className="mt-2 text-sm text-down">{err || status.error}</p>}
      <h2 className="mt-10 text-lg font-semibold">Tokens that pay you</h2>
      <div className="card mt-3 overflow-x-auto">
        {isLoading ? <div className="h-48 animate-pulse" /> : (
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-xs text-muted"><tr className="text-left"><th className="px-4 py-3">Token</th><th>Market cap</th><th>Trading fee</th><th>Claimable</th><th className="pr-4 text-right" /></tr></thead>
            <tbody>
              {data?.tokens.map((x) => (
                <tr key={x.token.token} className="border-t border-line/60">
                  <td className="px-4 py-3"><Link href={`/token/${x.token.token}`} className="flex items-center gap-2"><TokenAvatar t={x.token} size={28} /><span className="font-semibold">${x.token.symbol}</span></Link></td>
                  <td>{fmtUsd(x.token.marketCapUsd)}</td>
                  <td>{x.token.live.feePips / 10_000}%</td>
                  <td className="mono">{fmtNum(x.claimable, 6)} {x.quoteSymbol}</td>
                  <td className="pr-4 text-right">
                    {BigInt(x.claimableTokens) > 0n && <button disabled={busy} onClick={() => claim([x.token.token])} className="btn btn-ghost px-3 py-1 text-xs">Claim</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && !data.tokens.length && <p className="p-8 text-center text-sm text-muted">No tokens pay this wallet yet. <Link href="/launch" className="text-accent underline">Launch one</Link>.</p>}
      </div>
    </PageShell>
  );
}
