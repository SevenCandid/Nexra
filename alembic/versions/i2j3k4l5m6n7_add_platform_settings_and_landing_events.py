"""add platform settings and landing events

Revision ID: i2j3k4l5m6n7
Revises: h1i2j3k4l5m6
"""
from alembic import op
import sqlalchemy as sa

revision = "i2j3k4l5m6n7"
down_revision = "h1i2j3k4l5m6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "platform_settings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("value", sa.JSON(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("updated_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_platform_settings_id", "platform_settings", ["id"])
    op.create_index("ix_platform_settings_key", "platform_settings", ["key"], unique=True)

    op.create_table(
        "landing_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("event_name", sa.String(length=80), nullable=False),
        sa.Column("path", sa.String(length=255), nullable=True),
        sa.Column("referrer", sa.String(length=512), nullable=True),
        sa.Column("metadata", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_landing_events_id", "landing_events", ["id"])
    op.create_index("ix_landing_events_event_name", "landing_events", ["event_name"])
    op.create_index("ix_landing_events_created_at", "landing_events", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_landing_events_created_at", table_name="landing_events")
    op.drop_index("ix_landing_events_event_name", table_name="landing_events")
    op.drop_index("ix_landing_events_id", table_name="landing_events")
    op.drop_table("landing_events")
    op.drop_index("ix_platform_settings_key", table_name="platform_settings")
    op.drop_index("ix_platform_settings_id", table_name="platform_settings")
    op.drop_table("platform_settings")
