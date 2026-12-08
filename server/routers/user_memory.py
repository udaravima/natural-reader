"""User-facing Personalization & Memory routes (`/v1/me/memory`).

Gives each signed-in user full transparency and control over what adaptive
profiles remember about their preferences and learning progress:
- toggle `enabled` on/off
- view all global and project/profile notes
- edit/replace notes in any scope
- clear one scope or all stored memories
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from ..auth import deps
from ..http_errors import refusal
from ..services import user_memory

router = APIRouter(tags=["memory"])


class MemoryToggleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


class MemoryNotesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scopeKind: str = Field(default="global", max_length=20)
    scopeId: str = Field(default="", max_length=120)
    notes: list[str] = Field(default_factory=list, max_length=user_memory.MAX_NOTES_PER_SCOPE * 2)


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
        await user_memory.replace_scope_notes(
            conn,
            user_id=str(principal.user_id),
            scope_kind=body.scopeKind.strip().lower(),
            scope_id=body.scopeId,
            notes=body.notes,
            invalidate_snapshots=True,
        )
    except ValueError as e:
        raise refusal(422, "invalid", str(e)) from None
    return await user_memory.list_memories(conn, str(principal.user_id))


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
