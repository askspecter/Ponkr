"use client";

import { PageHeader, PageShell, Segmented } from "@/components/Page";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { TokenAvatar } from "@/components/TokenBits";
import { ExplorerLink } from "@/components/ExplorerLink";
import { fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import type { TokenView } from "@/lib/types";

interface LB { tokens: TokenView[]; creators: { creator: string; launches: number; marketCapUsd: number; volume24hUsd: number; best?: string }[] }

export default function Leaderboard() {
  const [tab, setTab] = useState<"tokens" | "creators">("tokens");
  const { data, isLoading } = useQuery({ queryKey: ["lb"], queryFn: async () => (await (await fetch("/api/leaderboard")).json()) as LB, refetchInterval: 60_000 });
  return (
    <PageShell>
      <PageHeader
        eyebrow="Leaderboard"
        title="The biggest names on the launchpad"
        description="Tokens ranked by market cap, and the creators behind the biggest tokens on the launchpad."
        actions={<Segmented value={tab} options={[["tokens", "Tokens"], ["creators", "Creators"]] as const} onChange={setTab} />}
      />
      <div className="card overflow-x-auto">
        {isLoading ? <div className="h-96 animate-pulse" /> : tab === "tokens" ? (
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-xs text-muted"><tr className="text-left"><th className="px-4 py-3">#</th><th>Token</th><th>Price</th><th>Market cap</th><th>Graduation</th><th className="pr-4">Creator</th></tr></thead>
            <tbody>
              {data?.tokens.map((t, i) => (
                <tr key={t.token} className="border-t border-line/60 hover:bg-panel-2">
                  <td className="px-4 py-3 text-muted">{i + 1}</td>
                  <td><Link href={`/token/${t.token}`} className="flex items-center gap-2"><TokenAvatar t={t} size={28} /><span className="font-semibold">${t.symbol}</span><span className="hidden text-muted sm:inline">{t.name}</span></Link></td>
                  <td className="mono">{fmtPrice(t.priceUsd)}</td>
                  <td className="font-semibold">{fmtUsd(t.marketCapUsd)}</td>
                  <td>{t.live.graduated ? <span className="text-up">Graduated</span> : `${t.progress.toFixed(0)}%`}</td>
                  <td className="mono pr-4 text-muted">{shortAddr(t.creator)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-xs text-muted"><tr className="text-left"><th className="px-4 py-3">#</th><th>Creator</th><th>Launches</th><th>Total market cap</th><th className="pr-4">Volume 24h</th></tr></thead>
            <tbody>
              {data?.creators.map((c, i) => (
                <tr key={c.creator} className="border-t border-line/60 hover:bg-panel-2">
                  <td className="px-4 py-3 text-muted">{i + 1}</td>
                  <td><ExplorerLink className="mono" address={c.creator} fallback={shortAddr(c.creator, 6)}>{shortAddr(c.creator, 6)}</ExplorerLink> {c.best && <span className="text-xs text-muted">· ${c.best}</span>}</td>
                  <td>{c.launches}</td>
                  <td className="font-semibold">{fmtUsd(c.marketCapUsd)}</td>
                  <td className="mono pr-4">{fmtUsd(c.volume24hUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </PageShell>
  );
}
