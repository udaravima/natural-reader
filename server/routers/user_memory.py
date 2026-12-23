"""User-facing Personalization & Memory routes (`/v1/me/memory`).

Gives each signed-in user full transparency and control over what adaptive
profiles remember about their preferences and learning progress:
- toggle `enabled` on/off
- view all global and project/profile active, pinned, and inactive (archived) notes
- edit, pin/unpin, restore, swap, or delete notes in any scope
- compact a scope's notes on demand (respecting local-only privacy)
- clear one scope or all stored memories
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from ..auth import deps
from ..http_errors import refusal
from ..services import user_memory

router = APIRouter(tags=["memory"])

# Who has a Compact running in this process: one per person, so nobody can fill the helper's queue alone.
_COMPACTING: set[str] = set()


class MemoryToggleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


class MemoryNotesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scopeKind: str = Field(default="global", max_length=20)
    scopeId: str = Field(default="", max_length=120)
    notes: list[str] = Field(default_factory=list, max_length=80)
    pinned: list[str] | None = Field(default=None, max_length=80)
    archived: list[str] | None = Field(default=None, max_length=120)
    local: list[str] | None = Field(default=None, max_length=200)


class MemoryCompactIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scopeKind: str = Field(default="global", max_length=20)
    scopeId: str = Field(default="", max_length=120)


@router.get("/v1/me/memory")
async def get_my_memory(
    principal: deps.Principal = Depends(deps.require_capability("chat")),
    conn=Depends(deps.get_conn, scope="function"),
):
    return await user_memory.list_memories(conn, str(principal.user_id))


@router.put("/v1/me/memory/settings")
async def put_my_memory_settings(
    body: MemoryToggleIn,
    principal: deps.Principal = Depends(deps.require_capability("chat")),
    conn=Depends(deps.get_conn, scope="function"),
):
    await user_memory.set_memory_enabled(conn, str(principal.user_id), body.enabled)
    return await user_memory.list_memories(conn, str(principal.user_id))


@router.put("/v1/me/memory/notes")
async def put_my_memory_notes(
    body: MemoryNotesIn,
    principal: deps.Principal = Depends(deps.require_capability("chat")),
    conn=Depends(deps.get_conn, scope="function"),
):
    try:
        await user_memory.replace_scope_state(
            conn,
            user_id=str(principal.user_id),
            scope_kind=body.scopeKind.strip().lower(),
            scope_id=body.scopeId,
            notes=body.notes,
            pinned=body.pinned,
            archived=body.archived,
            local=body.local,
            invalidate_snapshots=True,
        )
    except ValueError as e:
        raise refusal(422, "invalid", str(e)) from None
    return await user_memory.list_memories(conn, str(principal.user_id))


@router.post("/v1/me/memory/compact")
async def compact_my_memory(
    body: MemoryCompactIn,
    principal: deps.Principal = Depends(deps.require_capability("chat")),
    open_conn=Depends(deps.auth_conn),
):
    """Runs while the person waits. No pooled connection is held meanwhile: the helper takes one memory call at a
    time for the whole server, so a request can wait in that queue for minutes (tests/test_memory_compact_route.py)."""
    kind = body.scopeKind.strip().lower()
    if kind not in user_memory.SCOPES:
        raise refusal(422, "invalid", f"scopeKind must be one of {', '.join(user_memory.SCOPES)}.")
    sid = "" if kind == "global" else body.scopeId.strip()
    if kind != "global" and not sid:
        raise refusal(422, "invalid", "scopeId is required for non-global memory.")

    uid = str(principal.user_id)
    if uid in _COMPACTING:
        raise refusal(409, "compacting", "Your notes are already being compacted. Wait for that to finish.")
    _COMPACTING.add(uid)
    try:
        ok, reason = await user_memory.compact_scope(uid, kind, sid, invalidate_snapshots=True)
    finally:
        _COMPACTING.discard(uid)
    if not ok and reason != "too_few":
        if reason == "local_only":
            raise refusal(409, "local_only", "The notes left to compact come from a local model chat and cannot be compacted with a cloud helper model.")
        if reason == "changed":
            raise refusal(409, "changed", "Your notes changed while they were being compacted. Try again.")
        if reason == "helper_off":
            raise refusal(409, "helper_off", "No helper model is configured for memory compaction.")
        if reason == "disabled":
            raise refusal(409, "disabled", "Personalization memory is turned off.")
        if reason == "over_budget":
            raise refusal(429, "over_budget", "Daily token budget reached; try compacting again tomorrow.")
        raise refusal(502, reason, "Could not compact memory notes right now.")

    async with open_conn() as conn:
        listed = await user_memory.list_memories(conn, uid)
    if not ok:
        return {**listed, "compacted": False, "reason": "too_few"}
    if reason == "partial":
        return {**listed, "compacted": True, "partial": True}
    return {**listed, "compacted": True, "localSkipped": reason == "local_skipped"}


@router.delete("/v1/me/memory")
async def delete_my_memory(
    scope_kind: str | None = Query(default=None, max_length=20),
    scope_id: str | None = Query(default=None, max_length=120),
    principal: deps.Principal = Depends(deps.require_capability("chat")),
    conn=Depends(deps.get_conn, scope="function"),
):
    if scope_kind is not None and scope_kind not in user_memory.SCOPES:
        raise refusal(422, "invalid", f"scope_kind must be one of {', '.join(user_memory.SCOPES)}.")
    deleted = await user_memory.clear_memories(
        conn, str(principal.user_id), scope_kind=scope_kind, scope_id=scope_id,
    )
    return {**await user_memory.list_memories(conn, str(principal.user_id)), "deleted": deleted}
