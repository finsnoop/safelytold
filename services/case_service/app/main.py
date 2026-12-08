from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import DateTime, JSON, String, cast, select
from sqlalchemy.dialects.postgresql import JSONB, UUID as PGUUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from safelytold_common.auth import ContextDep
from safelytold_common.cases import CasePublication, CaseRecord, CaseTrackingRecord
from safelytold_common.db import Base, TenantMixin, session, set_tenant
from safelytold_common.reporter_auth import ReporterDep
from safelytold_common.service import create_app
from safelytold_common.taxonomy import validate_concern_categories

from safelytold_common.deadlines import evaluate_clocks

from .access import case_meta, emit, owned, require_role
from .governance import GovernanceError, check_closure, check_conflict_independence
from .schema_upgrade import upgrade_case_schema
from .workbench import RemediationAction, router as workbench_router

router = APIRouter(prefix='/v1/cases', tags=['cases'])
CASE_TRANSITIONS = {
    'unverified': {'triage'}, 'triage': {'open', 'referred', 'closed'},
    'open': {'investigating', 'on_hold', 'closed'},
    'investigating': {'decision_pending', 'on_hold', 'closed'},
    'on_hold': {'open', 'investigating', 'closed'},
    'decision_pending': {'closed', 'investigating'}, 'referred': {'closed'}, 'closed': set(),
}
ASSIGN_ROLES = {'case_manager', 'investigator', 'reviewer', 'decision_maker'}


class AllegationRecord(TenantMixin, Base):
    __tablename__ = 'case_allegations'
    case_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    taxonomy_code: Mapped[str] = mapped_column(String(80), index=True)


class ConflictRecord(TenantMixin, Base):
    __tablename__ = 'case_conflict_checks'
    case_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    candidate_subject_id: Mapped[str] = mapped_column(String(160))
    conflicts: Mapped[list[str]] = mapped_column(JSON, default=list)
    decision: Mapped[str] = mapped_column(String(20))
    reviewed_by: Mapped[str] = mapped_column(String(160))


class AssignmentRecord(TenantMixin, Base):
    __tablename__ = 'case_assignments'
    case_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    subject_id: Mapped[str] = mapped_column(String(160))
    role: Mapped[str] = mapped_column(String(40))
    purpose: Mapped[str] = mapped_column(String(240))
    valid_until: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    conflict_check_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))


class CaseCreate(BaseModel):
    jurisdiction_code: str = Field(min_length=2, max_length=12)
    severity_band: str = Field(pattern='^(low|medium|high|critical)$')
    workflow_id: str = Field(min_length=2, max_length=80)
    policy_version_id: UUID


class Transition(BaseModel):
    status: str
    reason: str = Field(min_length=3, max_length=500)
    # Required when status is 'closed'; see governance.CLOSURE_OUTCOMES.
    outcome: str | None = Field(default=None, max_length=40)


class AllegationCreate(BaseModel):
    taxonomy_code: str = Field(min_length=2, max_length=80)

    @field_validator('taxonomy_code')
    @classmethod
    def validate_taxonomy_code(cls, value: str) -> str:
        return validate_concern_categories([value])[0]


class ConflictCreate(BaseModel):
    candidate_subject_id: str = Field(min_length=1, max_length=160)
    conflicts: list[str] = Field(default_factory=list, max_length=50)
    decision: str = Field(pattern='^(clear|conflicted)$')


class AssignmentCreate(BaseModel):
    subject_id: str = Field(min_length=1, max_length=160)
    role: str
    purpose: str = Field(min_length=3, max_length=240)
    valid_until: datetime
    conflict_check_id: UUID


class ReporterClock(BaseModel):
    """What the organisation owes the reporter, and by when. No staff detail."""
    key: str
    label: str
    basis: str
    due_at: datetime | None
    state: str


class TrackingCase(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    tenant_id: UUID
    public_reference: str
    status: str
    jurisdiction_code: str
    severity_band: str
    workflow_id: str
    policy_version_id: UUID
    created_at: datetime
    updated_at: datetime
    closed_at: datetime | None


class ReporterTrackingResponse(BaseModel):
    case: TrackingCase
    records: list[dict[str, Any]]
    clocks: list[ReporterClock] = Field(default_factory=list)


class PublicationCreate(BaseModel):
    summary: str = Field(min_length=40, max_length=4000)
    classification: str | None = Field(default=None, max_length=120)
    taxonomy_codes: list[str] = Field(min_length=1, max_length=20)

    @field_validator('summary')
    @classmethod
    def de_identified_summary(cls, value: str) -> str:
        text = value.strip()
        if re.search(r'[\w.+-]+@[\w-]+\.[\w.]+', text):
            raise ValueError('Remove contact details from the public summary')
        if re.search(r'(?<!\d)(?:\+?\d[\d\s()-]{6,}\d)(?!\d)', text):
            raise ValueError('Remove phone numbers from the public summary')
        return text

    @field_validator('taxonomy_codes')
    @classmethod
    def valid_taxonomy(cls, value: list[str]) -> list[str]:
        return validate_concern_categories(value)


class PublicationView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    case_id: UUID
    public_reference: str
    jurisdiction_code: str
    severity_band: str
    taxonomy_codes: list[str]
    classification: str | None
    status: str
    summary: str
    published_at: datetime | None
    unpublished_at: datetime | None
    created_at: datetime
    updated_at: datetime


class PublicCaseView(BaseModel):
    public_reference: str
    jurisdiction_code: str
    severity_band: str
    taxonomy_codes: list[str]
    classification: str | None
    status: str
    summary: str
    published_at: datetime | None


def ensure_transition(current: str, target: str) -> None:
    if target not in CASE_TRANSITIONS.get(current, set()):
        raise HTTPException(409, f'Invalid case transition: {current} -> {target}')


@router.post('', status_code=201)
async def create_case(body: CaseCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, {'case_manager'})
    await set_tenant(database, context.tenant_id)
    reference = f'ST-{datetime.now(UTC):%Y%m%d}-{uuid4().hex[:8].upper()}'
    row = CaseRecord(tenant_id=context.tenant_id, public_reference=reference, status='unverified', **body.model_dump())
    database.add(row); await database.flush(); emit(database, row, 'case.created.v1', status=row.status)
    await database.commit(); await database.refresh(row)
    return row


@router.get('')
async def list_cases(context: ContextDep, database: AsyncSession = Depends(session), status: str | None = None, limit: int = Query(100, ge=1, le=500)):
    await set_tenant(database, context.tenant_id)
    query = select(CaseRecord).where(CaseRecord.tenant_id == context.tenant_id)
    if status: query = query.where(CaseRecord.status == status)
    return list(await database.scalars(query.order_by(CaseRecord.created_at.desc()).limit(limit)))


@router.get('/public', response_model=list[PublicCaseView])
async def public_cases(
    database: AsyncSession = Depends(session),
    q: str | None = None,
    jurisdiction: str | None = None,
    taxonomy: str | None = None,
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """Public transparency search over staff-approved, de-identified publications.

    No auth, no tenant selection, no reporter context. Only the de-identified
    metadata and the human-approved summary are ever surfaced; the private
    narrative is not stored on this table at all.
    """
    query = select(CasePublication).where(
        CasePublication.status == 'published',
        CasePublication.published_at.is_not(None),
    )
    if q:
        pattern = f'%{q.strip()}%'
        query = query.where(
            CasePublication.summary.ilike(pattern)
            | CasePublication.classification.ilike(pattern)
        )
    if jurisdiction:
        query = query.where(CasePublication.jurisdiction_code == jurisdiction.upper())
    if taxonomy:
        query = query.where(cast(CasePublication.taxonomy_codes, JSONB).contains([taxonomy]))
    rows = list(await database.scalars(
        query.order_by(CasePublication.published_at.desc(), CasePublication.id.desc())
        .offset(offset).limit(limit)
    ))
    return [
        {
            'public_reference': row.public_reference,
            'jurisdiction_code': row.jurisdiction_code,
            'severity_band': row.severity_band,
            'taxonomy_codes': row.taxonomy_codes,
            'classification': row.classification,
            'status': row.status,
            'summary': row.summary,
            'published_at': row.published_at,
        }
        for row in rows
    ]


@router.get('/{case_id}')
async def get_case(case_id: UUID, context: ContextDep, database: AsyncSession = Depends(session)):
    await set_tenant(database, context.tenant_id)
    return await owned(database, CaseRecord, case_id, context.tenant_id)


@router.get('/reporter/tracking', response_model=ReporterTrackingResponse)
async def reporter_tracking(reporter: ReporterDep, database: AsyncSession = Depends(session)) -> ReporterTrackingResponse:
    """Case progress visible to the pseudonymous reporter who owns it.

    Guarded by the short-lived reporter JWT (issuer ``safelytold-reporter``),
    which is bound to the case and tenant, so a reporter can never read another
    reporter's case. Records are the de-identified ``case`` domain records the
    consumer materialises as the lifecycle progresses.
    """
    await set_tenant(database, reporter.tenant_id)
    case = await database.get(CaseRecord, reporter.case_id)
    if case is None or case.tenant_id != reporter.tenant_id:
        raise HTTPException(404, 'Not found')
    records = list(
        await database.scalars(
            select(CaseTrackingRecord)
            .where(
                CaseTrackingRecord.tenant_id == reporter.tenant_id,
                CaseTrackingRecord.kind == 'case',
                CaseTrackingRecord.payload['case_id'].as_string() == str(reporter.case_id),
            )
            .order_by(CaseTrackingRecord.created_at.desc(), CaseTrackingRecord.id.desc())
            .limit(200)
        )
    )
    clocks = evaluate_clocks(case.jurisdiction_code, case.created_at, case.milestones(),
                             closed_at=case.closed_at)
    return ReporterTrackingResponse(
        case=TrackingCase.model_validate(case),
        clocks=[ReporterClock(**{k: c[k] for k in ('key', 'label', 'basis', 'due_at', 'state')})
                for c in clocks if c['key'] != 'risk_review'],
        records=[
            {'id': row.id, 'tenant_id': row.tenant_id, 'kind': row.kind, 'status': row.status, 'payload': row.payload}
            for row in records
        ],
    )


@router.post('/{case_id}/transitions')
async def transition(case_id: UUID, body: Transition, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, {'case_manager', 'decision_maker', 'tenant_admin', 'tenant_owner'})
    await set_tenant(database, context.tenant_id); row = await owned(database, CaseRecord, case_id, context.tenant_id)
    ensure_transition(row.status, body.status)
    if body.status == 'closed':
        statuses = list(await database.scalars(select(RemediationAction.status).where(
            RemediationAction.tenant_id == context.tenant_id, RemediationAction.case_id == case_id)))
        try:
            check_closure(body.outcome, statuses)
        except GovernanceError as error:
            raise HTTPException(error.status_code, str(error)) from error
        row.outcome = body.outcome
    previous = row.status; row.status = body.status
    now = datetime.now(UTC)
    if previous == 'unverified' and row.risk_reviewed_at is None:
        row.risk_reviewed_at = now  # leaving the unverified inbox is the initial risk review
    if body.status == 'closed': row.closed_at = now
    payload = {'previous_status': previous, 'status': row.status, 'reason': body.reason,
               'actor': context.subject_id, **case_meta(row)}
    if row.outcome and body.status == 'closed': payload['outcome'] = row.outcome
    if row.closed_at: payload['closed_at'] = row.closed_at.isoformat()
    emit(database, row, 'case.status_changed.v1', **payload)
    await database.commit(); return row


@router.post('/{case_id}/allegations', status_code=201)
async def add_allegation(case_id: UUID, body: AllegationCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, {'case_manager', 'investigator'}); await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    if case.status == 'closed': raise HTTPException(409, 'Closed cases cannot be changed')
    row = AllegationRecord(tenant_id=context.tenant_id, case_id=case_id, taxonomy_code=body.taxonomy_code, status='under_assessment')
    database.add(row); await database.flush(); emit(database, case, 'case.allegation_added.v1', allegation_id=str(row.id), taxonomy_code=row.taxonomy_code)
    await database.commit(); await database.refresh(row); return row


@router.post('/{case_id}/conflict-checks', status_code=201)
async def conflict_check(case_id: UUID, body: ConflictCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, {'case_manager', 'reviewer'}); await set_tenant(database, context.tenant_id)
    await owned(database, CaseRecord, case_id, context.tenant_id)
    if body.decision == 'clear' and body.conflicts: raise HTTPException(422, 'A clear decision cannot contain conflicts')
    try:
        check_conflict_independence(body.candidate_subject_id, context.subject_id, body.decision)
    except GovernanceError as error:
        raise HTTPException(error.status_code, str(error)) from error
    row = ConflictRecord(tenant_id=context.tenant_id, case_id=case_id, reviewed_by=context.subject_id, **body.model_dump())
    database.add(row); await database.commit(); await database.refresh(row); return row


@router.post('/{case_id}/assignments', status_code=201)
async def assign(case_id: UUID, body: AssignmentCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, {'case_manager'}); await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    check = await owned(database, ConflictRecord, body.conflict_check_id, context.tenant_id)
    if check.case_id != case_id or check.candidate_subject_id != body.subject_id or check.decision != 'clear':
        raise HTTPException(409, 'Assignment requires a matching clear conflict check')
    if body.role not in ASSIGN_ROLES or body.valid_until <= datetime.now(UTC): raise HTTPException(422, 'Invalid role or expiry')
    row = AssignmentRecord(tenant_id=context.tenant_id, case_id=case_id, **body.model_dump())
    database.add(row); await database.flush(); emit(database, case, 'case.assignment_changed.v1', assignment_id=str(row.id), assignee_role=row.role)
    await database.commit(); await database.refresh(row); return row


@router.get('/{case_id}/publications', response_model=PublicationView | None)
async def get_publication(case_id: UUID, context: ContextDep, database: AsyncSession = Depends(session)):
    await set_tenant(database, context.tenant_id)
    await owned(database, CaseRecord, case_id, context.tenant_id)
    return await database.scalar(select(CasePublication).where(
        CasePublication.tenant_id == context.tenant_id,
        CasePublication.case_id == case_id,
    ))


@router.put('/{case_id}/publications', response_model=PublicationView)
async def publish_case(case_id: UUID, body: PublicationCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    """Staff-approved publication of a de-identified public summary.

    Only roles that already hold case-management authority may publish. The
    summary passed through the validator guarantees no contact details leak,
    and the private case narrative is never stored on this record.
    """
    require_role(context, {'case_manager', 'decision_maker', 'tenant_admin', 'tenant_owner'})
    await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    row = await database.scalar(select(CasePublication).where(
        CasePublication.tenant_id == context.tenant_id,
        CasePublication.case_id == case_id,
    ))
    if row is None:
        row = CasePublication(
            tenant_id=context.tenant_id, case_id=case_id,
            public_reference=case.public_reference, jurisdiction_code=case.jurisdiction_code,
            severity_band=case.severity_band, status='published',
        )
        database.add(row)
    row.summary = body.summary
    row.classification = body.classification
    row.taxonomy_codes = body.taxonomy_codes
    row.status = 'published'
    row.published_at = row.published_at or datetime.now(UTC)
    row.unpublished_at = None
    await database.flush()
    emit(database, case, 'case.publication.updated.v1',
         publication_id=str(row.id), classification=body.classification)
    await database.commit()
    await database.refresh(row)
    return row


@router.delete('/{case_id}/publications', response_model=PublicationView)
async def unpublish_case(case_id: UUID, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, {'case_manager', 'decision_maker', 'tenant_admin', 'tenant_owner'})
    await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    row = await database.scalar(select(CasePublication).where(
        CasePublication.tenant_id == context.tenant_id,
        CasePublication.case_id == case_id,
    ))
    if row is None:
        raise HTTPException(404, 'No publication for this case')
    if row.status == 'published':
        row.status = 'unpublished'
        row.unpublished_at = datetime.now(UTC)
        await database.flush()
        emit(database, case, 'case.publication.unpublished.v1', publication_id=str(row.id))
        await database.commit()
    await database.refresh(row)
    return row


app = create_app('Case Service', 'Tenant-isolated case triage, allegations, conflict checks, assignments and lifecycle.', [workbench_router, router],
                 on_ready=upgrade_case_schema)
