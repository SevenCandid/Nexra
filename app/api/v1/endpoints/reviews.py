from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, desc
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.api import deps
from app.db.database import get_db
from app.db.models import ClientReview, User, UserRole

router = APIRouter()

class ReviewCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=2, max_length=500)
    display_name: str | None = Field(default=None, max_length=120)
    role_title: str | None = Field(default=None, max_length=120)
    is_public: bool = False

class ReviewModeration(BaseModel):
    status: str = Field(pattern="^(pending|approved|rejected)$")
    is_public: bool = False
    is_featured: bool = False

@router.post("")
async def create_review(payload: ReviewCreate, db: AsyncSession = Depends(get_db), current_user: User = Depends(deps.get_current_active_user)):
    existing = await db.execute(select(ClientReview).where(ClientReview.user_id == current_user.id).order_by(desc(ClientReview.created_at)))
    latest = existing.scalars().first()
    if latest and (datetime.utcnow() - latest.created_at).days < 30:
        raise HTTPException(status_code=429, detail="You can submit feedback again after 30 days.")
    review = ClientReview(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        rating=payload.rating,
        comment=payload.comment.strip(),
        display_name=payload.display_name.strip() if payload.display_name else None,
        role_title=payload.role_title.strip() if payload.role_title else None,
        is_public=payload.is_public,
    )
    db.add(review)
    await db.commit()
    return {"message": "Thank you for your feedback.", "status": review.status}

@router.get("/featured")
async def get_featured_reviews(limit: int = Query(default=6, ge=1, le=20), db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(ClientReview).where(ClientReview.status == "approved", ClientReview.is_public == True, ClientReview.is_featured == True).order_by(desc(ClientReview.created_at)).limit(limit))
    return [{"rating": r.rating, "comment": r.comment, "display_name": r.display_name, "role_title": r.role_title, "created_at": r.created_at.isoformat()} for r in result.scalars().all()]

@router.get("/admin")
async def list_reviews(db: AsyncSession = Depends(get_db), current_user: User = Depends(deps.get_current_active_superadmin)):
    result = await db.execute(select(ClientReview).options(selectinload(ClientReview.organization), selectinload(ClientReview.user)).order_by(desc(ClientReview.created_at)))
    return [{"id": r.id, "rating": r.rating, "comment": r.comment, "display_name": r.display_name, "role_title": r.role_title, "status": r.status, "is_public": r.is_public, "is_featured": r.is_featured, "created_at": r.created_at.isoformat(), "organization_id": r.organization_id, "user_id": r.user_id, "organization_name": r.organization.name if r.organization else None, "user_name": r.user.full_name if r.user else None, "user_email": r.user.email if r.user else None} for r in result.scalars().all()]

@router.put("/admin/{review_id}")
async def moderate_review(review_id: int, payload: ReviewModeration, db: AsyncSession = Depends(get_db), current_user: User = Depends(deps.get_current_active_superadmin)):
    review = await db.get(ClientReview, review_id)
    if not review:
        raise HTTPException(status_code=404, detail="Review not found")
    review.status = payload.status
    review.is_public = payload.is_public if payload.status == "approved" else False
    review.is_featured = payload.is_featured if review.is_public else False
    await db.commit()
    return {"message": "Review moderation updated."}
