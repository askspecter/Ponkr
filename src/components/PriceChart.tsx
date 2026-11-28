"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { fmtPrice } from "@/lib/format";

const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
type Candle = { time: number; open: number; high: number; low: number; close: number };

/** Candles from the pool's own trades. Prices are in the quote asset, or in USD at `quoteUsd`. */
export function PriceChart({ token, quoteUsd, usd }: { token: string; quoteUsd: number; usd: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const [iv, setIv] = useState<(typeof INTERVALS)[number]>("5m");
  const q = useQuery({
    queryKey: ["candles", token, iv],
    queryFn: async () => ((await (await fetch(`/api/tokens/${token}/candles?interval=${iv}`)).json()) as { candles: Candle[] }).candles ?? [],
    refetchInterval: 15_000,
  });
  const data = q.data;

  useEffect(() => {
    if (!el.current || !data) return;
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const { createChart, ColorType } = await import("lightweight-charts");
      if (disposed || !el.current) return;
      const chart = createChart(el.current, {
        layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8f897c", fontFamily: "IBM Plex Mono, monospace", attributionLogo: false },
        grid: { vertLines: { color: "#1c1c21" }, horzLines: { color: "#1c1c21" } },
        rightPriceScale: { borderColor: "#29292f" },
        timeScale: { borderColor: "#29292f", timeVisible: true },
        height: 360,
        autoSize: true,
      });
      const series = chart.addCandlestickSeries({
        upColor: "#3ddc84", downColor: "#ff5c7a", wickUpColor: "#3ddc84", wickDownColor: "#ff5c7a", borderVisible: false,
        priceFormat: { type: "custom", minMove: 1e-14, formatter: (p: number) => fmtPrice(p, usd ? "$" : "") },
      });
      const k = usd ? quoteUsd : 1;
      series.setData(data.map((c) => ({ time: c.time as never, open: c.open * k, high: c.high * k, low: c.low * k, close: c.close * k })));
      chart.timeScale().fitContent();
      cleanup = () => chart.remove();
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [data, usd, quoteUsd]);

  return (
    <div>
      <div className="mb-2 flex gap-1">
        {INTERVALS.map((k) => (
          <button key={k} onClick={() => setIv(k)} className={`rounded px-2 py-0.5 text-xs ${iv === k ? "bg-panel-2 text-fg" : "text-muted"}`}>{k}</button>
        ))}
      </div>
      <div ref={el} className="h-[360px] w-full" />
      {data && data.length === 0 && <p className="-mt-48 text-center text-sm text-muted">No trades yet. Be the first.</p>}
    </div>
  );
}
