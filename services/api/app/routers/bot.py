from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from app.core.security import get_current_user
from app.db.session import get_db
from app.services import bot, solana_trader

router = APIRouter(dependencies=[Depends(get_current_user)])


def _row_to_dict(obj) -> dict:
    d = {c.name: getattr(obj, c.name) for c in obj.__table__.columns}
    for k, v in d.items():
        if isinstance(v, datetime):
            d[k] = v.isoformat() if v else None
    return d


class StartBotRequest(BaseModel):
    mode: str = "PAPER"
    strategy_mode: str | None = None
    buy_amount_usd: float | None = None
    buy_amount_idr: float | None = None
    max_open_positions: int | None = None
    slippage_pct: float | None = None

class SniperConfigUpdateRequest(BaseModel):
    strategy_mode: str | None = None
    apply_preset: bool | None = None
    relay_mode: str | None = None
    slippage_pct: float | None = None
    max_slippage_pct: float | None = None
    priority_fee_sol: float | None = None
    jito_bribe_sol: float | None = None
    anti_mev: bool | None = None
    buy_amount_usd: float | None = None
    buy_amount_idr: float | None = None
    snipe_amount_idr: float | None = None
    paper_initial_capital_idr: float | None = None
    min_safety_score: int | None = None
    min_liquidity_usd: float | None = None
    min_bonding_curve_pct: float | None = None
    max_bonding_curve_pct: float | None = None
    max_dev_holding_pct: float | None = None
    max_top10_holding_pct: float | None = None
    only_new_creations: bool | None = None
    max_token_age_minutes: int | None = None
    max_market_cap_usd: float | None = None
    min_5m_buys: int | None = None
    require_mint_revoked: bool | None = None
    require_freeze_revoked: bool | None = None
    require_lp_burned: bool | None = None
    auto_tp_pct: float | None = None
    auto_tp_sell_pct: float | None = None
    auto_sl_pct: float | None = None
    trailing_stop_enabled: bool | None = None
    trailing_stop_pct: float | None = None
    time_stop_minutes: int | None = None
    multi_wallet_rotation: bool | None = None
    max_open_positions: int | None = None
    tick_interval_ms: int | None = None


@router.get("/status")
def get_status(db: Session = Depends(get_db)):
    state = bot.get_bot_status(db)
    data = _row_to_dict(state)
    cfg = bot.get_sniper_config(db, mode=state.mode)
    data["sniper_config"] = cfg
    data["strategy_mode"] = cfg.get("strategy_mode", "DEFAULT")
    data["strategy_stats"] = cfg.get("strategy_stats", {})
    data["daemon_telemetry"] = bot.get_daemon_telemetry()
    return data


@router.get("/config")
def get_config(mode: str | None = None, db: Session = Depends(get_db)):
    return bot.get_sniper_config(db, mode=mode)


@router.put("/config")
def update_config(body: SniperConfigUpdateRequest, db: Session = Depends(get_db)):
    try:
        return bot.update_sniper_config(body.model_dump(exclude_unset=True), db=db, allow_while_running=True)
    except ValueError as e:
        return JSONResponse(
            status_code=400,
            content={"error": {"code": "MODE_LOCKED", "message": str(e)}, "detail": str(e)},
        )


@router.get("/activity")
def get_activity(
    tick: bool = Query(default=True),
    force_trade: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    return bot.get_bot_activity(db, tick=tick, force_trade=force_trade)


@router.post("/start")
def start(body: StartBotRequest, db: Session = Depends(get_db)):
    if (body.mode or "").strip().upper() == "LIVE" and not solana_trader.is_live_trading_allowed():
        raise HTTPException(
            status_code=403,
            detail="LIVE trading dikunci. Set SOFIA_LIVE_TRADING_ENABLED=true untuk mengaktifkan.",
        )
    try:
        state = bot.start_bot(
            db,
            body.mode,
            strategy_mode=body.strategy_mode,
            buy_amount_usd=body.buy_amount_usd,
            buy_amount_idr=body.buy_amount_idr,
            max_open_positions=body.max_open_positions,
            slippage_pct=body.slippage_pct,
        )
        data = _row_to_dict(state)
        cfg = bot.get_sniper_config(db, mode=state.mode)
        data["sniper_config"] = cfg
        data["strategy_mode"] = cfg.get("strategy_mode", "DEFAULT")
        data["strategy_stats"] = cfg.get("strategy_stats", {})
        data["daemon_telemetry"] = bot.get_daemon_telemetry()
        return data
    except ValueError as e:
        code = str(e)
        status_code = 400 if code == "LIVE_NOT_CONFIGURED" else 409
        return JSONResponse(
            status_code=status_code,
            content={"error": {"code": code, "message": f"Cannot start bot: {code}"}},
        )


@router.post("/stop")
def stop(db: Session = Depends(get_db)):
    try:
        state = bot.stop_bot(db)
        data = _row_to_dict(state)
        data["sniper_config"] = bot.get_sniper_config()
        data["daemon_telemetry"] = bot.get_daemon_telemetry()
        return data
    except ValueError as e:
        code = str(e)
        return JSONResponse(
            status_code=409,
            content={"error": {"code": code, "message": f"Cannot stop bot: {code}"}},
        )


class EmergencyKillRequest(BaseModel):
    liquidate_all: bool = False
    reason: str = "Operator manual emergency panic kill"


@router.post("/emergency-kill")
@router.post("/panic-kill")
def emergency_kill(body: EmergencyKillRequest = EmergencyKillRequest(), db: Session = Depends(get_db)):
    """
    EMERGENCY PANIC KILL SWITCH:
    1. Immediately engages global solana_trader emergency kill switch, blocking any on-chain trades.
    2. Immediately halts bot execution loop.
    3. Engages V2 supervisor kill switch & revokes live trading authorization.
    4. If liquidate_all is True, triggers immediate panic sell of all open positions.
    """
    from app.services import portfolio

    # 1. Engage global on-chain kill switch immediately
    solana_trader.engage_emergency_kill()

    # 2. Stop bot
    state = bot.stop_bot(db)

    # 3. Engage V2 supervisor kill switch & revoke live authorization
    try:
        from app.v2.core.supervisor import trade_supervisor
        trade_supervisor.engage_kill_switch(reason=body.reason)
    except Exception:
        pass

    try:
        from app.v2.services.live_executor import V2LiveExecutor
        V2LiveExecutor.revoke_live_deployment(reason=body.reason)
    except Exception:
        pass

    # 4. Optional panic sell all
    liquidation_res = None
    if body.liquidate_all:
        try:
            liquidation_res = portfolio.panic_sell_all(db, mode=state.mode)
        except Exception as err:
            liquidation_res = {"error": str(err)}

    data = _row_to_dict(state)
    data["kill_switch_engaged"] = True
    data["live_authorized"] = False
    data["liquidation"] = liquidation_res
    data["message"] = "🚨 TOMBOL DARURAT DIAKTIFKAN: Bot dihentikan seketika dan izin live dicabut!"
    return data

