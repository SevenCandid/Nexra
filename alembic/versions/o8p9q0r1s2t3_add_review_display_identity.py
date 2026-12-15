"""add public identity fields to client reviews

Revision ID: o8p9q0r1s2t3
Revises: n7o8p9q0r1s2
"""
from alembic import op
import sqlalchemy as sa


revision = "o8p9q0r1s2t3"
down_revision = "n7o8p9q0r1s2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = {column["name"] for column in sa.inspect(bind).get_columns("client_reviews")}
    if "display_name" not in existing:
        op.add_column("client_reviews", sa.Column("display_name", sa.String(120), nullable=True))
    if "role_title" not in existing:
        op.add_column("client_reviews", sa.Column("role_title", sa.String(120), nullable=True))


def downgrade() -> None:
    op.drop_column("client_reviews", "role_title")
    op.drop_column("client_reviews", "display_name")
