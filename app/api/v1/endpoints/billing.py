"""Billing endpoints — wallet balance, pricing catalog, ledger, top-up, and plan management."""
from decimal import Decimal
from datetime import date, datetime, timedelta, timezone
from typing import Optional
import re
import httpx
import csv
import io
import secrets
from html import escape
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, status, Query
from fastapi.responses import StreamingResponse, HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import desc, func
from sqlalchemy.orm import selectinload, joinedload
from app.api import deps
from app.db.models import User, Wallet, BillingLedger, Organization, UserRole, SubscriptionPlan, PlatformExpense
from app.db.database import get_db
from app.schemas.schemas import (
    BillingLedgerResponse,
    SubscriptionPlanCreate,
    SubscriptionPlanUpdate,
    OrganizationRateUpdate,
)
from app.services.billing_service import billing_service, BillingService
from app.core.config import settings
import logging

logger = logging.getLogger(__name__)
router = APIRouter()

def _invoice_url(token: str) -> str:
    return f"/api/v1/billing/invoices/public/{token}"
PLAN_ALIASES = {
    "custom": "payg",
    "enterprise": "pro"
}

class PlatformExpenseCreate(BaseModel):
    amount: float = Field(gt=0)
    vendor: str = Field(min_length=2, max_length=100)
    expense_type: str = Field(default="provider_credits", max_length=50)
    invoice_reference: Optional[str] = Field(default=None, max_length=150)
    invoice_url: Optional[str] = Field(default=None, max_length=500)
    purchase_date: datetime
    credits_purchased: Optional[int] = Field(default=None, ge=0)
    notes: Optional[str] = Field(default=None, max_length=1000)

class AccountingClassUpdate(BaseModel):
    accounting_class: str = Field(pattern="^(client|internal|test)$")


def _slugify_plan_name(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower()).strip("-")
    return slug or f"plan-{int(datetime.utcnow().timestamp())}"


def _serialize_plan(
    plan: SubscriptionPlan,
    organization_count: Optional[int] = None,
    is_current: Optional[bool] = None,
) -> dict:
    sms_rate_dec = Decimal(str(plan.sms_rate or 0))
    monthly_credits_dec = Decimal(str(plan.monthly_credits or 0))
    estimated_sms = (
        int(monthly_credits_dec / sms_rate_dec)
        if (plan.pricing_model != "payg" and sms_rate_dec > 0 and monthly_credits_dec > 0)
        else 0
    )
    payload = {
        "id": plan.id,
        "slug": plan.slug,
        "name": plan.name,
        "monthly_price": float(plan.monthly_price or 0),
        "monthly_credits": float(monthly_credits_dec),
        "sms_rate": float(sms_rate_dec),
        "estimated_sms": estimated_sms,
        "max_users": plan.max_users,
        "pricing_model": plan.pricing_model,
        "features": plan.features or {},
        "is_active": bool(plan.is_active if plan.is_active is not None else True),
    }
    if organization_count is not None:
        payload["organization_count"] = organization_count
    if is_current is not None:
        payload["is_current"] = is_current
    return payload

@router.get("/balance")
async def get_balance(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Get current organization wallet balance, including SMS count equivalents.

    Rules:
    - PAYG plan: ALL credits (sub + payg) count as PAYG credits at the active PAYG rate (or custom client rate).
    - Paid plan (Starter/Pro/etc.): subscription_credits use the plan rate (or custom client rate);
      payg_credits use the active PAYG rate (or custom client rate if overridden).
    """
    result = await db.execute(
        select(Wallet).where(Wallet.organization_id == current_user.organization_id)
    )
    wallet = result.scalar_one_or_none()

    # Load org plan
    org_stmt = (
        select(Organization)
        .options(selectinload(Organization.plan))
        .where(Organization.id == current_user.organization_id)
    )
    org_res = await db.execute(org_stmt)
    org = org_res.scalar_one_or_none()

    plan = org.plan if org else None
    plan_slug = plan.slug if plan else "payg"
    is_payg = (plan is None or plan_slug == "payg")

    rates = await BillingService.get_effective_org_rates(db, org)
    plan_rate = rates["effective_plan_rate"]
    payg_rate = rates["effective_payg_rate"]
    custom_sms_rate = float(rates["custom_sms_rate"]) if rates["custom_sms_rate"] is not None else None
    has_custom_rate = rates["custom_sms_rate"] is not None

    if not wallet:
        return {
            "balance": 0.00,
            "currency": "GHS",
            "plan_slug": plan_slug,
            "is_payg": is_payg,
            "subscription_credits": 0.00,
            "payg_credits": 0.00,
            "subscription_sms": 0,
            "payg_sms": 0,
            "plan_rate": float(plan_rate),
            "payg_rate": float(payg_rate),
            "custom_sms_rate": custom_sms_rate,
            "has_custom_rate": has_custom_rate,
        }

    sub_credits = Decimal(str(wallet.subscription_credits or 0))
    payg_credits = Decimal(str(wallet.payg_credits or 0))

    if is_payg:
        # On PAYG, ALL credits (including any leftover sub credits) count as PAYG
        effective_payg = sub_credits + payg_credits
        payg_sms = int(effective_payg / payg_rate) if payg_rate > 0 else 0
        return {
            "balance": float(wallet.balance or 0),
            "currency": wallet.currency or "GHS",
            "plan_slug": plan_slug,
            "is_payg": True,
            "subscription_credits": 0.00,
            "payg_credits": float(effective_payg),
            "subscription_sms": 0,
            "payg_sms": payg_sms,
            "plan_rate": float(plan_rate),
            "payg_rate": float(payg_rate),
            "custom_sms_rate": custom_sms_rate,
            "has_custom_rate": has_custom_rate,
        }
    else:
        # On a paid plan: each bucket uses its own rate
        subscription_sms = int(sub_credits / plan_rate) if plan_rate > 0 else 0
        payg_sms = int(payg_credits / payg_rate) if payg_rate > 0 else 0
        return {
            "balance": float(wallet.balance or 0),
            "currency": wallet.currency or "GHS",
            "plan_slug": plan_slug,
            "is_payg": False,
            "subscription_credits": float(sub_credits),
            "payg_credits": float(payg_credits),
            "subscription_sms": subscription_sms,
            "payg_sms": payg_sms,
            "plan_rate": float(plan_rate),
            "payg_rate": float(payg_rate),
            "custom_sms_rate": custom_sms_rate,
            "has_custom_rate": has_custom_rate,
        }


@router.get("/pricing")
async def get_pricing(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """Get the active plan catalog and current organization plan."""
    org_stmt = (
        select(Organization)
        .options(selectinload(Organization.plan))
        .where(Organization.id == current_user.organization_id)
    )
    org_res = await db.execute(org_stmt)
    org = org_res.scalar_one_or_none()

    plans = await BillingService.get_pricing_catalog(db)
    return [
        _serialize_plan(p, is_current=bool(org and org.plan and org.plan.id == p.id))
        for p in plans
    ]

@router.get("/ledger")
async def get_ledger(
    limit: int = Query(50, ge=1, le=200),
    skip: int = Query(0, ge=0),
    start_date: Optional[date] = Query(None, description="Inclusive date in YYYY-MM-DD format"),
    end_date: Optional[date] = Query(None, description="Inclusive date in YYYY-MM-DD format"),
    category: Optional[str] = Query(None, max_length=50),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """Return the complete, paginated client ledger with optional filters."""
    filters = [BillingLedger.organization_id == current_user.organization_id]
    if start_date:
        filters.append(BillingLedger.created_at >= datetime.combine(start_date, datetime.min.time()))
    if end_date:
        # Use an exclusive next-day boundary so the selected end date is complete.
        filters.append(BillingLedger.created_at < datetime.combine(end_date + timedelta(days=1), datetime.min.time()))
    if category:
        filters.append(BillingLedger.category == category)

    total_result = await db.execute(select(func.count(BillingLedger.id)).where(*filters))
    total = total_result.scalar() or 0
    query = (
        select(BillingLedger)
        .where(*filters)
        .order_by(BillingLedger.created_at.desc(), BillingLedger.id.desc())
        .offset(skip)
        .limit(limit)
    )

    result = await db.execute(query)
    ledger = result.scalars().all()
    # Older top-up rows predate public invoices. Give them a token when they are
    # first viewed so the complete client history can be invoiced as well.
    changed = False
    for entry in ledger:
        if entry.category == "topup":
            details = dict(entry.extra_data or {})
            if not details.get("invoice_token"):
                details["invoice_token"] = secrets.token_urlsafe(24)
                details["invoice_number"] = f"CF-{entry.created_at.strftime('%Y%m%d')}-{entry.id:06d}"
                entry.extra_data = details
                changed = True
    if changed:
        await db.commit()
    return {
        "items": ledger,
        "total": total,
        "limit": limit,
        "skip": skip,
    }

@router.get("/usage-milestones")
async def get_usage_milestones(db: AsyncSession = Depends(get_db), current_user: User = Depends(deps.get_current_active_user)):
    """Return lightweight usage milestones and an upgrade suggestion for the client dashboard."""
    from app.db.models import SMSMessage
    sent_result = await db.execute(select(func.count(SMSMessage.id)).where(SMSMessage.organization_id == current_user.organization_id))
    sent = int(sent_result.scalar() or 0)
    milestones = [100, 500, 1000, 2500, 5000, 10000]
    reached = max([m for m in milestones if sent >= m], default=0)
    next_milestone = next((m for m in milestones if sent < m), milestones[-1])
    return {"messages_sent": sent, "milestone": reached, "next_milestone": next_milestone, "progress": min(100, round((sent / next_milestone) * 100)) if next_milestone else 100, "suggest_upgrade": sent >= 500 and current_user.organization_id is not None}

@router.get("/invoices/public/{token}", response_class=HTMLResponse, include_in_schema=False)
async def view_public_invoice(token: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(BillingLedger, Organization)
        .join(Organization, BillingLedger.organization_id == Organization.id)
        .where(BillingLedger.category == "topup", BillingLedger.extra_data["invoice_token"].as_string() == token)
    )
    row = result.first()
    if not row:
        raise HTTPException(status_code=404, detail="Invoice not found")
    ledger, organization = row
    details = ledger.extra_data or {}
    invoice_number = details.get("invoice_number") or f"CF-{ledger.id:06d}"
    pdf_url = f"{_invoice_url(token)}/pdf"
    logo_url = f"{settings.FRONTEND_URL.rstrip('/')}/assets/coforme%20full_dark.png"
    return HTMLResponse(f"""<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invoice {escape(invoice_number)} | COFORME</title><style>body{{margin:0;background:#f3f6fb;color:#111827;font:16px Arial,sans-serif}}main{{max-width:720px;margin:40px auto;padding:20px}}.card{{background:#fff;border-radius:22px;padding:38px;box-shadow:0 12px 40px #102a3818}}.brand{{display:block;width:190px;height:auto;object-fit:contain}}.eyebrow{{color:#2453d4;font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase}}.muted{{color:#64748b}}.row{{display:flex;justify-content:space-between;gap:20px;border-bottom:1px solid #e5e7eb;padding:15px 0}}.total{{font-size:30px;font-weight:800;color:#2453d4}}a{{display:inline-block;background:#2453d4;color:#fff;padding:13px 20px;border-radius:12px;text-decoration:none;font-weight:700;margin-top:22px}}.footer{{margin-top:42px;padding-top:18px;border-top:1px solid #e5e7eb;color:#64748b;font-size:12px;display:flex;justify-content:space-between;gap:16px}}.footer a{{margin:0;padding:0;background:none;color:#2453d4}}@media(max-width:520px){{main{{margin:10px auto;padding:10px}}.card{{padding:24px 20px}}.row{{font-size:14px}}.footer{{display:block;line-height:1.8}}}}</style></head><body><main><section class="card"><img class="brand" src="{logo_url}" alt="COFORME logo"><p class="eyebrow">Payment invoice</p><h1>Thank you for using COFORME.</h1><p class="muted">Your wallet top-up has been successfully recorded and is ready to support your next campaign.</p><div class="row"><span>Invoice number</span><strong>{escape(invoice_number)}</strong></div><div class="row"><span>Organization</span><strong>{escape(organization.name or 'COFORME client')}</strong></div><div class="row"><span>Date and time</span><strong>{escape(ledger.created_at.strftime('%d %b %Y, %H:%M UTC'))}</strong></div><div class="row"><span>Status</span><strong style="color:#059669">PAID</strong></div><div class="row"><span>Payment reference</span><strong>{escape(ledger.reference_id or '—')}</strong></div><p class="total">GH₵ {float(ledger.amount):,.2f}</p><a href="{pdf_url}">Download PDF invoice</a><div class="footer"><span>Authorized by <strong>COFORME</strong></span><span>Powered by <a href="https://veroseven.netlify.app" target="_blank" rel="noreferrer">VeroSeven</a></span></div></section></main></body></html>""", headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"})

@router.get("/invoices/public/{token}/pdf", include_in_schema=False)
async def download_public_invoice(token: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(BillingLedger, Organization)
        .join(Organization, BillingLedger.organization_id == Organization.id)
        .where(BillingLedger.category == "topup", BillingLedger.extra_data["invoice_token"].as_string() == token)
    )
    row = result.first()
    if not row:
        raise HTTPException(status_code=404, detail="Invoice not found")
    ledger, organization = row
    details = ledger.extra_data or {}
    invoice_number = details.get("invoice_number") or f"CF-{ledger.id:06d}"
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    output = io.BytesIO()
    doc = SimpleDocTemplate(output, pagesize=A4, rightMargin=24 * mm, leftMargin=24 * mm, topMargin=24 * mm, bottomMargin=24 * mm)
    styles = getSampleStyleSheet()
    logo_path = Path(__file__).resolve().parents[4] / "nexra-dashboard" / "assets" / "coforme full_dark.png"
    logo = Image(str(logo_path), width=48 * mm, height=16 * mm) if logo_path.exists() else Paragraph("<font color='#2453D4' size='22'><b>coforme</b></font>", styles["BodyText"])
    header = Table([[logo, Paragraph("<font color='#64748B' size='10'>PAYMENT INVOICE</font><br/><font color='#111827' size='18'><b>Thank you for using COFORME.</b></font>", styles["BodyText"])]], colWidths=[62 * mm, 91 * mm])
    header.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("ALIGN", (1, 0), (1, 0), "RIGHT"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    story = [header, Spacer(1, 8 * mm), Paragraph("Your wallet top-up has been successfully recorded and is ready to support your next campaign.", styles["BodyText"]), Spacer(1, 8 * mm)]
    rows = [["Invoice number", invoice_number], ["Organization", organization.name or "COFORME client"], ["Date and time", ledger.created_at.strftime("%d %b %Y, %H:%M UTC")], ["Status", "PAID"], ["Payment reference", ledger.reference_id or "—"], ["Amount", f"GHS {float(ledger.amount):,.2f}"]]
    table = Table(rows, colWidths=[48 * mm, 105 * mm], repeatRows=0)
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), .4, colors.HexColor("#dbe3f0")), ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f3f6fb")), ("TEXTCOLOR", (0, 0), (0, -1), colors.HexColor("#475569")), ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"), ("PADDING", (0, 0), (-1, -1), 10)]))
    footer = Table([[Paragraph("<font color='#2453D4'><b>Authorized by COFORME</b></font>", styles["BodyText"]), Paragraph("<font color='#64748B'>Powered by VeroSeven</font>", styles["BodyText"])]], colWidths=[76 * mm, 77 * mm])
    footer.setStyle(TableStyle([("ALIGN", (0, 0), (0, 0), "LEFT"), ("ALIGN", (1, 0), (1, 0), "RIGHT"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LINEABOVE", (0, 0), (-1, -1), .5, colors.HexColor("#dbe3f0")), ("TOPPADDING", (0, 0), (-1, -1), 10), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
    story.append(table); story.append(Spacer(1, 9 * mm)); story.append(Paragraph("We appreciate you choosing COFORME.", styles["BodyText"])); story.append(Spacer(1, 12 * mm)); story.append(footer)
    doc.build(story); output.seek(0)
    return StreamingResponse(output, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{invoice_number}.pdf"', "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"})

@router.post("/topup")
async def topup_wallet(
    amount: float,
    organization_id: int = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_platform_manager)
):
    """
    SUPERADMIN ONLY — Manual wallet top-up for testing/support.
    Real user top-ups go through POST /payments/verify (Paystack).
    """
    target_org = organization_id or current_user.organization_id
    await billing_service.add_payg_credits(
        db,
        target_org,
        Decimal(str(amount)),
        f"MANUAL-TOPUP-{datetime.utcnow().timestamp()}",
        current_user.id,
        ledger_category="admin_adjustment",
    )
    return {"message": f"Successfully added {amount} GHS credits to org {target_org}."}

@router.post("/admin/adjust-balance")
async def admin_adjust_balance(
    organization_id: int,
    amount: float,
    description: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_platform_manager)
):
    """
    Superadmin only: Manually adjust any organization's wallet balance.
    Positive amount adds credit, negative amount subtracts.
    """
    if amount >= 0:
        await billing_service.add_payg_credits(
            db, organization_id, Decimal(str(amount)), description, current_user.id,
            ledger_category="admin_adjustment"
        )
    else:
        # Subtracting credits (negative adjustment)
        success = await billing_service.use_credits(
            db, organization_id, Decimal(str(abs(amount))), description
        )
        if not success:
            raise HTTPException(
                status_code=400,
                detail="Insufficient funds in organization wallet to perform deduction."
            )

    await deps.log_admin_action(
        db, current_user, "adjust_balance", "organization",
        str(organization_id), {"amount": amount, "description": description}
    )
    await db.commit()
    
    try:
        from app.core.websocket import manager
        await manager.broadcast_to_org(organization_id, {"type": "balance_updated"})
    except Exception as e:
        import logging
        logging.getLogger(__name__).warning(f"WS broadcast failed: {e}")

@router.post("/admin/expenses", status_code=status.HTTP_201_CREATED)
async def create_platform_expense(
    payload: PlatformExpenseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin),
):
    expense = PlatformExpense(
        amount=Decimal(str(payload.amount)),
        vendor=payload.vendor.strip(),
        expense_type=payload.expense_type.strip().lower(),
        invoice_reference=payload.invoice_reference,
        invoice_url=payload.invoice_url,
        purchase_date=payload.purchase_date.replace(tzinfo=None),
        credits_purchased=payload.credits_purchased,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(expense)
    await deps.log_admin_action(db, current_user, "create_platform_expense", "platform_expense", None, {
        "amount": payload.amount, "vendor": payload.vendor, "invoice_reference": payload.invoice_reference,
    })
    await db.commit()
    await db.refresh(expense)
    return {"id": expense.id, "message": "Platform expense recorded successfully."}

@router.get("/admin/expenses")
async def list_platform_expenses(
    days: int = Query(default=3650, ge=1, le=36500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin),
):
    cutoff = datetime.utcnow() - timedelta(days=days)
    result = await db.execute(select(PlatformExpense).where(PlatformExpense.purchase_date >= cutoff).order_by(desc(PlatformExpense.purchase_date)))
    expenses = result.scalars().all()
    return [{
        "id": e.id, "amount": float(e.amount), "currency": e.currency, "vendor": e.vendor,
        "expense_type": e.expense_type, "invoice_reference": e.invoice_reference, "invoice_url": e.invoice_url,
        "purchase_date": e.purchase_date.isoformat(), "credits_purchased": e.credits_purchased, "notes": e.notes,
    } for e in expenses]

@router.put("/admin/organizations/{organization_id}/accounting-class")
async def update_accounting_class(
    organization_id: int,
    payload: AccountingClassUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin),
):
    organization = await db.get(Organization, organization_id)
    if not organization:
        raise HTTPException(status_code=404, detail="Organization not found")
    organization.accounting_class = payload.accounting_class
    await deps.log_admin_action(db, current_user, "update_accounting_class", "organization", str(organization_id), payload.model_dump())
    await db.commit()
    return {"organization_id": organization_id, "accounting_class": organization.accounting_class}

@router.post("/admin/assign-plan")
async def assign_org_plan(
    org_id: int,
    plan_slug: str = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_platform_manager)
):
    """Manually assign or cancel a plan for an organization (Admin only)."""
    result = await db.execute(select(Organization).where(Organization.id == org_id))
    organization = result.scalar_one_or_none()
    if not organization:
        raise HTTPException(status_code=404, detail="Organization not found")

    plans = await BillingService.ensure_pricing_catalog(db)
    default_plan = plans["payg"]

    if not plan_slug or plan_slug.lower() == "none" or plan_slug.lower() == "cancel":
        refund_amount = await billing_service.cancel_subscription(
            db, org_id, current_user.id
        )

        await deps.log_admin_action(
            db, current_user, "cancel_plan", "organization",
            str(org_id), {"refund_amount": float(refund_amount)}
        )
        await db.commit()
        
        try:
            from app.core.websocket import manager
            await manager.broadcast_to_org(org_id, {"type": "plan_updated"})
        except Exception as e:
            import logging
            logging.getLogger(__name__).warning(f"WS broadcast failed: {e}")
            
        return {
            "message": (
                "Plan reset to Pay As You Go successfully. "
                "Remaining subscription value was refunded to the wallet."
            ),
            "refund_amount": float(refund_amount),
        }

    normalized_slug = PLAN_ALIASES.get(plan_slug.lower().strip(), plan_slug.lower().strip())
    plan_res = await db.execute(
        select(SubscriptionPlan).where(SubscriptionPlan.slug == normalized_slug)
    )
    plan = plan_res.scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    organization.plan_id = plan.id
    await db.commit()

    # Expire only the organization to force reloading the updated plan relationship
    db.expire(organization)

    # Grant the plan's monthly subscription credits immediately on manual assignment.
    try:
        await billing_service.renew_subscription_credits(db, org_id)
    except Exception as e:
        import logging
        logging.getLogger(__name__).error(
            f"assign_org_plan: credit grant failed for org {org_id}: {e}", exc_info=True
        )
        raise HTTPException(
            status_code=500,
            detail=(
                f"Plan '{plan_slug}' was assigned, but subscription credits could not be "
                f"granted automatically. Please adjust the wallet manually. Error: {str(e)}"
            )
        )

    await deps.log_admin_action(
        db, current_user, "assign_plan", "organization",
        str(org_id), {"plan_slug": plan.slug}
    )
    await db.commit()
    
    try:
        from app.core.websocket import manager
        await manager.broadcast_to_org(org_id, {"type": "plan_updated"})
    except Exception as e:
        import logging
        logging.getLogger(__name__).warning(f"WS broadcast failed: {e}")
        
    return {
        "message": (
            f"Plan {plan.name} assigned successfully and monthly subscription credits granted."
        )
    }


@router.post("/buy-plan")
async def buy_plan(
    plan_slug: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """Purchase a subscription plan and assign it to the current organization."""
    await BillingService.ensure_pricing_catalog(db)
    normalized_slug = PLAN_ALIASES.get(plan_slug.lower().strip(), plan_slug.lower().strip())
    try:
        result = await billing_service.replace_subscription(
            db=db,
            organization_id=current_user.organization_id,
            target_plan_slug=normalized_slug,
            user_id=current_user.id,
        )
    except ValueError as exc:
        detail = str(exc)
        if detail == "Organization not found" or detail == "Wallet not found":
            raise HTTPException(status_code=404, detail=detail)
        if detail.startswith("Insufficient wallet balance"):
            raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=detail)
        if detail == "This plan is currently unavailable":
            raise HTTPException(status_code=400, detail=detail)
        if detail == "Plan not found":
            raise HTTPException(status_code=404, detail=detail)
        if detail == "This plan is already active":
            raise HTTPException(status_code=409, detail=detail)
        if detail == "Pay As You Go does not require a subscription purchase":
            return {"message": "Pay As You Go is already the default plan. Top up your wallet to send SMS."}
        raise HTTPException(status_code=400, detail=detail)
    except Exception:
        logger.exception("Unable to purchase plan %s for org %s", normalized_slug, current_user.organization_id)
        raise HTTPException(status_code=500, detail="Unable to complete subscription purchase.")

    plan = result["plan"]
    return {
        "message": (
            f"{plan.name} activated successfully. "
            f"GH₵ {Decimal(str(result['refund_amount'])):.2f} refunded from the previous subscription."
        ),
        "wallet_balance": float(result["wallet_balance"]),
        "subscription_credits": float(result["subscription_credits"]),
        "refund_amount": float(result["refund_amount"]),
        "purchase_amount": float(result["purchase_amount"]),
    }


@router.post("/cancel-plan")
async def cancel_plan(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user),
):
    """Cancel the current paid plan and refund its unused subscription value."""
    try:
        refund_amount = await billing_service.cancel_subscription(
            db=db,
            organization_id=current_user.organization_id,
            user_id=current_user.id,
        )
    except ValueError as exc:
        detail = str(exc)
        if detail in {"Organization not found", "Wallet not found", "Pay As You Go plan not found"}:
            raise HTTPException(status_code=404, detail=detail)
        raise HTTPException(status_code=400, detail=detail)
    except Exception:
        logger.exception("Unable to cancel plan for org %s", current_user.organization_id)
        raise HTTPException(status_code=500, detail="Unable to cancel subscription plan.")

    return {
        "message": (
            "Plan cancelled successfully. "
            f"GH₵ {Decimal(str(refund_amount)):.2f} for unused credits was refunded to your wallet."
        ),
        "refund_amount": float(refund_amount),
    }


@router.get("/admin/plans")
async def list_admin_plans(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin)
):
    """List all subscription plans (active and inactive) with organization counts."""
    plans = await BillingService.get_pricing_catalog(db, include_inactive=True)
    counts_res = await db.execute(
        select(Organization.plan_id, func.count(Organization.id))
        .group_by(Organization.plan_id)
    )
    org_counts = {row[0]: int(row[1]) for row in counts_res.all()}
    return [
        _serialize_plan(p, organization_count=org_counts.get(p.id, 0))
        for p in plans
    ]


@router.post("/admin/plans", status_code=status.HTTP_201_CREATED)
async def create_admin_plan(
    payload: SubscriptionPlanCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin)
):
    """SUPERADMIN ONLY: Create a new subscription plan."""
    await BillingService.ensure_pricing_catalog(db)

    name = payload.name.strip()
    slug = _slugify_plan_name(payload.slug or name)

    existing = await db.execute(
        select(SubscriptionPlan).where(
            (SubscriptionPlan.slug == slug) | (func.lower(SubscriptionPlan.name) == name.lower())
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=400,
            detail=f"A plan with name '{name}' or slug '{slug}' already exists."
        )

    monthly_price = Decimal(str(payload.monthly_price))
    monthly_credits = (
        Decimal(str(payload.monthly_credits))
        if payload.monthly_credits is not None
        else (Decimal("0.00") if payload.pricing_model == "payg" else monthly_price)
    )
    sms_rate = Decimal(str(payload.sms_rate))

    features = {
        "tps_limit": payload.tps_limit,
        "api_access": payload.api_access,
        "webhook_support": payload.webhook_support,
    }
    if payload.subtitle is not None:
        features["subtitle"] = payload.subtitle.strip()
    if payload.highlights is not None:
        features["highlights"] = [h.strip() for h in payload.highlights if h and h.strip()]

    plan = SubscriptionPlan(
        name=name,
        slug=slug,
        monthly_price=monthly_price,
        sms_rate=sms_rate,
        monthly_credits=monthly_credits,
        max_users=payload.max_users,
        pricing_model=payload.pricing_model,
        payg_rate_multiplier=Decimal("1.0"),
        features=features,
        is_active=payload.is_active,
    )
    db.add(plan)
    await db.flush()

    await deps.log_admin_action(
        db,
        current_user,
        "create_plan",
        "subscription_plan",
        str(plan.id),
        {
            "name": plan.name,
            "slug": plan.slug,
            "monthly_price": float(monthly_price),
            "monthly_credits": float(monthly_credits),
            "sms_rate": float(sms_rate),
        },
    )
    await db.commit()
    await db.refresh(plan)
    return _serialize_plan(plan, organization_count=0)


@router.put("/admin/plans/{plan_id}")
async def update_admin_plan(
    plan_id: int,
    payload: SubscriptionPlanUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin)
):
    """SUPERADMIN ONLY: Edit a plan's SMS rate, price, credits, limits, or status."""
    plan = await db.get(SubscriptionPlan, plan_id)
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    if payload.name is not None:
        new_name = payload.name.strip()
        dup = await db.execute(
            select(SubscriptionPlan).where(
                func.lower(SubscriptionPlan.name) == new_name.lower(),
                SubscriptionPlan.id != plan_id
            )
        )
        if dup.scalar_one_or_none():
            raise HTTPException(status_code=400, detail=f"Plan name '{new_name}' is already in use.")
        plan.name = new_name

    old_rate = float(plan.sms_rate or 0)
    old_price = float(plan.monthly_price or 0)

    if payload.monthly_price is not None:
        plan.monthly_price = Decimal(str(payload.monthly_price))
    if payload.sms_rate is not None:
        plan.sms_rate = Decimal(str(payload.sms_rate))
    if payload.monthly_credits is not None:
        plan.monthly_credits = Decimal(str(payload.monthly_credits))
    if payload.max_users is not None:
        plan.max_users = payload.max_users
    if payload.pricing_model is not None and plan.slug != "payg":
        plan.pricing_model = payload.pricing_model
    if payload.is_active is not None:
        if plan.slug == "payg" and not payload.is_active:
            raise HTTPException(status_code=400, detail="Default Pay As You Go plan cannot be deactivated.")
        plan.is_active = payload.is_active

    features = dict(plan.features or {})
    if payload.tps_limit is not None:
        features["tps_limit"] = payload.tps_limit
    if payload.api_access is not None:
        features["api_access"] = payload.api_access
    if payload.webhook_support is not None:
        features["webhook_support"] = payload.webhook_support
    if payload.subtitle is not None:
        features["subtitle"] = payload.subtitle.strip()
    if payload.highlights is not None:
        features["highlights"] = [h.strip() for h in payload.highlights if h and h.strip()]
    plan.features = features

    await deps.log_admin_action(
        db,
        current_user,
        "update_plan",
        "subscription_plan",
        str(plan.id),
        {
            "slug": plan.slug,
            "old_sms_rate": old_rate,
            "new_sms_rate": float(plan.sms_rate or 0),
            "old_monthly_price": old_price,
            "new_monthly_price": float(plan.monthly_price or 0),
            "monthly_credits": float(plan.monthly_credits or 0),
        },
    )
    await db.commit()
    await db.refresh(plan)

    org_count_res = await db.execute(
        select(func.count(Organization.id)).where(Organization.plan_id == plan.id)
    )
    org_count = int(org_count_res.scalar() or 0)
    return _serialize_plan(plan, organization_count=org_count)


@router.delete("/admin/plans/{plan_id}")
async def delete_admin_plan(
    plan_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin)
):
    """SUPERADMIN ONLY: Delete a custom subscription plan if no organizations are using it."""
    plan = await db.get(SubscriptionPlan, plan_id)
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    if plan.slug == "payg":
        raise HTTPException(status_code=400, detail="The default Pay As You Go plan cannot be deleted.")

    org_count_res = await db.execute(
        select(func.count(Organization.id)).where(Organization.plan_id == plan.id)
    )
    org_count = int(org_count_res.scalar() or 0)
    if org_count > 0:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot delete plan '{plan.name}' because {org_count} organization(s) are currently assigned to it. Reassign them or deactivate the plan instead."
        )

    plan_name = plan.name
    plan_slug = plan.slug
    await db.delete(plan)
    await deps.log_admin_action(
        db,
        current_user,
        "delete_plan",
        "subscription_plan",
        str(plan_id),
        {"name": plan_name, "slug": plan_slug},
    )
    await db.commit()
    return {"message": f"Plan '{plan_name}' deleted successfully."}


@router.put("/admin/organizations/{org_id}/rate")
async def set_organization_custom_rate(
    org_id: int,
    payload: OrganizationRateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_superadmin)
):
    """SUPERADMIN ONLY: Set or clear a per-organization custom SMS rate override."""
    org_res = await db.execute(
        select(Organization)
        .options(selectinload(Organization.plan))
        .where(Organization.id == org_id)
    )
    organization = org_res.scalar_one_or_none()
    if not organization:
        raise HTTPException(status_code=404, detail="Organization not found")

    old_rate = float(organization.custom_sms_rate) if organization.custom_sms_rate is not None else None
    if payload.custom_sms_rate is None:
        organization.custom_sms_rate = None
    else:
        organization.custom_sms_rate = Decimal(str(payload.custom_sms_rate))

    await deps.log_admin_action(
        db,
        current_user,
        "set_org_custom_rate",
        "organization",
        str(org_id),
        {
            "organization_name": organization.name,
            "old_custom_sms_rate": old_rate,
            "new_custom_sms_rate": float(organization.custom_sms_rate) if organization.custom_sms_rate is not None else None,
        },
    )
    await db.commit()
    await db.refresh(organization, attribute_names=["plan"])

    rates = await BillingService.get_effective_org_rates(db, organization)

    try:
        from app.core.websocket import manager
        await manager.broadcast_to_org(org_id, {"type": "plan_updated"})
    except Exception as e:
        logger.warning(f"WS broadcast failed: {e}")

    return {
        "organization_id": organization.id,
        "organization_name": organization.name,
        "plan_slug": organization.plan.slug if organization.plan else "payg",
        "plan_rate": float(rates["default_plan_rate"]),
        "custom_sms_rate": float(rates["custom_sms_rate"]) if rates["custom_sms_rate"] is not None else None,
        "effective_sms_rate": float(rates["effective_plan_rate"]),
        "message": (
            f"Custom SMS rate updated to GH₵ {float(rates['custom_sms_rate']):.4f} for {organization.name}."
            if rates["custom_sms_rate"] is not None
            else f"Custom rate cleared for {organization.name}. Reverted to plan rate."
        ),
    }


@router.get("/admin/transactions")
async def get_admin_transactions(
    days: int = Query(default=30, ge=1, le=3650, description="Number of days to look back"),
    all_time: bool = Query(default=False, description="Fetch all transactions regardless of date"),
    start_date: Optional[str] = Query(default=None, description="ISO format start date"),
    end_date: Optional[str] = Query(default=None, description="ISO format end date"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    SUPERADMIN ONLY — Unified transaction ledger combining:
    1. All Paystack payments fetched live from the Paystack API.
    2. All admin-sourced ledger entries (manual top-ups, balance adjustments,
       plan assignments, subscription renewals) stored in our database.
    Pass all_time=true to bypass the date filter entirely.
    """
    if current_user.role != UserRole.SUPERADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Superadmin access required."
        )

    since = None
    until = None
    since_str = None
    until_str = None

    if start_date or end_date:
        if start_date:
            try:
                since = datetime.fromisoformat(start_date.replace("Z", "+00:00"))
                since_str = since.isoformat()
            except ValueError:
                pass
        if end_date:
            try:
                until = datetime.fromisoformat(end_date.replace("Z", "+00:00"))
                until_str = until.isoformat()
            except ValueError:
                pass
    elif not all_time:
        since = datetime.now(timezone.utc) - timedelta(days=days)
        since_str = since.isoformat()

    paystack_transactions = []
    paystack_error = None

    # --- 1. Fetch from Paystack API ---
    if settings.PAYSTACK_SECRET_KEY:
        try:
            params: dict = {"perPage": 100}
            if since_str:
                params["from"] = since_str
            if until_str:
                params["to"] = until_str
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    "https://api.paystack.co/transaction",
                    headers={"Authorization": f"Bearer {settings.PAYSTACK_SECRET_KEY}"},
                    params=params
                )
                if resp.status_code == 200:
                    data = resp.json()
                    for tx in data.get("data", []):
                        paystack_transactions.append({
                            "source": "paystack",
                            "id": f"ps-{tx.get('id')}",
                            "reference": tx.get("reference"),
                            "amount": tx.get("amount", 0) / 100,  # convert pesewas → GHS
                            "currency": tx.get("currency", "GHS"),
                            "status": tx.get("status", "").lower(),
                            "type": "credit",
                            "category": "paystack_topup",
                            "customer_email": tx.get("customer", {}).get("email"),
                            "customer_name": (
                                tx.get("customer", {}).get("first_name", "") + " " +
                                tx.get("customer", {}).get("last_name", "")
                            ).strip() or None,
                            "description": f"Paystack payment — {tx.get('reference')}",
                            "created_at": tx.get("created_at"),
                            "organization_id": None,
                            "organization_name": None,
                            "gateway_channel": tx.get("channel"),
                        })
                else:
                    paystack_error = f"Paystack API error: HTTP {resp.status_code}"
                    logger.warning(paystack_error)
        except Exception as e:
            paystack_error = f"Could not reach Paystack: {str(e)}"
            logger.error(paystack_error)
    else:
        paystack_error = "PAYSTACK_SECRET_KEY not configured."

    # --- 2. Fetch wallet ledger entries, avoiding duplicate Paystack rows ---
    admin_categories = ["topup", "admin_adjustment", "manual_deduction", "subscription_renewal", "plan_purchase"]
    ledger_filters = [BillingLedger.category.in_(admin_categories)]
    if since:
        ledger_filters.append(BillingLedger.created_at >= since.replace(tzinfo=None))
    if until:
        ledger_filters.append(BillingLedger.created_at <= until.replace(tzinfo=None))

    ledger_stmt = (
        select(BillingLedger, Organization.name.label("org_name"))
        .join(Organization, BillingLedger.organization_id == Organization.id)
        .where(*ledger_filters)
        .order_by(desc(BillingLedger.created_at))
        .limit(2000)
    )
    ledger_result = await db.execute(ledger_stmt)
    ledger_rows = ledger_result.all()

    db_transactions = []
    paystack_references = {tx.get("reference") for tx in paystack_transactions}
    for ledger, org_name in ledger_rows:
        reference = ledger.reference_id or f"LEDGER-{ledger.id}"
        if ledger.category == "topup" and reference in paystack_references:
            continue
        source = "paystack" if ledger.category == "topup" and ledger.reference_type == "payment" and reference in paystack_references else "admin"
        db_transactions.append({
            "source": source,
            "id": f"db-{ledger.id}",
            "reference": reference,
            "amount": float(ledger.amount),
            "currency": "GHS",
            "status": "success",
            "type": ledger.type if isinstance(ledger.type, str) else ledger.type.value,
            "category": "paystack_topup" if source == "paystack" else ledger.category,
            "customer_email": None,
            "customer_name": None,
            "description": ledger.description,
            "created_at": ledger.created_at.isoformat() if ledger.created_at else None,
            "organization_id": ledger.organization_id,
            "organization_name": org_name,
            "gateway_channel": "manual",
            "credit_source": ledger.credit_source,
            "balance_after": float(ledger.balance_after) if ledger.balance_after is not None else None,
        })

    expense_result = await db.execute(
        select(PlatformExpense)
        .where(PlatformExpense.purchase_date >= (since.replace(tzinfo=None) if since else datetime.min))
        .where(PlatformExpense.purchase_date <= (until.replace(tzinfo=None) if until else datetime.max))
        .order_by(desc(PlatformExpense.purchase_date))
    )
    expense_transactions = [{
        "source": "platform", "id": f"expense-{e.id}", "reference": e.invoice_reference or f"EXPENSE-{e.id}",
        "amount": float(e.amount), "currency": e.currency, "status": "success", "type": "debit",
        "category": "platform_expense", "customer_email": None, "customer_name": None,
        "description": f"{e.vendor} — {e.expense_type}", "created_at": e.purchase_date.isoformat(),
        "organization_id": None, "organization_name": None, "gateway_channel": e.vendor,
        "invoice_url": e.invoice_url, "credits_purchased": e.credits_purchased, "notes": e.notes,
    } for e in expense_result.scalars().all()]

    # --- 3. Merge & sort by date ---
    all_transactions = paystack_transactions + db_transactions + expense_transactions
    all_transactions.sort(key=lambda x: x.get("created_at") or "", reverse=True)

    return {
        "transactions": all_transactions,
        "paystack_count": len(paystack_transactions),
        "admin_count": len(db_transactions),
        "total": len(all_transactions),
        "days": days,
        "all_time": all_time,
        "since": since_str,
        "paystack_error": paystack_error,
        "expense_count": len(expense_transactions),
    }

@router.get("/admin/transactions/export")
async def export_admin_transactions(
    days: int = Query(default=30, ge=1, le=3650),
    all_time: bool = Query(default=False),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user),
):
    """Export the same reconciled ledger shown in the admin UI as CSV."""
    data = await get_admin_transactions(days, all_time, start_date, end_date, db, current_user)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Date", "Source", "Category", "Direction", "Amount (GHS)", "Status",
        "Reference", "Organization", "Description", "Channel",
    ])
    for tx in data["transactions"]:
        writer.writerow([
            tx.get("created_at"), tx.get("source"), tx.get("category"), tx.get("type"),
            tx.get("amount"), tx.get("status"), tx.get("reference"),
            tx.get("organization_name") or "", tx.get("description") or "", tx.get("gateway_channel") or "",
        ])
    filename = f"coforme-financial-ledger-{datetime.utcnow().strftime('%Y%m%d-%H%M%S')}.csv"
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
