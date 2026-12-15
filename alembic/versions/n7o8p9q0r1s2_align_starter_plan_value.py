"""align Starter plan price and included value

Revision ID: n7o8p9q0r1s2
Revises: m6n7o8p9q0r1
"""
from alembic import op
import sqlalchemy as sa
from decimal import Decimal


revision = "n7o8p9q0r1s2"
down_revision = "m6n7o8p9q0r1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    plans = sa.table(
        "subscription_plans",
        sa.column("slug", sa.String),
        sa.column("monthly_price", sa.Numeric),
        sa.column("sms_rate", sa.Numeric),
        sa.column("monthly_credits", sa.Numeric),
    )
    # Only migrate the original untouched Starter defaults. Preserve any
    # deliberate admin customization of this plan.
    op.execute(
        sa.update(plans)
        .where(
            sa.and_(
                plans.c.slug == "starter",
                plans.c.monthly_price == 25,
                plans.c.sms_rate == Decimal("0.06"),
                plans.c.monthly_credits == 25,
            )
        )
        .values(monthly_price=30, monthly_credits=30)
    )


def downgrade() -> None:
    plans = sa.table(
        "subscription_plans",
        sa.column("slug", sa.String),
        sa.column("monthly_price", sa.Numeric),
        sa.column("sms_rate", sa.Numeric),
        sa.column("monthly_credits", sa.Numeric),
    )
    op.execute(
        sa.update(plans)
        .where(
            sa.and_(
                plans.c.slug == "starter",
                plans.c.monthly_price == 30,
                plans.c.sms_rate == Decimal("0.06"),
                plans.c.monthly_credits == 30,
            )
        )
        .values(monthly_price=25, monthly_credits=25)
    )
