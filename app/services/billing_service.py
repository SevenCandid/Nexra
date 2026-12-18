import logging
import secrets
from decimal import Decimal
from datetime import datetime, timedelta
from typing import Optional, Tuple, List, Dict
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import update
from sqlalchemy.orm import selectinload
from app.db.models import (
    Organization, Wallet, BillingLedger, SMSMessage, NetworkPricing,
    SubscriptionPlan, LedgerType, MessageStatus, User, UserRole, Notification, PlatformSetting
)
from app.core.config import settings

logger = logging.getLogger(__name__)

class BillingService:
    """Core billing service for credit-based SMS charging."""

    PROVIDER_CREDIT_KEY = "provider_credit_tracking"

    @staticmethod
    def _provider_defaults():
        return {"balance": 0, "total_purchased": 0, "total_consumed": 0, "total_reversed": 0, "threshold": 500, "purchases": []}

    @staticmethod
    async def get_provider_credit_state(db: AsyncSession) -> dict:
        result = await db.execute(select(PlatformSetting).where(PlatformSetting.key == BillingService.PROVIDER_CREDIT_KEY))
        setting = result.scalar_one_or_none()
        state = BillingService._provider_defaults()
        if setting and isinstance(setting.value, dict): state.update(setting.value)
        return state

    @staticmethod
    async def check_provider_capacity(db: AsyncSession, units: int) -> tuple[bool, int]:
        state = await BillingService.get_provider_credit_state(db)
        return int(state.get("balance", 0)) >= int(units), int(state.get("balance", 0))

    @staticmethod
    async def consume_provider_credits(db: AsyncSession, units: int, reference: str) -> dict:
        result = await db.execute(select(PlatformSetting).where(PlatformSetting.key == BillingService.PROVIDER_CREDIT_KEY).with_for_update())
        setting = result.scalar_one_or_none()
        if setting is None:
            setting = PlatformSetting(key=BillingService.PROVIDER_CREDIT_KEY, value=BillingService._provider_defaults())
            db.add(setting); await db.flush()
        state = BillingService._provider_defaults(); state.update(setting.value or {})
        state["balance"] = int(state.get("balance", 0)) - int(units)
        state["total_consumed"] = int(state.get("total_consumed", 0)) + int(units)
        state["last_consumption"] = {"units": int(units), "reference": reference, "at": datetime.utcnow().isoformat()}
        threshold = int(state.get("threshold", 500))
        if state["balance"] <= threshold:
            last_alert = state.get("last_low_alert_at")
            should_alert = True
            if last_alert:
                try:
                    should_alert = datetime.utcnow() - datetime.fromisoformat(last_alert) >= timedelta(hours=24)
                except (TypeError, ValueError):
                    pass
            if should_alert:
                users_result = await db.execute(
                    select(User).where(
                        User.role.in_([UserRole.SUPERADMIN, UserRole.STAFF]),
                        User.is_active == True,
                    )
                )
                for admin in users_result.scalars().all():
                    if admin.organization_id is not None:
                        db.add(Notification(
                            title="Provider credits are low",
                            message=f"Estimated Arkesel balance is {state['balance']:,} SMS credits, at or below the {threshold:,} credit threshold.",
                            type="warning",
                            link="admin.html#/admin-transactions",
                            user_id=admin.id,
                            organization_id=admin.organization_id,
                        ))
                state["last_low_alert_at"] = datetime.utcnow().isoformat()
        setting.value = state; setting.updated_at = datetime.utcnow()
        return state

    @staticmethod
    async def reverse_provider_credits(db: AsyncSession, units: int, reason: str, admin_id: Optional[int] = None) -> dict:
        result = await db.execute(select(PlatformSetting).where(PlatformSetting.key == BillingService.PROVIDER_CREDIT_KEY).with_for_update())
        setting = result.scalar_one_or_none()
        if setting is None:
            setting = PlatformSetting(key=BillingService.PROVIDER_CREDIT_KEY, value=BillingService._provider_defaults())
            db.add(setting); await db.flush()
        state = BillingService._provider_defaults(); state.update(setting.value or {})
        state["balance"] = int(state.get("balance", 0)) + int(units)
        state["total_reversed"] = int(state.get("total_reversed", 0)) + int(units)
        state["last_reversal"] = {"units": int(units), "reason": reason, "at": datetime.utcnow().isoformat(), "admin_id": admin_id}
        setting.value = state; setting.updated_at = datetime.utcnow()
        return state

    PRICING_CATALOG: List[Dict] = [
        {
            "slug": "payg",
            "legacy_slugs": ["custom"],
            "name": "Pay As You Go",
            "monthly_price": Decimal("0.00"),
            "sms_rate": Decimal("0.08"),
            "max_users": 3,
            "monthly_credits": Decimal("0.00"),
            "pricing_model": "payg",
            "payg_rate_multiplier": Decimal("1.0"),
            "features": {
                "tps_limit": 3,
                "api_access": True,
                "webhook_support": False,
                "subtitle": "No commitment",
                "highlights": [
                    "Instant Activation",
                    "Standard Delivery Speed",
                    "Basic Analytics Dashboard",
                    "Community Support"
                ]
            }
        },
        {
            "slug": "starter",
            "legacy_slugs": [],
            "name": "Starter",
            "monthly_price": Decimal("30.00"),
            "sms_rate": Decimal("0.06"),
            "max_users": 5,
            "monthly_credits": Decimal("30.00"),
            "pricing_model": "hybrid",
            "payg_rate_multiplier": Decimal("1.0"),
            "features": {
                "tps_limit": 5,
                "api_access": True,
                "webhook_support": False,
                "subtitle": "For growing businesses",
                "highlights": [
                    "Priority Delivery Speed",
                    "Advanced Campaign Reports",
                    "Contact Groups & Segments",
                    "Email Support"
                ]
            }
        },
        {
            "slug": "pro",
            "legacy_slugs": ["enterprise"],
            "name": "Pro",
            "monthly_price": Decimal("50.00"),
            "sms_rate": Decimal("0.05"),
            "max_users": 100,
            "monthly_credits": Decimal("50.00"),
            "pricing_model": "hybrid",
            "payg_rate_multiplier": Decimal("1.0"),
            "features": {
                "tps_limit": 100,
                "api_access": True,
                "webhook_support": True,
                "priority_support": True,
                "dedicated_account_manager": True,
                "custom_integrations": True,
                "subtitle": "Maximum performance",
                "highlights": [
                    "Ultra-Fast Delivery (High TPS)",
                    "Dedicated Account Manager",
                    "Custom API Integrations",
                    "24/7 Phone & Priority Support"
                ]
            }
        },
        {
            "slug": "business",
            "legacy_slugs": [],
            "name": "Business Pack",
            "monthly_price": Decimal("90.00"),
            "sms_rate": Decimal("0.045"),
            "max_users": 100,
            "monthly_credits": Decimal("90.00"),
            "pricing_model": "hybrid",
            "payg_rate_multiplier": Decimal("1.0"),
            "features": {
                "tps_limit": 100,
                "api_access": True,
                "webhook_support": True,
                "priority_support": True,
                "dedicated_account_manager": True,
                "custom_integrations": True,
                "subtitle": "For established teams",
                "highlights": [
                    "2,000 SMS Included",
                    "Ultra-Fast Delivery (High TPS)",
                    "Dedicated Account Manager",
                    "Custom API Integrations"
                ]
            }
        }
    ]

    @staticmethod
    async def ensure_pricing_catalog(db: AsyncSession) -> Dict[str, SubscriptionPlan]:
        """
        Ensure the default pricing plans exist and legacy aliases are migrated.
        Existing plans are never overwritten so admin-edited rates and prices persist.
        """
        plans_by_slug: Dict[str, SubscriptionPlan] = {}

        for plan_def in BillingService.PRICING_CATALOG:
            canonical_slug = plan_def["slug"]
            legacy_slugs = plan_def.get("legacy_slugs", [])

            stmt = select(SubscriptionPlan).where(SubscriptionPlan.slug == canonical_slug)
            result = await db.execute(stmt)
            plan = result.scalar_one_or_none()

            if not plan:
                for legacy_slug in legacy_slugs:
                    legacy_stmt = select(SubscriptionPlan).where(SubscriptionPlan.slug == legacy_slug)
                    legacy_result = await db.execute(legacy_stmt)
                    legacy_plan = legacy_result.scalar_one_or_none()
                    if legacy_plan:
                        plan = legacy_plan
                        plan.slug = canonical_slug
                        break

            if not plan:
                plan = SubscriptionPlan(
                    name=plan_def["name"],
                    slug=canonical_slug,
                    monthly_price=plan_def["monthly_price"],
                    sms_rate=plan_def["sms_rate"],
                    max_users=plan_def["max_users"],
                    monthly_credits=plan_def["monthly_credits"],
                    pricing_model=plan_def["pricing_model"],
                    payg_rate_multiplier=plan_def["payg_rate_multiplier"],
                    features=plan_def["features"],
                    is_active=True,
                )
                db.add(plan)
                await db.flush()
            else:
                # Only backfill display metadata keys if absent; preserve all admin edits.
                existing_features = dict(plan.features or {})
                changed = False
                for key in ("subtitle", "highlights"):
                    if key not in existing_features and key in plan_def["features"]:
                        existing_features[key] = plan_def["features"][key]
                        changed = True
                if changed:
                    plan.features = existing_features

            plans_by_slug[canonical_slug] = plan

        # Migrate organizations off legacy plan aliases where we now have canonical plans.
        for plan_def in BillingService.PRICING_CATALOG:
            canonical_slug = plan_def["slug"]
            canonical_plan = plans_by_slug.get(canonical_slug)
            if not canonical_plan:
                continue

            for legacy_slug in plan_def.get("legacy_slugs", []):
                legacy_stmt = select(SubscriptionPlan).where(SubscriptionPlan.slug == legacy_slug)
                legacy_result = await db.execute(legacy_stmt)
                legacy_plan = legacy_result.scalar_one_or_none()
                if legacy_plan and legacy_plan.id != canonical_plan.id:
                    # Reassign any organizations still on the legacy plan to the canonical plan.
                    await db.execute(
                        update(Organization)
                        .where(Organization.plan_id == legacy_plan.id)
                        .values(plan_id=canonical_plan.id)
                    )

        await db.commit()
        return plans_by_slug

    @staticmethod
    async def get_pricing_catalog(
        db: AsyncSession,
        include_inactive: bool = False
    ) -> List[SubscriptionPlan]:
        await BillingService.ensure_pricing_catalog(db)
        stmt = select(SubscriptionPlan)
        if not include_inactive:
            stmt = stmt.where(SubscriptionPlan.is_active == True)
        result = await db.execute(stmt)
        plans = list(result.scalars().all())
        plans.sort(
            key=lambda p: (
                0 if (p.slug == "payg" or p.pricing_model == "payg") else 1,
                float(p.monthly_price or 0),
                p.id,
            )
        )
        return plans

    @staticmethod
    async def get_payg_rate(db: Optional[AsyncSession]) -> Decimal:
        """Fetch the active PAYG SMS rate from SubscriptionPlan, falling back to 0.08."""
        if db is None:
            return Decimal("0.08")
        stmt = select(SubscriptionPlan.sms_rate).where(SubscriptionPlan.slug == "payg")
        result = await db.execute(stmt)
        rate = result.scalar_one_or_none()
        if rate is not None:
            return Decimal(str(rate))
        return Decimal("0.08")

    @staticmethod
    async def get_effective_org_rates(
        db: AsyncSession,
        organization: Optional[Organization]
    ) -> Dict[str, Optional[Decimal]]:
        """
        Resolve effective SMS rates for an organization.
        If organization.custom_sms_rate is set, it overrides both plan and PAYG rates.
        """
        global_payg_rate = await BillingService.get_payg_rate(db)
        custom_rate = (
            Decimal(str(organization.custom_sms_rate))
            if (organization is not None and organization.custom_sms_rate is not None)
            else None
        )
        default_plan_rate = (
            Decimal(str(organization.plan.sms_rate))
            if (organization is not None and organization.plan is not None)
            else global_payg_rate
        )
        effective_plan_rate = custom_rate if custom_rate is not None else default_plan_rate
        effective_payg_rate = custom_rate if custom_rate is not None else global_payg_rate
        return {
            "global_payg_rate": global_payg_rate,
            "custom_sms_rate": custom_rate,
            "default_plan_rate": default_plan_rate,
            "effective_plan_rate": effective_plan_rate,
            "effective_payg_rate": effective_payg_rate,
        }
    
    @staticmethod
    async def get_network_pricing(db: AsyncSession, network_name: str) -> Optional[NetworkPricing]:
        """Get active pricing for a network."""
        stmt = (
            select(NetworkPricing)
            .where(
                NetworkPricing.network_name == network_name,
                NetworkPricing.is_active == True
            )
        )
        result = await db.execute(stmt)
        return result.scalar_one_or_none()
    
    @staticmethod
    async def calculate_sms_cost(
        _db: AsyncSession,
        _recipient: str,
        message_content: str,
        organization: Organization
    ) -> Decimal:
        """
        Calculate SMS cost based on the organization's custom rate override or active plan.
        
        Steps:
        1. Resolve custom_sms_rate override if set, otherwise active plan's sms_rate, otherwise PAYG rate
        2. Calculate parts (1-160 = 1 part, >160 = 153 chars per part)
        3. Multiply rate by parts
        """
        rates = await BillingService.calculate_sms_cost_options(_db, message_content, organization)
        return rates["subscription_cost"] if rates["has_subscription_rate"] else rates["payg_cost"]

    @staticmethod
    async def calculate_sms_cost_options(
        db: AsyncSession,
        message_content: str,
        organization: Optional[Organization],
    ) -> Dict[str, object]:
        """Return separate subscription and PAYG costs for one SMS."""
        import math
        length = len(message_content) if message_content else 0
        parts = 1 if length <= 160 else math.ceil(length / 153)
        global_payg_rate = await BillingService.get_payg_rate(db)
        custom_rate = (
            Decimal(str(organization.custom_sms_rate))
            if organization and organization.custom_sms_rate is not None
            else None
        )
        has_subscription_rate = bool(
            organization and organization.plan and organization.plan.pricing_model != "payg"
        )
        subscription_rate = (
            custom_rate
            if custom_rate is not None
            else Decimal(str(organization.plan.sms_rate))
            if has_subscription_rate
            else global_payg_rate
        )
        payg_rate = custom_rate if custom_rate is not None else global_payg_rate
        return {
            "parts": parts,
            "subscription_rate": subscription_rate,
            "payg_rate": payg_rate,
            "subscription_cost": subscription_rate * parts,
            "payg_cost": payg_rate * parts,
            "has_subscription_rate": has_subscription_rate,
        }
    
    @staticmethod
    async def deduct_credits_for_sms(
        db: AsyncSession,
        organization_id: int,
        sms_message_id: int,
        cost: Decimal,
        user_id: Optional[int] = None,
        allow_payg: bool = True,
        force_payg: bool = False,
    ) -> Tuple[bool, str]:
        """
        Deduct credits before sending SMS.
        
        Returns: (success: bool, error_message: str)
        
        Uses row-level locking to prevent race conditions.
        """
        try:
            # Lock wallet for update
            stmt = (
                select(Wallet)
                .where(Wallet.organization_id == organization_id)
                .with_for_update()
            )
            result = await db.execute(stmt)
            wallet = result.scalar_one_or_none()
            
            if not wallet:
                return False, "Wallet not found"
            
            # Check balance based on allow_payg flag
            if force_payg:
                if wallet.payg_credits < cost:
                    return False, f"Insufficient PAYG balance. Required: {cost}, Available: {wallet.payg_credits}"
            elif allow_payg:
                total_balance = wallet.subscription_credits + wallet.payg_credits
                if total_balance < cost:
                    return False, f"Insufficient balance. Required: {cost}, Available: {total_balance}"
            else:
                if wallet.subscription_credits < cost:
                    return False, (
                        f"Insufficient subscription credits. Required: {cost}, "
                        f"Available: {wallet.subscription_credits} (PAYG fallback disabled)"
                    )
            
            # Deduct from subscription credits first and retain the exact split.
            subscription_used = Decimal("0") if force_payg else min(wallet.subscription_credits, cost)
            wallet_used = cost - subscription_used
            wallet.subscription_credits -= subscription_used
            wallet.payg_credits -= wallet_used
            credit_source = (
                "subscription" if wallet_used == 0
                else "payg" if subscription_used == 0
                else "hybrid"
            )
            
            # Update wallet balance (main balance only reflects PAYG)
            wallet.balance = wallet.payg_credits

            # A fully consumed subscription should no longer block PAYG use or reactivation.
            if wallet.subscription_credits <= 0:
                org_result = await db.execute(
                    select(Organization).where(Organization.id == organization_id).with_for_update()
                )
                organization = org_result.scalar_one_or_none()
                if organization and organization.plan_id:
                    payg_result = await db.execute(
                        select(SubscriptionPlan.id).where(SubscriptionPlan.slug == "payg")
                    )
                    payg_plan_id = payg_result.scalar_one_or_none()
                    if payg_plan_id:
                        organization.plan_id = payg_plan_id
            
            # Create ledger entry
            ledger = BillingLedger(
                organization_id=organization_id,
                amount=cost,
                type=LedgerType.DEBIT,
                category="sms_charge",
                reference_type="sms_message",
                reference_id=str(sms_message_id),
                credit_source=credit_source,
                description=f"SMS charge for message {sms_message_id}",
                balance_after=wallet.balance,
                extra_data={
                    "sms_id": sms_message_id,
                    "cost": str(cost),
                    "credit_source": credit_source,
                    "subscription_amount": str(subscription_used),
                    "wallet_amount": str(wallet_used),
                },
                created_by=user_id
            )
            db.add(ledger)
            await db.flush()
            
            # Update SMS message
            sms = await db.get(SMSMessage, sms_message_id)
            if sms:
                sms.cost = cost
                sms.credit_source = credit_source
                sms.subscription_amount = subscription_used
                sms.wallet_amount = wallet_used
                sms.ledger_entry_id = ledger.id
                sms.is_refunded = False
                sms.refund_amount = None
                sms.refunded_at = None
                sms.refund_ledger_entry_id = None
            
            # Check for low balance
            await BillingService._check_and_notify_low_balance(db, wallet)
            
            await db.commit()
            logger.info(f"Deducted {cost} credits from org {organization_id} for SMS {sms_message_id}")
            return True, ""
            
        except Exception as e:
            await db.rollback()
            logger.error(f"Error deducting credits: {str(e)}")
            return False, f"Error processing payment: {str(e)}"

    @staticmethod
    async def _check_and_notify_low_balance(db: AsyncSession, wallet: Wallet, threshold: float = 20.0) -> None:
        """
        Check if balance is below threshold and send notifications if we haven't
        already sent one in the last 24 hours.
        """
        if float(wallet.balance) > threshold:
            return
            
        if wallet.low_balance_notified_at and datetime.utcnow() - wallet.low_balance_notified_at < timedelta(hours=24):
            return
            
        # Get organization
        org = await db.get(Organization, wallet.organization_id)
        if not org:
            return
            
        # Get org admins
        stmt = select(User).where(
            User.organization_id == wallet.organization_id, 
            User.role == UserRole.ORG_ADMIN,
            User.is_active == True
        )
        result = await db.execute(stmt)
        admins = result.scalars().all()
        
        if not admins:
            return
            
        import asyncio
        from app.services.email_service import send_low_balance_email
        top_up_url = f"{settings.FRONTEND_URL}/billing"
        
        for admin in admins:
            # Dispatch Email
            asyncio.create_task(
                send_low_balance_email(
                    to_email=admin.email,
                    organization_name=org.name,
                    current_balance=float(wallet.balance),
                    threshold=threshold,
                    top_up_url=top_up_url
                )
            )
            
            # Create In-App Notification
            notification = Notification(
                title="Low Balance Alert",
                message=f"Your SMS credit balance is low ({wallet.balance:.2f} credits remaining). Please top up to avoid campaign interruptions.",
                type="warning",
                link="/billing",
                user_id=admin.id,
                organization_id=org.id
            )
            db.add(notification)
            
        wallet.low_balance_notified_at = datetime.utcnow()
        logger.info(f"Low balance notifications dispatched for org {org.id}")
    
    @staticmethod
    async def refund_failed_sms(
        db: AsyncSession,
        sms_message_id: int
    ) -> bool:
        """
        Refund credits for permanently failed messages.
        
        Refund policy:
        - FAILED: Full refund
        - EXPIRED: Full refund
        - UNDELIVERABLE: Full refund
        - DELIVERED: No refund
        """
        try:
            sms = await db.get(SMSMessage, sms_message_id)
            if not sms:
                logger.warning(f"SMS {sms_message_id} not found for refund")
                return False
            
            # Check if already refunded
            if sms.is_refunded:
                logger.info(f"SMS {sms_message_id} already refunded")
                return False
            
            # Check if cost was charged
            if not sms.cost or sms.cost <= 0:
                logger.info(f"SMS {sms_message_id} has no cost to refund")
                return False
            
            # Check if refundable
            refundable_statuses = [
                MessageStatus.FAILED,
                MessageStatus.NOT_DELIVERED
            ]
            if sms.status not in refundable_statuses:
                logger.info(f"SMS {sms_message_id} status {sms.status} not refundable")
                return False
            
            # Lock wallet
            stmt = (
                select(Wallet)
                .where(Wallet.organization_id == sms.organization_id)
                .with_for_update()
            )
            result = await db.execute(stmt)
            wallet = result.scalar_one_or_none()
            
            if not wallet:
                logger.error(f"Wallet not found for org {sms.organization_id}")
                return False
            
            refund_amount = Decimal(str(sms.cost))
            # Legacy rows may not have split fields, so infer their original bucket.
            subscription_refund = Decimal(str(sms.subscription_amount or 0))
            wallet_refund = Decimal(str(sms.wallet_amount or 0))
            if subscription_refund == 0 and wallet_refund == 0:
                if sms.credit_source == "subscription":
                    subscription_refund = refund_amount
                else:
                    wallet_refund = refund_amount

            wallet.subscription_credits += subscription_refund
            wallet.payg_credits += wallet_refund
            wallet.balance += wallet_refund
            
            # Create refund ledger entry
            ledger = BillingLedger(
                organization_id=sms.organization_id,
                amount=refund_amount,
                type=LedgerType.CREDIT,
                category="refund",
                reference_type="sms_message",
                reference_id=str(sms_message_id),
                credit_source=sms.credit_source,
                description=f"Refund for failed SMS {sms_message_id}",
                balance_after=wallet.balance,
                extra_data={
                    "sms_id": sms_message_id,
                    "original_cost": str(sms.cost),
                    "subscription_amount": str(subscription_refund),
                    "wallet_amount": str(wallet_refund),
                    "failure_reason": getattr(sms.status, "value", str(sms.status))
                }
            )
            db.add(ledger)
            await db.flush()
            
            # Update SMS message
            sms.is_refunded = True
            sms.refund_amount = refund_amount
            sms.refund_subscription_amount = subscription_refund
            sms.refund_wallet_amount = wallet_refund
            sms.refunded_at = datetime.utcnow()
            sms.refund_ledger_entry_id = ledger.id
            
            await db.commit()
            logger.info(f"Refunded {refund_amount} credits for SMS {sms_message_id}")
            return True
            
        except Exception as e:
            await db.rollback()
            logger.error(f"Error refunding SMS {sms_message_id}: {str(e)}")
            return False
    
    @staticmethod
    async def renew_subscription_credits(
        db: AsyncSession,
        organization_id: int
    ) -> None:
        """
        Reset subscription credits on monthly renewal.
        Called by scheduled job.
        """
        try:
            # Get organization with plan
            stmt = (
                select(Organization)
                .options(selectinload(Organization.plan))
                .where(Organization.id == organization_id)
            )
            result = await db.execute(stmt)
            org = result.scalar_one_or_none()
            
            if not org:
                logger.error(f"Organization {organization_id} not found")
                return
            
            # Lock wallet
            stmt = (
                select(Wallet)
                .where(Wallet.organization_id == organization_id)
                .with_for_update()
            )
            result = await db.execute(stmt)
            wallet = result.scalar_one_or_none()
            
            if not wallet:
                logger.error(f"Wallet not found for org {organization_id}")
                return
            
            # Reset subscription credits
            new_credits = Decimal(str(org.plan.monthly_credits))
            existing_payg = Decimal(str(wallet.payg_credits or 0))
            wallet.subscription_credits = new_credits
            wallet.payg_credits = existing_payg
            wallet.balance = existing_payg
            wallet.last_subscription_renewal = datetime.utcnow()
            
            # Create ledger entry
            ledger = BillingLedger(
                organization_id=organization_id,
                amount=new_credits,
                type=LedgerType.CREDIT,
                category="subscription_renewal",
                credit_source="subscription",
                description=f"Monthly subscription renewal - {org.plan.name}",
                balance_after=float(wallet.balance),
                extra_data={
                    "plan_name": org.plan.name,
                    "plan_id": org.plan_id
                }
            )
            db.add(ledger)
            
            await db.commit()
            logger.info(f"Renewed subscription credits for org {organization_id}: {new_credits} (payg retained: {existing_payg})")
            
        except Exception as e:
            await db.rollback()
            logger.error(f"Error renewing subscription for org {organization_id}: {str(e)}", exc_info=True)
            raise  # Re-raise so callers can handle/report the failure

    @staticmethod
    async def replace_subscription(
        db: AsyncSession,
        organization_id: int,
        target_plan_slug: str,
        user_id: Optional[int] = None,
    ) -> Dict[str, object]:
        """Atomically replace a paid subscription and settle its unused value.

        Subscription credit values are monetary GHS credits. The active plan's
        remaining value is returned to the available PAYG wallet, then the new
        plan price is charged and its credit bucket replaces the old bucket.
        """
        try:
            # Lock the organization and wallet in a stable order for concurrent purchases.
            org_result = await db.execute(
                select(Organization)
                .options(selectinload(Organization.plan))
                .where(Organization.id == organization_id)
                .with_for_update()
            )
            organization = org_result.scalar_one_or_none()
            if not organization:
                raise ValueError("Organization not found")

            wallet_result = await db.execute(
                select(Wallet)
                .where(Wallet.organization_id == organization_id)
                .with_for_update()
            )
            wallet = wallet_result.scalar_one_or_none()
            if not wallet:
                raise ValueError("Wallet not found")

            plan_result = await db.execute(
                select(SubscriptionPlan)
                .where(SubscriptionPlan.slug == target_plan_slug)
            )
            target_plan = plan_result.scalar_one_or_none()
            if not target_plan:
                raise ValueError("Plan not found")
            if not target_plan.is_active:
                raise ValueError("This plan is currently unavailable")
            if target_plan.pricing_model == "payg":
                raise ValueError("Pay As You Go does not require a subscription purchase")
            if organization.plan_id == target_plan.id:
                raise ValueError("This plan is already active")

            price = Decimal(str(target_plan.monthly_price or 0))
            previous_plan = organization.plan
            previous_credits = Decimal(str(wallet.subscription_credits or 0))
            refund_amount = Decimal("0.0000")
            if (
                previous_plan
                and previous_plan.pricing_model != "payg"
                and previous_credits > 0
                and Decimal(str(previous_plan.monthly_credits or 0)) > 0
            ):
                previous_credit_value = Decimal(str(previous_plan.monthly_credits))
                usage_ratio = min(previous_credits / previous_credit_value, Decimal("1"))
                refund_amount = (
                    Decimal(str(previous_plan.monthly_price or 0)) * usage_ratio
                ).quantize(Decimal("0.0001"))

            available_before = Decimal(str(wallet.balance or 0))
            available_for_replacement = available_before + refund_amount
            if available_for_replacement < price:
                raise ValueError(
                    f"Insufficient wallet balance. Required: {price}, available after unused-credit refund: {available_for_replacement}"
                )

            reference_base = f"subscription-replacement:{organization_id}:{datetime.utcnow().timestamp()}"

            if refund_amount > 0:
                wallet.payg_credits = Decimal(str(wallet.payg_credits or 0)) + refund_amount
                wallet.balance = Decimal(str(wallet.balance or 0)) + refund_amount
                db.add(BillingLedger(
                    organization_id=organization_id,
                    amount=refund_amount,
                    type=LedgerType.CREDIT,
                    category="subscription_refund",
                    reference_type="subscription",
                    reference_id=f"{reference_base}:refund",
                    credit_source="payg",
                    description=f"{previous_plan.name} Subscription Refund",
                    balance_after=wallet.balance,
                    extra_data={
                        "previous_plan_slug": previous_plan.slug,
                        "previous_plan_id": previous_plan.id,
                        "remaining_subscription_credits": str(previous_credits),
                        "refund_amount": str(refund_amount),
                    },
                    created_by=user_id,
                ))

            wallet.payg_credits = Decimal(str(wallet.payg_credits or 0)) - price
            wallet.balance = Decimal(str(wallet.balance or 0)) - price
            wallet.subscription_credits = Decimal(str(target_plan.monthly_credits or 0))
            wallet.last_subscription_renewal = datetime.utcnow()
            organization.plan_id = target_plan.id

            db.add(BillingLedger(
                organization_id=organization_id,
                amount=price,
                type=LedgerType.DEBIT,
                category="plan_purchase",
                reference_type="subscription",
                reference_id=f"{reference_base}:purchase:{target_plan.slug}",
                credit_source="payg",
                description=f"{target_plan.name} Subscription Purchase",
                balance_after=wallet.balance,
                extra_data={
                    "plan_slug": target_plan.slug,
                    "plan_id": target_plan.id,
                    "subscription_credits_granted": str(target_plan.monthly_credits),
                    "sms_rate": str(target_plan.sms_rate),
                    "replaced_plan_slug": previous_plan.slug if previous_plan else None,
                },
                created_by=user_id,
            ))

            await db.commit()
            return {
                "plan": target_plan,
                "previous_plan": previous_plan,
                "refund_amount": refund_amount,
                "purchase_amount": price,
                "wallet_balance": wallet.balance,
                "subscription_credits": wallet.subscription_credits,
            }
        except ValueError:
            await db.rollback()
            raise
        except Exception:
            await db.rollback()
            logger.exception("Subscription replacement failed for org %s", organization_id)
            raise

    @staticmethod
    async def cancel_subscription(
        db: AsyncSession,
        organization_id: int,
        user_id: Optional[int] = None,
    ) -> Decimal:
        """Cancel a paid plan and refund its unused subscription value."""
        try:
            org_result = await db.execute(
                select(Organization)
                .options(selectinload(Organization.plan))
                .where(Organization.id == organization_id)
                .with_for_update()
            )
            organization = org_result.scalar_one_or_none()
            if not organization:
                raise ValueError("Organization not found")
            wallet_result = await db.execute(
                select(Wallet).where(Wallet.organization_id == organization_id).with_for_update()
            )
            wallet = wallet_result.scalar_one_or_none()
            if not wallet:
                raise ValueError("Wallet not found")
            previous_plan = organization.plan
            previous_credits = Decimal(str(wallet.subscription_credits or 0))
            refund_amount = Decimal("0.0000")
            if previous_plan and previous_plan.pricing_model != "payg":
                plan_credits = Decimal(str(previous_plan.monthly_credits or 0))
                if plan_credits > 0 and previous_credits > 0:
                    refund_amount = (
                        Decimal(str(previous_plan.monthly_price or 0))
                        * min(previous_credits / plan_credits, Decimal("1"))
                    ).quantize(Decimal("0.0001"))

            default_plan = (await db.execute(
                select(SubscriptionPlan).where(SubscriptionPlan.slug == "payg")
            )).scalar_one_or_none()
            if not default_plan:
                raise ValueError("Pay As You Go plan not found")

            if refund_amount > 0:
                wallet.payg_credits = Decimal(str(wallet.payg_credits or 0)) + refund_amount
                wallet.balance = Decimal(str(wallet.balance or 0)) + refund_amount
                db.add(BillingLedger(
                    organization_id=organization_id,
                    amount=refund_amount,
                    type=LedgerType.CREDIT,
                    category="subscription_refund",
                    reference_type="subscription",
                    reference_id=f"subscription-cancellation:{organization_id}:{datetime.utcnow().timestamp()}",
                    credit_source="payg",
                    description=f"{previous_plan.name} Subscription Cancellation Refund",
                    balance_after=wallet.balance,
                    extra_data={
                        "previous_plan_slug": previous_plan.slug,
                        "remaining_subscription_credits": str(previous_credits),
                        "refund_amount": str(refund_amount),
                    },
                    created_by=user_id,
                ))

            wallet.subscription_credits = Decimal("0")
            wallet.balance = wallet.payg_credits
            organization.plan_id = default_plan.id
            db.add(BillingLedger(
                organization_id=organization_id,
                amount=Decimal("0"),
                type=LedgerType.DEBIT,
                category="plan_cancellation",
                reference_type="subscription",
                reference_id=f"subscription-cancellation:{organization_id}:{datetime.utcnow().timestamp()}:event",
                credit_source="subscription",
                description=f"{previous_plan.name if previous_plan else 'Subscription'} Cancelled",
                balance_after=wallet.balance,
                extra_data={"previous_plan_slug": previous_plan.slug if previous_plan else None},
                created_by=user_id,
            ))
            await db.commit()
            return refund_amount
        except Exception:
            await db.rollback()
            raise
    
    @staticmethod
    async def add_payg_credits(
        db: AsyncSession,
        organization_id: int,
        amount: Decimal,
        payment_reference: str,
        user_id: Optional[int] = None,
        ledger_category: str = "topup"
    ) -> None:
        """Add purchased credits to organization wallet."""
        try:
            # Lock wallet
            stmt = (
                select(Wallet)
                .where(Wallet.organization_id == organization_id)
                .with_for_update()
            )
            result = await db.execute(stmt)
            wallet = result.scalar_one_or_none()
            
            if not wallet:
                logger.error(f"Wallet not found for org {organization_id}")
                return
            
            wallet.payg_credits += amount
            wallet.balance += amount
            
            ledger = BillingLedger(
                organization_id=organization_id,
                amount=amount,
                type=LedgerType.CREDIT,
                category=ledger_category,
                reference_type="payment",
                reference_id=payment_reference,
                credit_source="payg",
                description=f"Credit purchase - {payment_reference}",
                balance_after=wallet.balance,
                extra_data={
                    "payment_reference": payment_reference,
                    "amount": str(amount),
                    "invoice_token": secrets.token_urlsafe(24),
                },
                created_by=user_id
            )
            db.add(ledger)
            await db.flush()
            ledger.extra_data["invoice_number"] = f"CF-{datetime.utcnow().strftime('%Y%m%d')}-{ledger.id:06d}"
            
            await db.commit()
            logger.info(f"Added {amount} PAYG credits to org {organization_id}")
            
        except Exception as e:
            await db.rollback()
            logger.error(f"Error adding PAYG credits to org {organization_id}: {str(e)}")

    @staticmethod
    async def use_credits(
        db: AsyncSession,
        organization_id: int,
        amount: Decimal,
        description: str,
        user_id: Optional[int] = None,
        category: str = "manual_deduction",
        reference_type: Optional[str] = None,
        reference_id: Optional[str] = None,
    ) -> bool:
        """
        Manually deduct credits from organization wallet.
        Used by admins for corrections or custom charges.
        """
        try:
            # Lock wallet
            stmt = (
                select(Wallet)
                .where(Wallet.organization_id == organization_id)
                .with_for_update()
            )
            result = await db.execute(stmt)
            wallet = result.scalar_one_or_none()
            
            if not wallet:
                return False
            
            # Check balance
            if wallet.balance < amount:
                return False
            
            # Deduct from PAYG first, then subscription
            if wallet.payg_credits >= amount:
                wallet.payg_credits -= amount
            else:
                remaining = amount - wallet.payg_credits
                wallet.payg_credits = Decimal('0')
                wallet.subscription_credits -= remaining
                
            wallet.balance = wallet.payg_credits
            
            ledger = BillingLedger(
                organization_id=organization_id,
                amount=amount,
                type=LedgerType.DEBIT,
                category=category,
                reference_type=reference_type,
                reference_id=reference_id,
                description=description,
                balance_after=wallet.balance,
                created_by=user_id
            )
            db.add(ledger)
            await db.commit()
            return True
        except Exception as e:
            await db.rollback()
            logger.error(f"Error using credits: {str(e)}")
            return False

# Global instance
billing_service = BillingService()
