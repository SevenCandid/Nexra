from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import get_db
from app.db.models import LandingEvent, PlatformSetting

router = APIRouter()


class LandingEventCreate(BaseModel):
    event_name: str = Field(..., min_length=2, max_length=80)
    path: Optional[str] = Field(default=None, max_length=255)
    referrer: Optional[str] = Field(default=None, max_length=512)
    metadata: dict = Field(default_factory=dict)


@router.get("/settings")
async def get_public_settings(db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(PlatformSetting).where(PlatformSetting.key == "seasonal_experience")
    )
    setting = result.scalar_one_or_none()
    enabled = True if setting is None else bool((setting.value or {}).get("enabled", True))
    maintenance = await db.execute(select(PlatformSetting).where(PlatformSetting.key == "maintenance_mode"))
    maintenance_setting = maintenance.scalar_one_or_none()
    return {"seasonal_experience": enabled, "maintenance_mode": False if maintenance_setting is None else bool((maintenance_setting.value or {}).get("enabled", False))}


@router.post("/events", status_code=status.HTTP_202_ACCEPTED)
async def capture_landing_event(
    payload: LandingEventCreate,
    db: AsyncSession = Depends(get_db),
):
    allowed_events = {
        "landing_get_started",
        "landing_sign_in",
        "landing_support_us",
    }
    event_name = payload.event_name.strip().lower()
    if event_name not in allowed_events:
        return {"accepted": False}

    db.add(LandingEvent(
        event_name=event_name,
        path=payload.path,
        referrer=payload.referrer,
        event_metadata=payload.metadata,
        created_at=datetime.utcnow(),
    ))
    await db.commit()
    return {"accepted": True}
