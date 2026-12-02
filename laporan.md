# LAPORAN AUDIT KODE & DEEP RESEARCH — Sofia Market / Meme Bot (Solana)

**Kepada:** Tuan Deni  **Dari:** Sofia, CIO DSLN Capital  **Tanggal:** 2 Desember 2026 (WIB)
**Objek:** arsip source `sofia_src_audit.tgz` (tanpa .env/db/secret) dari `next-gen-sofia-meme-bot-v1-main` — kode self-label "Sofia Market 3.9/4.1.3", 207 file, ±75.800 baris.
**Metode:** baca statis saja (grep + baca kode). **Tidak ada** skrip/bot/server/test dari repo yang dijalankan, tidak ada kunci/wallet disentuh, tidak ada login nextsofia, folder asli di laptop tidak diakses, `.env.local` tidak dibaca.
**Legenda label:** **[FAKTA-KODE]** terverifikasi dari baris kode · **[FAKTA-SUMBER]** dari sumber eksternal (tingkat keandalan disebut) · **[ESTIMASI]** hitungan saya · **[ASUMSI]** belum terverifikasi.

---

## 1. EXECUTIVE SUMMARY

1. **Pemisahan paper vs live TIDAK dijaga oleh guard eksplisit.** Satu-satunya yang mencegah transaksi on-chain nyata adalah **ada/tidaknya private key di environment** (`SOFIA_SOLANA_TRADING_PRIVATE_KEY`, alias `SOFIA_SOLANA_PRIVATE_KEY`, `SOLANA_PRIVATE_KEY`). Flag `live_trading_enabled` (config.py:53) **tidak pernah dibaca**. Begitu key ada, satu `POST /api/v1/bot/start {"mode":"LIVE"}` (hanya butuh JWT) langsung mengeksekusi tick pertama (bot.py:651). Test suite bahkan *menegaskan* ini (test_api.py:131). [FAKTA-KODE]
2. **Guard live yang "bagus" (V2 `live_executor.py`: authorization lock, cap 0.05 SOL, reserve gas, slippage 3,5%) tidak terhubung ke jalur trading mana pun** — tidak ada pemanggil `execute_live_entry`. Dan otorisasinya sendiri bisa dibuka lewat endpoint **tanpa autentikasi** dengan kode konfirmasi yang tertulis di source (supervisor.py:214-216, 262; live_executor.py:58-62). [FAKTA-KODE]
3. **Kill switch darurat rusak:** `POST /api/v1/bot/emergency-kill` meng-import `live_supervisor` yang tidak ada di mana pun (bot.py router:162) → setelah bot dihentikan (baris 166) endpoint melempar ImportError; izin live tidak dicabut, `liquidate_all` tidak jalan. [FAKTA-KODE]
4. **Daily-loss cap, max drawdown, max position size ada di DB/UI tetapi tidak pernah dibaca oleh bot** (`get_risk_config` tidak punya pemanggil selain router). Risk engine V2 (quality gate, supervisor) juga tidak dipanggil loop bot v1. Aturan AGENTS.md #2 ("satu-satunya penghenti = tombol manual") memang menghapus auto-halt. [FAKTA-KODE]
5. **Banyak endpoint berisiko tanpa auth:** seluruh `/api/v2/supervisor/*` (termasuk `/tick` mode LIVE → jual on-chain, `/kill-switch`, `/live/authorize`), `/api/v2/ai/exit/execute-partial` (opsional-auth, `mode=LIVE` → `sell_holding` on-chain), `/api/v2/experiment|feedback`, `/api/v1/mcp/*`, mount `/mcp` (SSE), dan di trading-operations-core `/execute/*`, `/watchdog/knobs|reset`. Docker memetakan `0.0.0.0:8000`. [FAKTA-KODE]
6. **Filter keamanan token banyak yang kosmetik/fail-open:** skor kandidat bot dihitung dari telemetri DexScreener saja, dan field `top10_pct`, `holders`, `dev_holding_pct`, `bundle_pct`, `lp_burned`, `mint_revoked`, `freeze_revoked` di feed adalah **rumus/konstanta, bukan data on-chain** (market.py:1039-1045). `live_rug_audit` memulai dengan `mint_revoked=True, freeze_revoked=True` (market.py:2046-2047) → kalau RugCheck/RPC gagal, token dianggap "bersih". Mode AGGRESSIVE memakai `force_unsafe=True` (bot.py:1317) yang mem-bypass blok RugShield. Bot juga **diam-diam melonggarkan filter** lewat fallback pool (bot.py:881-890, 922-938). [FAKTA-KODE]
7. **Model biaya paper terlalu optimistis:** gas = `priority_fee_sol × 2.5` (mengalikan SOL dengan 2,5, bukan harga SOL) lalu dikecilkan ke 0,3% notional (treasury.py:130-132); fee DEX flat 0,25% padahal bonding curve Pump.fun 1,25% per sisi; slippage di-cap ke toleransi user. Dengan TP 8%/SL 5,5% (preset AGGRESSIVE), friksi nyata ≈ **3–6,5% round-trip** [ESTIMASI] memakan ±40–80% dari edge kotor. Hasil paper kemungkinan **menggelembungkan** performa nyata.
8. **Bug nyata berbahaya di jalur live:** (a) mode LIVE meng-import SEMUA token SPL di wallet (liq ≥ $50) ke portofolio lalu "legacy cleanup" (bot.py:1072-1105) dan "slot limit guard" (1111-1121) **menjual on-chain** JUP/PYTH/FARTCOIN/TRUMP dst. milik wallet; (b) `NameError target_token_mint` setelah swap terkonfirmasi (live_executor.py:243); (c) `/1e6` hard-coded (memecoins.py:674).
9. **Dari riset (2025–2026):** ~98,6–98,7% token Pump.fun berakhir pump-and-dump/rug (Solidus Labs, laporan vendor, Mei 2025); hanya ~0,8–0,9% lulus graduasi di 2025 (pumpdata.fun, hitungan on-chain pihak ketiga). Studi Bitquery (vendor data, Nov 2025–Agu 2026): **74% pembeli koin baru rugi** dalam 2 minggu; 1% teratas mengambil 56% total kemenangan. Studi CoinGecko (realized-only, tidak filter bot) menunjukkan angka lebih ramah (73% profit Apr 2026) — metodologinya bias ke penjual; Bitquery tidak bisa mereproduksinya (27%).
10. **Copy-trading/sniping bukan keunggulan yang bisa diambil bot Anda:** replay 6,9 juta posisi (Buildrr, vendor — self-reported) → wallet −1,2%, salinan cepat −11,9%. Pine Analytics: deployer mendanai sniper block-0 (87% profit pada 15.000+ peluncuran) — ritel adalah exit liquidity.
11. **Infrastruktur berubah:** `lite-api.jup.ag` **dimatikan 30 Okt 2026** (pengumuman Jupiter Dev), `/swap/v1/*` berstatus deprecated; keyless hanya 0,5 req/s. Bot masih memanggil lite-api lebih dulu (solana_trader.py:27-35) → jalur quote/swap bergantung pada fallback `api.jup.ag/swap/v1` (deprecated, tanpa tanggal sunset) dan kemungkinan terkena batas keyless 0,5 req/s → rawan 429 [ASUMSI untuk perilaku runtime; tidak diuji].
12. **Rekomendasi inti (semua paper-only, $0):** (P0) gate live fail-closed + auth semua router + perbaiki kill switch; (P1) fail-closed rug audit & hapus data sintetis; (P2) model biaya/latensi realistis + shadow-quote Jupiter v2 + log kontrafaktual; (P3) metrik jujur (profit factor, expectancy, drawdown, CI bootstrap, n≥~200 trade). **Jangan** adopsi: eksekusi live, copy-trading/sniper sebagai sumber profit, DexScreener Boost sebagai sinyal masuk, melonggarkan filter.

**Verdict CIO:** untuk paper trading riset, aplikasi ini berguna sebagai *pengumpul data*. Untuk dana nyata: **TIDAK LAYAK** dalam kondisi sekarang — guard live tidak efektif, kill switch rusak, endpoint terbuka, filter rug fail-open.

---

## 2. CURRENT SITUATION

### 2.1 Arsitektur (hasil baca)
| Lapisan | Isi | Catatan |
|---|---|---|
| Frontend | Next.js 14 (`apps/web`), 23 halaman; JWT di `localStorage` (`sofia_token`, lib/api.ts:6-17); API key OpenRouter/Gemini/Telegram token juga di localStorage (settings.tsx:59-72) | Rewrites `/api` → `localhost:8000` (next.config.js) |
| Backend v1 | FastAPI (`services/api/app`): `services/bot.py` (sniper loop), `memecoins.py` (execute_snipe), `portfolio.py` (sell/sync), `treasury.py` (biaya & "settlement"), `solana_trader.py` (Jupiter+Jito+RPC), `auto_entry.py`, `market.py` (2.609 baris; DexScreener/GMGN/RugCheck), `token_verifier.py` | Satu-satunya jalur yang benar-benar bisa transaksi on-chain |
| Backend v2 | `app/v2/*`: agents (entry/exit/supervisor), `core/quality_gate.py`, `exit_policy`, `position_state_machine`, `feedback/paired_bootstrap`, `ablation_engine`, `canary_paper`, `live_executor.py` | Desain risiko bagus, **terputus** dari loop v1 (hanya diakses via router v2) |
| Daemon | `main.py:35-60` worker asyncio + thread daemon `bot.py:488` (dua loop untuk hal yang sama) + worker auto-entry + worker "settlement 05:00 WIB" | Tick 1,2–4 s |
| trading-operations-core | FastAPI terpisah: executor Jupiter/Orca/Bybit, paper engine, watchdog, webhook | `mode` datang dari body request |
| MCP | `mcp_server.py` (14 tool read-only, tanpa tool trade), stdio + SSE di `/mcp`, REST `/api/v1/mcp/*` | Tanpa auth (lihat F-05) |
| Data eksternal | DexScreener (profiles, boosts, search), GMGN (Trench), RugCheck, Jupiter, RPC publik/Helius/FluxRPC, open.er-api (FX), Neon Postgres | RPC default `api.mainnet-beta.solana.com` |
| Test | 167 fungsi test di 19 file; test API memakai DB sesungguhnya (SessionLocal) | Tidak dijalankan dalam audit ini |

### 2.2 Alur sinyal → entry → exit (bot v1, `bot.py:741-1440`)
1. **Discovery**: `market.get_live_pulse_feed()` — basis pool di-refresh tiap **15 detik** dengan `search` DexScreener ("pumpfun","meme","ai","cat","dog"...) + profiles/boosts; cache 1 detik (market.py:1613, 1621-1650). Ini polling REST, **bukan** event-driven.
2. **Kandidat** disaring: bukan "legacy token", mcap/umur sesuai preset, `safety_score ≥ min−5` (AGGRESSIVE `min−15`), likuiditas.
3. **Pemilihan**: orderflow bullish (buys/sells ≥ 1,1, tidak turun) + `_alpha_score`, lalu **`random.choice` dari top-2** (bot.py:943).
4. **Gate sebelum beli**: mint/freeze authority dari RPC (bot.py:1286-1295; dilewati bila RPC gagal), lalu `execute_snipe` → `analyze_rug_check` (memblok bila skor < 50, kecuali `force_unsafe`) (memecoins.py:422-424).
5. **Eksekusi**: PAPER = pembukuan di DB; LIVE = Jupiter quote → sign → broadcast RPC (Jito opsional) → tunggu konfirmasi (solana_trader.py).
6. **Exit** per tick: TP, trailing-profit, SL (grace 8 dtk → SL×1,5), time-stop (bot.py:1154-1262). Jual LIVE memakai slippage adaptif 3,5% → 8% (solana_trader.py:402).
7. **Risk**: `max_open_positions`, nominal per trade, cooldown SL, cek gas. Tidak ada daily-loss cap / drawdown halt / kill switch yang berfungsi untuk v1.

### 2.3 Preset aktif (`sniper_config.json`, nilai non-rahasia)
`strategy_mode=DEFAULT`, TP 40% / SL 12% / trailing 6% / time-stop 30 menit, buy $1 (Rp 18.087), max 5 posisi, `require_mint/freeze/lp = True`, `max_dev 4%`, `max_top10 35%`, `relay_mode=JITO_0SLOT`. Catatan: `max_dev`, `max_top10`, `require_lp_burned`, `min_bonding_curve`, `min_5m_buys` **tidak pernah dipakai** di logika (grep) — hanya `require_mint/freeze_revoked` yang dibaca (bot.py:1290-1293).

---

## 3. KEY FINDINGS

### 3.A Jawaban inti: guard live-trading
| # | Temuan | Bukti (file:baris) | Verdict |
|---|---|---|---|
| G1 | `live_trading_enabled=False` tidak dibaca di mana pun | config.py:53 (satu-satunya kemunculan) | **Tidak ada guard** |
| G2 | `start_bot("LIVE")` hanya normalisasi string; tidak ada cek flag/konfirmasi/limit; langsung `run_bot_scan_tick(auto_trade=True)` | bot.py:572-575, 616-651; routers/bot.py:103-128 | **Tidak ada guard** |
| G3 | Gate LIVE di `execute_snipe` = key terload + alamat wallet = pubkey key | memecoins.py:525-550 | Proteksi *implisit* (key) |
| G4 | Fungsi swap on-chain hanya cek keypair | solana_trader.py:297-299, 346-348, 397-399 | Proteksi implisit |
| G5 | Test mengharapkan `/bot/start` LIVE sukses | tests/test_api.py:131-135 | Perilaku disengaja |
| G6 | V2 live executor punya lock (default LOCKED), cap 0,05 SOL/$12, reserve 0,05 SOL, slippage 3,5% — **tak dipanggil siapa pun** | live_executor.py:39-48, 166-182; grep `execute_live_entry` hanya di test | Guard mati |
| G7 | Otorisasi V2 dibuka via `POST /api/v2/supervisor/live/authorize`, **tanpa auth**, kode default ada di model request & di source; plus env `SOFIA_PHASE7_LIVE_AUTHORIZED` | supervisor.py:214-216, 262-273; live_executor.py:54, 58-62 | Guard lemah (bukan secret) |
| G8 | Auto-entry: `mode` bisa diubah ke LIVE; `try/except: pass` di sekitar audit rug → fail-open | auto_entry.py:22, 116-118, 335-345 | Tanpa guard |
| G9 | trading-ops-core: `mode` dari body; gate = key env; circuit breaker hanya untuk LIVE & bisa dimatikan lewat `/watchdog/knobs`; `leverage` Bybit tanpa batas (aturan Tuan: 1x) | webhook_receiver.py:64-76, 182-193; executor.py:1045, 1108 | Tanpa guard |
| G10 | `emergency-kill` rusak (ImportError `live_supervisor`) | routers/bot.py:162-170 | Kill switch tidak berfungsi |
| G11 | DB `BotState` menyimpan `running/LIVE`; setelah restart server worker melanjutkan trading LIVE otomatis | main.py:24-32; bot.py:488-509 | Risiko persisten |

**Kesimpulan G:** *paper-only saat ini hanya bukti-absensi-key*. Saya **tidak dapat memverifikasi** apakah `.env.local` di laptop berisi key (sengaja tidak dibaca). Aturan operasional Tuan menyebut `SOLANA_BOT_PRIVATE_KEY`; **nama variabel di kode ini berbeda** (`SOFIA_SOLANA_TRADING_PRIVATE_KEY` dst.), jadi pengecekan berbasis nama lama tidak menjamin apa pun. Tuan sendiri sebaiknya memeriksa (tanpa menampilkan nilainya) bahwa ketiga nama itu kosong/tidak ada.

### 3.B Temuan keamanan (nilai secret TIDAK ditampilkan)
| ID | Severity | Temuan | Lokasi |
|---|---|---|---|
| S-01 | **Tidak ditemukan** private key/token/password nyata hardcoded di source. Hanya placeholder (`sk-or-v1-xxxx…`, `AIzaSyxxxx…`, `"wrong-password"` di test). `.gitignore` mengecualikan `.env*`, `*.key`, `*.db`. | settings.tsx:412,492; SettingsDrawer.tsx:396,476; test_api.py:73 | Info |
| S-02 | Low | String sentinel `"sk-or-v1-free-tier-proxy"` dipakai sebagai "bukan key" (bukan secret) | ai_chat.py:1278 |
| S-03 | Low | Identifier infrastruktur Neon (org/project/branch/role/host pooler) ter-commit | `neon.ts:3-14` |
| S-04 | Low | Alamat wallet publik hardcoded sebagai pembanding migrasi; file ledger wallet nyata (`verified_wallet_8muJ3h_ledger.json`) ikut repo | db/session.py:219; app/data/ |
| S-05 | **Kritis** | Router tanpa auth: v2 supervisor (tick/kill-switch/live-authorize/revoke/recover), v2 experiment (termasuk `canary/run`, `run-ablation`), v2 feedback (`optimize`, `batch-evaluate`), v1 `mcp` (`/call`, `/jsonrpc`, `/data-snapshot`), `macro` (`POST /backtest` = CPU), `signals` (`POST` buat sinyal), mount `/mcp` SSE (portofolio, wallet & treasury, jurnal, log bot) | main.py:116-126; v2/routers/supervisor.py:23; experiment.py:21; feedback.py:19; routers/mcp.py:22 |
| S-06 | **Kritis** | `/api/v2/ai/exit/execute-partial` dan `/exit/analyze` memakai `get_current_user_optional` → `mode:"LIVE"` bisa jual on-chain tanpa token; `/api/v2/supervisor/tick` juga | v2/routers/ai.py:327-343; supervisor.py:147-163; partial_exit_manager.py:84 |
| S-07 | Tinggi | Dockerfile & compose: `--host 0.0.0.0`, port 8000 dipublikasikan; container jalan sebagai root | Dockerfile:10-12; docker-compose.yml:4-7 |
| S-08 | Tinggi | trading-ops-core: HMAC webhook opsional (`if not secret: return True`), bypass `passphrase == secret` (perbandingan non-constant-time, secret di body), `/execute/*` tanpa auth | webhook_receiver.py:87-113, 117-156 |
| S-09 | Sedang | Login: password dibanding dengan `==` (bukan constant-time), tanpa rate-limit/lockout, satu role admin; JWT buatan sendiri (HS256), secret acak per start bila env kosong (token mati tiap restart) | routers/auth.py:29-38; core/config.py:81 |
| S-10 | Sedang | JWT & API key (OpenRouter, Gemini, Telegram) di `localStorage` → rentan XSS; key AI dikirim dari browser ke backend | lib/api.ts:6-17; settings.tsx:59-72 |
| S-11 | Sedang | CORS terbatas ke localhost (baik) tapi `allow_credentials=True`, `allow_methods/headers=*`; tanpa security header | main.py:90-96 |
| S-12 | Sedang | Tes menjalankan `init_db()` dan memutasi DB yang dipakai env (Neon bila `DATABASE_URL` ada) termasuk `reset-paper`, `bot/start LIVE`; `BotState id=2` dibagi dengan server produksi | tests/test_api.py:17-34, 131; db/session.py |
| S-13 | Sedang | Fallback senyap ke SQLite lokal bila Neon gagal → state ledger terpecah | db/session.py:112-121 |
| S-14 | Info | SQL injection: tidak ditemukan (satu-satunya f-string SQL berisi konstanta internal) | db/session.py:80-82 |
| S-15 | Info | MCP: semua tool read-only (tidak ada tool trade) — baik; tetapi data sensitif terekspos tanpa auth; `--port` di `run_mcp.py --sse` diabaikan (`mcp.run(transport="sse")`) | mcp_server.py:323-427, 585-596 |
| S-16 | Info | Config menampung `solana_main_private_key`, `solana_reserve_seed` (tidak dipakai kode); `.env.example` direferensikan compose tetapi tidak ada di arsip | config.py:46-49; docker-compose.yml:8-9 |

### 3.C Bug nyata & logika berisiko (file:baris)
| ID | Sev | Bug | Lokasi |
|---|---|---|---|
| B-01 | Kritis | `live_supervisor` tidak ada → emergency-kill ImportError setelah bot dihentikan | routers/bot.py:162-170 |
| B-02 | Kritis (bersyarat: hanya jika bot dijalankan LIVE dan wallet memegang token tsb.) | LIVE: sync memasukkan semua SPL token wallet (liq ≥ $50) → "legacy cleanup" & "slot limit guard" menjual on-chain (`LEGACY_ESTABLISHED_TOKENS` mencakup JUP, PYTH, RAY, TRUMP, FARTCOIN, BONK, WIF, …) | portfolio.py:159-200; bot.py:1072-1105, 1111-1121; market.py:280-288 |
| B-03 | Tinggi | `target_token_mint` tidak terdefinisi → NameError **setelah** swap terkonfirmasi (posisi on-chain tak tercatat) | v2/services/live_executor.py:243 |
| B-04 | Tinggi | `live_rug_audit` default `mint_revoked=True`, `freeze_revoked=True`; semua kegagalan jaringan ditelan `except: pass` → fail-open | market.py:2046-2047, 2251-2252, 2282-2283 |
| B-05 | Tinggi | `fetch_rugcheck_report_live` gagal → `rugged=False, top10_pct=0.0`, di-cache 60 dtk | token_verifier.py:198-236 |
| B-06 | Tinggi | Gate mint/freeze di bot dilewati bila `is_valid` False (RPC gagal) | bot.py:1286-1295 |
| B-07 | Tinggi | `force_unsafe=True` untuk AGGRESSIVE mem-bypass blok skor <50 | bot.py:1317; memecoins.py:423 |
| B-08 | Tinggi | Fallback pool melonggarkan filter secara diam-diam (skor −5/−15, likuiditas ×0,5–0,6, akhirnya "kandidat apa pun yang belum dipegang") | bot.py:881-890, 899-914, 922-938 |
| B-09 | Tinggi | Field "on-chain" di feed adalah rumus: `holders=mcap/280`, `top10_pct=26−liq/50000`, `dev_holding=2.4`, `lp_burned=liq≥1800`, `mint_revoked = skor≥60` — melanggar Aturan 1 repo sendiri; log menampilkan "Kontrak Bersih… Top10 Non-AMM X%" dari angka ini | market.py:1039-1045; bot.py:994-1002 |
| B-10 | Sedang | `safety_score` kandidat = heuristik telemetri DexScreener (basis 66 + bonus likuiditas/orderflow/sosial), bukan audit kontrak | market.py:936-957 |
| B-11 | Sedang | `analyze_rug_check` mengembalikan **fixture palsu** bila query mengandung "RUG"/"SCAM"/"HONEY" (token sah "HONEY" salah-blok) + CA/pair fiktif; juga untuk "charity" | memecoins.py:221-376 |
| B-12 | Sedang | `lp_locked_pct` diasumsikan 100% untuk launchpad "pump", 95% bila liq ≥ $10k | market.py:2045 |
| B-13 | Sedang | Parameter dead-config: `max_dev_holding_pct`, `max_top10_holding_pct`, `require_lp_burned`, `min_bonding_curve_pct`, `min_5m_buys`, `jito_bribe_sol`, `relay_mode`; `RiskConfig.*` | bot.py (grep); risk.py |
| B-14 | Sedang | Jito: `JITO_TIP_ACCOUNTS` tak dipakai → tidak ada tip; tanpa marker `jitodontfront`; hanya beli (anti_mev) yang lewat Jito, jual tidak | solana_trader.py:148-183, 319, 420 |
| B-15 | Sedang | Timeout konfirmasi mengembalikan `pending`, bukan error pasti → beli bisa mendarat setelah dianggap gagal (bag tak tercatat); jual retry membuat quote baru tanpa cek status tx pertama | solana_trader.py:233-284, 405-442 |
| B-16 | Sedang | PnL LIVE dihitung dari estimasi harga, `out_amount_sol` hasil swap diabaikan | portfolio.py:817-833 |
| B-17 | Sedang | Pencocokan token jual via simbol/ticker (rawan collision) | portfolio.py:781-787 |
| B-18 | Sedang | `qty = out_raw / 1e6` hard-coded padahal `token_dec` sudah dihitung | memecoins.py:674 vs 615-619 |
| B-19 | Sedang | Harga SOL fallback 145,0 hard-coded saat sizing | memecoins.py:555 |
| B-20 | Sedang | `GET /bot/activity?tick=true&force_trade=true` = GET dengan efek samping trading; `force_trade` melewati cek orderflow & throttle | routers/bot.py:94-100; bot.py:704, 1282 |
| B-21 | Rendah | Kode mati/duplikat: `return decision_out` setelah `return result`; `audit_token_comprehensive` tak dipakai; dependensi `python-jose` tak dipakai | v2/routers/ai.py:254-256; token_verifier.py:575 |
| B-22 | Rendah | 69 blok `except Exception: pass`; state global di memori + file JSON (`*_state.json`) → tak aman multi-proses; dua loop daemon | (grep) |
| B-23 | Rendah | `validate_strategy_for_live` hanya butuh **5** trade tertutup (WR ≥52%, PF ≥1,25) dan hasilnya tidak diwajibkan oleh jalur eksekusi | paper_engine.py:548-590; webhook_receiver.py:42, 162-176 |
| B-24 | Rendah | Pemanggilan Jupiter v1 + `lite-api` (sudah mati per 30 Okt 2026, lihat §3.E-5) | solana_trader.py:27-35 |
| B-25 | Sedang | Discovery bertumpu pada `token-profiles` & `token-boosts` DexScreener — keduanya hasil **pembelian berbayar** (Enhanced Token Info / Boost); preset AGGRESSIVE menyebut "DexScreener Boosts v1" sebagai sumber → adverse selection ke token yang timnya sedang beriklan | market.py:1346-1352; bot.py:181-185 |

### 3.D Penilaian per aspek
- **Position sizing:** fixed $1/trade (config), cap ke `buy_amount_usd`; tidak ada sizing berbasis likuiditas/volatilitas di loop (rekomendasi `position_sizing` hanya tampil di UI rug-check; market.py:2447-2462). Cap V2: 0,05 SOL (tidak aktif).
- **Stop loss:** ada (SL/TP/trailing/time-stop) tetapi dievaluasi **per tick 1,2–4 dtk dari harga DexScreener yang tertinggal** → pada token tipis, exit nyata jauh di bawah level SL (gap risk). Tidak ada stop on-chain.
- **Daily loss cap / kill switch:** lihat G10, B-13, ringkasan #3–#4.
- **Rugpull/honeypot/holder/liquidity/authority:** hanya mint/freeze (RPC) + skor RugCheck di `execute_snipe` yang riil, dan keduanya fail-open (B-04..B-07). `simulate_jupiter_roundtrip` & `detect_block0_bundle_onchain` ada (token_verifier.py:322, 492) — **ide yang bagus**, tetapi hanya dipakai di rug-check UI/auto-entry, bukan di loop bot v1.
- **Sumber data & ketergantungan:** DexScreener (profiles/boosts 60 rpm; pair/search 300 rpm), GMGN (endpoint tidak resmi), RugCheck (free: 3 rps, cached), Jupiter v1 (deprecated; lite-api mati), RPC publik (429). Satu SPOF per kategori.
- **Error/rate limit:** retry 429 sederhana di Jupiter; selebihnya `except: pass`; tidak ada backoff global/circuit breaker data.
- **Logging:** log aktivitas JSON 60 entri (`bot_runtime_logs.json`), `print` untuk fallback DB; tidak ada log terstruktur/audit trail tak-berubah untuk keputusan (journal V2 ada tapi terpisah).
- **Testing:** 167 test (banyak untuk V2, statistik bootstrap, mode isolation) — nilai plus. Namun test menyentuh DB nyata dan menormalisasi LIVE-start; tidak ada test untuk kegagalan fail-open atau emergency-kill (grep `live_supervisor` di tests = 0).
- **Kualitas kode:** produktif tapi tumbuh liar: file raksasa (market.py 2.609, stocks.py 2.376), domain campur (saham IDX, emas, deposito, berita) di bot meme, string UI/log campur ID-EN, banyak klaim "100% on-chain/zero dummy" yang kontradiktif dengan B-09/B-11/B-12. **Kekuatan:** desain V2 (quality gate deterministik, state machine posisi, paired/block bootstrap, ablation, walk-forward, cost sensitivity) adalah kerangka evaluasi yang benar secara metodologi.

---

### 3.E Hasil deep research internet (2025–2026)
> Tanda keandalan: **[P]** primer/dokumentasi resmi atau data on-chain yang bisa diverifikasi · **[A]** riset akademik (arXiv; belum tentu peer-reviewed) · **[V]** laporan vendor/produk dengan kepentingan komersial (self-reported) · **[M]** marketing murni. Daftar URL lengkap di Lampiran B.

**3.E-1. Arsitektur bot meme coin Solana yang efektif**
- **Event-driven vs polling.** Bot kompetitif memakai stream langsung (Yellowstone/Geyser gRPC, LaserStream, ShredStream) agar tahu pembuatan token/migrasi dalam hitungan milidetik; polling REST 1–15 dtk seperti bot Anda selalu tertinggal. Namun Helius **gRPC mainnet butuh paket $499/bln**; paket Free ($0) hanya 10 RPC rps, 1 juta kredit, tanpa gRPC [P: helius.dev/docs/billing/plans]. Alternatif gratis untuk *event* Pump.fun: WebSocket **PumpPortal** `subscribeNewToken` / `subscribeMigration` (gratis menurut dokumentasinya) [P/V — layanan pihak ketiga, tinjau ToS & keandalan].
- **Sniper (block-0/first-block).** Bukan medan ritel: Pine Analytics mendokumentasikan deployer mendanai wallet sniper yang membeli di blok yang sama (≥15.000 peluncuran; 87% snipe profit; >15.000 SOL) [V/analis independen, metodologi filter "direct funding"]. pumpdata.fun mencatat 8.645 graduasi dalam <60 detik dari create di 2025 (dibeli habis di blok peluncuran) [P: hitungan on-chain pihak ketiga]. Pump.fun menyiapkan "Block0 Fee" (saat ini 0%) untuk trade di blok create [P: pump.fun/docs/fees, diperbarui 30 Nov 2026] — sinyal bahwa platform sendiri melihat ini sebagai masalah.
- **Copy trading.** Bukti negatif: replay 6.893.561 posisi Pump.fun 28–30 Okt 2026 → wallet −1,2% (34,2% profit); salinan cepat −11,9% (25,8% profit), salinan lambat −12,7%; 84 dari 100 wallet paling profit punya salinan cepat negatif; median posisi 45 detik [V: Buildrr, produk Smart Wallet Radar — self-reported, 3 hari data, sendiri mengakui tidak memodelkan dampak harga & tip Jito]. Sumber lain (dexsnipe.com, menfiso.com) searah tetapi [V/M].

**3.E-2. Proteksi rugpull & MEV**
- **Pola rug Solana** (khusus SPL token, bukan logika kontrak): *Freeze Authority Abuse, Liquidity Withdrawal, Pump-and-Dump*. Studi Sun Yat-sen University: dari 100.063 token baru di Orca/Raydium/Meteora H1-2025, **76.469 (±76%)** teridentifikasi rug (false-positive label 0,26% pada sampel 382) [A: arXiv 2603.24625]. MELT (Georgia Tech): 41k+ peluncuran, 200M+ transaksi; **rata-rata 36,5% supply dipegang akun terkoordinasi** (bundle) sehingga konsentrasi holder "resmi" menyesatkan; strategi seleksi berbasis fitur perilaku "mengurangi kerugian secara signifikan" [A: arXiv 2602.13480; klaim magnitude perlu dicek di makalah]. SolRPDS: 62.895 pool mencurigakan (3,69 miliar transaksi) [A: arXiv 2504.07132].
- **Implikasi untuk filter Anda:** cek mint/freeze authority perlu, **tidak cukup**; indikator yang terbukti informatif adalah perilaku (bundle/cluster, pendanaan sama, wash trade, penarikan likuiditas). Bot Anda memiliki `detect_block0_bundle_onchain` dan simulasi sell Jupiter (ide tepat) tetapi tidak memakainya di loop.
- **MEV/sandwich.** Studi 16 bulan: bot sandwich mengekstrak **$370–500 juta** (2023–24); bot DeezNode ±setengah serangan [V/analis: sandwiched.me, Helius blog]; serangan menurun sejak 2025 tetapi tidak nol [Blockworks, kutipan Anza]. Rekomendasi resmi Solana/Jito: **slippage ketat adalah kontrol paling efektif**; kirim lewat block engine Jito dengan akun read-only berawalan `jitodontfront` agar tx tidak bisa didahului dalam bundle; tip ≥1.000 lamports, tip **di dalam** tx utama; untuk `sendTransaction` pakai split ±70% priority fee / 30% tip; Jito sendiri menyatakan fitur ini "may help… not guaranteed" [P: solana.com/developers/docs/defi/mev-protection; docs.jito.wtf/lowlatencytxnsend].
- **Perbandingan:** jalur jual Anda menaikkan slippage ke **8%** (solana_trader.py:402) — kebalikan dari rekomendasi di atas pada token tipis; `jito_bribe_sol` tidak dipakai; tidak ada `jitodontfront`.

**3.E-3. Fakta tingkat kerugian trader meme coin**
| Sumber | Temuan | Keandalan / bias |
|---|---|---|
| Solidus Labs (Mei 2025) | 98,6% token Pump.fun (Jan 2024–Mar 2025; ≥5 trade) runtuh jadi pump-and-dump; hanya ±97.000 dari >7 juta masih likuid >$1.000; ±93% dari 388.000 pool Raydium memperlihatkan "soft rug" | [V] vendor kepatuhan; definisi "pump-and-dump" dibuat vendor |
| pumpdata.fun | Graduasi: 2024 1,41%; 2025 0,93% (88.697/9.564.155); 2026 YTD 1,81% | [P] hitungan on-chain pihak ketiga, bisa dicek ulang |
| Bitquery (Nov 2025–Agu 2026) | 74% pembeli koin baru (≈2,9 juta wallet "biasa") rugi dalam 2 minggu; median rugi $13; total ≈ $269 juta; 1% teratas ambil 56% kemenangan; bot sandwich untung tiap minggu | [V] vendor data & MCP; metodologi dijelaskan (unsold = 0, fee tip terminal tidak dihitung → kerugian nyata sedikit lebih besar) |
| Alchemii (kohort 921 koin, 1 Okt 2026) | 69,1% wallet rugi, 12,6% impas, 18,2% untung setelah 46 jam | [V] satu irisan 21 menit — sampel sempit |
| CoinGecko Research (update Mei 2026) | % wallet profit **realized** bulanan: 30% (Jun 2025) → 73% (Apr 2026) | [V] **bias**: netting lintas token, tak hitung bagholder, tak filter bot; Bitquery mereplikasi dengan metode sama → hanya 27% profit |
| Buildrr | Salinan wallet rugi ±12% (lihat 3.E-1) | [V] |
**Sintesis [ESTIMASI Sofia]:** untuk ritel yang membeli koin baru, probabilitas rugi dalam rentang **±55–80%** tergantung definisi (realized vs unrealized) dan periode; keuntungan sangat terkonsentrasi. Angka "CoinGecko 73% profit" jangan dijadikan basis ekspektasi.

**3.E-4. Metrik evaluasi realistis & biaya nyata**
- **Biaya trading Pump.fun (dokumen resmi, diperbarui 30 Nov 2026):** bonding curve **1,25% per trade** (creator 0,30% + protocol 0,95%), graduasi 0,015 SOL; PumpSwap memakai tier dinamis berdasar market cap (kanonik: creator+protocol+LP ≈ 0,30–0,55%; non-kanonik flat 0,30%) [P: pump.fun/docs/fees; rincian tier via DeepWiki/GitHub pump-public-docs — verifikasi sebelum dipakai]. Terukur: rata-rata PumpSwap 0,61% (median 0,3%) [V: Buildrr].
- **Jupiter Swap API V2:** platform fee 0 bps (aset pegged/token Jupiter) hingga 10 bps (kebanyakan pasangan), **50 bps untuk token <24 jam**; `/build` tanpa fee Jupiter [P: developers.jup.ag/docs/swap].
- **Metrik minimum yang wajib dilaporkan:** n trade, win rate **dengan interval kepercayaan**, expectancy per trade setelah semua biaya, **profit factor**, max drawdown, rasio rata-rata win/loss, distribusi PnL (median, persentil — bukan hanya mean), % trade gagal/tidak terisi, slippage terealisasi vs asumsi. Win rate tanpa payoff ratio menyesatkan pada distribusi berekor tebal.
- **Estimasi friksi round-trip bot Anda [ESTIMASI Sofia, asumsi: tiket $1–$10, token bonding curve/PumpSwap awal, SOL $80–145]:** model paper ≈ **1,7–2,0%** (fee 0,25%×2 + slippage ≈0,3%×2 + gas ≈0,3%×2, treasury.py:110-141) vs realistis ≈ **3,1–6,5%** (fee bonding 1,25%×2 + slippage/impact+latensi 0,3–2%×2; **belum** termasuk priority fee, tip, sewa ATA ±0,002 SOL, dan fee Jupiter v2 bila `/order`). Pada preset AGGRESSIVE (TP 8%, SL 5,5%) friksi memakan ±40–80% dari target. Priority fee yang dikonfigurasi 0,0008 SOL ≈ $0,07–0,12 → **±7–12% dari tiket $1 per transaksi** — model paper menghitungnya $0,002.

**3.E-5. API/tool gratis vs berbayar (per 2 Des 2026)**
| Layanan | Gratis | Berbayar | Catatan |
|---|---|---|---|
| DexScreener API | Tanpa key; profiles/boosts/orders **60 rpm**, pair/search/tokens **300 rpm** per IP | — | Rute pernah ditambah/dihapus tanpa versi; poll agresif (tick 1,2 dtk × banyak query) berisiko 429 [P: docs.dexscreener.com] |
| Jupiter | Keyless 0,5 rps; key Free 1 rps; `/execute` bucket terpisah | Developer $25 (10 rps), Launch $100 (50 rps), Pro $500 (150 rps) | `lite-api.jup.ag` mati 30 Okt 2026; V1 deprecated; quote-only via `/swap/v2/order` tanpa `taker` [P] |
| Helius | Free $0: 1 jt kredit, 10 rps, LaserStream WSS standar | Developer $49 (gRPC devnet), Business $499 (gRPC mainnet) | [P: helius.dev/docs/billing/plans] |
| RugCheck | Tanpa auth; **3 rps, laporan ter-cache**, single token | key berbayar (refresh=true) | Laporan cache bisa tertinggal untuk token yang baru lahir [ASUMSI] [P: rugcheck.xyz/api] |
| PumpPortal | WebSocket new-token & migration gratis | Lightning/Local tx API berbayar fee | pihak ketiga [P/V] |
| Mobula/Birdeye/Bitquery/GMGN | tier gratis terbatas/tidak resmi | $ s.d. ratusan USD/bln | GMGN endpoint di kode adalah tidak resmi (rawan berubah) |

**3.E-6. Praktik backtest/paper trading yang jujur**
- **Survivorship bias** — token yang sudah dihapus/mati hilang dari API publik (DexScreener tidak mengembalikan pair rug) → backtest/paper yang "menilai posisi lewat harga DexScreener" mengabaikan −100% pada rug. Perlu pencatatan kandidat *sebelum* hasil diketahui (forward log) dan aturan "pair hilang = −100%".
- **Look-ahead & timing:** gunakan harga pada t + latensi nyata (deteksi + quote + landing; ≥ 1 slot ≈ 0,4 dtk, realistis 1–3 dtk untuk bot polling), bukan harga saat sinyal.
- **Likuiditas tipis:** simulasikan fill dengan kurva constant-product dari reserve (bukan persentase tetap); sisi jual harus memakai reserve *saat exit* (yang sering sudah dikuras).
- **Kegagalan eksekusi:** model probabilitas tx gagal/slippage exceeded/terlambat; hitung biaya tx gagal.
- **Multiple testing:** tiap preset/parameter yang dicoba menaikkan peluang kebetulan. López de Prado: *Deflated Sharpe Ratio*, *Probability of Backtest Overfitting* (tolak bila PBO > 0,05), **Minimum Backtest Length** ≈ (E[max_N]/SR)² tahun — contoh: SR=1 dengan 45 percobaan butuh ≈ 5 tahun data [A/P: davidhbailey.com/dhbpapers]. Pada meme coin (rezim berubah per minggu) praktiknya: batasi jumlah varian, pre-register hipotesis, evaluasi *out-of-sample forward*.
- **Ukuran sampel:** 5 trade (paper_engine.py:548) tidak bermakna. [ESTIMASI] Untuk membedakan win rate 45% vs 55% dengan kepercayaan ±10% dibutuhkan ±200–300 trade per strategi; untuk profit factor dengan CI bootstrap sebaiknya ≥ 300.

### 3.F Perbandingan temuan riset vs aplikasi Tuan Deni

**Kekuatan**
1. Paper mode memakai harga pasar riil dan menghitung fee/gas/slippage (walau bias) — jarang pada bot sejenis.
2. Cooldown SL, larangan double-buy, blok token "legacy", blok charity/CTO, filter honeypot berbasis orderflow (`sells==0`), simulasi Jupiter roundtrip & deteksi block-0 bundle (kode ada).
3. Kerangka V2: quality gate deterministik dengan veto mutlak, state machine posisi, *paired/block bootstrap*, ablation, walk-forward, cost-sensitivity — **sejalan dengan praktik backtest jujur** (López de Prado). Ini aset terbaik.
4. Kebijakan "ZERO DUMMY DATA" (niat benar) dan ledger Trade → metrik dari DB.
5. MCP hanya read-only; gas-reserve dicek sebelum beli LIVE; `.gitignore` memadai.

**Celah (dibanding riset)**
| Riset | Aplikasi | Gap |
|---|---|---|
| Rug = perilaku (bundle, cluster, penarikan LP) | Skor = telemetri DexScreener + mint/freeze fail-open | Besar (B-04..B-10) |
| Slippage ketat; jitodontfront; tip di tx utama | Jual naik ke 8%; tanpa tip/marker | Sedang |
| Fee bonding 1,25%/sisi; v2 fee 0,5% <24 jam | 0,25% flat | Besar (biaya) |
| Latensi menentukan; sniper block-0 menang | Polling 15 dtk (basis) + tick 1,2–4 dtk | Struktural: bukan arena Anda |
| Backtest: n besar, CI, koreksi multiple-testing | Preset 3 mode, tanpa n/CI di v1; gate 5 trade | Sedang |
| Sumber diskoveri independen | Profiles/Boosts berbayar | Adverse selection |
| Guard live berlapis, fail-closed | Tidak ada gate eksplisit; endpoint terbuka | **Kritis** |

---

## 4. RISK ASSESSMENT

### 4.1 Matriks risiko aplikasi (kondisi sekarang)
| Risiko | Probabilitas | Dampak | Alasan |
|---|---|---|---|
| Transaksi live tak sengaja saat key ada | Sedang (bergantung key) | **Kritis** (dana wallet) | G1–G5, G11 |
| Akses tak sah ke endpoint v2/MCP (jika port terekspos/LAN/Docker) | Sedang | **Kritis** (jual paksa, otorisasi live, bocor data) | S-05..S-08 |
| Likuidasi tak sengaja aset non-meme di wallet | Sedang (LIVE saja) | Tinggi | B-02 |
| Kill switch gagal saat dibutuhkan | Tinggi (pasti gagal) | Tinggi | B-01 |
| Token rug lolos filter (fail-open/kosmetik) | Tinggi | Sedang–Tinggi | B-04..B-09 |
| Keputusan strategi salah karena paper terlalu optimistis | Tinggi | Tinggi (keputusan modal) | §3.D, §3.E-4 |
| Ketergantungan API mati/limit (lite-api, RPC 429, RugCheck free) | Tinggi | Sedang | §3.E-5 |

### 4.2 Risiko pasar/strategi (dari riset, lihat §3.E)
- **Struktur pasar memihak insider:** rasio rug/pump-dump ±98%; sniper block-0 didanai deployer; 1% pembeli teratas menyedot >50% keuntungan. Ritel dengan latensi polling 1–15 detik berada di sisi *adverse selection*.
- **Friksi:** bonding curve 1,25% per sisi + slippage + gas/priority + (Jupiter v2: 0,5% platform fee untuk token <24 jam) ⇒ breakeven tinggi pada TP 8–12%.
- **Overfitting:** memilih preset dari paper kecil tanpa koreksi multiple-testing menghasilkan strategi ilusi (§3.E-6).

### 4.3 Kendala yang tidak boleh dilanggar (dipatuhi dalam audit ini)
Paper-only, tanpa transaksi, tanpa kunci/wallet, tanpa login nextsofia, tanpa pelonggaran filter Pump.fun, tidak ada eksekusi kode repo.

---

## 5. RECOMMENDATION
> Semua **paper-only**. Tidak ada yang saya implementasikan; menunggu keputusan Tuan. Biaya = estimasi.

**P0 — Keamanan & guard (biaya $0, ±½–1 hari kerja developer)**
1. **Gate live fail-closed di satu tempat**: periksa env eksplisit `SOFIA_LIVE_ENABLED=true` **di dalam** `solana_trader.get_trading_keypair()` dan setiap `execute_onchain_*`, di `start_bot`, `execute_snipe`, `sell_holding` (mode LIVE), `auto_entry.update_config`, dan trading-ops-core executor. Default: tidak ada → menolak. Selama masa paper: **hapus/kosongkan** ketiga variabel key di `.env.local` (Tuan sendiri; saya tidak menyentuhnya).
2. **Autentikasi seragam**: `dependencies=[Depends(get_current_user)]` untuk semua router (v2 supervisor/experiment/feedback/ai, mcp, macro, signals-POST) + proteksi mount `/mcp`; ubah `get_current_user_optional` pada endpoint aksi; bind `127.0.0.1` dan `ports: "127.0.0.1:8000:8000"`; hapus kode konfirmasi statis (ganti env-secret, jangan di source).
3. **Perbaiki `emergency-kill`** (import `live_supervisor`), tambah uji; kill switch dibaca bersama oleh loop v1 (`bot.py`) dan semua jalur eksekusi.
4. **Larang `mode=LIVE` dari tes**; jalankan tes dengan DB SQLite terpisah (env `SOFIA_DATABASE_URL=sqlite:///:memory:`).
5. Login: `hmac.compare_digest`, rate-limit/lockout, secret JWT wajib di env; pindahkan API key AI/Telegram dari `localStorage` ke server-side.

**P1 — Kejujuran filter (biaya $0)**
6. `live_rug_audit`: default **tidak diketahui = tidak lolos** (`mint_revoked=None` → blokir); tambahkan field `data_complete`; gagal RugCheck/RPC ⇒ skip token (bukan lolos). Hapus `force_unsafe` AGGRESSIVE (bot.py:1317).
7. **Hapus fallback pelonggar filter** (bot.py:881-890, 899-914, 922-938): jika tidak ada kandidat memenuhi kriteria ⇒ **tidak trade** (ini *mengetatkan*, bukan melonggarkan).
8. Ganti field sintetis (market.py:1039-1045) dengan `None` + label "tidak tersedia"; jangan cetak "Kontrak Bersih/Top10" dari rumus.
9. Aktifkan filter yang sudah ada tapi mati: `max_dev_holding_pct`, `max_top10_holding_pct` (pakai top-10 yang **dikurangi pool/AMM** dari RugCheck), `require_lp_burned`, `min_5m_buys`; pasang `simulate_jupiter_roundtrip` + `detect_block0_bundle_onchain` sebagai gate (paper: hanya log dulu — shadow).
10. Perbaiki **B-02** (jangan jual token non-bot: tandai posisi dengan `opened_by_bot` + whitelist mint), B-03, B-15..B-18.

**P2 — Realisme paper (biaya $0)**
11. Biaya: bonding curve 1,25%/sisi; PumpSwap tier 0,30–0,55%; fee gas nyata = (base + priority) × **harga SOL** (perbaiki treasury.py:130-132; hapus penskalaan 0,3% yang menyembunyikan biaya); sewa ATA; fee Jupiter v2 bila dipakai.
12. Latensi & kegagalan: harga fill = harga pada t + latensi (konfigurable 1–3 dtk), probabilitas gagal 10–30% [ASUMSI awal, kalibrasi dari shadow-quote], slippage dari kurva constant-product.
13. **Shadow-quote Jupiter** (tanpa wallet, tanpa tx): saat entry & exit paper, panggil `GET api.jup.ag/swap/v2/order` **tanpa `taker`** (keyless 0,5 rps / key Free 1 rps) dan simpan `outAmount`, `priceImpact`, `feeBps` → kalibrasi slippage nyata. Jangan pernah menyertakan `taker`.
14. **Log kontrafaktual**: simpan *semua* kandidat yang dievaluasi (termasuk ditolak) + harga +5m/+1j/+24j; pair hilang = −100%. Ini mengukur apakah filter benar-benar menolak rug, dan menghapus survivorship bias.
15. Migrasi data: ganti `lite-api` → `api.jup.ag` (mati sejak 30 Okt 2026); RPC → **Helius Free** (key hanya RPC, bukan wallet; simpan di env, 10 rps/1 jt kredit) untuk pembacaan on-chain.

**P3 — Metrik & disiplin statistik (biaya $0)**
16. Laporan harian: n, win rate + CI Wilson, expectancy, **profit factor**, max drawdown, median/persentil PnL, avg win/avg loss, biaya per trade, % kegagalan; sambungkan `PairedStatisticalEngine` V2 ke data v1; wajib n ≥ ~200 sebelum kesimpulan; ubah gate `min_closed_trades` 5 → ≥200.
17. Batasi percobaan preset; catat jumlah varian yang diuji (untuk Deflated Sharpe/PBO); evaluasi forward 2–4 minggu tanpa mengubah parameter.
18. Opsional (shadow): event WebSocket PumpPortal (gratis) untuk mengukur *seberapa terlambat* discovery polling Anda (selisih timestamp) — tanpa mengubah entry.

**Estimasi biaya total:** P0–P3 = **$0** (tenaga developer saja). Opsi berbayar *tidak disarankan sekarang*: Helius Developer $49/bln, Jupiter Developer $25/bln (hanya jika Free 1 rps tak cukup untuk shadow-quote), RugCheck/Mobula berbayar — tunggu sampai metrik P3 menunjukkan edge nyata.

**YANG TIDAK BOLEH DIADOPSI**
- Eksekusi live/kunci/wallet dalam bentuk apa pun sebelum otorisasi eksplisit Tuan **dan** P0 selesai; Jito 0-slot "bribe" & relay berbayar (tidak relevan untuk paper).
- Copy-trading atau sniper block-0 sebagai sumber profit (bukti negatif; secara struktural kalah).
- DexScreener **Boost/Profile berbayar** sebagai sinyal masuk (adverse selection) — jadikan fitur *penalti*, bukan bonus.
- Melonggarkan filter Pump.fun (sesuai instruksi) — termasuk fallback diam-diam yang ada sekarang.
- Menaikkan slippage jual ke 8% sebagai "agar tidak gagal"; mengandalkan angka win rate CoinGecko/marketing; membeli kursus/bot kreator; mempercayai klaim "100% on-chain/zero dummy" tanpa audit.
- Menjalankan `_smoke.py`/`run_mcp.py`/tes lama pada DB produksi (menyentuh `BotState` bersama, memulai bot LIVE).

---

## 6. ACTION PLAN
| Fase | Aksi | Pemilik | Waktu (estimasi) | Biaya |
|---|---|---|---|---|
| 0 (hari ini, oleh Tuan) | Pastikan bot **berhenti** (status `BotState id=2` ≠ running) & proses server tidak terekspos LAN; pastikan tidak ada nilai di `SOFIA_SOLANA_TRADING_PRIVATE_KEY` / `SOFIA_SOLANA_PRIVATE_KEY` / `SOLANA_PRIVATE_KEY` (tanpa menampilkan nilai); jangan jalankan `_smoke.py`/pytest | Tuan Deni | 15 menit | $0 |
| 1 (minggu 1) | P0 #1–#5 (setelah Tuan beri akses repo/SSH & persetujuan perubahan) | Sofia + developer | 1–2 hari | $0 |
| 2 (minggu 1–2) | P1 #6–#10 + uji regresi fail-closed | Sofia | 2–3 hari | $0 |
| 3 (minggu 2–3) | P2 #11–#15 (biaya realistis, shadow-quote, log kontrafaktual, migrasi API) | Sofia | 3–4 hari | $0 |
| 4 (minggu 3–7) | P3 #16–#18: kumpulkan ≥200 trade paper di bawah model realistis, tanpa ubah parameter | Sistem paper | 4 minggu | $0 |
| 5 (keputusan) | Review metrik: edge setelah biaya? Jika **tidak** ⇒ hentikan strategi; jika ya ⇒ tetap paper & ulangi di periode berbeda. **Live hanya dengan otorisasi tertulis Tuan** | Tuan + Sofia | — | — |

Catatan: scanner fix Sofia Market yang diblokir menunggu akses SSH/repo dari Tuan; seluruh perubahan di atas butuh akses tersebut dan persetujuan Tuan per item.

---

## 7. EXPECTED OUTCOME
- **Keamanan:** permukaan serangan & risiko transaksi tak sengaja turun dari "tinggi" ke "rendah" (live butuh dua faktor: env flag + key + auth). Kill switch teruji.
- **Kualitas data keputusan:** filter fail-closed → lebih sedikit trade tetapi tidak ada "lolos karena data kosong". [ESTIMASI] jumlah trade paper turun signifikan (bisa >50%); itu hasil yang diharapkan.
- **Realisme paper:** PnL paper turun mendekati realita; **kemungkinan besar strategi saat ini tidak positif setelah biaya** [ESTIMASI berbasis friksi 3–6,5% vs TP 8–12%] — kabar buruk yang berharga sebelum dana nyata.
- **Keputusan:** setelah ≥200 trade + CI, Tuan punya dasar statistik go/no-go. Prior riset: mayoritas ritel rugi (≈55–80% tergantung definisi); asumsi kerja yang jujur: **tidak ada edge sampai terbukti**.
- **Biaya:** $0 uang; ±7–10 hari kerja developer + 4 minggu pengumpulan data.

---

## LAMPIRAN A — Indeks temuan file:baris
Seluruh temuan file:baris ada pada tabel §3.A (G1–G11), §3.B (S-01…S-16), §3.C (B-01…B-25). Path relatif ke arsip yang diekstrak di `/workspace/audit-meme-bot/src/`; prefix `services/api/app/` dihilangkan pada tabel (mis. `bot.py` = `services/api/app/services/bot.py`, `routers/bot.py` = `services/api/app/routers/bot.py`, `v2/...` = `services/api/app/v2/...`, `executor.py`/`webhook_receiver.py`/`paper_engine.py` = `trading-operations-core/...`).
Pemetaan nama ambigu: `bot.py` → `services/bot.py`; `market.py`, `memecoins.py`, `portfolio.py`, `treasury.py`, `solana_trader.py`, `auto_entry.py`, `token_verifier.py` → `services/`; `main.py` (tanpa prefix) → `services/api/app/main.py`; `config.py`, `security.py` → `core/`; `session.py` → `db/`.

## LAMPIRAN B — Daftar sumber (akses 2 Des 2026)
**Primer/dokumentasi resmi [P]**
- Pump.fun fees (diperbarui 30 Nov 2026): https://pump.fun/docs/fees
- Jupiter Swap API V2: https://developers.jup.ag/docs/swap ; Rate limits: https://developers.jup.ag/docs/portal/rate-limits ; Setup/plans: https://developers.jup.ag/docs/portal/setup ; pengumuman penutupan lite-api (30 Okt 2026): https://tg.me/jup_dev/177 (kanal Telegram resmi Jupiter Dev, bukan situs dokumen); status V1 deprecated: https://developers.jup.ag/docs/swap/v1
- Solana MEV protection (jitodontfront): https://solana.com/developers/docs/defi/mev-protection ; cookbook: https://solana.com/developers/cookbook/transactions/mev-protection ; Jito: https://docs.jito.wtf/lowlatencytxnsend/ ; ringkasan: https://app-jito.com/mev-in-depth-overview/
- DexScreener API: https://docs.dexscreener.com/api/reference
- Helius plans/credits/rate limits: https://www.helius.dev/docs/billing/plans , https://www.helius.dev/docs/billing/rate-limits
- RugCheck API: https://rugcheck.xyz/api ; https://fluxrpc.com/docs/rugcheck/getting-started
- PumpPortal data API: https://pumpportal.fun/data-api/real-time/
- Statistik on-chain pumpdata.fun: https://pumpdata.fun/pump-fun-all-time-statistics , https://pumpdata.fun/stats/2025 (pihak ketiga, bisa diverifikasi ulang)
- Dune (kueri launch vs graduasi): https://dune.com/queries/7824906/11796685

**Akademik [A]** (arXiv; belum tentu peer-reviewed)
- From Hype to Collapse: Investigating Rug Pull Scams on Solana (SolRugDetector): https://arxiv.org/abs/2603.24625
- MELT: behavioral trace dataset for high-risk memecoin launch detection: https://arxiv.org/abs/2602.13480
- SolRPDS: https://arxiv.org/abs/2504.07132
- (disebut hasil pencarian, **tidak saya baca isinya**) Catching the Rug…: https://arxiv.org/abs/2608.20271
- Bailey & López de Prado: Deflated Sharpe https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf ; PBO https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf ; Pseudo-Mathematics https://www.ams.org/notices/201405/rnoti-p458.pdf

**Vendor / self-reported [V] — gunakan dengan skeptis**
- Solidus Labs (Mei 2025): https://www.soliduslabs.com/reports/solana-rug-pulls-pump-dumps-crypto-compliance
- Bitquery investigation (vendor data; Nov 2025–Agu 2026): https://bitquery.io/investigations/solana-memecoin-traders-lose-money
- CoinGecko Research (realized-only, bias metodologi dinyatakan sendiri): https://www.coingecko.com/research/publications/pump-fun-traders-are-making-a-comeback
- Alchemii (sampel 21 menit): https://www.alchemii.io/blog/is-meme-coin-trading-profitable
- Buildrr (produk Smart Wallet Radar; replay 6,9 juta posisi): https://buildrr.tech/blog/what-copying-a-pump-fun-wallet-really-costs
- Pine Analytics "Exit Liquidity Machines": https://pineanalytics.substack.com/p/exit-liquidity-machines
- Sandwiched.me: https://sandwiched.me/research/state-of-solana-mev-may-2025-analysis ; Helius MEV report: https://www.helius.dev/blog/solana-mev-report ; Blockworks: https://blockworks.co/news/solana-sandwich-attacks-down
- Cointelegraph (graduasi <1%, Mar 2025): https://cointelegraph.com/news/pump-fun-memecoins-are-dying-at-record-rates-less-than-1-survive

**Marketing / kualitas rendah [M]** — hanya dirujuk sebagai pendukung, bukan dasar: dexsnipe.com/solana-copy-trading-bot, menfiso.com/guides/copy-trading-on-solana, romankurnovskii.com (blog pribadi), darkgeneral.com, papaproxy.net, dxttools.trade (ringkasan limit DexScreener; angka dikonfirmasi ke docs resmi).

## LAMPIRAN C — Hal yang TIDAK bisa diverifikasi
1. **Isi `.env.local` / env laptop** (sengaja tidak diakses): apakah key Solana/Bybit/OpenRouter terisi; apakah `SOFIA_PHASE7_LIVE_AUTHORIZED=true`; nilai `SOFIA_ADMIN_PASSWORD` (kekuatan password).
2. **Status runtime**: apakah server sedang berjalan, apakah `BotState` di Neon `running`/`LIVE`, apakah ada instance lain yang berbagi DB; apakah port 8000 terekspos ke LAN/Internet.
3. **Hasil tes**: tidak dijalankan (aturan read-only); klaim "lulus/gagal" tidak dibuat. Perilaku runtime (429 Jupiter/DexScreener) adalah inferensi dari kode + dokumentasi.
4. **Kesesuaian arsip dengan folder asli**: arsip berlabel "Sofia Market 3.9/4.1.3", AGENTS.md merujuk path Windows `D:\nextgentsofia trade`; folder yang Tuan sebut bernama `next-gen-sofia-meme-bot-v1-main`. Tidak ada `.git` (riwayat commit/secret historis tak bisa dicek). Modul "Pulse/nextsofia paper bot" dari catatan sebelumnya tidak terlihat sebagai direktori terpisah di arsip.
5. **Frontend** (±30 ribu baris TSX) hanya diaudit tingkat grep (localStorage, confirm, endpoint); tidak ada review XSS mendalam; tidak terverifikasi apakah UI meminta konfirmasi ganda untuk mode LIVE (tidak ditemukan `confirm()` pada StartBotModal).
6. **Dependensi**: tidak ada pemindaian CVE (`pip-audit`/`npm audit` tidak dijalankan).
7. **Riset**: angka statistik berasal dari vendor/analis dengan kepentingan; tier fee PumpSwap kanonik dirangkum dari DeepWiki/GitHub (bukan dibaca dari kontrak); tidak ada verifikasi independen terhadap klaim Bitquery/Buildrr/Pine; arXiv 2608.20271 hanya dilihat judulnya; "PumpPortal gratis" mengikuti dokumentasinya, ToS/keandalan belum dinilai.
8. **Estimasi friksi 3,1–6,5%** adalah hitungan saya dari fee resmi + rentang slippage/latensi asumsi; kalibrasi sebenarnya butuh shadow-quote (rekomendasi #13).
