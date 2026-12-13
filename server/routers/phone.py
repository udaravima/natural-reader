"""/v1/phone/* — phone lines for the people who run them (spec 5.1, 5.6, 5.9): a line's managers, and the maintainers
and owners of the project a line is on. Every route needs a signed-in person; what they may do depends on the line.

A manager (an admin counts as one for every line) edits a line's welcome, voice within the engine the admin set, and
limits, hears the welcome, reads its calls and puts a project they maintain or own on it. A maintainer or owner of the
attached project changes its profile and access, takes it off, and reads the calls made on their project.

A line a person can't see at all is a 404. A line they see but may not change is a 403 `not_manager` (R22).

The saves share phone_admin's code (save_line, render_or_502, check_profile) and its connection seam: no connection is
held across a voice render or a provider request. Logs carry ids only, never a welcome or a transcript."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

from .. import chat_voice
from ..auth import deps
from ..auth.authz import require_project_role, role_at_least
from ..phone import clips, store
from ..phone.store import Line
from . import phone_admin
from .phone_admin import (CALLS_MAX, Greeting, MaxCallS, MaxCalls, call_detail, call_view, line_views,
                          phone_conn, refuse, store_errors)

# Every route needs the `reader` capability, as the project routes do: a token scoped to read_aloud or chat, or an
# account whose reader was revoked, can't reach a project's words or publish a project through a line.
router = APIRouter(prefix="/v1/phone", tags=["phone"], dependencies=[Depends(deps.require_capability("reader"))])

_NOT_MANAGER = "Only this line's managers can do that."
_MAINTAINER = ("maintainer", "owner")   # the project roles that may change what a project says on a line


class ManagerVoice(BaseModel):
    """A manager's voice: the engine stays the admin's, so only the voice and its accent are theirs."""
    model_config = ConfigDict(extra="forbid")
    voice: str = Field(min_length=1, max_length=60)
    accent: str | None = Field(default=None, max_length=10)


class ManagerPatch(BaseModel):
    """What a manager may change. The model, extension, daily tokens, name and managers stay with the admin. A field
    may be left out but not nulled."""
    model_config = ConfigDict(extra="forbid")
    greeting: Greeting | None = None
    voice: ManagerVoice | None = None
    maxCallS: MaxCallS | None = None
    maxCalls: MaxCalls | None = None
    enabled: StrictBool | None = None
    routing: Literal["fixed", "assigned", "general"] | None = None
    lineProfile: UUID | Literal["default"] | None = None

    @model_validator(mode="after")
    def _none_stay_unset(self):
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} can't be null")
        return self


class AttachIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    projectId: UUID
    profileId: UUID | None
    access: Literal["anyone", "verified"]


@dataclass(frozen=True)
class Standing:
    """What this person is to a line: whether they manage it, and their role in the project it is on."""
    line: Line
    manager: bool
    role: str | None

    @property
    def project_maintainer(self) -> bool:
        return role_at_least(self.role, "maintainer")

    @property
    def visible(self) -> bool:
        return self.manager or self.project_maintainer


async def people_views(conn, lines: list[Line]) -> list[dict]:
    """The line JSON of this router: the admin's, minus the dialplan snippet, which is the admin's plumbing. Every
    response of /v1/phone that carries a line is built here."""
    views = await line_views(conn, lines)
    for view in views:
        view.pop("snippet")
    return views


async def people_view(conn, line: Line) -> dict:
    return (await people_views(conn, [line]))[0]


def _is_admin(principal: deps.Principal) -> bool:
    return principal.role == "admin"


async def _project_roles(conn, user_id: str, project_ids) -> dict[str, str]:
    """The person's role in each of these projects they belong to."""
    cur = await conn.execute(
        "SELECT project_id::text, role FROM project_members WHERE user_id = %s AND project_id = ANY(%s::uuid[])",
        (user_id, [p for p in set(project_ids) if p]))
    return dict(await cur.fetchall())


async def _standing(conn, principal: deps.Principal, line_id: str, *, must_see: bool = True) -> Standing:
    """404 when there is no such line, or (`must_see`) the person may not see it."""
    line = await phone_admin.line_or_404(conn, line_id)
    manager = _is_admin(principal) or line.id in await store.managed_line_ids(conn, principal.user_id)
    role = (await _project_roles(conn, principal.user_id, [line.project_id])).get(line.project_id)
    standing = Standing(line, manager, role)
    if must_see and not standing.visible:
        raise phone_admin.refuse(404, "not_found", "This phone line doesn't exist.")
    return standing


def _need_manager(standing: Standing) -> Standing:
    if not standing.manager:
        raise refuse(403, "not_manager", _NOT_MANAGER)
    return standing


@router.get("/lines")
async def list_lines(principal: deps.Principal = Depends(deps.get_current_user), open_conn=Depends(phone_conn)):
    """The lines I manage and the lines my maintained or owned projects are on, each with what I may do with it."""
    async with open_conn() as conn:
        lines = await store.visible_lines(conn, principal.user_id, _is_admin(principal))
        views = await people_views(conn, lines)
        managed = await store.managed_line_ids(conn, principal.user_id)
        roles = await _project_roles(conn, principal.user_id, [ln.project_id for ln in lines])
    for ln, view in zip(lines, views):
        manage = _is_admin(principal) or ln.id in managed
        change = ln.project_id is not None and role_at_least(roles.get(ln.project_id), "maintainer")
        if not manage:
            view["assignedProjects"] = []
        view["can"] = {"manage": manage, "attach": ln.routing == "fixed" and ln.project_id is None and manage, "changeAttachment": change,
                       "detach": ln.project_id is not None and (manage or change)}
    return views


@router.patch("/lines/{line_id}")
async def update_line(line_id: UUID, body: ManagerPatch, principal: deps.Principal = Depends(deps.get_current_user),
                      open_conn=Depends(phone_conn)):
    """A manager edits the welcome, the voice (within the line's engine), the limits, and switches the line on or
    off. The clips re-render when the welcome or the voice changed."""
    async with open_conn() as conn:
        standing = _need_manager(await _standing(conn, principal, str(line_id)))
    changes = phone_admin.changes_of(body, standing.line.voice.engine)
    saved = await phone_admin.save_line(open_conn, principal, standing.line.id, changes)
    async with open_conn() as conn:
        return await people_view(conn, saved)


@router.get("/lines/{line_id}/voices")
async def line_voices(line_id: UUID, principal: deps.Principal = Depends(deps.get_current_user),
                      open_conn=Depends(phone_conn)):
    """The voices the line's own engine offers."""
    async with open_conn() as conn:
        engine = _need_manager(await _standing(conn, principal, str(line_id))).line.voice.engine
    out = {"engine": engine, "label": chat_voice.LABELS[engine], "voices": phone_admin.voices_of(engine)}
    if engine in chat_voice.GOOGLE_ENGINES:
        out["accents"] = chat_voice.accents()
    return out


@router.get("/lines/{line_id}/clips/greeting")
async def greeting_clip(line_id: UUID, principal: deps.Principal = Depends(deps.get_current_user),
                        open_conn=Depends(phone_conn)):
    """The welcome as the caller hears it, for "Hear the welcome"."""
    async with open_conn() as conn:
        _need_manager(await _standing(conn, principal, str(line_id)))
        return await phone_admin.greeting_response(conn, str(line_id))


# ---------- the project on a line ----------

@router.put("/lines/{line_id}/projects/{project_id}")
@router.delete("/lines/{line_id}/projects/{project_id}")
async def assignment(line_id: UUID, project_id: UUID, request: Request,
                     principal: deps.Principal = Depends(deps.get_current_user), open_conn=Depends(phone_conn)):
    """Only a line manager who maintains this particular project can change the pairing."""
    lid, pid = str(line_id), str(project_id)
    async with open_conn() as conn, conn.transaction():
        await conn.execute("SELECT id FROM phone_lines WHERE id = %s FOR UPDATE", (lid,))
        line = _need_manager(await _standing(conn, principal, lid, must_see=False)).line
        await require_project_role(conn, principal, pid, "maintainer", admin_ok=False, lock=True)
        if not line.caller_projects or line.access != "verified" or pid == line.project_id:
            raise refuse(409, "line_changed", "Choose an assigned-project line and a new project.")
        if request.method == "PUT":
            await conn.execute(
                "INSERT INTO phone_line_projects (line_id, project_id, assigned_by) VALUES (%s,%s,%s) "
                "ON CONFLICT DO NOTHING", (lid, pid, principal.user_id))
        else:
            if await store.live_call_exists(conn, line_id=lid):
                raise phone_admin.in_progress()
            await conn.execute("DELETE FROM phone_line_projects WHERE line_id = %s AND project_id = %s", (lid, pid))
            await conn.execute("UPDATE phone_lines SET enabled = FALSE WHERE id = %s AND project_id IS NULL "
                               "AND NOT EXISTS (SELECT 1 FROM phone_line_projects WHERE line_id = %s)", (lid, lid))
        return {"ok": True}


@router.put("/lines/{line_id}/attachment")
async def attach(line_id: UUID, body: AttachIn, principal: deps.Principal = Depends(deps.get_current_user),
                 open_conn=Depends(phone_conn)):
    """Put a project on a free line (a manager who maintains or owns the project), or change the profile or access of
    the project already on it (that project's maintainers and owners). A line on another project is 409. Access
    'verified' on a line without the keypad clips renders every clip first, with no connection held."""
    lid, project_id = str(line_id), str(body.projectId)
    profile_id = str(body.profileId) if body.profileId else None
    async with open_conn() as conn:
        line = await phone_admin.line_or_404(conn, lid)
        if line.project_id is not None:
            await _standing(conn, principal, lid)     # a line I can't see is a 404, whatever the project (R22b)
        # the project next: a non-member (an admin too) is a 404, a reader a 403
        await require_project_role(conn, principal, project_id, "maintainer", admin_ok=False)
        if line.project_id is None:
            _need_manager(await _standing(conn, principal, lid, must_see=False))
        elif line.project_id != project_id:
            raise refuse(409, "line_taken", "This line already has another project. Detach it first.")
        await phone_admin.check_profile(conn, profile_id, line.profile_id)
        missing = set(clips.VERIFIED_KINDS) - await store.clip_kinds(conn, lid)
    rendered = await phone_admin.render_or_502(line) if body.access == "verified" and missing else None
    async with open_conn() as conn:
        with store_errors():
            async with conn.transaction():
                saved = await store.attach(conn, principal, lid, project_id=project_id, profile_id=profile_id,
                                           access=body.access)
                if rendered is not None:
                    if (saved.greeting, saved.voice) != (line.greeting, line.voice):
                        # the welcome or the voice changed while the clips were made
                        raise refuse(409, "line_changed",
                                     "This line was changed by someone else meanwhile. Load it again and retry.")
                    await store.save_clips(conn, lid, rendered)
        view = await people_view(conn, saved)
        if not (await _standing(conn, principal, lid)).manager:
            view["assignedProjects"] = []
        return view


@router.delete("/lines/{line_id}/attachment")
async def detach(line_id: UUID, principal: deps.Principal = Depends(deps.get_current_user),
                 open_conn=Depends(phone_conn)):
    """Take the project off the line: a manager, or a maintainer or owner of that project. Refused while a call is
    live. The line is switched off."""
    lid = str(line_id)
    async with open_conn() as conn:
        with store_errors():
            async with conn.transaction():
                await _standing(conn, principal, lid)     # a manager or a project maintainer: either may
                await conn.execute("SELECT 1 FROM phone_lines WHERE id = %s FOR UPDATE", (lid,))
                if await store.live_call_exists(conn, line_id=lid):
                    raise phone_admin.in_progress()
                saved = await store.detach(conn, principal, lid)
        return await people_view(conn, saved)


# ---------- calls ----------

def _reads_words(principal: deps.Principal, *, manager: bool, role: str | None) -> bool:
    """Who may read an anonymous call's words (spec 5.6): an admin, a maintainer or owner of the call's project, or a
    manager who is a member of it. A verified call's words are never here (the store returns none)."""
    return _is_admin(principal) or role_at_least(role, "maintainer") or (manager and role is not None)


@router.get("/lines/{line_id}/calls")
async def list_calls(line_id: UUID, limit: int = Query(50, ge=1, le=CALLS_MAX),
                     principal: deps.Principal = Depends(deps.get_current_user), open_conn=Depends(phone_conn)):
    """The line's calls, newest first. A manager sees every row; a maintainer or owner who doesn't manage the line
    sees the rows made on the projects they maintain or own, whatever the line carries now."""
    lid = str(line_id)
    async with open_conn() as conn:
        standing = await _standing(conn, principal, lid, must_see=False)
        mine = None
        if not standing.manager:
            cur = await conn.execute("SELECT project_id::text FROM project_members WHERE user_id = %s "
                                     "AND role = ANY(%s)", (principal.user_id, list(_MAINTAINER)))
            mine = [row[0] for row in await cur.fetchall()]
        rows = await store.list_calls(conn, lid, limit, project_ids=mine)
        if not rows and not standing.visible:
            raise refuse(404, "not_found", "This phone line doesn't exist.")
        roles = await _project_roles(conn, principal.user_id, [c["project_id"] for c in rows])
    return [call_view(c, words=_reads_words(principal, manager=standing.manager, role=roles.get(c["project_id"])))
            for c in rows]


async def _call_standing(conn, principal: deps.Principal, call_id: str) -> tuple[dict, bool, str | None]:
    """The call, whether the person manages its line, and their role in its project. 404 when there is no such call
    or they may see neither its line nor its project."""
    call = await store.get_call(conn, call_id)
    if call is not None:
        manager = _is_admin(principal) or call["line_id"] in await store.managed_line_ids(conn, principal.user_id)
        role = (await _project_roles(conn, principal.user_id, [call["project_id"]])).get(call["project_id"])
        if manager or role_at_least(role, "maintainer"):
            return call, manager, role
    raise refuse(404, "not_found", "This call doesn't exist.")


@router.get("/calls/{call_id}")
async def get_call(call_id: UUID, principal: deps.Principal = Depends(deps.get_current_user),
                   open_conn=Depends(phone_conn)):
    """One call: its row to the line's managers and the call's project's maintainers; its words (an anonymous call's)
    to the readers `_reads_words` names."""
    async with open_conn() as conn:
        call, manager, role = await _call_standing(conn, principal, str(call_id))
    return call_detail(call, words=_reads_words(principal, manager=manager, role=role))


@router.delete("/calls/{call_id}")
async def delete_call(call_id: UUID, principal: deps.Principal = Depends(deps.get_current_user),
                      open_conn=Depends(phone_conn)):
    """Delete one call (a manager's). An anonymous call's transcript goes with it; a verified caller's chat stays."""
    async with open_conn() as conn:
        _, manager, _ = await _call_standing(conn, principal, str(call_id))
        if not manager:
            raise refuse(403, "not_manager", _NOT_MANAGER)
        return await phone_admin.remove_call(conn, str(call_id))
