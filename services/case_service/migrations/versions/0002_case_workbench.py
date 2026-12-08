"""Response milestones, closure outcome, remediation actions and case links."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = 'case_0002'
down_revision = 'case_0001'

MILESTONES = ('risk_reviewed_at', 'acknowledged_at', 'decision_communicated_at', 'feedback_provided_at')


def _common():
    return [
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column('tenant_id', postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column('status', sa.String(40), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade():
    for name in MILESTONES:
        op.add_column('cases', sa.Column(name, sa.DateTime(timezone=True)))
    op.add_column('cases', sa.Column('outcome', sa.String(40)))
    op.create_table(
        'case_remediation_actions', *_common(),
        sa.Column('case_id', postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column('title', sa.String(240), nullable=False),
        sa.Column('category', sa.String(40), nullable=False),
        sa.Column('owner_ref', sa.String(160), nullable=False),
        sa.Column('due_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('created_by', sa.String(160), nullable=False),
        sa.Column('completed_by', sa.String(160)),
        sa.Column('completed_at', sa.DateTime(timezone=True)),
        sa.Column('verified_by', sa.String(160)),
        sa.Column('verified_at', sa.DateTime(timezone=True)),
        sa.Column('note', sa.String(1000)),
    )
    op.create_table(
        'case_links', *_common(),
        sa.Column('case_id', postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column('linked_case_id', postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column('relation', sa.String(24), nullable=False),
        sa.Column('rationale', sa.String(500), nullable=False),
        sa.Column('created_by', sa.String(160), nullable=False),
        sa.UniqueConstraint('tenant_id', 'case_id', 'linked_case_id', 'relation', name='uq_case_link'),
    )


def downgrade():
    op.drop_table('case_links')
    op.drop_table('case_remediation_actions')
    op.drop_column('cases', 'outcome')
    for name in reversed(MILESTONES):
        op.drop_column('cases', name)
