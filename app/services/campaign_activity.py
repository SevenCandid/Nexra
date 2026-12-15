"""Campaign-level delivery and billing summaries."""
from collections import defaultdict
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Campaign, MessageStatus, SMSMessage


def _amount(value) -> Decimal:
    return Decimal(str(value or 0))


def _billing_split(message: SMSMessage):
    cost = _amount(message.cost)
    subscription = _amount(message.subscription_amount)
    wallet = _amount(message.wallet_amount)
    # Keep historical campaigns useful after the new columns are introduced.
    if subscription == 0 and wallet == 0 and cost:
        if message.credit_source == "subscription":
            subscription = cost
        else:
            wallet = cost
    refund_subscription = _amount(message.refund_subscription_amount)
    refund_wallet = _amount(message.refund_wallet_amount)
    if refund_subscription == 0 and refund_wallet == 0 and message.refund_amount:
        if message.credit_source == "subscription":
            refund_subscription = _amount(message.refund_amount)
        else:
            refund_wallet = _amount(message.refund_amount)
    return subscription, wallet, refund_subscription, refund_wallet


async def get_campaign_activity(
    db: AsyncSession,
    organization_id: int,
    limit: int = 20,
    skip: int = 0,
):
    count_result = await db.execute(
        select(func.count(Campaign.id)).where(Campaign.organization_id == organization_id)
    )
    total = count_result.scalar() or 0
    campaigns_result = await db.execute(
        select(Campaign)
        .where(Campaign.organization_id == organization_id)
        .order_by(Campaign.created_at.desc())
        .offset(skip)
        .limit(limit)
    )
    campaigns = campaigns_result.scalars().all()
    if not campaigns:
        return {"items": [], "total": total}

    campaign_ids = [campaign.id for campaign in campaigns]
    messages_result = await db.execute(
        select(SMSMessage).where(SMSMessage.campaign_id.in_(campaign_ids))
    )
    grouped = defaultdict(list)
    for message in messages_result.scalars().all():
        grouped[message.campaign_id].append(message)

    items = []
    for campaign in campaigns:
        messages = grouped[campaign.id]
        subscription_messages = wallet_messages = delivered = failed = reversed_messages = 0
        credits_consumed = wallet_consumed = credits_reversed = wallet_reversed = Decimal("0")
        for message in messages:
            subscription, wallet, refund_subscription, refund_wallet = _billing_split(message)
            if subscription:
                subscription_messages += 1
            if wallet:
                wallet_messages += 1
            if message.status == MessageStatus.DELIVERED:
                delivered += 1
            if message.status in (MessageStatus.FAILED, MessageStatus.NOT_DELIVERED):
                failed += 1
            if message.refund_amount:
                reversed_messages += 1
            credits_consumed += subscription
            wallet_consumed += wallet
            credits_reversed += refund_subscription
            wallet_reversed += refund_wallet

        submitted = len(messages) or campaign.total_recipients or 0
        items.append({
            "campaign_id": campaign.id,
            "campaign_name": campaign.name,
            "status": campaign.status,
            "created_at": campaign.created_at,
            "total_recipients_submitted": submitted,
            "messages_covered_by_subscription": subscription_messages,
            "messages_charged_to_wallet": wallet_messages,
            "successful_deliveries": delivered,
            "failed_deliveries": failed,
            "credits_consumed": float(credits_consumed),
            "wallet_amount_consumed": float(wallet_consumed),
            "credits_reversed": float(credits_reversed),
            "wallet_amount_reversed": float(wallet_reversed),
            "reversed_messages": reversed_messages,
            "total_reversed": float(credits_reversed + wallet_reversed),
        })
    return {"items": items, "total": total}
