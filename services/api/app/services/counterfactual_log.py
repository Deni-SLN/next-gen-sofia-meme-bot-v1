"""Append-only counterfactual candidate logger for sniper decision auditing."""

from __future__ import annotations

from collections import Counter, deque
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import threading
from typing import Any

LOG_PATH = Path(__file__).resolve().parents[2] / "counterfactual_candidates.jsonl"
MAX_LINES = 5000

_LOCK = threading.Lock()
_KNOWN_LINE_COUNT: int | None = None


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        if val is None or val == "":
            return default
        return float(val)
    except Exception:
        return default


def _rotate_if_needed(path: Path) -> None:
    """Keep only the most recent MAX_LINES entries so disk usage stays bounded."""
    global _KNOWN_LINE_COUNT
    if not path.exists():
        _KNOWN_LINE_COUNT = 0
        return

    with path.open("r", encoding="utf-8", errors="ignore") as f:
        tail = deque(f, maxlen=MAX_LINES)

    tmp_path = path.with_suffix(".jsonl.tmp")
    with tmp_path.open("w", encoding="utf-8") as f:
        f.writelines(tail)
    os.replace(tmp_path, path)
    _KNOWN_LINE_COUNT = len(tail)


def log_candidate_decision(
    token: dict,
    decision: str,
    reason: str,
    strategy_mode: str = "DEFAULT",
    shadow_quote: dict | None = None,
) -> None:
    """Append an ACCEPTED or REJECTED candidate evaluation to JSONL. Never raises."""
    global _KNOWN_LINE_COUNT
    try:
        tok = token if isinstance(token, dict) else {}
        norm_decision = str(decision or "REJECTED").strip().upper()
        if norm_decision not in ("ACCEPTED", "REJECTED"):
            norm_decision = "REJECTED"

        entry = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "symbol": str(tok.get("symbol") or "").strip(),
            "contract": str(
                tok.get("contract")
                or tok.get("address")
                or tok.get("mint")
                or ""
            ).strip(),
            "decision": norm_decision,
            "reason": str(reason or "").strip(),
            "strategy_mode": str(strategy_mode or "DEFAULT").strip().upper(),
            "price": _safe_float(tok.get("price") if tok.get("price") is not None else tok.get("price_usd")),
            "market_cap": _safe_float(
                tok.get("market_cap")
                if tok.get("market_cap") is not None
                else (tok.get("mcap") if tok.get("mcap") is not None else tok.get("fdv"))
            ),
            "liquidity": _safe_float(
                tok.get("liquidity") if tok.get("liquidity") is not None else tok.get("liquidity_usd")
            ),
            "dex": str(tok.get("dex") or tok.get("dex_id") or "").strip(),
            "shadow_quote": shadow_quote if isinstance(shadow_quote, dict) else None,
        }
        line = json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n"

        with _LOCK:
            LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
            if _KNOWN_LINE_COUNT is None:
                if LOG_PATH.exists():
                    with LOG_PATH.open("r", encoding="utf-8", errors="ignore") as f:
                        _KNOWN_LINE_COUNT = sum(1 for _ in f)
                else:
                    _KNOWN_LINE_COUNT = 0

            with LOG_PATH.open("a", encoding="utf-8") as f:
                f.write(line)
            _KNOWN_LINE_COUNT += 1

            if _KNOWN_LINE_COUNT > MAX_LINES:
                _rotate_if_needed(LOG_PATH)
    except Exception:
        # Counterfactual logging must never disrupt the sniper loop.
        return


def get_counterfactual_summary(limit: int = 200) -> dict:
    """Read the last `limit` logged entries and return decision & reject-reason stats."""
    safe_limit = max(1, int(limit or 200))
    entries: list[dict] = []

    try:
        with _LOCK:
            if not LOG_PATH.exists():
                return {
                    "total_logged": 0,
                    "accepted": 0,
                    "rejected": 0,
                    "top_reject_reasons": {},
                    "recent": [],
                }
            with LOG_PATH.open("r", encoding="utf-8", errors="ignore") as f:
                raw_lines = deque(f, maxlen=safe_limit)

        for raw in raw_lines:
            raw = raw.strip()
            if not raw:
                continue
            try:
                obj = json.loads(raw)
                if isinstance(obj, dict):
                    entries.append(obj)
            except Exception:
                continue
    except Exception:
        return {
            "total_logged": 0,
            "accepted": 0,
            "rejected": 0,
            "top_reject_reasons": {},
            "recent": [],
        }

    accepted = 0
    rejected = 0
    reject_reasons: Counter[str] = Counter()

    for item in entries:
        dec = str(item.get("decision") or "").upper()
        if dec == "ACCEPTED":
            accepted += 1
        else:
            rejected += 1
            reason_key = str(item.get("reason") or "unknown").strip() or "unknown"
            reject_reasons[reason_key] += 1

    top_reject_reasons = dict(reject_reasons.most_common(15))
    return {
        "total_logged": len(entries),
        "accepted": accepted,
        "rejected": rejected,
        "top_reject_reasons": top_reject_reasons,
        "recent": entries[-10:],
    }
