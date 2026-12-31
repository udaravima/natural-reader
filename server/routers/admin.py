"""/v1/admin/* — user administration. Admin manages accounts, not their data."""
from __future__ import annotations

import asyncio
import dataclasses
import hashlib
import logging
import os
import re
import secrets
import uuid
from typing import Annotated, Any, Callable, Literal, Mapping
from urllib.parse import urlsplit

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from .. import chat_voice
from ..auth import deps, users
from ..auth.capabilities import KNOWN_CAPABILITIES
from ..auth.config import load_auth_config
from ..auth.kc_admin import KCAdminError, KCRoleMissing
from ..llm.router import UnknownModel, get_router
from ..http_errors import refusal
from ..speech import catalogue as speech_catalogue, convert as speech_convert, disk as speech_disk, service as speech_service
from ..speech import google_names
from ..speech.languages import WHISPER_LANGUAGES
from ..chat import profile_text
from ..services import admin_activity
from ..services import (app_identity, assistant_profile, chat_options, console_overview, console_settings, deployment_info, deployment_settings,
                        doc_content, docling_limits, embedding_console, embedding_migration, helper,
                        inference_budget, inference_limits, model_router, model_settings, people, profile_draft, profile_library, profile_sample,
                        user_defaults,
                        web_search as web_search_service)
from ..services.console_settings import Section, SettingError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/v1/admin", tags=["admin"])
# users.project_limit is a Postgres INTEGER; larger values fail the UPDATE.
_PG_INT_MAX = 2**31 - 1


class UserPatchIn(BaseModel):
    status: str | None = None
    inference_daily_token_budget: int | None = None
    # The whole set, or a change to the row as it is now. A tick sends a change: a set
    # read from a list loaded before the person's last login would remove the roles that
    # login brought (in Keycloak too).
    capabilities: list[str] | None = None
    add_capabilities: list[str] | None = None
    remove_capabilities: list[str] | None = None
    project_limit: int | None = None


class UserEnrollIn(BaseModel):
    # House envelope style: unknown fields are a 422, not a silent ignore.
    model_config = ConfigDict(extra="forbid")
    email: str
    display_name: str | None = None
    username: str | None = Field(default=None, max_length=100)
    first_name: str | None = Field(default=None, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    status: str = "pending"
    inference_daily_token_budget: int | None = None
    capabilities: list[str] = []


def _role_missing(e: KCRoleMissing) -> dict:
    """409 detail for a capability whose realm role the realm lacks."""
    return {"reason": "kc_role_missing", "role": e.role}


async def _other_active_admins(conn, user_id: str) -> int:
    """Count active admins OTHER than user_id — used to guard the last
    remaining active admin from being demoted/disabled and locking everyone
    out of admin (mirrors the rail delete_user already has).

    Counts by the `admin` CAPABILITY, not the legacy `role` column: the
    column is a best-effort mirror of capabilities (kept in sync by
    set_capabilities), but real admin access is gated on the capability
    alone (see deps._principal). Counting by column would let a desynced
    row — role='admin' without the capability — masquerade as a real admin
    and defeat this guard."""
    cur = await conn.execute(
        "SELECT count(*) FROM users WHERE 'admin' = ANY(capabilities) "
        "AND status='active' AND id <> %s",
        (user_id,),
    )
    return (await cur.fetchone())[0]


_USER_QUERY_PARAMS = ("q", "status", "capability", "limit", "offset")
_CAPABILITY_PATTERN = "^(" + "|".join(sorted(KNOWN_CAPABILITIES)) + ")?$"


@router.get("/users")
async def list_all(
    request: Request,
    response: Response,
    q: str | None = Query(None, max_length=200),
    status: str | None = Query(None, pattern="^(active|pending|disabled)?$"),
    capability: str | None = Query(None, pattern=_CAPABILITY_PATTERN),
    limit: int | None = Query(None, ge=1, le=200),
    offset: int = Query(0, ge=0),
    _: deps.Principal = Depends(deps.require_admin), conn=Depends(deps.get_conn, scope="function")
):
    """Every user as a list. With no parameters that is the whole table (the
    older AdminPanel reads it so). With any of q/status/capability/limit/offset
    it is one page (limit defaults to 50) and `X-Total-Count` carries the number
    of matches before paging."""
    if not any(k in request.query_params for k in _USER_QUERY_PARAMS):
        return await users.list_users(conn)
    rows, total = await users.search_users(
        conn, q=q, status=status or None, capability=capability or None,
        limit=limit or 50, offset=offset,
    )
    response.headers["X-Total-Count"] = str(total)
    return rows


def _capabilities_after(data: dict, current: set[str]) -> list[str] | None:
    """The capabilities a PATCH leaves, or None when it doesn't touch them."""
    add = set(data.get("add_capabilities") or ())
    remove = set(data.get("remove_capabilities") or ())
    whole = data.get("capabilities")
    if whole is None and not (add or remove):
        return None
    if whole is not None and (add or remove):
        raise HTTPException(status_code=422, detail="send capabilities, or add/remove, not both")
    if add & remove:
        raise HTTPException(status_code=422, detail="a capability both added and removed")
    after = set(whole) if whole is not None else (current | add) - remove
    if not (after | add | remove).issubset(KNOWN_CAPABILITIES):
        raise HTTPException(status_code=422, detail="unknown capability")
    return sorted(after)


@router.patch("/users/{user_id}")
async def patch_user(
    user_id: str,
    body: UserPatchIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
    kc=Depends(deps.get_kc_admin),
):
    # exclude_unset distinguishes "field absent" (untouched) from "explicit
    # null" (clear back to the deployment default) — required for the budget.
    data = body.model_dump(exclude_unset=True)

    # Serialize admin mutations before reading the target and counting other admins.
    await conn.execute("SELECT pg_advisory_xact_lock(73102, 43)")
    target = await users.get_user(conn, user_id)  # need oidc_sub for KC calls
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    if await users.is_line(conn, user_id):  # a line's service user is changed only through its line
        raise HTTPException(status_code=409, detail={"reason": "phone_line"})
    sub = target["oidc_sub"]
    caps = _capabilities_after(data, set(target["capabilities"]))  # refuses before any write

    if "status" in data:
        if data["status"] not in ("active", "pending", "disabled"):
            raise HTTPException(status_code=422, detail="bad status")
        if (
            data["status"] != "active"
            and "admin" in set(target["capabilities"])
            and target["status"] == "active"
            and await _other_active_admins(conn, user_id) == 0
        ):
            raise HTTPException(
                status_code=409, detail={"reason": "last_active_admin"}
            )
        await users.set_status(conn, user_id, data["status"])
        if kc is not None and sub:
            try:
                await kc.set_enabled(sub, data["status"] == "active")
            except Exception:
                logger.warning("KC set_enabled failed for %s", sub)
    if caps is not None:
        if (
            "admin" in set(target["capabilities"])
            and "admin" not in set(caps)
            and target["status"] == "active"
            and await _other_active_admins(conn, user_id) == 0
        ):
            raise HTTPException(
                status_code=409, detail={"reason": "last_active_admin"}
            )
        current = set(target["capabilities"])
        if kc is not None and sub:
            to_add = sorted(set(caps) - current)
            to_remove = sorted(current - set(caps))
            try:
                # Revoke first and hard-fail: a swallowed KC revoke would be
                # re-granted from the token at the user's next login (fail-open).
                if to_remove:
                    await kc.remove_realm_roles(sub, to_remove)
                if to_add:
                    await kc.assign_realm_roles(sub, to_add)
            except KCRoleMissing as e:
                raise HTTPException(status_code=409, detail=_role_missing(e))
            except Exception as e:
                logger.warning("KC role reconcile failed for %s: %s", sub, e)
                raise HTTPException(
                    status_code=502,
                    detail={"reason": "kc_role_sync_failed", "message": "Keycloak role sync failed. Capabilities unchanged."},
                )
        await users.set_capabilities(conn, user_id, caps)
    if "inference_daily_token_budget" in data:
        budget = data["inference_daily_token_budget"]
        if budget is not None and budget < 0:
            raise HTTPException(status_code=422, detail="budget must be >= 0")
        await users.set_inference_budget(conn, user_id, budget)
    if "project_limit" in data:
        limit = data["project_limit"]
        if limit is not None and not 0 <= limit <= _PG_INT_MAX:
            raise HTTPException(
                status_code=422, detail=f"project_limit must be between 0 and {_PG_INT_MAX}")
        await users.set_project_limit(conn, user_id, limit)
    updated = await users.get_user(conn, user_id)
    if updated is None:
        raise HTTPException(status_code=404, detail="User not found")
    await admin_activity.account(conn, principal.user_id, target, updated)
    return updated


@router.get("/activity")
async def activity(before: int | None = Query(None, ge=1, le=2**63-1),
                   _: deps.Principal = Depends(deps.require_admin),
                   conn=Depends(deps.get_conn, scope="function")):
    return await admin_activity.recent(conn, before=before)


@router.get("/users/{user_id}/details")
async def account_details(user_id: uuid.UUID, _: deps.Principal = Depends(deps.require_admin),
                          conn=Depends(deps.get_conn, scope="function")):
    rows = await conn.execute(
        "SELECT p.name,m.role, m.role='owner' AND NOT EXISTS (SELECT 1 FROM project_members o "
        "WHERE o.project_id=p.id AND o.role='owner' AND o.user_id<>m.user_id) "
        "FROM project_members m JOIN projects p ON p.id=m.project_id WHERE m.user_id=%s ORDER BY p.name",
        (user_id,))
    memberships = [dict(name=n, role=r, sole_owner=sole) for n, r, sole in await rows.fetchall()]
    impact = await conn.execute(
        "SELECT count(*), count(*) FILTER (WHERE NOT EXISTS "
        "(SELECT 1 FROM library_entries e WHERE e.doc_id=l.doc_id AND e.user_id<>l.user_id) "
        "AND NOT EXISTS (SELECT 1 FROM project_documents p WHERE p.doc_id=l.doc_id)) "
        "FROM library_entries l WHERE l.user_id=%s", (user_id,))
    entries, exclusive = await impact.fetchone()
    return {"memberships": memberships, "entries": entries, "exclusive": exclusive,
            "activity": await admin_activity.recent(conn, subject=user_id, limit=5)}


@router.get("/projects")
async def list_projects(ownerless: bool = False,
                        _: deps.Principal = Depends(deps.require_admin),
                        conn=Depends(deps.get_conn, scope="function")):
    """Every project (A0 §9.5): owners, member and document counts, and
    whether it is ownerless (its last Owner was deleted) — the recovery list.
    Admins see owners' emails as labels' last resort, like the Users list."""
    cur = await conn.execute(
        "SELECT p.id, p.name, p.created_at, "
        "(SELECT count(*) FROM project_members m WHERE m.project_id = p.id), "
        "(SELECT count(*) FROM project_documents d "  # CURRENT
        "WHERE d.project_id = p.id AND d.verified AND d.is_current), "
        "COALESCE((SELECT json_agg(json_build_object('id', u.id, 'first_name', u.first_name, "
        "'last_name', u.last_name, 'display_name', u.display_name, 'username', u.username, "
        "'email', u.email) ORDER BY m.added_at, u.id) "
        "FROM project_members m JOIN users u ON u.id = m.user_id "
        "WHERE m.project_id = p.id AND m.role = 'owner'), '[]'::json) "
        "FROM projects p "
        "WHERE NOT %s OR NOT EXISTS (SELECT 1 FROM project_members m "
        "WHERE m.project_id = p.id AND m.role = 'owner') "
        "ORDER BY p.created_at DESC, p.id", (ownerless,))
    out = []
    for r in await cur.fetchall():
        owners = [{"id": o["id"], "name": people.person_label(
            first_name=o["first_name"], last_name=o["last_name"], display_name=o["display_name"],
            username=o["username"], email=o["email"], show_email=True)} for o in r[5]]
        out.append({"id": str(r[0]), "name": r[1], "created_at": r[2], "member_count": r[3],
                    "doc_count": r[4], "owners": owners, "ownerless": not owners})
    return out


@router.post("/users", status_code=201)
async def enroll_user(
    body: UserEnrollIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
    kc=Depends(deps.get_kc_admin),
):
    """Pre-provision an account. When a Keycloak admin client is configured,
    this CREATES the Keycloak user, assigns its realm-role capabilities, and
    inserts an already-linked row — with compensation (delete the just-created
    Keycloak user) if the local insert fails afterward. Otherwise it falls
    back to today's app-only behavior: an unlinked row (oidc_sub NULL) that
    its owner claims on first verified-email login (resolver branch 2
    preserves the chosen role/status/budget)."""
    if body.status not in ("active", "pending", "disabled"):
        raise HTTPException(status_code=422, detail="bad status")
    caps = sorted(set(body.capabilities))
    if not set(caps).issubset(KNOWN_CAPABILITIES):
        raise HTTPException(status_code=422, detail="unknown capability")
    if body.inference_daily_token_budget is not None and body.inference_daily_token_budget < 0:
        raise HTTPException(status_code=422, detail="budget must be >= 0")

    if kc is None:
        try:
            user = await users.enroll_user(
                conn, email=body.email, display_name=body.display_name,
                status=body.status, capabilities=caps,
                inference_daily_token_budget=body.inference_daily_token_budget,
                username=body.username, first_name=body.first_name, last_name=body.last_name)
        except ValueError:
            raise HTTPException(status_code=409, detail="email already exists")
        await admin_activity.account(conn, principal.user_id, after=user)
        return {"user": user, "onboarding": "manual"}

    try:
        exists = await kc.find_user_by_email(body.email)
    except KCAdminError as e:
        raise HTTPException(status_code=502, detail=f"Keycloak lookup failed: {e}")
    if exists:
        raise HTTPException(status_code=409, detail="email already exists in Keycloak")
    try:
        sub = await kc.create_user(email=body.email, display_name=body.display_name,
                                   email_verified=True, username=body.username,
                                   first_name=body.first_name, last_name=body.last_name)
    except KCAdminError as e:
        raise HTTPException(status_code=502, detail=f"Keycloak create failed: {e}")
    try:
        await kc.assign_realm_roles(sub, caps)
        onboarding, temp = "email", None
        if await kc.realm_smtp_configured():
            await kc.send_actions_email(sub, ["VERIFY_EMAIL", "UPDATE_PASSWORD"])
        else:
            temp = secrets.token_urlsafe(12)
            await kc.set_temp_password(sub, temp, temporary=True)
            onboarding = "temp_password"
        iss = load_auth_config(os.environ).oidc_issuer
        user = await users.enroll_linked_user(
            conn, iss=iss, sub=sub, email=body.email,
            display_name=body.display_name, capabilities=caps, status=body.status,
            inference_daily_token_budget=body.inference_daily_token_budget,
            username=body.username, first_name=body.first_name, last_name=body.last_name)
    except Exception as e:  # compensate: no orphaned Keycloak user
        try:
            await kc.delete_user(sub)
        except Exception:
            pass
        if isinstance(e, ValueError):
            raise HTTPException(status_code=409, detail="email already exists")
        if isinstance(e, KCRoleMissing):
            raise HTTPException(status_code=409, detail=_role_missing(e))
        raise HTTPException(status_code=502, detail=f"enroll failed: {e}")
    await admin_activity.account(conn, principal.user_id, after=user)
    out = {"user": user, "onboarding": onboarding}
    if temp:
        out["temp_password"] = temp
    return out


@router.delete("/users/{user_id}", status_code=204)
async def delete_user(
    user_id: str,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
    kc=Depends(deps.get_kc_admin),
):
    """Hard delete (admin-console spec §4): sessions, PATs, usage, library
    entries, project memberships and chat history all cascade (projects survive,
    ownerless if this was their last Owner — A0); content nobody else
    holds is then garbage-collected (A1 §3). Rails are server-side — the UI
    hiding them is cosmetic. Reasons are machine-readable in detail.reason."""
    try:
        uuid.UUID(user_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="User not found")
    # Serialize admin mutations before reading the target and counting other admins.
    await conn.execute("SELECT pg_advisory_xact_lock(73102, 43)")
    target = await users.get_user(conn, user_id)
    if target is None:
        # 404 for never-existed == already-deleted: no enumeration signal.
        raise HTTPException(status_code=404, detail="User not found")
    if await users.is_line(conn, user_id):  # it goes with its line, never alone
        raise HTTPException(status_code=409, detail={"reason": "phone_line"})
    if target["id"] == principal.user_id:
        raise HTTPException(status_code=409, detail={"reason": "self"})
    if target["id"] == users.SEED_ADMIN_ID:
        raise HTTPException(
            status_code=409,
            detail={"reason": "seed_admin"},
        )
    if (
        "admin" in set(target["capabilities"])
        and target["status"] == "active"
        and await _other_active_admins(conn, user_id) == 0
    ):
        raise HTTPException(
            status_code=409, detail={"reason": "last_active_admin"}
        )
    # Collect the user's entry docs BEFORE the rows cascade away; GC runs
    # after — a cascade never runs app code.
    doc_ids = await doc_content.docs_referenced_by_user(conn, user_id)
    await users.delete_user(conn, user_id)
    await admin_activity.account(conn, principal.user_id, before=target)
    if kc is not None and target["oidc_sub"]:
        try:
            await kc.delete_user(target["oidc_sub"])
        except Exception:
            logger.warning("KC delete failed for %s (app row already removed)",
                           target["oidc_sub"])
    for doc_id in doc_ids:
        await doc_content.gc_content_if_orphaned(conn, doc_id, trigger="user_deleted")
    return Response(status_code=204)


@router.get("/overview")
async def overview(
    _: deps.Principal = Depends(deps.require_admin), conn=Depends(deps.get_conn, scope="function"),
):
    """The Overview page's health checks: each part of the deployment, one line, never a hang."""
    checks = await console_overview.run_checks(conn, get_router())
    row = await (await conn.execute("""
        SELECT (SELECT count(*) FROM users WHERE kind='person' AND status='active'),
               (SELECT count(*) FROM users WHERE kind='person' AND status='pending'),
               (SELECT count(*) FROM projects), count(*), coalesce(sum(size_bytes),0),
               count(*) FILTER (WHERE state='failed'),
               (SELECT coalesce(sum(prompt_tokens+eval_tokens),0) FROM inference_usage
                WHERE day=(now() AT TIME ZONE 'UTC')::date)
        FROM documents
    """)).fetchone()
    totals = dict(zip(("active", "pending", "projects", "documents", "bytes", "failed", "tokens"), map(int, row)))
    return {"checks": [c.to_json() for c in checks], "totals": totals}


@router.get("/models")
async def models_catalog(_: deps.Principal = Depends(deps.require_admin)):
    """What the console's Models section chooses from: every provider (an unreachable one is listed, with no
    models) and every chat model the environment allows. The console's own chat-model selection does not narrow
    this list; the admin picks from it. `detected` is what "Auto" means for a provider before any choice: the host
    rule alone, with no model name and no override."""
    llm = get_router()
    models, failed = await llm.list_models()
    offered = model_router.offered_chat_models(models, model_router.get_config().embed_model)
    return {
        "providers": [
            {"name": name, "kind": p.config.kind, "host": deployment_info.url_host(p.config.url),
             "detected": "local" if model_settings.is_local(p.config, "", {}) else "cloud",
             "reachable": name not in failed}
            for name, p in llm.providers.items()
        ],
        "models": [
            {"id": m.id, "provider": m.provider, "kind": m.kind, "name": m.name,
             "reported_window": m.capabilities.context_window,
             "cloud_name": m.kind == "ollama" and model_settings.is_ollama_cloud(m.name)}
            for m in offered
        ],
        "limits": {"num_ctx_max": inference_limits.get_limits().num_ctx_max},
    }


@router.get("/inference/config")
async def inference_config(
    _: deps.Principal = Depends(deps.require_admin), conn=Depends(deps.get_conn, scope="function"),
):
    """Read-only view of the effective inference config — why a model 422s,
    without shell access. Never includes API keys (spec §4.5). `summarize_model` keeps its name for old
    consumers; it is the reader the Models settings resolve to (the console's, else the environment's, else
    the chat model), worded as the Overview words it."""
    cfg = model_router.get_config()
    reader = (await model_settings.load_models_settings(conn, os.environ)).reader
    llm = get_router()
    models, failed = await llm.list_models()
    counts: dict[str, int] = {}
    for m in models:
        counts[m.provider] = counts.get(m.provider, 0) + 1
    return {
        "ollama_url": cfg.ollama_url,   # where embeddings run (spec §4.6)
        "timeout_s": cfg.timeout_s,
        "allowed_models": (
            list(cfg.allowed_models) if cfg.allowed_models is not None else None
        ),
        "summarize_model": model_settings.CHAT_READER if reader == "chat" else reader,
        "embed_model": cfg.embed_model,
        "daily_token_budget": cfg.daily_token_budget,
        "providers": [
            {"name": name, "kind": p.config.kind, "url_host": urlsplit(p.config.url).hostname,
             "models": None if name in failed else counts.get(name, 0)}
            for name, p in llm.providers.items()
        ],
    }


def _model_tag(model: str, providers: Mapping[str, Any], locality: Mapping[str, str]) -> str:
    """`local`, `cloud` or `unknown` for a stored model id, from its provider's mark as it is now (so changing a
    mark re-tags history). `''` (written before migration 023) and an id whose provider is no longer configured,
    including a bare reader name the router could not place, are `unknown`."""
    prefix, _, name = model.partition(":")
    provider = providers.get(prefix) if name else None
    if provider is None:
        return "unknown"
    return "local" if model_settings.is_local(provider.config, name, locality) else "cloud"


@router.get("/inference/usage")
async def inference_usage(
    days: int = 7,
    group: Literal["user_day", "model", "user", "day"] = "user_day",
    user_id: uuid.UUID | None = None,
    model: str | None = None,
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Usage over the last `days` (clamped 1..90) deployment days, summed by `group` (see
    `inference_budget.admin_usage_grouped`). `group` absent is `user_day`: the list this route always returned.
    `user_id` and `model` filter before grouping; `model=` (empty) is the rows from before the upgrade. The
    `model` group adds `tag`: `local`, `cloud` or `unknown`, read per request from the Models section's marks."""
    days = max(1, min(90, days))
    rows = await inference_budget.admin_usage_grouped(
        conn, days=days, group=group, user_id=str(user_id) if user_id else None, model=model)
    if group == "model":
        ms = await model_settings.load_models_settings(conn, os.environ)
        providers = get_router().providers
        for r in rows:
            r["tag"] = _model_tag(r["model"], providers, ms.provider_locality)
    return rows


# ---------- deployment defaults for user preferences ----------

class UserDefaultsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    values: dict[str, Any]


@router.get("/defaults")
async def get_user_defaults(
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    return await user_defaults.admin_view(conn)


@router.put("/defaults")
async def put_user_defaults(
    body: UserDefaultsIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    try:
        await user_defaults.save(conn, body.values, updated_by=str(principal.user_id))
    except user_defaults.DefaultsError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return await user_defaults.admin_view(conn)


@router.post("/defaults/{name}/apply-to-everyone")
async def apply_user_default_to_everyone(
    name: str,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Every browser drops its user's own choice for this setting the next
    time it loads the defaults."""
    try:
        await user_defaults.apply_to_everyone(conn, name, updated_by=str(principal.user_id))
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown setting")
    return await user_defaults.admin_view(conn)


# ---------- the assistant: house rules and the profile library (profile library spec, 2026-11-16) ----------

_LIBRARY_STATUS = {"not_found": 404, "name_taken": 409, "default_required": 409, "builtin": 409, "invalid": 422}


def _library_refusal(e: profile_library.LibraryError):
    return refusal(_LIBRARY_STATUS.get(e.code, 422), e.code, e.message)


class ProfileNewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1000)
    text: str = Field(min_length=1, max_length=assistant_profile.PROFILE_MAX_CHARS)
    backstory: str = Field(default="", max_length=2 * profile_library.BACKSTORY_MAX_CHARS)
    mode: str = Field(default="librarian", max_length=40)
    webMode: str | None = Field(default=None, max_length=20)
    defaultModel: str | None = Field(default=None, max_length=300)
    maxToolRounds: int | None = None
    personalize: bool = False
    toolPolicy: dict | None = None


class ProfileChangeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    text: str | None = Field(default=None, min_length=1, max_length=assistant_profile.PROFILE_MAX_CHARS)
    backstory: str | None = Field(default=None, max_length=2 * profile_library.BACKSTORY_MAX_CHARS)
    enabled: bool | None = None
    isDefault: bool | None = None
    mode: str | None = Field(default=None, max_length=40)
    webMode: str | None = Field(default=None, max_length=20)
    defaultModel: str | None = Field(default=None, max_length=300)
    maxToolRounds: int | None = None
    personalize: bool | None = None
    toolPolicy: dict | None = None


class ProfileOrderIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: list[str] = Field(max_length=500)


class HouseRulesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(max_length=profile_library.HOUSE_RULES_MAX_CHARS)


class ProfilePreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(default="", max_length=200)
    text: str = Field(default="", max_length=assistant_profile.PROFILE_MAX_CHARS)
    backstory: str = Field(default="", max_length=2 * profile_library.BACKSTORY_MAX_CHARS)
    mode: str = Field(default="librarian", max_length=40)
    webMode: str | None = Field(default=None, max_length=20)
    personalize: bool = False


def _text_warnings(text: str) -> list[str]:
    """What the editor warns about: a tool named in the text, and double braces that aren't a placeholder."""
    warnings = assistant_profile.profile_warnings(text)
    odd = profile_text.unknown(text)
    if odd:
        known = ", ".join("{{" + p + "}}" for p in profile_text.PLACEHOLDERS)
        warnings.append(f"{', '.join(odd)} is not a placeholder and is sent as written. The placeholders are {known}.")
    return warnings


def _combined(house: str, text: str, backstory: str = "") -> str:
    return profile_text.compose(house, backstory, text)


async def _library_view(conn) -> dict:
    """What the admin console shows: the house rules, every profile with its text, and the file while it is the
    profile. The text is the deployer's own instruction: it goes to admins only, and is never logged."""
    house = await profile_library.house_rules(conn)
    rows = await profile_library.list_profiles(conn)
    cur = await conn.execute("SELECT profile_id::text, count(*) FROM chat_sessions WHERE profile_id IS NOT NULL "
                             "GROUP BY profile_id")
    chats = dict(await cur.fetchall())
    file_on = assistant_profile.file_path() is not None
    # The Librarian has no text; while it is the only profile, the file is its text.
    file_text = assistant_profile._from_file() if file_on and all(r.builtin for r in rows) else ""
    return {
        "houseRules": {"text": house, "maxChars": profile_library.HOUSE_RULES_MAX_CHARS, "warnings": _text_warnings(house)},
        "profiles": [{"id": r.id, "name": r.name, "description": r.description, "text": r.text,
                      "backstory": r.backstory, "mode": r.mode, "webMode": r.web_mode,
                      "defaultModel": r.default_model, "maxToolRounds": r.max_tool_rounds,
                      "personalize": r.personalize, "toolPolicy": r.tool_policy,
                      "enabled": r.enabled, "isDefault": r.is_default, "builtin": r.builtin,
                      "chats": chats.get(r.id, 0), "warnings": _text_warnings(r.text),
                      "combinedChars": len(_combined(house, r.text, r.backstory))} for r in rows],
        # While the library is empty the file at CHAT_ASSISTANT_PROFILE_FILE is the profile; its text is offered so
        # an admin can start the first profile from it.
        "file": {"configured": file_on, "inUse": bool(file_text), "text": file_text},
        "maxChars": assistant_profile.PROFILE_MAX_CHARS,
        "backstoryMaxChars": profile_library.BACKSTORY_MAX_CHARS,
        "nameMaxChars": profile_library.NAME_MAX_CHARS, "descriptionMaxChars": profile_library.DESCRIPTION_MAX_CHARS,
        "placeholders": list(profile_text.PLACEHOLDERS),
        "modes": list(profile_library.PROFILE_MODES),
    }


@router.get("/assistant/profiles")
async def get_assistant_library(
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    return await _library_view(conn)


@router.post("/assistant/profiles")
async def add_assistant_profile(
    body: ProfileNewIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Add a profile; the first one becomes the default. 409 name_taken, 422 invalid."""
    try:
        await profile_library.create_profile(
            conn, name=body.name, description=body.description, text=body.text,
            backstory=body.backstory, mode=body.mode, web_mode=body.webMode,
            default_model=body.defaultModel, max_tool_rounds=body.maxToolRounds,
            personalize=body.personalize, tool_policy=body.toolPolicy,
            updated_by=str(principal.user_id))
    except profile_library.LibraryError as e:
        raise _library_refusal(e) from None
    return await _library_view(conn)


# Before /assistant/profiles/{profile_id}: "order" is not a profile.
@router.put("/assistant/profiles/order")
async def order_assistant_profiles(
    body: ProfileOrderIn,
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    await profile_library.reorder(conn, body.ids)
    return await _library_view(conn)


@router.put("/assistant/profiles/{profile_id}")
async def change_assistant_profile(
    profile_id: str,
    body: ProfileChangeIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Change what is sent. 404 not_found, 409 name_taken, 409 default_required (turning the default off), 409
    builtin (turning The Librarian off or giving it text)."""
    sent = body.model_fields_set
    unset = profile_library._UNSET
    try:
        await profile_library.update_profile(
            conn, profile_id, name=body.name, description=body.description, text=body.text, enabled=body.enabled,
            is_default=body.isDefault, backstory=body.backstory, mode=body.mode,
            web_mode=body.webMode if "webMode" in sent else unset,
            default_model=body.defaultModel if "defaultModel" in sent else unset,
            max_tool_rounds=body.maxToolRounds if "maxToolRounds" in sent else unset,
            personalize=body.personalize if "personalize" in sent else None,
            tool_policy=body.toolPolicy if "toolPolicy" in sent else unset,
            updated_by=str(principal.user_id))
    except profile_library.LibraryError as e:
        raise _library_refusal(e) from None
    return await _library_view(conn)


@router.delete("/assistant/profiles/{profile_id}")
async def delete_assistant_profile(
    profile_id: str,
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Delete a profile. The chats that used it use the default from their next message; `chats` is how many.
    409 builtin: The Librarian can't be deleted."""
    try:
        used = await profile_library.delete_profile(conn, profile_id)
    except profile_library.LibraryError as e:
        raise _library_refusal(e) from None
    return {**await _library_view(conn), "chats": used}


@router.put("/assistant/house-rules")
async def put_house_rules(
    body: HouseRulesIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Save the house rules; empty text removes them."""
    try:
        await profile_library.save_house_rules(conn, body.text, updated_by=str(principal.user_id))
    except profile_library.LibraryError as e:
        raise _library_refusal(e) from None
    return await _library_view(conn)


@router.post("/assistant/preview")
async def preview_assistant_profile(
    body: ProfilePreviewIn,
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """The full system message a sample turn would get with this text as its profile, after the saved house rules:
    an indexed 10-page document, no pins, the tools that turn is offered under the deployment's web search mode,
    placeholders filled. So an admin sees the text being edited next to the app's rules before anyone chats with
    it. Saves nothing."""
    from ..chat.context import today_line, today_text
    from ..chat.prompt import system_rules
    from ..chat.tools import ToolContext, available_tools
    from ..services.doc_search import ReadableDoc

    house = await profile_library.house_rules(conn)
    text = assistant_profile.clean_profile(body.text).strip()
    backstory = assistant_profile.clean_profile(body.backstory).strip()[:profile_library.BACKSTORY_MAX_CHARS]
    combined = _combined(house, text, backstory)
    now = datetime.now(timezone.utc)
    lead = profile_text.fill(combined, date=today_text(now, "UTC"), app=app_identity.current().name,
                             profile=" ".join(body.name.split()))
    sample = ReadableDoc("0" * 64, "Example.pdf", "indexed", 10)
    # The same call a real document chat makes (chat/orchestrator.py), so the preview can't show a combination
    # no turn has (web_search beside the offer sentence); a project chat's document_outline isn't offered.
    options = await chat_options.load_chat_options(conn)
    mode_val = body.mode.strip().lower() if body.mode.strip().lower() in profile_library.PROFILE_MODES else "librarian"
    web_val = body.webMode.strip().lower() if body.webMode and body.webMode.strip().lower() in profile_library.WEB_MODES else options.web_search
    offered = available_tools(ToolContext("", sample, web_mode=web_val, personalize=bool(body.personalize)))
    preview = system_rules(sample, offered, has_pins=False, profile=lead.text, placed=lead.used, persona=bool(text),
                           today=today_line(now, "UTC"), mode=mode_val, has_user_context=bool(body.personalize))
    return {"preview": preview, "warnings": _text_warnings(text), "combinedChars": len(combined)}


class ProfileDraftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str = Field(min_length=1, max_length=profile_draft.DESCRIPTION_MAX_CHARS)
    model: str | None = Field(default=None, max_length=300)   # a chat model to write it; None: the helper
    mode: str = Field(default="librarian", max_length=40)

    @field_validator("description")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Describe the assistant first.")
        return v


@router.post("/assistant/draft")
async def draft_assistant_profile(
    body: ProfileDraftIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """A whole character from the admin's notes (character profiles spec): name, description, backstory and rules,
    written by the chosen chat model or else the helper. Nothing is saved: the console puts the parts in its editor.
    409 helper_off, 422 unknown_model, 429 budget_exhausted, 502 draft_failed."""
    mode_val = body.mode.strip().lower() if body.mode.strip().lower() in profile_library.PROFILE_MODES else "librarian"
    try:
        got = await profile_draft.draft(conn, body.description, user_id=str(principal.user_id), model=body.model,
                                        mode=mode_val)
    except UnknownModel:
        raise refusal(422, "unknown_model", "That model isn't available any more. Choose another.") from None
    except helper.HelperError as e:
        if e.kind == "off":
            raise refusal(409, "helper_off", "No helper model is set up. Choose one in Models, or pick a model "
                                             "to write it.") from None
        if e.kind == "over_budget":
            raise refusal(429, "budget_exhausted", "Daily inference budget exhausted.") from None
        got = None
    if got is None:
        raise refusal(502, "draft_failed", "The model couldn't write a draft. Try again.")
    return {"name": got.name, "description": got.description, "backstory": got.backstory, "text": got.text,
            "warnings": _text_warnings("\n".join((got.backstory, got.text)))}



class ProfileDescribeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(default="", max_length=200)
    backstory: str = Field(default="", max_length=2 * profile_library.BACKSTORY_MAX_CHARS)
    text: str = Field(default="", max_length=assistant_profile.PROFILE_MAX_CHARS)

    @model_validator(mode="after")
    def _something_to_describe(self):
        if not (self.backstory.strip() or self.text.strip()):
            raise ValueError("Write the backstory or the rules first.")
        return self


@router.post("/assistant/describe")
async def describe_assistant_profile(
    body: ProfileDescribeIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """The one line people see under the profile's name, written by the helper from the profile being edited
    (character profiles spec). Saves nothing. 409 helper_off, 429 budget_exhausted, 502 describe_failed."""
    try:
        line = await profile_draft.describe(conn, name=body.name, backstory=body.backstory, text=body.text,
                                            user_id=str(principal.user_id))
    except helper.HelperError as e:
        if e.kind == "off":
            raise refusal(409, "helper_off", "No helper model is set up. Choose one in Models.") from None
        if e.kind == "over_budget":
            raise refusal(429, "budget_exhausted", "Daily inference budget exhausted.") from None
        line = None
    if line is None:
        raise refusal(502, "describe_failed", "The helper model couldn't write a description. Try again.")
    return {"description": line}


class ProfileSampleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(default="", max_length=200)
    backstory: str = Field(default="", max_length=2 * profile_library.BACKSTORY_MAX_CHARS)
    text: str = Field(default="", max_length=assistant_profile.PROFILE_MAX_CHARS)
    question: str = Field(min_length=1, max_length=profile_sample.QUESTION_MAX_CHARS)
    model: str = Field(min_length=1, max_length=300)
    mode: str = Field(default="librarian", max_length=40)

    @field_validator("question")
    @classmethod
    def _asked(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Ask it something first.")
        return v


@router.post("/assistant/sample")
async def sample_assistant_profile(
    body: ProfileSampleIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Try it: the profile being edited, unsaved, answers one question with the chosen chat model, as a chat with no
    document would ask it (character profiles spec). The reply is stored nowhere. 422 unknown_model, 429
    budget_exhausted, 502 sample_failed."""
    try:
        reply = await profile_sample.sample(conn, name=body.name, backstory=body.backstory, text=body.text,
                                            question=body.question, model=body.model,
                                            user_id=str(principal.user_id), mode=body.mode)
    except UnknownModel:
        raise refusal(422, "unknown_model", "That model isn't available any more. Choose another.") from None
    except helper.HelperError as e:
        if e.kind == "over_budget":
            raise refusal(429, "budget_exhausted", "Daily inference budget exhausted.") from None
        reply = None
    if reply is None:
        raise refusal(502, "sample_failed", "The model didn't answer. Try again, or pick another model.")
    return {"reply": reply}

# ---------- chat options (C2.1 Task 13) ----------

class ChatOptionsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Each field is optional, and a field that is present is applied: null resets that setting (the environment,
    # or the default, applies again), so absent and null mean different things (model_fields_set tells them
    # apart). A body with neither field would do nothing and is refused.
    web_search: Literal["ask", "auto", "off"] | None = None
    voice_input: StrictBool | None = None

    @model_validator(mode="after")
    def _something_to_change(self):
        if not self.model_fields_set & {"web_search", "voice_input"}:
            raise ValueError("Send web_search, voice_input, or both.")
        return self


def _chat_options_view(options: chat_options.ChatOptions) -> dict:
    # `searxng`: false only when a deployer set SEARXNG_URL empty; the console then shows the control disabled.
    return {"web_search": options.web_search, "source": options.source,
            "searxng": bool(web_search_service.SEARXNG_URL),
            "voice_input": options.voice_input, "voice_source": options.voice_source}


@router.get("/chat-options")
async def get_chat_options(
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    return _chat_options_view(await chat_options.load_chat_options(conn))


@router.put("/chat-options")
async def put_chat_options(
    body: ChatOptionsIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Save how web search asks and/or whether voice input is on; null resets that setting. Web search applies
    from the next chat message. Switching voice input on starts the engine loading (its model downloads the
    first time), without making this response wait."""
    by = str(principal.user_id)
    saved = None
    if "web_search" in body.model_fields_set:
        saved = await chat_options.save_chat_options(conn, body.web_search, updated_by=by)
    if "voice_input" in body.model_fields_set:
        saved = await chat_options.save_voice_input(conn, body.voice_input, updated_by=by)
        if saved.voice_input:   # what applies after the save, so a reset that falls back to CHAT_VOICE_INPUT=on counts
            _warm_speech(saved)
    return _chat_options_view(saved)


def _warm_speech(options: chat_options.ChatOptions) -> None:
    try:
        speech_service.get_transcriber(wanted=speech_catalogue.wanted(options),
                                       engine=speech_service.chosen_engine(options),
                                       recognizers=speech_service.recognizer_names(options)).warm()
    except Exception:  # noqa: BLE001 - a saved setting must not become a 500; status shows the engine's state
        logger.warning("The speech engine couldn't start loading", exc_info=True)


# ---------- the chat's voice (spec 2026-11-03-google-speech) ----------

class ChatVoiceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    engine: Literal["kokoro", "google", "chirp"] | None   # null: CHAT_VOICE (or Kokoro) applies again
    voice: str | None = Field(default=None, max_length=40)   # Google's voice; empty: GOOGLE_TTS_VOICE, else Kore
    # Google's English accent (chat_voice.ACCENT_CODES). Left out: the one chosen before stays; null: removed, so
    # GOOGLE_TTS_LANGUAGE (else American) applies.
    accent: str | None = Field(default=None, max_length=10)


def _chat_voice_view(options: chat_options.ChatOptions) -> dict:
    voice = chat_voice.current(options)
    return {"engine": voice.engine, "voice": voice.voice, "source": voice.source, "engines": chat_voice.engines(),
            "voices": list(chat_voice.GOOGLE_VOICES), "model": (os.environ.get("GOOGLE_TTS_MODEL") or "").strip() or None,
            "accent": chat_voice.current_accent(options), "accents": chat_voice.accents()}


@router.get("/chat-voice")
async def get_chat_voice(
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    return _chat_voice_view(await chat_options.load_chat_options(conn))


@router.put("/chat-voice")
async def put_chat_voice(
    body: ChatVoiceIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Choose who speaks the chat's replies and Talk: Kokoro, with each person's own voice, or Google (Gemini-TTS or
    Chirp 3 HD), with the admin's voice unless a person picks their own. Documents and audiobooks keep Kokoro
    whatever this says. Applies from the next sentence read."""
    if "accent" in body.model_fields_set:
        if body.accent is not None and body.accent not in chat_voice.ACCENT_CODES:
            raise refusal(422, "unknown_accent", "That isn't one of the English accents Google's voices offer.")
        accent = body.accent
    else:
        accent = ((await chat_options.load_chat_options(conn)).chat_voice or {}).get("accent")
    value = None
    if body.engine in chat_voice.GOOGLE_ENGINES:
        needs = chat_voice.needs(body.engine)
        if needs:
            raise refusal(422, "engine_not_configured",
                          f"{chat_voice.LABELS[body.engine]} isn't set up on this server: it needs {needs}.")
        voice = body.voice or chat_voice.default_voice()
        if voice not in chat_voice.GOOGLE_VOICES:
            raise refusal(422, "unknown_voice", "That isn't one of Google's voices.")
        value = {"engine": body.engine, "voice": voice}
    elif body.engine == "kokoro":
        value = {"engine": "kokoro"}
    if value is not None and accent in chat_voice.ACCENT_CODES:
        value["accent"] = accent   # kept with Kokoro too, for when Google is chosen again
    saved = await chat_options.save_chat_voice(conn, value, updated_by=str(principal.user_id))
    return _chat_voice_view(saved)


# ---------- speech models (spec 2026-11-02-speech-model-choice) ----------

class SpeechModelChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str | None = Field(max_length=100)   # null: the server setting applies again


class SpeechModelIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    repo: str = Field(max_length=200)
    revision: str | None = Field(default=None, max_length=100)   # empty: the repo's latest commit, then pinned
    languages: list[str] = Field(default_factory=list, max_length=20)   # empty: what the model card says, else all
    label: str | None = Field(default=None, max_length=80)
    unconverted: StrictBool = False


def _speech_models_view(options: chat_options.ChatOptions) -> dict:
    """The engines and which one hears speech, then the list and which model applies. A remote engine has no list:
    SPEECH_MODEL names an OpenAI-compatible server's model, and a Google recognizer carries its own."""
    engine = speech_service.chosen_engine(options)
    base = {"engine": engine, "engine_source": speech_service.engine_source(options),
            "engines": speech_service.engines(options=options),
            # Whether to show Google's recognizers to tick, and the ones in use (spec 2026-11-04-google-recognizers).
            "google": {"offered": speech_service.google_offered(options),
                       "chosen": list(speech_service.recognizer_names(options)),
                       "source": speech_service.recognizer_source(options)}}
    if engine != "local":
        return {**base, "chosen": None, "source": "env", "models": []}
    models = speech_catalogue.all_models(os.environ, options.added_speech_models)
    current = speech_catalogue.wanted(options)
    listed = ([] if current.id in models else [current]) + list(models.values())
    offered = set(options.offered_speech_models)

    def row(model):
        # Offerable: made for particular languages, and able to run here. The disk is checked for offered models
        # only: it is what people wait on, and checking every model would make the console slow to open.
        out = speech_catalogue.view(model)
        out["offered"] = model.id in offered
        out["offerable"] = bool(model.languages) and not out["why_not"]
        out["on_disk"] = speech_disk.on_disk(model) if model.id in offered else None
        return out
    return {**base, "chosen": current.id, "source": speech_catalogue.source(options),
            "models": [row(m) for m in listed]}


class SpeechEngineChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    engine: Literal["local", "openai", "google"] | None   # null: the server setting applies again


@router.put("/speech-engine")
async def put_speech_engine(
    body: SpeechEngineChoice,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Choose who hears speech: Whisper here, the OpenAI-compatible server, or Google Cloud. Only an engine the
    deployer has configured can be chosen. With voice on, the new engine starts now on this worker, and on the
    others at their next speech request."""
    if body.engine is not None:
        needs = speech_service.engine_needs(body.engine, options=await chat_options.load_chat_options(conn))
        if needs:
            raise refusal(422, "engine_not_configured", f"That engine isn't set up on this server: it needs {needs}.")
    saved = await chat_options.save_speech_engine(conn, body.engine, updated_by=str(principal.user_id))
    if saved.voice_input:
        _warm_speech(saved)
    return _speech_models_view(saved)


@router.get("/speech-models")
async def get_speech_models(
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    return _speech_models_view(await chat_options.load_chat_options(conn))


@router.put("/speech-models/choice")
async def put_speech_model_choice(
    body: SpeechModelChoice,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Choose the deployment's speech model; null goes back to the server setting. With voice on, the new model
    starts loading now on this worker, and on the others at their next speech request."""
    if body.id is not None:
        options = await chat_options.load_chat_options(conn)
        model = speech_catalogue.all_models(os.environ, options.added_speech_models).get(body.id)
        if model is None:
            raise refusal(422, "unknown_speech_model", "That speech model isn't in the list.")
        reason = speech_catalogue.why_not(model)
        if reason:
            raise refusal(422, "speech_model_cannot_run", reason)
    saved = await chat_options.save_speech_model(conn, body.id, updated_by=str(principal.user_id))
    if saved.voice_input and speech_service.chosen_engine(saved) == "local":
        _warm_speech(saved)
    return _speech_models_view(saved)


# ---------- Google recognizers, ticked from Google's own listing (spec 2026-11-04-google-recognizers) ----------

MAX_RECOGNIZERS = 10


def _recognizer_projects(names) -> list[str]:
    """The projects of recognizers already named, listed beside the key's own."""
    return list(dict.fromkeys(parts[0] for parts in map(google_names.split_name, names) if parts))


def _recognizer_row(row: dict, chosen: list[str]) -> dict:
    return {**row, "languages": [{"code": c, "name": WHISPER_LANGUAGES.get(c, c)} for c in row["languages"]],
            "chosen": row["name"] in chosen}


@router.get("/google-recognizers")
async def get_google_recognizers(
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Every recognizer Google lists for this server's key, read live: the ticked ones first, in order. A refusal
    is a line in Google's words; a ticked one Google didn't list is `missing`."""
    from ..speech import google_engine   # the audio packages load only when this is asked for
    options = await chat_options.load_chat_options(conn)
    chosen = list(options.google_recognizers)
    listing = await google_engine.list_recognizers(
        _recognizer_projects([*chosen, *speech_service.recognizer_names(options)]))
    found = {r["name"]: r for r in listing.recognizers}
    ordered = [found[n] for n in chosen if n in found] + sorted(
        (r for r in listing.recognizers if r["name"] not in chosen), key=lambda r: (r["location"], r["id"]))
    return {"recognizers": [_recognizer_row(r, chosen) for r in ordered], "chosen": chosen,
            "missing": [n for n in chosen if n not in found], "problems": listing.problems,
            "source": speech_service.recognizer_source(options),
            "in_use": list(speech_service.recognizer_names(options))}


class GoogleRecognizersIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    names: list[Annotated[str, Field(max_length=200)]] = Field(max_length=MAX_RECOGNIZERS + 5)


@router.put("/google-recognizers")
async def put_google_recognizers(
    body: GoogleRecognizersIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Tick Google recognizers, in order; an empty list goes back to GOOGLE_SPEECH_RECOGNIZER. Only a name Google
    itself lists for this server's key is saved: its location is the host the server sends its token to."""
    names = list(dict.fromkeys(n.strip() for n in body.names))
    if len(names) > MAX_RECOGNIZERS:
        raise refusal(422, "too_many_recognizers", f"At most {MAX_RECOGNIZERS} recognizers.")
    bad = next((n for n in names if not google_names.is_recognizer_name(n)), None)
    if bad is not None:
        raise refusal(422, "bad_recognizer", "That isn't a Google recognizer's full name.")
    if names:
        from ..speech import google_engine
        listing = await google_engine.list_recognizers(_recognizer_projects(names))
        names = list(dict.fromkeys(google_engine.canonical(n, listing) for n in names))   # as Google lists them
        found = {r["name"] for r in listing.recognizers}
        unknown = [n for n in names if n not in found]
        if unknown:
            why = f" Google said: {'; '.join(listing.problems)}" if listing.problems else ""
            raise refusal(422, "unknown_recognizer",
                          f"Google doesn't list {google_names.split_name(unknown[0])[2]} for this server's key.{why}")
    saved = await chat_options.save_google_recognizers(conn, names, updated_by=str(principal.user_id))
    if saved.voice_input and speech_service.chosen_engine(saved) == "google":
        _warm_speech(saved)
    return _speech_models_view(saved)


class OfferedSpeechModelsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: list[Annotated[str, Field(max_length=100)]] = Field(max_length=20)


@router.put("/speech-models/offered")
async def put_offered_speech_models(
    body: OfferedSpeechModelsIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """The models offered to people, in order: each hears the language it is made for when a person says they speak
    it (spec 2026-11-04-speech-choices-per-person). A model not on this server's disk starts downloading now, and
    people see it once it's here; sending it again retries a download that failed."""
    options = await chat_options.load_chat_options(conn)
    models = speech_catalogue.all_models(os.environ, options.added_speech_models)
    ids = list(dict.fromkeys(body.ids))
    for model_id in ids:
        model = models.get(model_id)
        if model is None:
            raise refusal(422, "unknown_speech_model", "That speech model isn't in the list.")
        if not model.languages:
            raise refusal(422, "not_offerable", "That model hears every language: the speech model above already does.")
        reason = speech_catalogue.why_not(model)
        if reason:
            raise refusal(422, "speech_model_cannot_run", reason)
    saved = await chat_options.save_offered_speech_models(conn, ids, updated_by=str(principal.user_id))
    for model_id in ids:
        if not speech_disk.on_disk(models[model_id]):
            speech_disk.start_download(models[model_id])
    return _speech_models_view(saved)


@router.post("/speech-models", status_code=201)
async def add_speech_model(
    body: SpeechModelIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Add a model from Hugging Face. It's looked up first, so a typo or a repo that isn't Whisper is refused here
    and not at load time, and it's pinned to a commit so it can't change under the deployment. Nothing downloads
    until someone chooses it."""
    repo, revision = body.repo.strip(), (body.revision or "").strip() or None
    if not speech_catalogue.REPO_RE.match(repo):
        raise refusal(422, "bad_repo", "Enter the Hugging Face repo as owner/name.")
    if revision and not speech_catalogue.REVISION_RE.match(revision):
        raise refusal(422, "bad_revision", "That isn't a commit or a branch name.")
    unknown = [code for code in body.languages if code not in WHISPER_LANGUAGES]
    if unknown:
        raise refusal(422, "bad_language", f"Not a language code Whisper knows: {', '.join(unknown)}.")
    try:
        facts = await asyncio.to_thread(speech_convert.inspect_repo, repo, revision)
    except speech_convert.NotOnHub:
        raise refusal(422, "not_on_hub", "Hugging Face has no such model or revision, or it's private.") from None
    except speech_convert.NotWhisper:
        raise refusal(422, "not_whisper", "That repo isn't a Whisper model this server can run.") from None
    except speech_convert.HubUnreachable:
        raise refusal(503, "hub_unreachable", "Hugging Face couldn't be reached. Try again in a moment.") from None
    engine = facts.engine
    if body.unconverted:
        if engine == speech_catalogue.FASTER_WHISPER:
            raise refusal(422, "already_converted", "That repo is already in CTranslate2 format: leave the box unticked.")
        engine = speech_catalogue.TRANSFORMERS
    entry = {"label": (body.label or "").strip() or repo.split("/", 1)[1], "engine": engine, "repo": repo,
             "revision": facts.revision, "languages": body.languages or list(facts.languages)}
    options = await chat_options.load_chat_options(conn)
    listed = speech_catalogue.all_models(os.environ, options.added_speech_models)
    if any((m.repo, m.revision, m.engine) == (repo, facts.revision, engine) for m in listed.values()):
        raise refusal(409, "already_listed", "That model is already in the list.")
    slug, tail = re.sub(r"[^a-z0-9._-]+", "-", repo.lower())[:78], "-unconverted" if body.unconverted else ""
    model_id = slug + tail
    if model_id in listed:   # another revision, or another repo that makes the same id: it must not replace that one
        model_id = f"{slug}-{hashlib.sha256(f'{repo}@{facts.revision}'.encode()).hexdigest()[:8]}{tail}"
    try:
        model = speech_catalogue.parse(model_id, entry, "admin")   # what the list will do with it, so it stays listed
    except ValueError as e:
        raise refusal(422, "bad_speech_model", f"That model can't be listed: {e}.") from None
    reason = speech_catalogue.why_not(model)
    if reason:
        raise refusal(422, "speech_model_cannot_run", reason)
    saved = await chat_options.add_speech_model(conn, model_id, entry, updated_by=str(principal.user_id))
    return _speech_models_view(saved)


@router.delete("/speech-models/{model_id}")
async def delete_speech_model(
    model_id: str,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Take an admin-added model off the list. The built-in ones and a deployer's file stay. If it was the chosen
    one, the server setting applies again. Its downloaded files stay in HF_HOME."""
    options = await chat_options.load_chat_options(conn)
    if model_id not in options.added_speech_models:
        raise refusal(404, "unknown_speech_model", "That model wasn't added here.")
    saved = await chat_options.remove_speech_model(conn, model_id, updated_by=str(principal.user_id))
    if saved.voice_input and speech_service.engine_name() != "openai":
        _warm_speech(saved)
    return _speech_models_view(saved)


# ---------- console settings, one pair of routes for every section (admin console v2 spec §3) ----------

# section key -> (its settings, a function giving the read-only values shown beside them)
_SECTIONS: dict[str, tuple[Section, Callable[[], list[dict]]]] = {
    "deployment": (deployment_settings.SECTION, deployment_info.readonly_rows),
    "documents": (docling_limits.SECTION, docling_limits.info_rows),
    "models": (model_settings.SECTION, model_settings.info_rows),
}


class SectionChangesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # {setting: new value}; null resets that setting to the server's own (env or default).
    changes: dict[str, Any]


def _section(key: str) -> tuple[Section, Callable[[], list[dict]]]:
    if key not in _SECTIONS:
        raise refusal(404, "unknown_section", "No such settings section.")
    return _SECTIONS[key]


def _section_env(key: str) -> Mapping[str, str]:
    """The environment a section resolves against: the models section reads the reader's three-variable chain."""
    return model_settings.models_env(os.environ) if key == "models" else os.environ


async def _section_view(conn, key: str) -> dict:
    section, info = _section(key)
    values = await console_settings.load(conn, section, _section_env(key))
    settings = model_settings.view(values) if key == "models" else console_settings.view(section, values)
    return {"settings": settings, "info": info()}


@router.get("/settings/{section}")
async def get_settings_section(
    section: str,
    _: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    return await _section_view(conn, section)


def _refuse_a_reader_the_deployment_disallows(value: Any) -> None:
    """The console can only narrow (spec §2): a reader other than "chat" must be a model the deployer's allow-lists
    let the chat use (INFERENCE_MODELS, INFERENCE_<NAME>_MODELS), the same check as the turn route's. A value of the
    wrong shape is left to the section's own parser to refuse."""
    try:
        name = model_settings.parse_reader(value)
    except ValueError:
        return
    if name != "chat" and not get_router().is_allowed(name):
        raise refusal(422, "invalid_setting", "That model isn't in this deployment's model list.", setting="reader")


def _refuse_a_helper_the_deployment_disallows(value: Any) -> None:
    """The helper (helper spec §4.1) is held to the same allow-lists as the reader. Off ("") is never refused; a value
    of the wrong shape, "chat" included, is left to the section's own parser."""
    try:
        name = model_settings.parse_helper(value)
    except ValueError:
        return
    if name and not get_router().is_allowed(name):
        raise refusal(422, "invalid_setting", "That model isn't in this deployment's model list.", setting="helper")


@router.put("/settings/{section}")
async def put_settings_section(
    section: str,
    body: SectionChangesIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Save some settings of one section; null resets one. One refused value saves nothing. Applies at once."""
    spec, _info = _section(section)
    if section == "models":
        _refuse_a_reader_the_deployment_disallows(body.changes.get("reader"))
        _refuse_a_helper_the_deployment_disallows(body.changes.get("helper"))
    try:
        await console_settings.save(conn, spec, body.changes, updated_by=str(principal.user_id),
                                    env=_section_env(section))
    except SettingError as e:
        raise refusal(422, "invalid_setting", str(e), setting=e.name) from None
    return await _section_view(conn, section)


# ---------- Models → Embeddings (admin console v2 phase 2b, spec §4.2.3–4.2.4) ----------

class EmbeddingChoiceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: str | None = None   # a configured provider's name; null = the default one
    model: str | None = None      # null (with provider null): back to the environment's


def _embedding_refusal(e: embedding_console.Refused) -> HTTPException:
    return refusal(422, e.code, str(e))


@router.get("/embeddings")
async def get_embeddings(
    _: deps.Principal = Depends(deps.require_admin), conn=Depends(deps.get_conn, scope="function"),
):
    """The model the library's vectors were made with, the one chosen, and a re-embed in progress."""
    return await embedding_console.view(conn)


@router.get("/embeddings/models")
async def get_embedding_models(provider: str, _: deps.Principal = Depends(deps.require_admin)):
    try:
        return {"models": await embedding_console.models(provider)}
    except embedding_console.Refused as e:
        raise _embedding_refusal(e) from None


@router.post("/embeddings/probe")
async def probe_embedding_model(body: EmbeddingChoiceIn, _: deps.Principal = Depends(deps.require_admin)):
    """Check a model before choosing it: its native size, whether it may be shortened to 768, or why not."""
    try:
        verdict = await embedding_console.check(body.provider, body.model or "")
    except embedding_console.Refused as e:
        raise _embedding_refusal(e) from None
    return dataclasses.asdict(verdict)


@router.put("/embeddings")
async def put_embeddings(
    body: EmbeddingChoiceIn,
    principal: deps.Principal = Depends(deps.require_admin),
    conn=Depends(deps.get_conn, scope="function"),
):
    """Choose the embedding model. It is checked again here; another model starts a re-embed (the library stays
    searchable with the current one until the switch); the same model elsewhere switches at once."""
    try:
        await embedding_console.choose(conn, body.provider, body.model, by=str(principal.user_id))
    except embedding_console.Refused as e:
        raise _embedding_refusal(e) from None
    except SettingError as e:
        raise refusal(422, "invalid_setting", str(e), setting=e.name) from None
    return await embedding_console.view(conn)


@router.delete("/embeddings/migration")
async def cancel_embedding_migration(
    principal: deps.Principal = Depends(deps.require_admin), conn=Depends(deps.get_conn, scope="function"),
):
    """Stop a re-embed before its switch: the new vectors are dropped and the current model stays."""
    await embedding_migration.cancel(conn, by=str(principal.user_id))
    return await embedding_console.view(conn)
