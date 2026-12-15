"""align subscription defaults and add Business Pack

Revision ID: l5m6n7o8p9q0
Revises: k4l5m6n7o8p9
"""
from alembic import op
import sqlalchemy as sa


revision = "l5m6n7o8p9q0"
down_revision = "k4l5m6n7o8p9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing_columns = {column["name"] for column in sa.inspect(bind).get_columns("subscription_plans")}
    if "bonus_credits_on_signup" not in existing_columns:
        op.add_column(
            "subscription_plans",
            sa.Column("bonus_credits_on_signup", sa.Numeric(12, 4), nullable=False, server_default="0.0"),
        )

    plans = sa.table(
        "subscription_plans",
        sa.column("id", sa.Integer),
        sa.column("name", sa.String),
        sa.column("slug", sa.String),
        sa.column("monthly_price", sa.Numeric),
        sa.column("sms_rate", sa.Numeric),
        sa.column("max_users", sa.Integer),
        sa.column("features", sa.JSON),
        sa.column("monthly_credits", sa.Numeric),
        sa.column("bonus_credits_on_signup", sa.Numeric),
        sa.column("pricing_model", sa.String),
        sa.column("payg_rate_multiplier", sa.Numeric),
        sa.column("is_active", sa.Boolean),
    )

    # These values are the original seed defaults, not admin edits. Only fix
    # exact stale defaults so customized production plans remain untouched.
    op.execute(
        sa.update(plans)
        .where(sa.and_(plans.c.slug == "starter", plans.c.monthly_credits == 500))
        .values(monthly_credits=25)
    )
    op.execute(
        sa.update(plans)
        .where(sa.and_(plans.c.slug == "pro", plans.c.monthly_credits == 1250))
        .values(monthly_credits=50)
    )

    exists = bind.execute(
        sa.select(plans.c.id).where(plans.c.slug == "business")
    ).first()
    if not exists:
        op.bulk_insert(plans, [{
            "name": "Business Pack",
            "slug": "business",
            "monthly_price": 90,
            "sms_rate": 0.045,
            "max_users": 100,
            "monthly_credits": 90,
            "bonus_credits_on_signup": 0,
            "pricing_model": "hybrid",
            "payg_rate_multiplier": 1.0,
            "is_active": True,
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
                    "Custom API Integrations",
                ],
            },
        }])


def downgrade() -> None:
    plans = sa.table("subscription_plans", sa.column("slug", sa.String))
    op.execute(plans.delete().where(plans.c.slug == "business"))
