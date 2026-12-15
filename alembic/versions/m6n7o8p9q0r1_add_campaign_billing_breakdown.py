"""add exact campaign billing and refund breakdowns

Revision ID: m6n7o8p9q0r1
Revises: l5m6n7o8p9q0
"""
from alembic import op
import sqlalchemy as sa


revision = "m6n7o8p9q0r1"
down_revision = "l5m6n7o8p9q0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = {column["name"] for column in sa.inspect(bind).get_columns("sms_messages")}
    columns = {
        "subscription_amount": sa.Numeric(10, 4),
        "wallet_amount": sa.Numeric(10, 4),
        "refund_subscription_amount": sa.Numeric(10, 4),
        "refund_wallet_amount": sa.Numeric(10, 4),
    }
    for name, column_type in columns.items():
        if name not in existing:
            op.add_column("sms_messages", sa.Column(name, column_type, nullable=True))


def downgrade() -> None:
    for name in ("refund_wallet_amount", "refund_subscription_amount", "wallet_amount", "subscription_amount"):
        op.drop_column("sms_messages", name)
