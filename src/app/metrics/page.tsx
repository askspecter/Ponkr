"use client";

import { PageHeader, PageShell } from "@/components/Page";

import { useQuery } from "@tanstack/react-query";
import { fmtUsd } from "@/lib/format";

interface M { nativeUsd: number; totalTokens: number; launches24h: number; holders: number; volumeUsd: number; volume24hUsd: number; feesUsd: number; swaps24h: number; appLaunches: number; days: { day: string; launches: number }[] }

export default function Metrics() {
  const { data } = useQuery({ queryKey: ["metrics"], queryFn: async () => (await (await fetch("/api/metrics")).json()) as M, refetchInterval: 60_000 });
  const max = Math.max(1, ...(data?.days.map((d) => d.launches) ?? [1]));
  const tiles = data
    ? [
        ["Tokens launched", data.totalTokens.toLocaleString("en-US")],
        ["Launched in 24h", data.launches24h.toLocaleString("en-US")],
        ["Volume 24h", fmtUsd(data.volume24hUsd)],
        ["Trades 24h", data.swaps24h.toLocaleString("en-US")],
        ["Total volume", fmtUsd(data.volumeUsd)],
        ["Fees paid", fmtUsd(data.feesUsd)],
        ["Holders", data.holders.toLocaleString("en-US")],
        ["HYPE price", fmtUsd(data.nativeUsd)],
      ]
    : [];
  return (
    <PageShell>
      <PageHeader eyebrow="Metrics" title="Launchpad activity" description="Launchpad wide numbers on Elysium, with launches per day for the last two weeks. Refreshed every minute." />
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line md:grid-cols-4">
        {(tiles.length ? tiles : Array.from({ length: 8 }).map(() => ["…", "…"])).map(([k, v], i) => (
          <div key={i} className="bg-panel p-5"><div className="label">{k}</div><div className="display text-2xl font-bold">{v}</div></div>
        ))}
      </div>
      <div className="card mt-6 p-5">
        <div className="label">Launches per day</div>
        <div className="mt-4 flex h-56 items-end gap-1 sm:gap-1.5">
          {data?.days.map((d) => (
            <div key={d.day} className="group flex min-w-0 flex-1 flex-col items-center gap-2">
              <div className="mono text-[10px] text-muted opacity-0 group-hover:opacity-100">{d.launches}</div>
              <div className="w-full rounded-t-[2px] bg-accent transition group-hover:bg-acid" style={{ height: `${(d.launches / max) * 170}px` }} />
              <div className="mono hidden text-[9px] text-muted sm:block">{d.day}</div>
            </div>
          ))}
        </div>
        {data && <div className="mono mt-2 flex justify-between text-[10px] text-muted sm:hidden"><span>{data.days[0]?.day}</span><span>Today</span></div>}
      </div>
    </PageShell>
  );
}
