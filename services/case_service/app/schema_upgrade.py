"""Idempotent in-place upgrade for databases created before case_0002.

Development and existing single-node deployments build tables with
``create_all``, which never alters an existing table. Without these columns
every ``SELECT`` on ``cases`` would fail after upgrade, so the service adds
them, and the two workbench tables, on start-up. Both steps are no-ops once
applied. ``migrations/versions/0002_case_workbench.py`` is the reviewed
Alembic path for environments that manage schema with migrations.
"""

from __future__ import annotations

from safelytold_common.db import Base, engine
from sqlalchemy import text

CASE_COLUMNS = (
    ('risk_reviewed_at', 'TIMESTAMPTZ'),
    ('acknowledged_at', 'TIMESTAMPTZ'),
    ('decision_communicated_at', 'TIMESTAMPTZ'),
    ('feedback_provided_at', 'TIMESTAMPTZ'),
    ('outcome', 'VARCHAR(40)'),
)


async def upgrade_case_schema() -> None:
    async with engine().begin() as connection:
        exists = await connection.scalar(text("SELECT to_regclass('public.cases') IS NOT NULL"))
        if not exists:
            return
        for name, kind in CASE_COLUMNS:
            await connection.execute(text(f'ALTER TABLE cases ADD COLUMN IF NOT EXISTS {name} {kind}'))
        from .workbench import CaseLink, RemediationAction
        await connection.run_sync(lambda sync: Base.metadata.create_all(
            sync, tables=[RemediationAction.__table__, CaseLink.__table__], checkfirst=True))
