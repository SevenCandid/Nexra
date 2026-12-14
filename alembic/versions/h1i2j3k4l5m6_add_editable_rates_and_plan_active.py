"""add_editable_rates_and_plan_active

Revision ID: h1i2j3k4l5m6
Revises: 244fe910da4b
Create Date: 2026-12-14 12:46:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'h1i2j3k4l5m6'
down_revision: Union[str, Sequence[str], None] = '244fe910da4b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add is_active to subscription_plans and custom_sms_rate to organizations."""
    connection = op.get_bind()
    inspector = sa.inspect(connection)

    plan_columns = [col['name'] for col in inspector.get_columns('subscription_plans')]
    if 'is_active' not in plan_columns:
        op.add_column(
            'subscription_plans',
            sa.Column('is_active', sa.Boolean(), nullable=False, server_default=sa.true())
        )

    org_columns = [col['name'] for col in inspector.get_columns('organizations')]
    if 'custom_sms_rate' not in org_columns:
        op.add_column(
            'organizations',
            sa.Column('custom_sms_rate', sa.Numeric(10, 4), nullable=True)
        )

    # Apply the requested initial rates only where the legacy defaults are still present.
    # Rates that already differ from those defaults are left untouched.
    op.execute(sa.text(
        "UPDATE subscription_plans SET sms_rate = 0.0600 "
        "WHERE slug = 'starter' AND sms_rate = 0.0700"
    ))
    op.execute(sa.text(
        "UPDATE subscription_plans SET sms_rate = 0.0500 "
        "WHERE slug = 'pro' AND sms_rate = 0.0600"
    ))


def downgrade() -> None:
    """Remove custom_sms_rate and is_active columns."""
    connection = op.get_bind()
    inspector = sa.inspect(connection)

    org_columns = [col['name'] for col in inspector.get_columns('organizations')]
    if 'custom_sms_rate' in org_columns:
        op.drop_column('organizations', 'custom_sms_rate')

    plan_columns = [col['name'] for col in inspector.get_columns('subscription_plans')]
    if 'is_active' in plan_columns:
        op.drop_column('subscription_plans', 'is_active')

