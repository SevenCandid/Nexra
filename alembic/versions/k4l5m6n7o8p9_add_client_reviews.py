"""add client reviews

Revision ID: k4l5m6n7o8p9
Revises: j3k4l5m6n7o8
"""
from alembic import op
import sqlalchemy as sa

revision = "k4l5m6n7o8p9"
down_revision = "j3k4l5m6n7o8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "client_reviews",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("rating", sa.Integer(), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="pending"),
        sa.Column("is_public", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("is_featured", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_client_reviews_id", "client_reviews", ["id"])
    op.create_index("ix_client_reviews_organization_id", "client_reviews", ["organization_id"])
    op.create_index("ix_client_reviews_user_id", "client_reviews", ["user_id"])
    op.create_index("ix_client_reviews_status", "client_reviews", ["status"])
    op.create_index("ix_client_reviews_created_at", "client_reviews", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_client_reviews_created_at", table_name="client_reviews")
    op.drop_index("ix_client_reviews_status", table_name="client_reviews")
    op.drop_index("ix_client_reviews_user_id", table_name="client_reviews")
    op.drop_index("ix_client_reviews_organization_id", table_name="client_reviews")
    op.drop_index("ix_client_reviews_id", table_name="client_reviews")
    op.drop_table("client_reviews")
