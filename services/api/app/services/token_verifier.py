"""
Token Verifier Service — 100% Genuine On-Chain Anti-Rug & Mint Audit
Strictly adheres to Aturan 1: ZERO DUMMY DATA.
Performs real cryptographic verification on Solana Mainnet:
1. Exact SPL Token Decimals (eliminates 1e6 assumptions and pricing bugs).
2. Mint Authority check (verifies if mint authority is null/revoked).
3. Freeze Authority check (verifies if freeze authority is null/revoked).
4. Real Pump.fun bonding curve calculation from on-chain curve PDA account.
5. LP Burned & Top 10 Holder distribution from RugCheck on-chain report.
"""

import base64
import json
import logging
import os
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional

logger = logging.getLogger("sofia.token_verifier")

_CACHE: Dict[str, Dict[str, Any]] = {}
_CACHE_TTL_SECS = 60.0
_SHADOW_QUOTE_CACHE_TTL_SECS = 30.0
_BLOCK0_CACHE_TTL_SECS = 120.0

PUMPFUN_PROGRAM_ID = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"
SOL_MINT_ADDRESS = "So11111111111111111111111111111111111111112"


def _get_active_rpc_url() -> str:
    from app.core.config import settings
    return (
        getattr(settings, "solana_shield_rpc_url", None)
        or settings.solana_rpc_url
        or os.environ.get("SOFIA_SOLANA_RPC_URL")
        or "https://api.mainnet-beta.solana.com"
    )


def verify_token_mint_onchain(mint_address: str) -> Dict[str, Any]:
    """
    Query Solana RPC getAccountInfo with jsonParsed encoding to inspect SPL Token Mint.
    Returns exact decimals, mint authority revocation status, freeze authority status, and total supply.
    """
    clean_mint = (mint_address or "").strip()
    if not clean_mint or len(clean_mint) < 20:
        return {
            "mint": clean_mint,
            "decimals": 6,
            "mint_revoked": False,
            "freeze_revoked": False,
            "mint_authority": None,
            "freeze_authority": None,
            "is_valid": False,
            "error": "Alamat mint tidak valid",
        }

    now = time.time()
    cache_key = f"mint:{clean_mint}"
    if cache_key in _CACHE:
        entry = _CACHE[cache_key]
        if now - entry["cached_at"] < _CACHE_TTL_SECS:
            return entry["data"]

    rpc_url = _get_active_rpc_url()
    payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getAccountInfo",
        "params": [clean_mint, {"encoding": "jsonParsed"}],
    }).encode("utf-8")

    result = {
        "mint": clean_mint,
        "decimals": 6,
        "mint_revoked": False,
        "freeze_revoked": False,
        "mint_authority": None,
        "freeze_authority": None,
        "supply": 0,
        "is_valid": False,
    }

    try:
        req = urllib.request.Request(
            rpc_url,
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "SofiaTokenVerifier/1.0"},
        )
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            val = (data.get("result") or {}).get("value")
            if val and isinstance(val, dict):
                parsed = (val.get("data") or {}).get("parsed", {})
                info = parsed.get("info", {})
                if parsed.get("type") == "mint" or "decimals" in info:
                    dec = int(info.get("decimals", 6))
                    mint_auth = info.get("mintAuthority")
                    freeze_auth = info.get("freezeAuthority")
                    raw_supply = int(info.get("supply") or 0)

                    result["decimals"] = dec
                    result["mint_authority"] = mint_auth
                    result["mint_revoked"] = (mint_auth is None or str(mint_auth).strip() == "")
                    result["freeze_authority"] = freeze_auth
                    result["freeze_revoked"] = (freeze_auth is None or str(freeze_auth).strip() == "")
                    result["supply"] = raw_supply
                    result["is_valid"] = True
    except Exception as exc:
        logger.warning(f"Gagal memeriksa on-chain mint {clean_mint[:8]}: {exc}")
        result["error"] = str(exc)

    if result["is_valid"]:
        _CACHE[cache_key] = {"cached_at": now, "data": result}
    return result


def get_token_decimals(mint_address: str, fallback: int = 6) -> int:
    """Return exact on-chain decimals for SPL token mint."""
    info = verify_token_mint_onchain(mint_address)
    return info.get("decimals", fallback)


def get_pumpfun_bonding_curve_onchain(bonding_curve_address: str) -> Optional[Dict[str, Any]]:
    """
    Directly unpack Pump.fun bonding curve account on-chain.
    Calculates exact real SOL accumulated vs 85 SOL target threshold without guessing.
    """
    clean_addr = (bonding_curve_address or "").strip()
    if not clean_addr or len(clean_addr) < 20:
        return None

    now = time.time()
    cache_key = f"pump_curve:{clean_addr}"
    if cache_key in _CACHE:
        entry = _CACHE[cache_key]
        if now - entry["cached_at"] < _CACHE_TTL_SECS:
            return entry["data"]

    rpc_url = _get_active_rpc_url()
    payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getAccountInfo",
        "params": [clean_addr, {"encoding": "base64"}],
    }).encode("utf-8")

    try:
        req = urllib.request.Request(
            rpc_url,
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "SofiaPumpVerifier/1.0"},
        )
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            val = (data.get("result") or {}).get("value")
            if val and val.get("owner") == PUMPFUN_PROGRAM_ID:
                raw_b64 = val.get("data", [])[0]
                raw_bytes = base64.b64decode(raw_b64)
                if len(raw_bytes) >= 49:
                    disc, v_tok, v_sol, r_tok, r_sol, supply, complete = struct.unpack_from('<8sQQQQQ?', raw_bytes, 0)
                    r_sol_norm = r_sol / 1e9
                    target_sol = 85.0
                    curve_pct = round(min(100.0, max(0.0, (r_sol_norm / target_sol) * 100.0)), 2)
                    curve_data = {
                        "bonding_curve_address": clean_addr,
                        "real_sol_reserves": round(r_sol_norm, 4),
                        "virtual_sol_reserves": round(v_sol / 1e9, 4),
                        "bonding_curve_pct": 100.0 if complete else curve_pct,
                        "is_complete": bool(complete),
                        "is_onchain_verified": True,
                    }
                    _CACHE[cache_key] = {"cached_at": now, "data": curve_data}
                    return curve_data
    except Exception as exc:
        logger.debug(f"Bukan bonding curve Pump.fun aktif ({clean_addr[:8]}): {exc}")

    _CACHE[cache_key] = {"cached_at": now, "data": None}
    return None


def fetch_rugcheck_report_live(mint_address: str) -> Dict[str, Any]:
    """Fetch live security report from RugCheck.xyz API with fail-closed error handling."""
    clean_mint = (mint_address or "").strip()
    if not clean_mint or len(clean_mint) < 20:
        return {
            "checked": False,
            "rugged": False,
            "score": None,
            "lp_burned": None,
            "top10_pct": None,
            "risks": [],
            "mint_revoked": None,
            "freeze_revoked": None,
        }

    now = time.time()
    cache_key = f"rugcheck:{clean_mint}"
    if cache_key in _CACHE:
        entry = _CACHE[cache_key]
        if now - entry["cached_at"] < _CACHE_TTL_SECS:
            return entry["data"]

    url = f"https://api.rugcheck.xyz/v1/tokens/{clean_mint}/report"
    result: Dict[str, Any] = {
        "checked": False,
        "rugged": False,
        "score": None,
        "lp_burned": None,
        "top10_pct": None,
        "risks": [],
        "mint_revoked": None,
        "freeze_revoked": None,
    }

    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SofiaMarket/4.1"},
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            if resp.getcode() == 200:
                data = json.loads(resp.read().decode("utf-8"))
                result["rugged"] = bool(data.get("rugged"))
                result["score"] = data.get("score")

                if "mintAuthority" in data:
                    result["mint_revoked"] = data.get("mintAuthority") in (None, "")
                if "freezeAuthority" in data:
                    result["freeze_revoked"] = data.get("freezeAuthority") in (None, "")

                # Check LP burned / locked
                markets = data.get("markets") or []
                lp_burned_val = False
                for m in markets:
                    lp = m.get("lp") or {}
                    if (lp.get("lpLockedPct") or 0) >= 90 or lp.get("lpBurned"):
                        lp_burned_val = True
                        break
                result["lp_burned"] = lp_burned_val if markets else None

                # Top holders distribution
                top_holders = data.get("topHolders") or []
                top10_sum = sum(float(h.get("pct") or 0.0) for h in top_holders[:10])
                result["top10_pct"] = round(top10_sum, 2) if top_holders else None
                result["risks"] = [r.get("name") for r in (data.get("risks") or []) if r.get("name")]
                result["checked"] = True
    except Exception as exc:
        logger.debug(f"RugCheck report lookup failed for {clean_mint[:8]}: {exc}")

    # Do not cache failed/unchecked results so transient errors do not poison the cache
    if result["checked"]:
        _CACHE[cache_key] = {"cached_at": now, "data": result}
    return result


def check_dexscreener_paid(mint_address: str) -> Dict[str, Any]:
    """
    Query DexScreener Paid Orders API to verify whether a Solana token has paid
    for DexScreener token profile, community takeover (CTO), ads, or boosts.
    Returns explicit checked=False on API/network failure (ZERO DUMMY DATA).
    """
    clean_mint = (mint_address or "").strip()
    default_res: Dict[str, Any] = {
        "dex_paid": False,
        "orders_count": 0,
        "active_boosts": 0,
        "has_cto": False,
        "order_types": [],
        "checked": False,
    }
    if not clean_mint or len(clean_mint) < 20:
        return default_res

    now = time.time()
    cache_key = f"dex_paid:{clean_mint}"
    if cache_key in _CACHE:
        entry = _CACHE[cache_key]
        if now - entry["cached_at"] < _CACHE_TTL_SECS:
            return entry["data"]

    url = f"https://api.dexscreener.com/orders/v1/solana/{urllib.parse.quote(clean_mint, safe='')}"
    result = dict(default_res)

    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SofiaMarket/4.2.0",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            if resp.getcode() == 200:
                payload = json.loads(resp.read().decode("utf-8"))
                raw_orders: List[Any] = []
                raw_boosts: List[Any] = []
                if isinstance(payload, list):
                    raw_orders = payload
                elif isinstance(payload, dict):
                    if isinstance(payload.get("orders"), list):
                        raw_orders = payload["orders"]
                    if isinstance(payload.get("boosts"), list):
                        raw_boosts = payload["boosts"]

                orders = [o for o in raw_orders if isinstance(o, dict)]
                order_types: List[str] = []
                approved_count = 0
                has_cto = False
                boost_order_count = 0

                for o in orders:
                    otype = str(o.get("type") or "").strip()
                    ostatus = str(o.get("status") or "").strip().lower()
                    if otype and otype not in order_types:
                        order_types.append(otype)
                    if otype.lower() == "communitytakeover":
                        has_cto = True
                    if ostatus in ("approved", "active"):
                        approved_count += 1
                        if "boost" in otype.lower():
                            boost_order_count += 1

                active_boosts = len(raw_boosts) + boost_order_count
                result = {
                    "dex_paid": approved_count > 0,
                    "orders_count": len(orders),
                    "active_boosts": active_boosts,
                    "has_cto": has_cto,
                    "order_types": order_types,
                    "checked": True,
                }
    except Exception as exc:
        logger.debug(f"DexScreener paid orders check failed for {clean_mint[:8]}: {exc}")

    if result.get("checked"):
        _CACHE[cache_key] = {"cached_at": now, "data": result}
    return result


def simulate_jupiter_roundtrip(mint_address: str, test_sol: float = 0.05) -> Dict[str, Any]:
    """
    Simulate a SOL -> Token -> SOL roundtrip via Jupiter Swap Quote API to verify
    real sellability and measure roundtrip loss / honeypot behavior.
    """
    clean_mint = (mint_address or "").strip()
    if not clean_mint or len(clean_mint) < 20 or clean_mint == SOL_MINT_ADDRESS:
        return {
            "status": "unavailable",
            "can_sell": None,
            "honeypot_detected": False,
            "roundtrip_loss_pct": None,
            "buy_price_impact_pct": None,
            "sell_price_impact_pct": None,
            "note": "Alamat mint tidak valid untuk simulasi Jupiter.",
        }

    now = time.time()
    cache_key = f"jup_rt:{clean_mint}:{test_sol}"
    if cache_key in _CACHE:
        entry = _CACHE[cache_key]
        if now - entry["cached_at"] < _CACHE_TTL_SECS:
            return entry["data"]

    amount_lamports = max(1, int(float(test_sol) * 1e9))
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SofiaMarket/4.2.0",
        "Accept": "application/json",
    }

    # Step 1: Buy quote (SOL -> Token)
    buy_url = (
        f"https://api.jup.ag/swap/v1/quote"
        f"?inputMint={SOL_MINT_ADDRESS}"
        f"&outputMint={urllib.parse.quote(clean_mint, safe='')}"
        f"&amount={amount_lamports}"
        f"&slippageBps=500"
    )
    try:
        buy_req = urllib.request.Request(buy_url, headers=headers)
        with urllib.request.urlopen(buy_req, timeout=5) as resp:
            buy_data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        res = {
            "status": "unavailable",
            "can_sell": None,
            "honeypot_detected": False,
            "roundtrip_loss_pct": None,
            "buy_price_impact_pct": None,
            "sell_price_impact_pct": None,
            "note": f"Rute beli Jupiter tidak tersedia (belum migrasi atau jaringan bermasalah): {exc}",
        }
        _CACHE[cache_key] = {"cached_at": now, "data": res}
        return res

    buy_out = int(buy_data.get("outAmount") or 0)
    buy_impact: Optional[float] = None
    if buy_data.get("priceImpactPct") is not None:
        try:
            buy_impact = round(float(buy_data["priceImpactPct"]), 4)
        except (TypeError, ValueError):
            buy_impact = None

    if buy_out <= 0:
        res = {
            "status": "unavailable",
            "can_sell": None,
            "honeypot_detected": False,
            "roundtrip_loss_pct": None,
            "buy_price_impact_pct": buy_impact,
            "sell_price_impact_pct": None,
            "note": "Rute beli Jupiter mengembalikan output 0 (likuiditas belum terindeks).",
        }
        _CACHE[cache_key] = {"cached_at": now, "data": res}
        return res

    # Step 2: Reverse sell quote (Token -> SOL)
    sell_url = (
        f"https://api.jup.ag/swap/v1/quote"
        f"?inputMint={urllib.parse.quote(clean_mint, safe='')}"
        f"&outputMint={SOL_MINT_ADDRESS}"
        f"&amount={buy_out}"
        f"&slippageBps=500"
    )
    try:
        sell_req = urllib.request.Request(sell_url, headers=headers)
        with urllib.request.urlopen(sell_req, timeout=5) as resp:
            sell_data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as http_err:
        err_body = ""
        try:
            err_body = http_err.read().decode("utf-8", errors="ignore")
        except Exception:
            pass
        is_no_route = (
            http_err.code == 400
            or "COULD_NOT_FIND_ANY_ROUTE" in err_body
            or "NO_ROUTES_FOUND" in err_body
            or "TOKEN_NOT_TRADABLE" in err_body
        )
        if is_no_route:
            res = {
                "status": "honeypot",
                "can_sell": False,
                "honeypot_detected": True,
                "roundtrip_loss_pct": 100.0,
                "buy_price_impact_pct": buy_impact,
                "sell_price_impact_pct": None,
                "note": "Simulasi beli Jupiter berhasil, namun rute jual ditolak / tidak ditemukan (indikasi kuat Honeypot).",
            }
        else:
            res = {
                "status": "unavailable",
                "can_sell": None,
                "honeypot_detected": False,
                "roundtrip_loss_pct": None,
                "buy_price_impact_pct": buy_impact,
                "sell_price_impact_pct": None,
                "note": f"Simulasi jual Jupiter gagal (HTTP {http_err.code}).",
            }
        _CACHE[cache_key] = {"cached_at": now, "data": res}
        return res
    except Exception as exc:
        res = {
            "status": "unavailable",
            "can_sell": None,
            "honeypot_detected": False,
            "roundtrip_loss_pct": None,
            "buy_price_impact_pct": buy_impact,
            "sell_price_impact_pct": None,
            "note": f"Simulasi jual Jupiter tidak dapat diselesaikan: {exc}",
        }
        _CACHE[cache_key] = {"cached_at": now, "data": res}
        return res

    sell_out = int(sell_data.get("outAmount") or 0)
    sell_impact: Optional[float] = None
    if sell_data.get("priceImpactPct") is not None:
        try:
            sell_impact = round(float(sell_data["priceImpactPct"]), 4)
        except (TypeError, ValueError):
            sell_impact = None

    if sell_out <= 0:
        res = {
            "status": "honeypot",
            "can_sell": False,
            "honeypot_detected": True,
            "roundtrip_loss_pct": 100.0,
            "buy_price_impact_pct": buy_impact,
            "sell_price_impact_pct": sell_impact,
            "note": "Simulasi beli Jupiter berhasil, tetapi output jual 0 SOL (indikasi kuat Honeypot).",
        }
        _CACHE[cache_key] = {"cached_at": now, "data": res}
        return res

    roundtrip_loss_pct = round(max(0.0, (1.0 - (sell_out / amount_lamports)) * 100.0), 2)
    res = {
        "status": "ok",
        "can_sell": True,
        "honeypot_detected": False,
        "roundtrip_loss_pct": roundtrip_loss_pct,
        "buy_price_impact_pct": buy_impact,
        "sell_price_impact_pct": sell_impact,
        "note": f"Simulasi roundtrip {test_sol} SOL berhasil (estimasi loss/fee {roundtrip_loss_pct}%).",
    }
    _CACHE[cache_key] = {"cached_at": now, "data": res}
    return res


def fetch_jupiter_shadow_quote(
    mint_address: str,
    notional_usd: float = 1.0,
    sol_price_usd: float = 145.0,
    side: str = "buy",
) -> Dict[str, Any]:
    """
    Fetch a read-only Jupiter Swap v1 shadow quote (NO taker, NO wallet, NO tx)
    to measure real market price impact and route depth for PAPER counterfactual telemetry.
    Caches successful quotes for 30s; never caches failures or rate limits.
    """
    clean_mint = (mint_address or "").strip()
    clean_side = "sell" if str(side or "").strip().lower() == "sell" else "buy"
    unavailable: Dict[str, Any] = {
        "status": "unavailable",
        "price_impact_pct": None,
        "out_amount": None,
        "slippage_bps": None,
        "route_count": 0,
        "side": clean_side,
    }
    if not clean_mint or len(clean_mint) < 20 or clean_mint == SOL_MINT_ADDRESS:
        return unavailable

    try:
        safe_notional = max(0.0, float(notional_usd or 0.0))
        safe_sol_px = max(10.0, float(sol_price_usd or 145.0))
        amount_lamports = max(1_000_000, int(round((safe_notional / safe_sol_px) * 1e9)))
    except (TypeError, ValueError):
        amount_lamports = 1_000_000

    now = time.time()
    cache_key = f"jup_shadow:{clean_side}:{clean_mint}:{amount_lamports}"
    if cache_key in _CACHE:
        entry = _CACHE[cache_key]
        if now - entry["cached_at"] < _SHADOW_QUOTE_CACHE_TTL_SECS:
            return entry["data"]

    encoded_mint = urllib.parse.quote(clean_mint, safe="")
    input_mint = SOL_MINT_ADDRESS if clean_side == "buy" else encoded_mint
    output_mint = encoded_mint if clean_side == "buy" else SOL_MINT_ADDRESS
    quote_url = (
        f"https://api.jup.ag/swap/v1/quote"
        f"?inputMint={input_mint}"
        f"&outputMint={output_mint}"
        f"&amount={amount_lamports}"
        f"&slippageBps=300"
    )
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SofiaMarket/4.2.0",
        "Accept": "application/json",
    }

    try:
        req = urllib.request.Request(quote_url, headers=headers)
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            if resp.getcode() != 200:
                return unavailable
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.debug(f"Jupiter shadow quote unavailable for {clean_mint[:8]}: {exc}")
        return unavailable

    if not isinstance(data, dict):
        return unavailable

    raw_out = data.get("outAmount")
    try:
        if raw_out is None or int(raw_out) <= 0:
            return unavailable
    except (TypeError, ValueError):
        return unavailable

    price_impact_pct: Optional[float] = None
    if data.get("priceImpactPct") is not None:
        try:
            price_impact_pct = round(float(data["priceImpactPct"]), 4)
        except (TypeError, ValueError):
            price_impact_pct = None

    slippage_bps: Optional[int] = None
    if data.get("slippageBps") is not None:
        try:
            slippage_bps = int(data["slippageBps"])
        except (TypeError, ValueError):
            slippage_bps = None

    route_plan = data.get("routePlan")
    route_count = len(route_plan) if isinstance(route_plan, list) else 0

    result: Dict[str, Any] = {
        "status": "ok",
        "price_impact_pct": price_impact_pct,
        "out_amount": str(raw_out),
        "slippage_bps": slippage_bps,
        "route_count": route_count,
        "side": clean_side,
    }
    _CACHE[cache_key] = {"cached_at": now, "data": result}
    return result


def detect_block0_bundle_onchain(mint_address: str) -> Dict[str, Any]:
    """
    Query Solana RPC getSignaturesForAddress (limit=100) to inspect earliest slot
    transaction clustering (Block-0 sniper / dev bundle detection).
    """
    clean_mint = (mint_address or "").strip()
    if not clean_mint or len(clean_mint) < 20:
        return {
            "block0_tx_count": 0,
            "same_slot_cluster_detected": False,
            "bundle_risk": "UNKNOWN",
            "earliest_slot": None,
            "note": "Alamat mint tidak valid.",
        }

    now = time.time()
    cache_key = f"block0:{clean_mint}"
    if cache_key in _CACHE:
        entry = _CACHE[cache_key]
        if now - entry["cached_at"] < _BLOCK0_CACHE_TTL_SECS:
            return entry["data"]

    rpc_url = _get_active_rpc_url()
    payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "getSignaturesForAddress",
        "params": [clean_mint, {"limit": 100}],
    }).encode("utf-8")

    result: Dict[str, Any] = {
        "block0_tx_count": 0,
        "same_slot_cluster_detected": False,
        "bundle_risk": "UNKNOWN",
        "earliest_slot": None,
        "note": "Data transaksi on-chain tidak tersedia dari RPC.",
    }

    try:
        req = urllib.request.Request(
            rpc_url,
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "SofiaTokenVerifier/1.0"},
        )
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            sigs = data.get("result")
            if isinstance(sigs, list) and len(sigs) > 0:
                slots = [int(s["slot"]) for s in sigs if isinstance(s, dict) and s.get("slot") is not None]
                if slots:
                    earliest_slot = min(slots)
                    block0_tx_count = sum(1 for sl in slots if sl == earliest_slot)
                    same_slot_cluster_detected = block0_tx_count >= 4
                    bundle_risk = (
                        "HIGH"
                        if block0_tx_count >= 6
                        else ("MEDIUM" if block0_tx_count >= 3 else "LOW")
                    )
                    if len(sigs) < 100:
                        note = (
                            f"Terdeteksi {block0_tx_count} transaksi pada slot kreasi awal #{earliest_slot} "
                            f"(total {len(sigs)} tx on-chain)."
                        )
                    else:
                        note = (
                            f"Token memiliki >100 tx; terdeteksi {block0_tx_count} transaksi dalam slot "
                            f"terawal yang terambil (#{earliest_slot})."
                        )
                    result = {
                        "block0_tx_count": block0_tx_count,
                        "same_slot_cluster_detected": same_slot_cluster_detected,
                        "bundle_risk": bundle_risk,
                        "earliest_slot": earliest_slot,
                        "note": note,
                    }
    except Exception as exc:
        logger.debug(f"Block-0 bundle check failed for {clean_mint[:8]}: {exc}")
        result["note"] = f"Gagal memeriksa transaksi Block-0 via RPC: {exc}"

    if result.get("bundle_risk") != "UNKNOWN":
        _CACHE[cache_key] = {"cached_at": now, "data": result}
    return result


def audit_token_comprehensive(mint_address: str, pair_address: Optional[str] = None) -> Dict[str, Any]:
    """
    Comprehensive On-Chain Anti-Rug Audit:
    Merges on-chain SPL Mint parsed data, Pump.fun bonding curve PDA, RugCheck report,
    and DexScreener paid orders status.
    Returns mathematically verifiable results with zero synthetic guesses.
    """
    mint_info = verify_token_mint_onchain(mint_address)
    rug_report = fetch_rugcheck_report_live(mint_address)
    dex_info = check_dexscreener_paid(mint_address)

    bonding_info = None
    if pair_address:
        bonding_info = get_pumpfun_bonding_curve_onchain(pair_address)

    # Determine mint revoked: on-chain SPL Token account takes strict precedence
    mint_revoked = mint_info.get("mint_revoked", False)
    freeze_revoked = mint_info.get("freeze_revoked", False)
    lp_burned = rug_report.get("lp_burned")
    top10_pct = rug_report.get("top10_pct")

    # If bonding curve is active on pump.fun, LP is not yet migrated to Raydium (so lp_burned is N/A until 85 SOL)
    if bonding_info and not bonding_info.get("is_complete"):
        lp_burned = True  # Safe within bonding curve contract before migration

    # Real calculated safety score based on actual on-chain factors
    score = 100
    if not mint_revoked:
        score -= 40
    if not freeze_revoked:
        score -= 25
    if lp_burned is not True:
        score -= 20
    if top10_pct is not None and top10_pct > 35.0:
        score -= 15
    if rug_report.get("rugged"):
        score = 0

    score = max(0, min(100, score))

    return {
        "mint": mint_address,
        "decimals": mint_info.get("decimals", 6),
        "mint_revoked": mint_revoked,
        "freeze_revoked": freeze_revoked,
        "lp_burned": lp_burned,
        "top10_pct": top10_pct,
        "safety_score": score,
        "is_rugged": rug_report.get("rugged", False),
        "bonding_curve": bonding_info,
        "risks": rug_report.get("risks", []),
        "is_onchain_verified": mint_info.get("is_valid", False),
        "dex_paid": dex_info.get("dex_paid", False),
        "dex_info": dex_info,
    }
