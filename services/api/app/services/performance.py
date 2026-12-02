from datetime import datetime, timezone
import math
from sqlalchemy import select, func, or_
from sqlalchemy.orm import Session
from app.db.models import Trade, EquitySnapshot
from app.services import market, portfolio


def get_summary(db: Session, mode: str | None = None) -> dict:
    fx = market.get_fx_rate()
    usd_idr = fx["usd_idr"]
    active_mode = (mode or "PAPER").upper().strip()
    if active_mode not in ("PAPER", "LIVE"):
        active_mode = "PAPER"

    # Use fast overview without blocking on external HTTP/RPC calls to avoid contention with /portfolio/overview
    port_overview = portfolio.get_overview(
        db,
        refresh_live_prices=False,
        mode=active_mode,
        skip_rpc=True,
        reconcile_cash=False,
    )
    unrealized_usd = float(port_overview.get("unrealized_pnl", 0.0))

    norm_mode_col = func.upper(func.coalesce(Trade.mode, "PAPER"))
    trades = list(
        db.execute(
            select(Trade)
            .where(
                Trade.status == "closed",
                norm_mode_col == active_mode,
                or_(Trade.side == "sell", Trade.pnl != 0),
                or_(Trade.notes.is_(None), ~Trade.notes.contains("dibersihkan karena token tidak ditemukan")),
            )
            .order_by(Trade.closed_at.asc(), Trade.id.asc())
        )
        .scalars()
        .all()
    )

    total_realized_usd = sum(float(t.pnl or 0.0) for t in trades)

    if active_mode == "LIVE":
        live_eq_usd = float(
            port_overview.get("live_total_equity_usd")
            or port_overview.get("active_total_equity_usd")
            or 0.0
        )
        derived_base_usd = live_eq_usd - total_realized_usd - unrealized_usd
        if derived_base_usd > 0.5:
            initial_usd = round(derived_base_usd, 4)
        elif live_eq_usd > 0:
            initial_usd = round(live_eq_usd, 4)
        else:
            initial_usd = 10.0
        initial_idr = round(initial_usd * usd_idr, 0)
    else:
        initial_idr = float(port_overview.get("paper_initial_idr") or portfolio.get_paper_initial_capital_idr())
        initial_usd = float(port_overview.get("paper_initial_usd") or round(initial_idr / usd_idr, 4))

    # Build time-series PnL & Equity curve starting from configured Initial Capital (capped to 200 trades)
    pnl_chart = [
        {
            "step": 0,
            "label": "Modal Awal",
            "symbol": "INIT",
            "side": "init",
            "trade_pnl_usd": 0.0,
            "trade_pnl_idr": 0,
            "cumulative_pnl_usd": 0.0,
            "cumulative_pnl_idr": 0,
            "equity_usd": initial_usd,
            "equity_idr": initial_idr,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    ]

    cum_pnl_usd = 0.0
    chart_trades = trades[-200:] if len(trades) > 200 else trades
    for idx, t in enumerate(chart_trades, start=1):
        t_pnl = float(t.pnl or 0.0)
        cum_pnl_usd += t_pnl
        eq_usd = max(0.0, initial_usd + cum_pnl_usd)
        pnl_chart.append({
            "step": len(pnl_chart),
            "label": f"#{idx} {t.symbol.split('/')[0]}",
            "symbol": t.symbol,
            "side": t.side,
            "trade_pnl_usd": round(t_pnl, 4),
            "trade_pnl_idr": round(t_pnl * usd_idr, 0),
            "cumulative_pnl_usd": round(cum_pnl_usd, 4),
            "cumulative_pnl_idr": round(cum_pnl_usd * usd_idr, 0),
            "equity_usd": round(eq_usd, 4),
            "equity_idr": round(eq_usd * usd_idr, 0),
            "timestamp": (t.closed_at or t.opened_at or datetime.now(timezone.utc)).isoformat(),
        })

    # Include recent real-time EquitySnapshots from Neon Postgres for PAPER mode
    if active_mode == "PAPER":
        snapshots = list(
            db.execute(
                select(EquitySnapshot)
                .where(EquitySnapshot.reason != "reset")
                .order_by(EquitySnapshot.id.desc())
                .limit(12)
            )
            .scalars()
            .all()
        )
        snapshots.reverse()
        prev_snap_eq = pnl_chart[-1]["equity_usd"]
        for snap in snapshots:
            snap_eq_usd = float(snap.equity_usd)
            delta_usd = snap_eq_usd - prev_snap_eq
            cum_snap_usd = snap_eq_usd - initial_usd
            prev_snap_eq = snap_eq_usd
            time_lbl = snap.created_at.strftime("%H:%M:%S") if snap.created_at else "Tick"
            sym_lbl = snap.reason.split(":")[-1] if ":" in (snap.reason or "") else "LIVE"
            pnl_chart.append({
                "step": len(pnl_chart),
                "label": f"{time_lbl}",
                "symbol": sym_lbl,
                "side": "buy" if (snap.reason or "").startswith("buy") else ("sell" if (snap.reason or "").startswith("sell") else "mark"),
                "trade_pnl_usd": round(delta_usd, 4),
                "trade_pnl_idr": round(delta_usd * usd_idr, 0),
                "cumulative_pnl_usd": round(cum_snap_usd, 4),
                "cumulative_pnl_idr": round(cum_snap_usd * usd_idr, 0),
                "equity_usd": round(snap_eq_usd, 4),
                "equity_idr": round(snap_eq_usd * usd_idr, 0),
                "timestamp": (snap.created_at or datetime.now(timezone.utc)).isoformat(),
            })

    # Add current live Mark-to-Market point
    live_eq_usd = float(
        port_overview.get("active_total_equity_usd")
        or port_overview.get("total_equity_usd")
        or (initial_usd + cum_pnl_usd + unrealized_usd)
    )
    if len(port_overview.get("holdings", [])) > 0 or unrealized_usd != 0.0 or abs(live_eq_usd - pnl_chart[-1]["equity_usd"]) > 0.005:
        live_cum_usd = live_eq_usd - initial_usd
        pnl_chart.append({
            "step": len(pnl_chart),
            "label": "Live Market",
            "symbol": "PORTFOLIO",
            "side": "mark",
            "trade_pnl_usd": round(unrealized_usd, 4),
            "trade_pnl_idr": round(unrealized_usd * usd_idr, 0),
            "cumulative_pnl_usd": round(live_cum_usd, 4),
            "cumulative_pnl_idr": round(live_cum_usd * usd_idr, 0),
            "equity_usd": round(live_eq_usd, 4),
            "equity_idr": round(live_eq_usd * usd_idr, 0),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })

    closed_count = len(trades)
    if closed_count == 0:
        return {
            "mode": active_mode,
            "usd_idr": usd_idr,
            "initial_capital_usd": initial_usd,
            "initial_capital_idr": initial_idr,
            "total_trades": 0,
            "winning_trades": 0,
            "losing_trades": 0,
            "win_rate": 0.0,
            "total_pnl": round(unrealized_usd, 4),
            "total_pnl_idr": round(unrealized_usd * usd_idr, 0),
            "avg_pnl": 0.0,
            "avg_pnl_idr": 0,
            "best_trade": 0.0,
            "best_trade_idr": 0,
            "worst_trade": 0.0,
            "worst_trade_idr": 0,
            "pnl_chart": pnl_chart,
        }

    pnls = [float(t.pnl or 0.0) for t in trades]
    winning_trades = sum(1 for p in pnls if p > 0)
    losing_trades = closed_count - winning_trades
    total_pnl = sum(pnls)
    avg_pnl = total_pnl / closed_count
    win_rate = (winning_trades / closed_count) * 100.0

    return {
        "mode": active_mode,
        "usd_idr": usd_idr,
        "initial_capital_usd": initial_usd,
        "initial_capital_idr": initial_idr,
        "total_trades": closed_count,
        "winning_trades": winning_trades,
        "losing_trades": losing_trades,
        "win_rate": round(win_rate, 2),
        "total_pnl": round(total_pnl, 4),
        "total_pnl_idr": round(total_pnl * usd_idr, 0),
        "avg_pnl": round(avg_pnl, 4),
        "avg_pnl_idr": round(avg_pnl * usd_idr, 0),
        "best_trade": round(max(pnls), 4),
        "best_trade_idr": round(max(pnls) * usd_idr, 0),
        "worst_trade": round(min(pnls), 4),
        "worst_trade_idr": round(min(pnls) * usd_idr, 0),
        "pnl_chart": pnl_chart,
    }


def get_daily_calendar(
    db: Session,
    mode: str = "PAPER",
    year: int | None = None,
    month: int | None = None,
    trade_limit_per_day: int = 500,
    wallet_address: str | None = None,
) -> dict:
    import calendar
    from datetime import date, timedelta

    wib_tz = timezone(timedelta(hours=7))
    cur_wib = datetime.now(wib_tz)
    y = int(year) if year else cur_wib.year
    m = int(month) if month else cur_wib.month

    fx = market.get_fx_rate()
    usd_idr = fx["usd_idr"]

    from app.services import wallets as wallet_svc
    primary_sol_wallet = wallet_svc.get_or_ensure_primary_solana_wallet(db)
    if wallet_address and len(wallet_address.strip()) >= 32 and wallet_address.strip() != primary_sol_wallet.address:
        primary_sol_wallet.address = wallet_address.strip()
        db.commit()
    active_sol_address = primary_sol_wallet.address or wallet_svc.DEFAULT_USER_SOLANA_WALLET
    active_sol_name = primary_sol_wallet.name or "Dompet Utama Solana (Pengaturan Sistem)"

    stmt = select(Trade).where(Trade.status == "closed")
    mode_clean = (mode or "PAPER").upper().strip()
    if mode_clean in ("PAPER", "LIVE", "WALLET"):
        stmt = stmt.where(Trade.mode == mode_clean)
    all_trades = list(db.execute(stmt.order_by(Trade.closed_at.desc())).scalars().all())

    if mode_clean == "WALLET":
        total_pnl_check = sum(float(t.pnl or 0.0) for t in all_trades)
        needs_sync = (
            len(all_trades) < 50
            or abs(total_pnl_check) > 50.0
            or any(t.symbol == "SOL/SPL" and float(t.pnl or 0.0) == 0.0 for t in all_trades)
        )
        if needs_sync:
            try:
                from app.services import journal as journal_svc
                journal_svc.sync_solana_wallet_onchain_trades(db, active_sol_address)
                all_trades = list(db.execute(stmt.order_by(Trade.closed_at.desc())).scalars().all())
            except Exception:
                pass

    # Group trades by date in WIB
    trades_by_date: dict[str, list[dict]] = {}
    for t in all_trades:
        dt = t.closed_at or t.opened_at or datetime.now(timezone.utc)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        wib_date = dt.astimezone(wib_tz).strftime("%Y-%m-%d")

        # Rule 1 (Zero Dummy Data): Order BUY is an entry/capital deployment, realized PnL is ALWAYS 0.0.
        # Only closed SELL orders (exits) realize PnL.
        is_buy = str(t.side or "").lower() == "buy"
        t_pnl = 0.0 if is_buy else float(t.pnl or 0.0)
        t_total = float(t.total or 0.0)
        t_fee = float(t.dex_fee_usd or 0.0) + float(t.gas_fee_usd or 0.0)
        t_slip = float(t.slippage_pct or 0.0)
        pnl_pct = 0.0 if (is_buy or t_total <= 0) else round((t_pnl / t_total * 100.0), 2)

        entry = {
            "id": t.id,
            "symbol": t.symbol,
            "side": t.side,
            "mode": t.mode,
            "chain": t.chain or "Solana",
            "tx_hash": t.tx_hash or "",
            "wallet_address": active_sol_address if (t.chain or "Solana") == "Solana" else "",
            "price": t.price,
            "price_idr": round(t.price * usd_idr, 2),
            "quantity": t.quantity,
            "total_usd": round(t_total, 4),
            "total_idr": round(t_total * usd_idr, 0),
            "pnl_usd": round(t_pnl, 4),
            "pnl_idr": round(t_pnl * usd_idr, 0),
            "pnl_pct": pnl_pct,
            "slippage_pct": round(t_slip, 2),
            "dex_fee_usd": round(float(t.dex_fee_usd or 0.0), 6),
            "gas_fee_usd": round(float(t.gas_fee_usd or 0.0), 6),
            "total_fee_usd": round(t_fee, 6),
            "total_fee_idr": round(t_fee * usd_idr, 0),
            "time": dt.astimezone(wib_tz).strftime("%H:%M:%S"),
            "closed_at": dt.astimezone(wib_tz).isoformat(),
        }
        trades_by_date.setdefault(wib_date, []).append(entry)

    # Days in requested month
    _, num_days = calendar.monthrange(y, m)
    days_list = []
    month_total_pnl_usd = 0.0
    month_total_volume_usd = 0.0
    month_total_fees_usd = 0.0
    month_closed_positions = 0
    month_buy_orders = 0
    month_sell_orders = 0
    winning_days = 0
    losing_days = 0
    break_even_days = 0
    total_winning_trades = 0
    total_losing_trades = 0
    total_breakeven_trades = 0

    best_day = None
    worst_day = None

    today_str = cur_wib.strftime("%Y-%m-%d")
    is_current_month = (y == cur_wib.year and m == cur_wib.month)

    # Check if there are open holdings today (unrealized floating PnL)
    today_unrealized_usd = 0.0
    if is_current_month and mode_clean in ("PAPER", "ALL", "LIVE"):
        try:
            port_ov = portfolio.get_overview(db, refresh_live_prices=False, mode=mode_clean)
            today_unrealized_usd = float(port_ov.get("unrealized_pnl", 0.0))
        except Exception:
            pass

    for day_num in range(1, num_days + 1):
        d_obj = date(y, m, day_num)
        d_str = d_obj.strftime("%Y-%m-%d")
        day_trades = trades_by_date.get(d_str, [])

        # Strict separation: Realized PnL & Win/Loss only from closed exit (SELL) trades
        sell_trades_list = [t for t in day_trades if str(t.get("side", "")).lower() == "sell" or t.get("pnl_usd", 0) != 0]
        buy_trades_list = [t for t in day_trades if str(t.get("side", "")).lower() == "buy" and t.get("pnl_usd", 0) == 0]

        day_realized_pnl = round(sum(t["pnl_usd"] for t in sell_trades_list), 4)
        day_volume = round(sum(t["total_usd"] for t in day_trades), 4)
        day_fees = round(sum(t["total_fee_usd"] for t in day_trades), 6)

        w_trades = sum(1 for t in sell_trades_list if t["pnl_usd"] > 0.0001)
        l_trades = sum(1 for t in sell_trades_list if t["pnl_usd"] < -0.0001)
        be_trades = len(sell_trades_list) - w_trades - l_trades
        closed_positions_count = len(sell_trades_list)

        day_wr_pct = round((w_trades / closed_positions_count * 100.0), 1) if closed_positions_count > 0 else None

        month_total_pnl_usd += day_realized_pnl
        month_total_volume_usd += day_volume
        month_total_fees_usd += day_fees
        month_closed_positions += closed_positions_count
        month_buy_orders += len(buy_trades_list)
        month_sell_orders += len(sell_trades_list)
        total_winning_trades += w_trades
        total_losing_trades += l_trades
        total_breakeven_trades += be_trades

        # Rule 1 (Zero Dummy Data): win/loss days, best/worst day & winrate are computed strictly
        # from CLOSED SELL trades. Realized PnL is never corrupted by floating mark-to-market.
        if closed_positions_count > 0:
            if day_realized_pnl > 0.0001:
                winning_days += 1
            elif day_realized_pnl < -0.0001:
                losing_days += 1
            else:
                break_even_days += 1

            if best_day is None or day_realized_pnl > best_day["pnl_usd"]:
                best_day = {
                    "date": d_str,
                    "day_number": day_num,
                    "pnl_usd": round(day_realized_pnl, 4),
                    "pnl_idr": round(day_realized_pnl * usd_idr, 0),
                    "trades": closed_positions_count,
                }
            if worst_day is None or day_realized_pnl < worst_day["pnl_usd"]:
                worst_day = {
                    "date": d_str,
                    "day_number": day_num,
                    "pnl_usd": round(day_realized_pnl, 4),
                    "pnl_idr": round(day_realized_pnl * usd_idr, 0),
                    "trades": closed_positions_count,
                }

        is_today = (d_str == today_str)
        has_floating = is_today and abs(today_unrealized_usd) > 0.0001

        days_list.append({
            "date": d_str,
            "day_number": day_num,
            "weekday": d_obj.weekday(),  # 0=Monday, 6=Sunday
            "weekday_name": ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"][d_obj.weekday()],
            "is_today": is_today,
            "total_pnl_usd": round(day_realized_pnl, 4),
            "total_pnl_idr": round(day_realized_pnl * usd_idr, 0),
            "realized_pnl_usd": round(day_realized_pnl, 4),
            "realized_pnl_idr": round(day_realized_pnl * usd_idr, 0),
            "floating_pnl_usd": round(today_unrealized_usd if is_today else 0.0, 4),
            "floating_pnl_idr": round(today_unrealized_usd * usd_idr if is_today else 0.0, 0),
            "has_floating": has_floating,
            "trades_count": closed_positions_count,
            "total_orders_count": len(day_trades),
            "winning_trades": w_trades,
            "losing_trades": l_trades,
            "breakeven_trades": be_trades,
            "buy_trades": len(buy_trades_list),
            "sell_trades": len(sell_trades_list),
            "win_rate_pct": day_wr_pct,
            "volume_usd": round(day_volume, 4),
            "volume_idr": round(day_volume * usd_idr, 0),
            "fees_usd": round(day_fees, 6),
            "fees_idr": round(day_fees * usd_idr, 0),
            "trades": day_trades[:trade_limit_per_day],
        })

    active_days_count = winning_days + losing_days + break_even_days
    day_win_rate = (winning_days / active_days_count * 100.0) if active_days_count > 0 else None
    trade_win_rate = (
        (total_winning_trades / month_closed_positions * 100.0)
        if month_closed_positions > 0
        else None
    )

    month_names_id = [
        "", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
        "Juli", "Agustus", "September", "Oktober", "November", "Desember"
    ]

    # Find latest active month if current selected month has 0 closed positions
    latest_active_month = None
    if month_closed_positions == 0:
        latest_trade = (
            db.execute(
                select(Trade.closed_at)
                .where(
                    Trade.status == "closed",
                    Trade.mode == mode_clean if mode_clean in ("PAPER", "LIVE", "WALLET") else True,
                    Trade.side == "sell",
                )
                .order_by(Trade.closed_at.desc())
                .limit(1)
            )
            .scalars()
            .first()
        )
        if latest_trade:
            if latest_trade.tzinfo is None:
                latest_trade = latest_trade.replace(tzinfo=timezone.utc)
            lt_wib = latest_trade.astimezone(wib_tz)
            if lt_wib.year != y or lt_wib.month != m:
                # Count trades in that latest month
                lt_m_start = datetime(lt_wib.year, lt_wib.month, 1, tzinfo=wib_tz)
                _, lt_m_days = calendar.monthrange(lt_wib.year, lt_wib.month)
                lt_m_end = datetime(lt_wib.year, lt_wib.month, lt_m_days, 23, 59, 59, tzinfo=wib_tz)
                lt_trades_count = db.execute(
                    select(func.count(Trade.id)).where(
                        Trade.status == "closed",
                        Trade.mode == mode_clean if mode_clean in ("PAPER", "LIVE", "WALLET") else True,
                        Trade.side == "sell",
                        Trade.closed_at >= lt_m_start,
                        Trade.closed_at <= lt_m_end,
                    )
                ).scalar() or 0
                latest_active_month = {
                    "year": lt_wib.year,
                    "month": lt_wib.month,
                    "month_label": f"{month_names_id[lt_wib.month]} {lt_wib.year}",
                    "trades": int(lt_trades_count),
                }

    net_month_pnl_usd = month_total_pnl_usd + (today_unrealized_usd if is_current_month else 0.0)

    return {
        "usd_idr": usd_idr,
        "mode": mode_clean,
        "year": y,
        "month": m,
        "month_label": f"{month_names_id[m]} {y}",
        "tracked_wallet": {
            "address": active_sol_address,
            "chain": "Solana",
            "name": active_sol_name,
        },
        "latest_active_month": latest_active_month,
        "summary": {
            "total_pnl_usd": round(month_total_pnl_usd, 4),
            "total_pnl_idr": round(month_total_pnl_usd * usd_idr, 0),
            "unrealized_pnl_usd": round(today_unrealized_usd, 4) if is_current_month else 0.0,
            "unrealized_pnl_idr": round(today_unrealized_usd * usd_idr, 0) if is_current_month else 0,
            "net_total_pnl_usd": round(net_month_pnl_usd, 4),
            "net_total_pnl_idr": round(net_month_pnl_usd * usd_idr, 0),
            "total_volume_usd": round(month_total_volume_usd, 4),
            "total_volume_idr": round(month_total_volume_usd * usd_idr, 0),
            "total_fees_usd": round(month_total_fees_usd, 6),
            "total_fees_idr": round(month_total_fees_usd * usd_idr, 0),
            "total_trades": month_closed_positions,
            "total_winning_trades": total_winning_trades,
            "total_losing_trades": total_losing_trades,
            "total_breakeven_trades": total_breakeven_trades,
            "total_buy_orders": month_buy_orders,
            "total_sell_orders": month_sell_orders,
            "total_orders": month_buy_orders + month_sell_orders,
            "trade_win_rate_pct": round(trade_win_rate, 2) if trade_win_rate is not None else None,
            "winning_days": winning_days,
            "losing_days": losing_days,
            "break_even_days": break_even_days,
            "active_days": active_days_count,
            "day_win_rate_pct": round(day_win_rate, 2) if day_win_rate is not None else None,
            "best_day": best_day,
            "worst_day": worst_day,
        },
        "days": days_list,
    }


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    k = (len(sorted_vals) - 1) * (pct / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return sorted_vals[int(k)]
    return sorted_vals[f] + (k - f) * (sorted_vals[c] - sorted_vals[f])


def get_quantitative_stats(db: Session, mode: str | None = "PAPER") -> dict:
    """
    Compute honest quantitative performance metrics strictly from closed SELL Trade records.
    Zero dummy data: returns None for winrate/ratios/percentiles when trades_count == 0.
    """
    stmt = select(Trade).where(
        Trade.status == "closed",
        func.lower(Trade.side) == "sell",
    )
    mode_clean: str | None = None
    if mode is not None and str(mode).strip():
        mode_clean = str(mode).upper().strip()
        if mode_clean != "ALL":
            norm_mode_col = func.upper(func.coalesce(Trade.mode, "PAPER"))
            stmt = stmt.where(norm_mode_col == mode_clean)

    trades = list(
        db.execute(stmt.order_by(Trade.closed_at.asc(), Trade.id.asc()))
        .scalars()
        .all()
    )

    pnls = [float(t.pnl or 0.0) for t in trades]
    n = len(pnls)
    win_pnls = [p for p in pnls if p > 0]
    loss_pnls = [p for p in pnls if p < 0]
    wins = len(win_pnls)
    losses = n - wins

    gross_profit_usd = round(sum(win_pnls), 4)
    gross_loss_usd = round(sum(loss_pnls), 4)
    net_pnl_usd = round(sum(pnls), 4)

    min_sample_required = 200
    sample_sufficient = n >= min_sample_required

    if n == 0:
        return {
            "mode": mode_clean or "ALL",
            "trades_count": 0,
            "wins": 0,
            "losses": 0,
            "win_rate_pct": None,
            "win_rate_ci_low_pct": None,
            "win_rate_ci_high_pct": None,
            "gross_profit_usd": 0.0,
            "gross_loss_usd": 0.0,
            "net_pnl_usd": 0.0,
            "profit_factor": None,
            "expectancy_usd": None,
            "median_pnl_usd": None,
            "p25_pnl_usd": None,
            "p75_pnl_usd": None,
            "avg_win_usd": None,
            "avg_loss_usd": None,
            "payoff_ratio": None,
            "max_drawdown_usd": 0.0,
            "min_sample_required": min_sample_required,
            "sample_sufficient": False,
            "statistical_verdict": "BELUM ADA DATA TRADE TERTUTUP",
        }

    p = wins / n
    win_rate_pct = round(p * 100.0, 2)

    # Wilson 95% Confidence Interval (z = 1.96)
    z = 1.96
    z2 = z * z
    denom = 1.0 + (z2 / n)
    center = (p + (z2 / (2.0 * n))) / denom
    margin = (z * math.sqrt((p * (1.0 - p) / n) + (z2 / (4.0 * n * n)))) / denom
    win_rate_ci_low_pct = round(max(0.0, center - margin) * 100.0, 2)
    win_rate_ci_high_pct = round(min(1.0, center + margin) * 100.0, 2)

    profit_factor = (
        round(gross_profit_usd / abs(gross_loss_usd), 3)
        if gross_loss_usd < 0
        else None
    )
    expectancy_usd = round(net_pnl_usd / n, 4)

    sorted_pnls = sorted(pnls)
    median_pnl_usd = round(_percentile(sorted_pnls, 50.0), 4)
    p25_pnl_usd = round(_percentile(sorted_pnls, 25.0), 4)
    p75_pnl_usd = round(_percentile(sorted_pnls, 75.0), 4)

    avg_win_usd = round(sum(win_pnls) / len(win_pnls), 4) if win_pnls else None
    avg_loss_usd = round(sum(loss_pnls) / len(loss_pnls), 4) if loss_pnls else None
    payoff_ratio = (
        round(avg_win_usd / abs(avg_loss_usd), 3)
        if (avg_win_usd is not None and avg_loss_usd is not None and avg_loss_usd < 0)
        else None
    )

    cum = 0.0
    peak = 0.0
    max_dd = 0.0
    for pnl_val in pnls:
        cum += pnl_val
        if cum > peak:
            peak = cum
        dd = peak - cum
        if dd > max_dd:
            max_dd = dd
    max_drawdown_usd = round(max_dd, 4)

    if n < min_sample_required:
        statistical_verdict = f"BELUM CUKUP SAMPEL ({n}/200 trade — jangan ambil kesimpulan live)"
    elif (profit_factor or 0) >= 1.15 and (expectancy_usd or 0) > 0:
        statistical_verdict = "EDGE POSITIF TERVERIFIKASI (n >= 200)"
    else:
        statistical_verdict = "BELUM ADA EDGE POSITIF SETELAH BIAYA"

    return {
        "mode": mode_clean or "ALL",
        "trades_count": n,
        "wins": wins,
        "losses": losses,
        "win_rate_pct": win_rate_pct,
        "win_rate_ci_low_pct": win_rate_ci_low_pct,
        "win_rate_ci_high_pct": win_rate_ci_high_pct,
        "gross_profit_usd": gross_profit_usd,
        "gross_loss_usd": gross_loss_usd,
        "net_pnl_usd": net_pnl_usd,
        "profit_factor": profit_factor,
        "expectancy_usd": expectancy_usd,
        "median_pnl_usd": median_pnl_usd,
        "p25_pnl_usd": p25_pnl_usd,
        "p75_pnl_usd": p75_pnl_usd,
        "avg_win_usd": avg_win_usd,
        "avg_loss_usd": avg_loss_usd,
        "payoff_ratio": payoff_ratio,
        "max_drawdown_usd": max_drawdown_usd,
        "min_sample_required": min_sample_required,
        "sample_sufficient": sample_sufficient,
        "statistical_verdict": statistical_verdict,
    }

