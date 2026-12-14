"""add accounting classes and platform expenses

Revision ID: j3k4l5m6n7o8
Revises: i2j3k4l5m6n7
"""
from alembic import op
import sqlalchemy as sa
from datetime import datetime

revision = "j3k4l5m6n7o8"
down_revision = "i2j3k4l5m6n7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("accounting_class", sa.String(length=20), nullable=True, server_default="client"))
    op.create_index("ix_organizations_accounting_class", "organizations", ["accounting_class"])
    op.create_table(
        "platform_expenses",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("amount", sa.Numeric(12, 4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False, server_default="GHS"),
        sa.Column("vendor", sa.String(length=100), nullable=False),
        sa.Column("expense_type", sa.String(length=50), nullable=False, server_default="provider_credits"),
        sa.Column("invoice_reference", sa.String(length=150), nullable=True),
        sa.Column("invoice_url", sa.String(length=500), nullable=True),
        sa.Column("purchase_date", sa.DateTime(), nullable=False),
        sa.Column("credits_purchased", sa.Integer(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_platform_expenses_id", "platform_expenses", ["id"])
    op.create_index("ix_platform_expenses_vendor", "platform_expenses", ["vendor"])
    op.create_index("ix_platform_expenses_expense_type", "platform_expenses", ["expense_type"])
    op.create_index("ix_platform_expenses_invoice_reference", "platform_expenses", ["invoice_reference"])
    op.create_index("ix_platform_expenses_purchase_date", "platform_expenses", ["purchase_date"])
    op.bulk_insert(
        sa.table(
            "platform_expenses",
            sa.column("amount", sa.Numeric()),
            sa.column("currency", sa.String()),
            sa.column("vendor", sa.String()),
            sa.column("expense_type", sa.String()),
            sa.column("invoice_reference", sa.String()),
            sa.column("invoice_url", sa.String()),
            sa.column("purchase_date", sa.DateTime()),
            sa.column("credits_purchased", sa.Integer()),
            sa.column("notes", sa.Text()),
            sa.column("created_at", sa.DateTime()),
        ),
        [
            {
                "amount": 50,
                "currency": "GHS",
                "vendor": "Arkesel",
                "expense_type": "provider_credits",
                "invoice_reference": "149182",
                "invoice_url": "https://sms.arkesel.com/user/invoices/view/149182",
                "purchase_date": datetime(2026, 10, 19),
                "credits_purchased": None,
                "notes": "Historical Arkesel credit purchase; paid invoice.",
                "created_at": datetime.utcnow(),
            },
            {
                "amount": 50,
                "currency": "GHS",
                "vendor": "Arkesel",
                "expense_type": "provider_credits",
                "invoice_reference": "110473",
                "invoice_url": "https://sms.arkesel.com/user/invoices/view/110473",
                "purchase_date": datetime(2026, 6, 3),
                "credits_purchased": None,
                "notes": "Historical Arkesel credit purchase; paid invoice.",
                "created_at": datetime.utcnow(),
            },
        ],
    )


def downgrade() -> None:
    op.drop_index("ix_platform_expenses_purchase_date", table_name="platform_expenses")
    op.drop_index("ix_platform_expenses_invoice_reference", table_name="platform_expenses")
    op.drop_index("ix_platform_expenses_expense_type", table_name="platform_expenses")
    op.drop_index("ix_platform_expenses_vendor", table_name="platform_expenses")
    op.drop_index("ix_platform_expenses_id", table_name="platform_expenses")
    op.drop_table("platform_expenses")
    op.drop_index("ix_organizations_accounting_class", table_name="organizations")
    op.drop_column("organizations", "accounting_class")
