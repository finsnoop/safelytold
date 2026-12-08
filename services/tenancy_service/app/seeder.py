from __future__ import annotations

import json
import logging
from uuid import UUID

from safelytold_common.config import settings
from safelytold_common.db import session_factory
from sqlalchemy import select, text

from .admin import Tenant
from .reporting_code import generate_reporting_code, reporting_code_hash

logger = logging.getLogger('tenancy.seeder')


async def ensure_reporting_code_schema(database) -> None:
    """Idempotently add the reporting-code column to pre-existing tenants tables.

    ``create_all`` only creates missing tables, so services deployed against an
    existing database need an explicit ``ADD COLUMN IF NOT EXISTS``. The unique
    index (matching the model's unique=True, index=True) is created separately
    so it never collides with a constraint already emitted by ``create_all`` on
    a fresh database.
    """
    await database.execute(text('ALTER TABLE tenants ADD COLUMN IF NOT EXISTS reporting_code_hash VARCHAR(64)'))
    await database.execute(
        text('CREATE UNIQUE INDEX IF NOT EXISTS ix_tenants_reporting_code_hash ON tenants (reporting_code_hash)')
    )


async def seed_tenants_from_env() -> None:
    """Provision tenants declared in SEED_TENANTS (config/env seed).

    Idempotent: skips slugs that already exist. The declared id is the stable
    tenant_id used by Keycloak claims and row-level security.

    Every provisioned (or existing, backfilled) tenant receives an unguessable
    organisational reporting code. Codes are printed to the operator log at
    startup for the demo/development stack; they are never stored in plaintext.
    """
    cfg = settings()
    raw = (cfg.seed_tenants or '').strip()
    if not raw or raw == '[]':
        return
    try:
        rows = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise RuntimeError('SEED_TENANTS must be valid JSON: a list of tenant objects') from exc
    if not isinstance(rows, list):
        raise RuntimeError('SEED_TENANTS must be a JSON list of tenant objects')

    async with session_factory()() as database:
        await ensure_reporting_code_schema(database)
        for row in rows:
            slug = row.get('slug')
            tenant_id = row.get('id')
            if not slug or not tenant_id:
                raise RuntimeError(f'SEED_TENANTS entry missing slug or id: {row!r}')
            try:
                tenant_id = UUID(str(tenant_id))
            except ValueError as exc:
                raise RuntimeError(f'SEED_TENANTS entry has invalid id: {tenant_id!r}') from exc
            tenant = await database.scalar(select(Tenant).where(Tenant.slug == slug))
            if tenant is None:
                code = generate_reporting_code()
                tenant = Tenant(
                    id=tenant_id,
                    slug=slug,
                    display_name=row['display_name'],
                    home_region=row['home_region'],
                    tenancy_tier=row.get('tenancy_tier', 'shared_database'),
                    reporting_code_hash=reporting_code_hash(code),
                )
                database.add(tenant)
                logger.info('Provisioned tenant %s with reporting code %s', slug, code)
            elif tenant.reporting_code_hash is None:
                code = generate_reporting_code()
                tenant.reporting_code_hash = reporting_code_hash(code)
                logger.info('Backfilled reporting code for tenant %s: %s', slug, code)
        await database.commit()