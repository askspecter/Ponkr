# Kekr : AI trading agent & token launchpad (Elysium)

Kekr adalah platform agen AI untuk **riset, trading, dan launch token** lewat chat, dibangun di atas
kontrak launchpad yang sudah live di **Elysium** (rollup yang settle ke HyperEVM, chain id `99901`, gas HYPE).
Setiap token punya pool Uniswap v4 sendiri sejak blok pertama, likuiditas launch dikunci permanen, tanpa bonding curve dan tanpa migrasi.

## Fitur

| Fitur | Lokasi |
|---|---|
| Agen AI via chat (Claude + tools on-chain): cari token, quote, buy/sell, launch, portfolio, klaim fee | `/chat`, `src/lib/server/agent.ts` |
| Launchpad: supply 1B, langsung di pool Uniswap v4 dengan likuiditas terkunci, fee trading 1/2/3/5/10%, anti-snipe opsional | `/launch` |
| Launch dari wallet sendiri (+ first buy di transaksi launch) **atau** gas-free (wallet platform yang kirim, fee creator 100% ke user) | `src/lib/server/tx.ts`, `deployer.ts` |
| Fee recipient bisa diarahkan ke alamat lain, pilihan fee trading dan jendela anti-snipe | form launch |
| Daftar token live (trending / new / top mcap / volume / mau graduate / graduated / launched via Kekr) + search | `/launches` |
| Halaman token: chart candlestick, histori trade, panel buy/sell dengan quote persis dari router, progress graduation, holder | `/token/[address]` |
| Leaderboard token & creator | `/leaderboard` |
| Portfolio wallet | `/portfolio` |
| Dashboard fee creator: klaim per token atau sekaligus | `/fees` |
| Club berbasis kepemilikan token: hold minimal 1M token resmi. Hanya member Club yang bisa launch (semua channel), plus unlimited chat dan limit API lebih tinggi | `/club`, `src/lib/server/accounts.ts` |
| API key (login tanda tangan wallet), Agent API (prompt → job → polling), Launch API, endpoint publik | `/api-keys`, `/docs` |
| Bot X (worker polling mention) | `scripts/x-bot.mjs` |
| CLI | `cli/kekr.mjs` |

## Menjalankan

```bash
cp .env.example .env.local   # isi LLM_API_KEY minimal
npm install
npm run dev                  # http://localhost:3000
```

Variabel penting (`.env.example`):

- `LLM_API_KEY` (+ `LLM_BASE_URL`, `AGENT_MODEL`) : key LLM gateway untuk agen. Key harus punya akses gateway
  dan saldo kredit. Alternatif: `ANTHROPIC_API_KEY` untuk memanggil Anthropic langsung.
- LLM Gateway untuk pengguna (`/llm`): marketplace model, endpoint kompatibel OpenAI & Anthropic di `/api/llm/v1`, dibayar dari kredit prabayar.
  Upstream: gateway utama (`LLM_API_KEY`) + marketplace OpenRouter (`OPENROUTER_API_KEY`, 300+ model). Model dirutekan otomatis.
  Atur `LLM_MARKUP` (margin di atas harga upstream) dan `NEXT_PUBLIC_TREASURY_ADDRESS` (penerima top up HYPE).
- `KV_REST_API_URL`, `KV_REST_API_TOKEN` : Redis (Upstash) untuk data permanen. Wajib di Vercel.
- `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_SECRET`: login Privy (email, SMS, X, Farcaster, Telegram) dengan embedded wallet.
  Di dashboard Privy aktifkan metode login tersebut dan tambahkan domain Anda. Tanpa app id, app memakai wallet browser (untuk dev lokal).
- `PINATA_JWT` : upload logo ke IPFS.
- `DEPLOYER_PRIVATE_KEY` : wallet platform untuk launch gas-free (isi sedikit HYPE di Elysium). Kosongkan untuk mematikan.
- `NEXT_PUBLIC_OFFICIAL_TOKEN_ADDRESS`, `NEXT_PUBLIC_OFFICIAL_TOKEN_SYMBOL`, `NEXT_PUBLIC_CLUB_MIN_HOLD` : token resmi dan syarat Club. Saat ini belum ada token resmi, jadi hanya wallet di `CLUB_ALLOWLIST` yang bisa launch. Isi alamat token baru di sini saat sudah live.
- `NEXT_PUBLIC_EXPLORER_URL` (opsional) : block explorer Elysium. Tanpa ini, link transaksi disembunyikan.
  Selama alamat token resmi belum diisi, hanya wallet di `CLUB_ALLOWLIST` yang dianggap Club, supaya tim bisa me-launch token resmi itu sendiri.
- Catatan: pembatasan ini berlaku di semua jalur Kekr (web, agen, API, X). Kontrak launchpad di chain sendiri tetap terbuka,
  jadi orang yang memanggil kontrak langsung tanpa Kekr tidak bisa dicegah, dan token itu tidak akan bertanda "Kekr".
- Bot X: isi kredensial `X_*` + `INTERNAL_SECRET`, jalankan `KEKR_HOST=https://<host> node scripts/x-bot.mjs`.

### Produksi di Vercel

1. Import repo di Vercel. Set **Production Branch** ke branch yang berisi kode ini.
2. Storage: tambahkan **Upstash for Redis** dari Vercel Marketplace dan hubungkan ke project
   (otomatis mengisi `KV_REST_API_URL` dan `KV_REST_API_TOKEN`).
3. Isi environment variables lain dari `.env.example`, lalu Redeploy (variabel `NEXT_PUBLIC_*` dibaca saat build).

Data permanen (API key, job & thread agen, batas harian, kuota launch, penanda token via Kekr) disimpan di Redis.
Index token adalah cache dari chain: disimpan di memori/`/tmp` dan dibangun ulang otomatis saat server baru menyala.

### Produksi di VPS / Docker

```bash
docker build -t kekr . && docker run -p 3000:3000 -v kekr-data:/data --env-file .env.local kekr
```

Tanpa Redis, semua data disimpan sebagai file JSON di `DATA_DIR` (cocok untuk satu server).

## Sumber data

- Data token (daftar, harga, market cap, trade, candle, holder, wallet, fee creator, statistik) dibaca dari API publik
  launchpad (read only, tanpa key), dengan cache singkat di server. Kekr sendiri hanya menyimpan token mana yang di-launch lewat Kekr.
- Quote dan transaksi dibuat langsung ke kontrak: `LaunchLens.tokenView`, `LaunchRouter.quoteExactIn` / `swapExactIn`,
  `LaunchFactory.launch`, dan `claim` di hook. Alamat ada di `src/lib/config.ts`, ABI di `src/lib/launchpadAbis.ts`.
- RPC default `https://rpc.montramarkets.xyz` hanya meneruskan transaksi launchpad, transfer HYPE biasa, approval, dan klaim.
  Transaksi masuk lewat inbox di HyperEVM dan biasanya mendarat dalam 30 detik, satu per wallet.

## Catatan

- Trading di app untuk token yang dipasangkan dengan HYPE. Token dengan pair lain tetap tampil, tapi belum bisa ditrade dari Kekr.
- Kontrak launchpad belum selesai diaudit menurut dokumentasi resminya. Gunakan dengan risiko sendiri.
