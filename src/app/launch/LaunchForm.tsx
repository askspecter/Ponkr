"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { useClub } from "@/hooks/useClub";
import { CLUB } from "@/lib/config";
import { fmtNum } from "@/lib/format";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { isAddress } from "viem";
import { useSignMessage } from "wagmi";
import { SignInButton } from "@/components/Providers";
import { useAuth } from "@/hooks/useAuth";
import { TokenAvatar, Progress } from "@/components/TokenBits";
import { useTxRunner } from "@/hooks/useTxRunner";
import { sponsoredLaunchMessage } from "@/lib/messages";
import { ipfsToHttp } from "@/lib/config";
import { ExplorerLink } from "@/components/ExplorerLink";

const FEES = [1, 2, 3, 5, 10] as const;
const SNIPE: [number, string][] = [[0, "Off"], [5, "5 seconds"], [10, "10 seconds"], [30, "30 seconds"], [60, "1 minute"], [300, "5 minutes"], [900, "15 minutes"], [1800, "30 minutes"]];

export function LaunchForm() {
  const { address, authHeaders } = useAuth();
  const router = useRouter();
  const { signMessageAsync } = useSignMessage();
  const { run, status } = useTxRunner();
  const { data: club } = useClub();
  const cfg = club;

  const [f, setF] = useState({ name: "", symbol: "", description: "", logo: "", twitter: "", telegram: "", website: "", discord: "", farcaster: "", feeRecipient: "", feePct: 1, antiSnipe: 0, initialBuy: "", mode: "wallet" as "wallet" | "sponsored" });
  const [preview, setPreview] = useState<string>();
  const [logoError, setLogoError] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ token?: string; tx?: string }>();

  useEffect(() => {
    if (address && !f.feeRecipient) setF((x) => ({ ...x, feeRecipient: address }));
  }, [address, f.feeRecipient]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function upload(file: File) {
    setPreview(undefined);
    setLogoError(undefined);
    setF((x) => ({ ...x, logo: "" }));
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) return setLogoError("Use a PNG, JPEG, GIF or WebP image.");
    if (file.size > 5 * 1024 * 1024) return setLogoError("The image is larger than 5 MB.");
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch("/api/upload", { method: "POST", body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.uri) throw new Error(j.error || "Upload failed. Please try again.");
      // Only show the logo once it is really stored.
      setPreview(URL.createObjectURL(file));
      setF((x) => ({ ...x, logo: j.uri }));
    } catch (e) {
      setLogoError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    if (!address) return setError("Connect your wallet first");
    if (!isAddress(f.feeRecipient)) return setError("Fee recipient must be a valid 0x address");
    const body = {
      name: f.name,
      symbol: f.symbol,
      logo: f.logo,
      description: f.description,
      socials: { twitter: f.twitter, telegram: f.telegram, website: f.website, discord: f.discord, farcaster: f.farcaster },
      feeRecipient: f.feeRecipient,
      feePct: f.feePct,
      antiSnipeSec: f.antiSnipe,
    };
    setBusy(true);
    try {
      if (f.mode === "sponsored") {
        const nonce = String(Date.now());
        const signature = await signMessageAsync({ message: sponsoredLaunchMessage(f.symbol, f.feeRecipient, nonce) });
        const r = await fetch("/api/launch/sponsored", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, owner: address, nonce, signature }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        setDone({ token: j.token, tx: j.txHash });
        if (j.token) router.push(`/token/${j.token}?new=1`);
      } else {
        const r = await fetch("/api/launch/prepare", { method: "POST", headers: { "content-type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ ...body, initialBuyEth: f.initialBuy || undefined, sender: address }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        const hash = await run([j.tx]);
        setDone({ token: j.predicted?.token, tx: hash });
        if (j.predicted?.token) setTimeout(() => router.push(`/token/${j.predicted.token}?new=1`), 1200);
      }
    } catch (e) {
      setError((e as { shortMessage?: string }).shortMessage || (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const img = preview || ipfsToHttp(f.logo);
  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="card space-y-5 p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label">Name</label><input className="input" required maxLength={32} value={f.name} onChange={set("name")} placeholder="Moon Cat" /></div>
          <div><label className="label">Ticker</label><input className="input uppercase" required maxLength={10} value={f.symbol} onChange={(e) => setF({ ...f, symbol: e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase() })} placeholder="MCAT" /></div>
        </div>
        <div>
          <label className="label">Logo</label>
          <div className="flex items-center gap-4">
            <label className="flex h-24 w-24 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-dashed border-line bg-panel-2 text-xs text-muted hover:border-accent">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {img ? <img src={img} alt="" className="h-full w-full object-cover" /> : uploading ? "Uploading…" : "Upload"}
              <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
            <div className="flex-1">
              <input className="input mono text-xs" value={f.logo} onChange={set("logo")} placeholder="Filled in automatically after upload" />
              {logoError ? (
                <p className="mt-1 text-xs text-down">{logoError}</p>
              ) : f.logo ? (
                <p className="mt-1 text-xs text-up">Logo uploaded.</p>
              ) : (
                <p className="mt-1 text-xs text-muted">PNG, JPEG, GIF or WebP up to 5 MB. Stored permanently.</p>
              )}
            </div>
          </div>
        </div>
        <div><label className="label">Description</label><textarea className="input" rows={3} maxLength={500} value={f.description} onChange={set("description")} placeholder="What's the story?" /></div>
        <details className="rounded-md border border-line p-4" open>
          <summary className="cursor-pointer text-sm font-semibold">Socials (optional)</summary>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <input className="input" value={f.twitter} onChange={set("twitter")} placeholder="X profile URL" />
            <input className="input" value={f.telegram} onChange={set("telegram")} placeholder="Telegram URL" />
            <input className="input" value={f.website} onChange={set("website")} placeholder="Website" />
            <input className="input" value={f.discord} onChange={set("discord")} placeholder="Discord" />
            <input className="input" value={f.farcaster} onChange={set("farcaster")} placeholder="Farcaster" />
          </div>
        </details>
        <details className="rounded-md border border-line p-4" open>
          <summary className="cursor-pointer text-sm font-semibold">Fees</summary>
          <div className="mt-4 space-y-4">
            <div>
              <label className="label">Fee recipient</label>
              <input className="input mono text-xs" value={f.feeRecipient} onChange={set("feeRecipient")} placeholder="0x…" />
              <p className="mt-1 text-xs text-muted">Receives the creator share of every trade. Use a teammate, treasury or splitter contract to redirect fees.</p>
            </div>
            <div>
              <label className="label">Trading fee</label>
              <div className="grid grid-cols-5 gap-1 rounded-md bg-panel-2 p-1">
                {FEES.map((v) => (
                  <button key={v} type="button" onClick={() => setF({ ...f, feePct: v })} className={`rounded py-1.5 text-sm font-semibold ${f.feePct === v ? "bg-panel text-fg" : "text-muted"}`}>{v}%</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">Charged on every trade. Part of it goes to the fee recipient for as long as the token trades. Fixed at launch, and it can only be lowered later.</p>
            </div>
            <div>
              <label className="label">Anti-snipe</label>
              <select className="input" value={f.antiSnipe} onChange={(e) => setF({ ...f, antiSnipe: Number(e.target.value) })}>
                {SNIPE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <p className="mt-1 text-xs text-muted">For the first moments after launch, buys pay up to 99%, falling to the trading fee. Sales and your own first buy never pay it.</p>
            </div>
          </div>
        </details>
      </div>

      <div className="space-y-4">
        <div className="card p-5">
          <div className="label">Preview</div>
          <div className="flex items-center gap-3">
            <TokenAvatar t={{ logo: f.logo, symbol: f.symbol || "?" }} src={preview} size={56} />
            <div><div className="font-semibold">{f.name || "Token name"}</div><div className="text-sm text-muted">${f.symbol || "TICKER"}</div></div>
          </div>
          <div className="mt-4"><Progress pct={0} /></div>
          <div className="mt-1 flex justify-between text-[11px] text-muted"><span>{f.feePct}% fee</span><span>0% to graduation</span></div>
        </div>
        <div className="card space-y-4 p-5">
          <div className="label">Launch mode</div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setF({ ...f, mode: "wallet" })} className={`rounded-md border p-3 text-left text-xs ${f.mode === "wallet" ? "border-accent" : "border-line"}`}>
              <div className="font-semibold text-sm">My wallet</div>Pay a little HYPE for gas. Optional first buy.
            </button>
            <button type="button" disabled={!cfg?.sponsoredLaunches} onClick={() => setF({ ...f, mode: "sponsored" })} className={`rounded-md border p-3 text-left text-xs disabled:opacity-40 ${f.mode === "sponsored" ? "border-accent" : "border-line"}`}>
              <div className="font-semibold text-sm">Gasless</div>{cfg?.sponsoredLaunches ? "We pay the launch. Sign a message." : "Unavailable"}
            </button>
          </div>
          {f.mode === "wallet" && (
            <div>
              <label className="label">First buy (HYPE, optional)</label>
              <input className="input" inputMode="decimal" value={f.initialBuy} onChange={set("initialBuy")} placeholder="1" />
              <p className="mt-1 text-xs text-muted">Bought in the launch transaction, before anyone else can trade.</p>
            </div>
          )}
          {!address ? (
            <SignInButton className="btn btn-primary w-full" />
          ) : club && !club.club ? (
            <div className="rounded-md border border-acid/40 bg-acid/5 p-4 text-sm">
              <div className="flex items-center gap-2 font-semibold text-acid"><Lock size={15} /> Club members only</div>
              <p className="mt-1 text-muted">
                {CLUB.token ? <>Hold {CLUB.minHold.toLocaleString("en-US")} ${CLUB.symbol} to launch. You hold {fmtNum(club.balance, 0)}.</> : <>Launching is open to Club members. Club membership opens with the official token, coming soon.</>}
              </p>
              <Link href="/club" className="btn btn-acid mt-3 w-full">Join Club</Link>
            </div>
          ) : (
            <button className="btn btn-primary w-full" disabled={busy || uploading || !f.logo}>
              {busy ? (status.state === "signing" ? "Confirm in wallet…" : status.state === "pending" ? "Launching…" : "Preparing…") : `Launch $${f.symbol || "TOKEN"}`}
            </button>
          )}
          {!f.logo && <p className="text-xs text-muted">Upload a logo to continue.</p>}
          {error && <p className="text-xs text-down">{error}</p>}
          {done?.tx && <ExplorerLink hash={done.tx} className="block text-xs text-up underline" fallback="Launched. Opening your token…">Launched. View transaction</ExplorerLink>}
        </div>
      </div>
    </form>
  );
}
