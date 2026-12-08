"""Case workbench: deadline-ranked queue, response milestones, remediation and links.

These routes turn the case record into a closed-loop process: jurisdiction
clocks tell handlers what is owed and when, milestones record that it was
done, remediation actions record what changed and who independently checked
it worked, and links stop duplicate or related reports being handled in
isolation. Every write emits a de-identified outbox event (ids and enums only).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from safelytold_common.auth import ContextDep
from safelytold_common.cases import CaseRecord
from safelytold_common.db import Base, TenantMixin, session, set_tenant
from safelytold_common.deadlines import (
    evaluate_clocks,
    next_due,
    overall_state,
    priority_score,
    regime_for,
)
from sqlalchemy import DateTime, String, UniqueConstraint, or_, select
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from .access import emit, owned, require_role
from .governance import (
    MILESTONE_COLUMNS,
    GovernanceError,
    check_link,
    check_milestone,
    check_remediation_transition,
)

router = APIRouter(prefix='/v1/cases', tags=['case-workbench'])
MANAGERS = {'case_manager', 'decision_maker'}
# Triage officers own the new-report queue, so they record the first responses.
MILESTONE_ROLES = MANAGERS | {'triage_officer'}
READERS = MILESTONE_ROLES | {'investigator', 'reviewer', 'legal_counsel', 'ombuds', 'auditor'}


class RemediationAction(TenantMixin, Base):
    __tablename__ = 'case_remediation_actions'
    case_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    title: Mapped[str] = mapped_column(String(240))
    category: Mapped[str] = mapped_column(String(40))
    owner_ref: Mapped[str] = mapped_column(String(160))
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[str] = mapped_column(String(160))
    completed_by: Mapped[str | None] = mapped_column(String(160))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verified_by: Mapped[str | None] = mapped_column(String(160))
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(String(1000))


class CaseLink(TenantMixin, Base):
    __tablename__ = 'case_links'
    __table_args__ = (UniqueConstraint('tenant_id', 'case_id', 'linked_case_id', 'relation', name='uq_case_link'),)
    case_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    linked_case_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    relation: Mapped[str] = mapped_column(String(24))
    rationale: Mapped[str] = mapped_column(String(500))
    created_by: Mapped[str] = mapped_column(String(160))


REMEDIATION_CATEGORIES = (
    'policy_change', 'training', 'process_control', 'disciplinary_referral', 'restorative',
    'protection_measure', 'system_access', 'communication', 'other',
)


class MilestoneCreate(BaseModel):
    milestone: str = Field(pattern='^(risk_reviewed|acknowledged|decision_communicated|feedback_provided)$')


class RemediationCreate(BaseModel):
    title: str = Field(min_length=3, max_length=240)
    category: str = Field(pattern=f"^({'|'.join(REMEDIATION_CATEGORIES)})$")
    owner_ref: str = Field(min_length=1, max_length=160)
    due_at: datetime


class RemediationTransition(BaseModel):
    status: str = Field(pattern='^(in_progress|done|verified|cancelled)$')
    note: str | None = Field(default=None, max_length=1000)


class RemediationView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    case_id: UUID
    status: str
    title: str
    category: str
    owner_ref: str
    due_at: datetime
    created_by: str
    completed_by: str | None
    completed_at: datetime | None
    verified_by: str | None
    verified_at: datetime | None
    note: str | None
    created_at: datetime
    overdue: bool = False


class LinkCreate(BaseModel):
    linked_case_id: UUID
    relation: str = Field(pattern='^(related|duplicate_of|parent_of)$')
    rationale: str = Field(min_length=3, max_length=500)


def governed(fn):
    """Translate governance rule failures into HTTP errors."""
    try:
        fn()
    except GovernanceError as error:
        raise HTTPException(error.status_code, str(error)) from error


def case_clocks(row: CaseRecord, now: datetime | None = None) -> list[dict[str, Any]]:
    return evaluate_clocks(row.jurisdiction_code, row.created_at, row.milestones(),
                           closed_at=row.closed_at, now=now)


def queue_entry(row: CaseRecord, now: datetime) -> dict[str, Any]:
    clocks = case_clocks(row, now)
    return {
        'id': row.id, 'public_reference': row.public_reference, 'status': row.status,
        'jurisdiction_code': row.jurisdiction_code, 'severity_band': row.severity_band,
        'created_at': row.created_at, 'closed_at': row.closed_at, 'outcome': row.outcome,
        'regime': regime_for(row.jurisdiction_code).pack,
        'deadline_state': overall_state(clocks) if row.status != 'closed' else 'closed',
        'next_due_at': next_due(clocks) if row.status != 'closed' else None,
        'priority': priority_score(row.severity_band, clocks) if row.status != 'closed' else 0,
        'clocks': clocks,
    }


@router.get('/queue')
async def deadline_queue(
    context: ContextDep,
    database: AsyncSession = Depends(session),
    state: str | None = Query(None, pattern='^(breached|at_risk|running|met|closed)$'),
    severity: str | None = Query(None, pattern='^(low|medium|high|critical)$'),
    jurisdiction: str | None = Query(None, max_length=12),
    status: str | None = Query(None, max_length=40),
    q: str | None = Query(None, max_length=40),
    include_closed: bool = False,
    limit: int = Query(200, ge=1, le=500),
):
    """Open work ranked by deadline risk, then severity, then time remaining."""
    require_role(context, READERS)
    await set_tenant(database, context.tenant_id)
    query = select(CaseRecord).where(CaseRecord.tenant_id == context.tenant_id)
    if not include_closed and state != 'closed':
        query = query.where(CaseRecord.status != 'closed')
    if severity:
        query = query.where(CaseRecord.severity_band == severity)
    if jurisdiction:
        query = query.where(CaseRecord.jurisdiction_code == jurisdiction.upper())
    if status:
        query = query.where(CaseRecord.status == status)
    if q:
        query = query.where(CaseRecord.public_reference.ilike(f'%{q.strip()}%'))
    rows = list(await database.scalars(query.order_by(CaseRecord.created_at.desc()).limit(2000)))
    now = datetime.now(UTC)
    entries = [queue_entry(row, now) for row in rows]
    if state:
        entries = [e for e in entries if e['deadline_state'] == state]
    entries.sort(key=lambda e: (-e['priority'], e['next_due_at'] or datetime.max.replace(tzinfo=UTC)))
    summary = {key: 0 for key in ('breached', 'at_risk', 'running', 'met', 'closed')}
    for entry in entries:
        summary[entry['deadline_state']] = summary.get(entry['deadline_state'], 0) + 1
    return {'summary': summary, 'total': len(entries), 'items': entries[:limit]}


@router.get('/{case_id}/clocks')
async def get_clocks(case_id: UUID, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, READERS)
    await set_tenant(database, context.tenant_id)
    row = await owned(database, CaseRecord, case_id, context.tenant_id)
    entry = queue_entry(row, datetime.now(UTC))
    regime = regime_for(row.jurisdiction_code)
    return {**entry, 'regime_name': regime.name, 'milestones': row.milestones(),
            'retaliation_followup_days': list(regime.retaliation_followup_days)}


@router.post('/{case_id}/milestones')
async def record_milestone(case_id: UUID, body: MilestoneCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    """Record that a response owed to the reporter was given. Write-once."""
    require_role(context, MILESTONE_ROLES)
    await set_tenant(database, context.tenant_id)
    row = await owned(database, CaseRecord, case_id, context.tenant_id)
    governed(lambda: check_milestone(body.milestone, row.milestones(), row.status))
    at = datetime.now(UTC)
    setattr(row, MILESTONE_COLUMNS[body.milestone], at)
    clock = next((c for c in case_clocks(row, at) if c['satisfied_by'] == body.milestone), None)
    emit(database, row, 'case.milestone_recorded.v1', milestone=body.milestone,
         recorded_at=at.isoformat(), clock_state=clock['state'] if clock else 'untracked',
         jurisdiction_code=row.jurisdiction_code)
    await database.commit()
    return await get_clocks(case_id, context, database)


@router.get('/{case_id}/remediation', response_model=list[RemediationView])
async def list_remediation(case_id: UUID, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, READERS)
    await set_tenant(database, context.tenant_id)
    await owned(database, CaseRecord, case_id, context.tenant_id)
    rows = await database.scalars(select(RemediationAction).where(
        RemediationAction.tenant_id == context.tenant_id, RemediationAction.case_id == case_id,
    ).order_by(RemediationAction.due_at))
    now = datetime.now(UTC)
    return [
        RemediationView.model_validate(row).model_copy(update={
            'overdue': row.status in {'open', 'in_progress'} and row.due_at < now})
        for row in rows
    ]


@router.post('/{case_id}/remediation', response_model=RemediationView, status_code=201)
async def add_remediation(case_id: UUID, body: RemediationCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, MANAGERS)
    await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    if case.status == 'closed':
        raise HTTPException(409, 'Closed cases cannot take new remediation actions')
    row = RemediationAction(tenant_id=context.tenant_id, case_id=case_id, status='open',
                            created_by=context.subject_id, **body.model_dump())
    database.add(row)
    await database.flush()
    emit(database, case, 'case.remediation_changed.v1', action_id=str(row.id),
         remediation_status='open', category=row.category)
    await database.commit()
    await database.refresh(row)
    return row


@router.post('/{case_id}/remediation/{action_id}/transitions', response_model=RemediationView)
async def transition_remediation(
    case_id: UUID, action_id: UUID, body: RemediationTransition, context: ContextDep,
    database: AsyncSession = Depends(session),
):
    require_role(context, MANAGERS | {'investigator', 'reviewer'})
    await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    row = await owned(database, RemediationAction, action_id, context.tenant_id)
    if row.case_id != case_id:
        raise HTTPException(404, 'Not found')
    if body.status == 'verified':
        require_role(context, {'reviewer', 'decision_maker'})
    governed(lambda: check_remediation_transition(
        row.status, body.status, actor=context.subject_id, completed_by=row.completed_by, note=body.note))
    now = datetime.now(UTC)
    if body.status == 'done':
        row.completed_by, row.completed_at = context.subject_id, now
    elif body.status == 'verified':
        row.verified_by, row.verified_at = context.subject_id, now
    elif body.status == 'in_progress' and row.status == 'done':
        row.completed_by = row.completed_at = None  # reopened: verification must restart
    if body.note:
        row.note = body.note.strip()
    row.status = body.status
    emit(database, case, 'case.remediation_changed.v1', action_id=str(row.id),
         remediation_status=row.status, category=row.category)
    await database.commit()
    await database.refresh(row)
    return row


@router.get('/{case_id}/links')
async def list_links(case_id: UUID, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, READERS)
    await set_tenant(database, context.tenant_id)
    await owned(database, CaseRecord, case_id, context.tenant_id)
    links = list(await database.scalars(select(CaseLink).where(
        CaseLink.tenant_id == context.tenant_id,
        or_(CaseLink.case_id == case_id, CaseLink.linked_case_id == case_id),
    )))
    other_ids = {link.linked_case_id if link.case_id == case_id else link.case_id for link in links}
    others = {row.id: row for row in await database.scalars(select(CaseRecord).where(
        CaseRecord.tenant_id == context.tenant_id, CaseRecord.id.in_(other_ids)))} if other_ids else {}
    result = []
    for link in links:
        outgoing = link.case_id == case_id
        other = others.get(link.linked_case_id if outgoing else link.case_id)
        relation = link.relation if outgoing else {
            'duplicate_of': 'duplicated_by', 'parent_of': 'child_of'}.get(link.relation, link.relation)
        result.append({
            'id': link.id, 'relation': relation, 'rationale': link.rationale, 'created_by': link.created_by,
            'created_at': link.created_at, 'case_id': other.id if other else None,
            'public_reference': other.public_reference if other else None,
            'status': other.status if other else None,
        })
    return result


@router.post('/{case_id}/links', status_code=201)
async def add_link(case_id: UUID, body: LinkCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, MANAGERS | {'investigator'})
    await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    await owned(database, CaseRecord, body.linked_case_id, context.tenant_id)
    governed(lambda: check_link(case_id, body.linked_case_id, body.relation))
    existing = await database.scalar(select(CaseLink).where(
        CaseLink.tenant_id == context.tenant_id,
        or_((CaseLink.case_id == case_id) & (CaseLink.linked_case_id == body.linked_case_id),
            (CaseLink.case_id == body.linked_case_id) & (CaseLink.linked_case_id == case_id)),
    ))
    if existing is not None:
        raise HTTPException(409, 'These cases are already linked')
    row = CaseLink(tenant_id=context.tenant_id, case_id=case_id, created_by=context.subject_id,
                   linked_case_id=body.linked_case_id, relation=body.relation, rationale=body.rationale.strip())
    database.add(row)
    await database.flush()
    emit(database, case, 'case.linked.v1', link_id=str(row.id), linked_case_id=str(body.linked_case_id),
         relation=body.relation)
    await database.commit()
    return {'id': row.id, 'relation': row.relation}


@router.delete('/{case_id}/links/{link_id}', status_code=204)
async def remove_link(case_id: UUID, link_id: UUID, context: ContextDep, database: AsyncSession = Depends(session)):
    require_role(context, MANAGERS)
    await set_tenant(database, context.tenant_id)
    case = await owned(database, CaseRecord, case_id, context.tenant_id)
    link = await owned(database, CaseLink, link_id, context.tenant_id)
    if case_id not in {link.case_id, link.linked_case_id}:
        raise HTTPException(404, 'Not found')
    await database.delete(link)
    emit(database, case, 'case.unlinked.v1', link_id=str(link_id))
    await database.commit()
