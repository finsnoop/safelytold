from __future__ import annotations

import asyncio
from typing import Annotated, Any
from uuid import UUID

import jwt
from fastapi import Depends, Header, HTTPException
from jwt import PyJWKClient

from .config import Settings, settings
from .context import RequestContext, request_context

_jwks_clients: dict[str, PyJWKClient] = {}


def _claims(token: str, cfg: Settings) -> dict[str, Any]:
    jwks_url = f"{cfg.jwt_issuer.rstrip('/')}/protocol/openid-connect/certs"
    client = _jwks_clients.setdefault(jwks_url, PyJWKClient(jwks_url, cache_keys=True, lifespan=300))
    signing_key = client.get_signing_key_from_jwt(token)
    return jwt.decode(
        token,
        signing_key.key,
        algorithms=['RS256', 'ES256'],
        audience=cfg.jwt_audience,
        issuer=cfg.jwt_issuer,
        options={'require': ['exp', 'iat', 'iss', 'sub']},
    )


def _roles(claims: dict[str, Any]) -> frozenset[str]:
    realm = claims.get('realm_access') or {}
    resource = claims.get('resource_access') or {}
    client_roles: list[str] = []
    for value in resource.values():
        if isinstance(value, dict):
            client_roles.extend(value.get('roles') or [])
    return frozenset([*(realm.get('roles') or []), *client_roles])


def _resolve_tenant(claims: dict[str, Any], x_tenant_id: str | None, cfg: Settings) -> str:
    """Resolve the tenant identity for an authenticated staff token.

    The signed ``tenant_id`` claim is authoritative. A caller-supplied
    ``X-Tenant-Id`` header can never select or override a tenant on its own:
    when a claim exists the header (if present) must match it exactly, and
    when the claim is absent a header is only honoured for a small set of
    allow-listed platform administrators that legitimately act across
    tenants. This removes the header-spoofing path that would otherwise let
    any logged-in user read another tenant's data.
    """
    allowed = {e.strip().lower() for e in cfg.admin_superuser_emails.split(',') if e.strip()}
    email = (claims.get('email') or '').strip().lower()
    trusted_admin = bool(allowed) and email in allowed
    claim_value = claims.get('tenant_id')
    if claim_value is not None:
        tenant_value = str(claim_value)
        if x_tenant_id and str(x_tenant_id) != tenant_value:
            raise HTTPException(403, 'Tenant header does not match token')
        return tenant_value
    if x_tenant_id and trusted_admin:
        return str(x_tenant_id)
    raise HTTPException(403, 'Tenant claim required')


async def get_context(
    authorization: Annotated[str | None, Header()] = None,
    x_tenant_id: Annotated[str | None, Header()] = None,
    x_purpose: Annotated[str | None, Header()] = None,
    x_dev_subject: Annotated[str | None, Header()] = None,
    x_dev_roles: Annotated[str | None, Header()] = None,
    x_dev_email: Annotated[str | None, Header()] = None,
    cfg: Settings = Depends(settings),
) -> RequestContext:
    if cfg.dev_auth_bypass:
        context = RequestContext(
            tenant_id=UUID(x_tenant_id or cfg.dev_tenant_id),
            subject_id=x_dev_subject or 'development-user',
            roles=frozenset((x_dev_roles or 'platform_developer').split(',')),
            purpose=x_purpose or 'development',
            email=x_dev_email,
        )
        request_context.set(context)
        return context

    if not authorization or not authorization.lower().startswith('bearer '):
        raise HTTPException(401, 'Bearer token required')
    token = authorization.split(' ', 1)[1]
    try:
        claims = await asyncio.to_thread(_claims, token, cfg)
        tenant_value = _resolve_tenant(claims, x_tenant_id, cfg)
        purpose = x_purpose or claims.get('purpose')
        if not purpose:
            raise HTTPException(403, 'Purpose header required')
        context = RequestContext(
            tenant_id=UUID(str(tenant_value)),
            subject_id=str(claims['sub']),
            roles=_roles(claims),
            purpose=str(purpose),
            case_ids=frozenset(UUID(x) for x in claims.get('case_ids', [])),
            email=claims.get('email'),
        )
        request_context.set(context)
        return context
    except HTTPException:
        raise
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise HTTPException(401, 'Invalid access token') from exc


async def get_context_or_none(
    authorization: Annotated[str | None, Header()] = None,
    x_tenant_id: Annotated[str | None, Header()] = None,
    x_purpose: Annotated[str | None, Header()] = None,
    x_dev_subject: Annotated[str | None, Header()] = None,
    x_dev_roles: Annotated[str | None, Header()] = None,
    x_dev_email: Annotated[str | None, Header()] = None,
    cfg: Settings = Depends(settings),
) -> RequestContext | None:
    """Resolve a context but allow anonymous callers for public endpoints.

    Returns ``None`` when no bearer token is presented. A presented but invalid
    token still raises, so anonymous access can never claim a broken identity.
    """
    if cfg.dev_auth_bypass:
        context = RequestContext(
            tenant_id=UUID(x_tenant_id or cfg.dev_tenant_id),
            subject_id=x_dev_subject or 'development-user',
            roles=frozenset((x_dev_roles or 'platform_developer').split(',')),
            purpose=x_purpose or 'development',
            email=x_dev_email,
        )
        request_context.set(context)
        return context

    if not authorization or not authorization.lower().startswith('bearer '):
        return None
    token = authorization.split(' ', 1)[1]
    try:
        claims = await asyncio.to_thread(_claims, token, cfg)
        tenant_value = _resolve_tenant(claims, x_tenant_id, cfg)
        purpose = x_purpose or claims.get('purpose')
        if not purpose:
            raise HTTPException(403, 'Purpose header required')
        context = RequestContext(
            tenant_id=UUID(str(tenant_value)),
            subject_id=str(claims['sub']),
            roles=_roles(claims),
            purpose=str(purpose),
            case_ids=frozenset(UUID(x) for x in claims.get('case_ids', [])),
            email=claims.get('email'),
        )
        request_context.set(context)
        return context
    except HTTPException:
        raise
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise HTTPException(401, 'Invalid access token') from exc


def get_superuser(
    context: RequestContext = Depends(get_context),
    cfg: Settings = Depends(settings),
) -> RequestContext:
    """Require platform super-admin privileges.

    A ``platform_super_admin`` role is always required. Outside the development
    auth bypass the caller's verified email must also appear in
    ``ADMIN_SUPERUSER_EMAILS`` so a single mis-assigned role can never grant
    administration.
    """
    if 'platform_super_admin' not in context.roles:
        raise HTTPException(403, 'Superuser privileges required')
    if not cfg.dev_auth_bypass:
        allowed = {e.strip().lower() for e in cfg.admin_superuser_emails.split(',') if e.strip()}
        if not allowed or not context.email or context.email.strip().lower() not in allowed:
            raise HTTPException(403, 'Email is not authorized for platform administration')
    return context


AI_REVIEWER_ROLES = frozenset({
    'platform_super_admin', 'tenant_admin', 'tenant_owner', 'case_manager',
})


def get_ai_reviewer(
    context: RequestContext = Depends(get_context),
) -> RequestContext:
    """Require a role that is authorised to review AI advisory drafts.

    Any authenticated staff member with tenant-admin, tenant-owner,
    case-manager or platform-super-admin privileges may approve or reject
    AI output.  The approval is an advisory gate — the output is never
    applied automatically.
    """
    if not (context.roles & AI_REVIEWER_ROLES):
        raise HTTPException(403, 'AI review privileges required')
    return context


AIReviewerDep = Annotated[RequestContext, Depends(get_ai_reviewer)]


# Canonical role sets, aligned with the staff-web navigation. Mirrored by the
# per-service guards so the surface a role can see in the UI is exactly the
# surface its token is permitted to call (no privileged API behind an
# unprivileged button, and no privileged call hidden from a privileged nav).
CASE_ACCESS_ROLES = frozenset({
    'platform_super_admin', 'tenant_admin', 'tenant_owner',
    'case_manager', 'triage_officer', 'investigator', 'reviewer', 'decision_maker',
})
MAILBOX_STAFF_ROLES = CASE_ACCESS_ROLES | {'support_coordinator'}
EVIDENCE_ROLES = CASE_ACCESS_ROLES | {'evidence_manager'}
PROTECTION_STAFF_ROLES = frozenset({
    'case_manager', 'protection_officer', 'tenant_admin', 'tenant_owner', 'platform_super_admin',
})
IDENTITY_ADMIN_ROLES = frozenset({
    'tenant_admin', 'tenant_owner', 'platform_super_admin', 'platform_security_admin',
})
LEDGER_AUDIT_ROLES = frozenset({'auditor', 'tenant_admin', 'tenant_owner', 'platform_super_admin'})
ANALYTICS_STAFF_ROLES = frozenset({
    'reporting_analyst', 'tenant_admin', 'tenant_owner', 'platform_super_admin',
})


def require_any_role(context: RequestContext, roles: frozenset[str]) -> None:
    """Reject a call unless the caller holds at least one of ``roles``."""
    if not (context.roles & roles):
        raise HTTPException(403, 'Role is not permitted for this operation')


SuperuserDep = Annotated[RequestContext, Depends(get_superuser)]


ContextDep = Annotated[RequestContext, Depends(get_context)]


OptionalContextDep = Annotated[RequestContext | None, Depends(get_context_or_none)]
