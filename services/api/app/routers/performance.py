from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.core.security import get_current_user
from app.db.session import get_db
from app.services import performance

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/summary")
def get_summary(mode: str | None = None, db: Session = Depends(get_db)):
    return performance.get_summary(db, mode=mode)


@router.get("/daily-calendar")
def get_daily_calendar(
    mode: str = "PAPER",
    year: int | None = None,
    month: int | None = None,
    wallet_address: str | None = None,
    trade_limit_per_day: int = 500,
    db: Session = Depends(get_db),
):
    return performance.get_daily_calendar(
        db,
        mode=mode,
        year=year,
        month=month,
        trade_limit_per_day=trade_limit_per_day,
        wallet_address=wallet_address,
    )


@router.get("/quant-stats")
def get_quant_stats(mode: str = "PAPER", db: Session = Depends(get_db)):
    stats = performance.get_quantitative_stats(db, mode=mode)
    counterfactual = None
    try:
        from app.services import counterfactual_log
        counterfactual = counterfactual_log.get_counterfactual_summary()
    except Exception:
        counterfactual = None
    return {
        **stats,
        "counterfactual": counterfactual,
    }
