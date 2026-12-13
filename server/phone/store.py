"""The phone lines' SQL: lines and their service users, recorded clips, and calls (spec 4.3, 5.1, 5.5).

A line acts through its own service user (users.kind = 'line'), a reader member of the line's project, so access,
budgets and the chat engine work unchanged. A call is a phone_calls row plus one chat (the transcript) owned by that
user, or, on a members-only line, by the caller who keyed in. Each writing function runs in its own
`conn.transaction()`, which nests as a savepoint when the caller already has one (the admin API wraps create/update
+ save_clips in a single transaction so they are all-or-nothing).

Logs carry ids only, never transcripts or the greeting text."""
from __future__ import annotations

import logging
import os
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb

from server.auth.authz import require_project_role
from server.chat.store import new_message_id
from server.services import people, project_events
from server.services.deployment_settings import deployment_zone
from server.services.project_members import put_member

logger = logging.getLogger(__name__)

# What update_line accepts. `language` is fixed to 'en' in phase 1.
# The project, profile and access are not here: they change only through attach and detach, which check who may.
_CHANGEABLE = frozenset({"name", "enabled", "model_id", "voice", "greeting", "max_call_s", "max_calls",
                         "daily_tokens", "extension", "caller_projects", "routing", "standalone_profile"})


class LineTaken(Exception):
    """The line already has another project. Not a ValueError: the admin API answers it 409 `line_taken`, not 422."""


class UnknownPerson(Exception):
    """A manager id that isn't an active person. Not a ValueError: the admin API answers it 422 `unknown_person`."""


class ExtensionTaken(Exception):
    """Another line has this extension. The API answers 409 `extension_taken`."""

    def __init__(self, extension: str):
        super().__init__(extension)
        self.extension = extension


@dataclass(frozen=True)
class LineVoice:
    engine: str
    voice: str
    accent: str | None


@dataclass(frozen=True)
class Line:
    id: str
    name: str
    enabled: bool
    profile_id: str | None
    project_id: str | None
    model_id: str
    voice: LineVoice
    language: str
    greeting: str
    max_call_s: int
    max_calls: int
    service_user_id: str
    daily_tokens: int | None      # the service user's inference_daily_token_budget; None = the deployment default
    extension: str | None = None  # digits the PBX dials to reach this line; None until the admin sets one
    access: str = "anyone"        # who may call: 'anyone', or 'verified' (callers prove who they are)
    attached_by: str | None = None
    attached_at: datetime | None = None
    caller_projects: bool = False
    general_chat: bool = False
    assigned_ids: tuple[str, ...] = ()

    @property
    def routing(self) -> str:
        return "general" if self.general_chat else "assigned" if self.caller_projects else "fixed"

    @property
    def ready(self) -> bool:
        return bool(self.project_id or self.general_chat or (self.caller_projects and self.assigned_ids))


@dataclass(frozen=True)
class Clip:
    kind: str
    ordinal: int
    text: str
    voice_key: str                # engine:voice:accent the audio was made with
    pcm: bytes                    # s16le mono 8 kHz
    rendered_at: datetime


_LINE_SQL = (
    "SELECT l.id, l.name, l.enabled, l.profile_id, l.project_id, l.model_id, l.voice, l.language, l.greeting, "
    "l.max_call_s, l.max_calls, l.service_user_id, u.inference_daily_token_budget, "
    "l.extension, l.access, l.attached_by, l.attached_at, l.caller_projects, l.general_chat, "
    "ARRAY(SELECT lp.project_id::text FROM phone_line_projects lp WHERE lp.line_id = l.id ORDER BY lp.project_id) "
    "FROM phone_lines l JOIN users u ON u.id = l.service_user_id")


def _str_or_none(value) -> str | None:
    return None if value is None else str(value)


def _line(row) -> Line:
    (lid, name, enabled, profile_id, project_id, model_id, voice, language, greeting, max_call_s, max_calls,
     service_user_id, daily_tokens, extension, access, attached_by, attached_at, caller_projects, general_chat, assigned_ids) = row
    return Line(id=str(lid), name=name, enabled=enabled, profile_id=_str_or_none(profile_id),
                project_id=_str_or_none(project_id), model_id=model_id,
                voice=LineVoice(voice["engine"], voice["voice"], voice.get("accent")),
                language=language, greeting=greeting, max_call_s=max_call_s, max_calls=max_calls,
                service_user_id=str(service_user_id), daily_tokens=daily_tokens, extension=extension,
                access=access, attached_by=_str_or_none(attached_by), attached_at=attached_at,
                caller_projects=caller_projects, general_chat=general_chat, assigned_ids=tuple(assigned_ids))


def _voice_json(voice: LineVoice) -> Jsonb:
    return Jsonb({"engine": voice.engine, "voice": voice.voice, "accent": voice.accent})


async def get_line(conn, line_id: str) -> Line | None:
    try:
        uuid.UUID(str(line_id))
    except ValueError:
        return None
    cur = await conn.execute(_LINE_SQL + " WHERE l.id = %s", (str(line_id),))
    row = await cur.fetchone()
    return _line(row) if row else None


async def list_lines(conn) -> list[Line]:
    cur = await conn.execute(_LINE_SQL + " ORDER BY l.created_at, l.id")
    return [_line(r) for r in await cur.fetchall()]


async def visible_lines(conn, user_id: str, is_admin: bool) -> list[Line]:
    """The lines a person sees on the people's page: the ones they manage (an admin manages every line, spec 5.9) and
    the ones attached to a project they maintain or own (spec 5.6)."""
    cur = await conn.execute(
        _LINE_SQL + " WHERE %s OR EXISTS (SELECT 1 FROM phone_line_managers m WHERE m.line_id = l.id "
        "AND m.user_id = %s) OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = l.project_id "
        "AND pm.user_id = %s AND pm.role IN ('maintainer', 'owner')) ORDER BY l.created_at, l.id",
        (is_admin, user_id, user_id))
    return [_line(r) for r in await cur.fetchall()]


async def manages_any_line(conn, user_id: str, is_admin: bool) -> bool:
    """Whether the person has a Phone lines page to show: they are a manager of some line, or an admin and there is a
    line to manage."""
    cur = await conn.execute(
        "SELECT EXISTS (SELECT 1 FROM phone_line_managers WHERE user_id = %s) "
        "OR (%s AND EXISTS (SELECT 1 FROM phone_lines))", (user_id, is_admin))
    return (await cur.fetchone())[0]


async def open_line_models(conn) -> list[str]:
    """The model ids of the lines a call could reach now, each once, in order: switched on, with a project the line's
    user is still a member of (the gate's own first checks, so a line the gate would close holds no model in memory).
    What the phone's refresher keeps loaded (R17.1). One query."""
    cur = await conn.execute(
        "SELECT DISTINCT l.model_id FROM phone_lines l LEFT JOIN project_members m "
        "ON m.project_id = l.project_id AND m.user_id = l.service_user_id WHERE l.enabled AND "
        "(m.user_id IS NOT NULL OR l.general_chat OR (l.caller_projects AND l.project_id IS NULL AND "
        "EXISTS (SELECT 1 FROM phone_line_projects lp WHERE lp.line_id = l.id))) ORDER BY l.model_id")
    return [row[0] for row in await cur.fetchall()]


def _taken(exc: pg_errors.UniqueViolation, extension: str | None) -> ExtensionTaken | None:
    """The extension error for a unique violation on phone_lines.extension; None for any other violation."""
    if exc.diag.constraint_name == "phone_lines_extension_key":
        return ExtensionTaken(extension or "")
    return None


async def create_line(conn, principal, *, name: str, model_id: str, voice: LineVoice, greeting: str,
                      extension: str | None = None, max_call_s: int = 600, max_calls: int = 2,
                      daily_tokens: int | None = None, project_id: str | None = None,
                      profile_id: str | None = None, access: str = "anyone") -> Line:
    """A new line, switched off, with its service user. It starts as a door with no project. `project_id` is a
    convenience for tests and fixtures: it calls `attach` (which needs a maintainer or owner, and a refusal rolls
    everything back). The admin API never passes it. Raises ExtensionTaken for an extension another line has."""
    line_id = str(uuid.uuid4())
    try:
        async with conn.transaction():
            cur = await conn.execute(
                "INSERT INTO users (email, display_name, role, status, kind, capabilities, "
                "inference_daily_token_budget) VALUES (%s, %s, 'member', 'active', 'line', '{chat}', %s) "
                "RETURNING id", (f"line-{line_id}@phone-line.invalid", f"Phone line: {name}", daily_tokens))
            user_id = str((await cur.fetchone())[0])
            await conn.execute(
                "INSERT INTO phone_lines (id, name, model_id, voice, greeting, max_call_s, max_calls, "
                "service_user_id, created_by, extension) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (line_id, name, model_id, _voice_json(voice), greeting, max_call_s, max_calls, user_id,
                 principal.user_id, extension))
            if project_id is not None:
                await attach(conn, principal, line_id, project_id=project_id, profile_id=profile_id, access=access)
    except pg_errors.UniqueViolation as exc:
        if (taken := _taken(exc, extension)) is not None:
            raise taken from None
        raise
    logger.info("phone line %s created by %s", line_id, principal.user_id)
    return await get_line(conn, line_id)


async def _drop_memberships(conn, principal, user_id: str, *, keep_project: str | None) -> None:
    """Take the line's user out of every project but `keep_project`. No maintainer check: shrinking who can hear
    a project is always allowed (R2.2)."""
    cur = await conn.execute(
        "DELETE FROM project_members WHERE user_id = %s AND (%s::uuid IS NULL OR project_id <> %s::uuid) "
        "RETURNING project_id, role", (user_id, keep_project, keep_project))
    for project_id, role in await cur.fetchall():
        await project_events.record(conn, str(project_id), principal.user_id, "member.removed",
                                    subject_user_id=user_id, details={"role": role})


async def _locked(conn, line_id: str) -> tuple[str | None, str]:
    """The line's project and service user, with the row locked. LookupError when there is no such line."""
    cur = await conn.execute("SELECT project_id, service_user_id FROM phone_lines WHERE id = %s FOR UPDATE",
                             (line_id,))
    row = await cur.fetchone()
    if row is None:
        raise LookupError(f"no phone line {line_id}")
    return _str_or_none(row[0]), str(row[1])


async def update_line(conn, principal, line_id: str, **changes: Any) -> Line:
    """Change a line's own settings. Its project, profile and access are not among them (see attach and detach).
    Only general chat can be switched on without a project. A name change renames the user. Raises ExtensionTaken."""
    unknown = set(changes) - _CHANGEABLE
    if unknown:
        raise TypeError(f"update_line: unknown field(s) {sorted(unknown)}")
    try:
        async with conn.transaction():
            project_id, user_id = await _locked(conn, line_id)
            line = await get_line(conn, line_id)
            mode = changes.pop("routing", None)
            if mode is not None:
                if project_id or line.assigned_ids or "caller_projects" in changes:
                    raise ValueError("Remove existing project assignments before changing line mode.")
                if mode not in {"general", "assigned", "fixed"}:
                    raise ValueError("Unknown line mode.")
                if await live_call_exists(conn, line_id=line_id):
                    raise ValueError("Wait for active calls to finish before changing line mode.")
                changes.update(general_chat=mode == "general", caller_projects=mode == "assigned",
                               access="anyone" if mode == "fixed" else "verified")
                changes.setdefault("enabled", False)
            elif "caller_projects" in changes:
                if line.access != "verified" or not project_id or line.assigned_ids:
                    raise ValueError("Change project choice on a verified line without extra assignments.")
            if "standalone_profile" in changes:
                if project_id or (mode or line.routing) == "fixed":
                    raise ValueError("A fixed line's profile belongs to its project.")
                changes["profile_id"] = changes.pop("standalone_profile")
            if mode == "fixed":
                changes["profile_id"] = None
            if changes.get("enabled") and not (mode == "general" if mode else line.ready):
                raise ValueError("Assign a project or choose general chat before switching on.")
            sets, params = [], []
            for key, value in changes.items():
                if key == "daily_tokens":
                    continue
                sets.append(f"{key} = %s")
                params.append(_voice_json(value) if key == "voice" else value)
            if sets:
                await conn.execute(f"UPDATE phone_lines SET {', '.join(sets)}, updated_at = now() WHERE id = %s",
                                   [*params, line_id])
            if "name" in changes:
                await conn.execute("UPDATE users SET display_name = %s WHERE id = %s",
                                   (f"Phone line: {changes['name']}", user_id))
            if "daily_tokens" in changes:
                await conn.execute("UPDATE users SET inference_daily_token_budget = %s WHERE id = %s",
                                   (changes["daily_tokens"], user_id))
    except pg_errors.UniqueViolation as exc:
        if (taken := _taken(exc, changes.get("extension"))) is not None:
            raise taken from None
        raise
    logger.info("phone line %s updated by %s (%s)", line_id, principal.user_id, ",".join(sorted(changes)))
    return await get_line(conn, line_id)


async def attach(conn, principal, line_id: str, *, project_id: str, profile_id: str | None, access: str) -> Line:
    """Put a project on the line (or change its profile or access when it is already on that project). Even an admin
    needs to be a maintainer or owner of the project (admin_ok=False: a non-member admin gets 404, a member below
    maintainer 403), because the line publishes the project to its callers. Raises LineTaken when the line is on
    another project, LookupError for no such line. The line's user becomes a reader of the project, which also gives
    back a membership a maintainer removed. Who attached it, and when, is kept from the first attach. The rule about
    who may manage the line is the router's job."""
    project_id = str(uuid.UUID(str(project_id)))
    async with conn.transaction():
        current, user_id = await _locked(conn, line_id)
        await require_project_role(conn, principal, project_id, "maintainer", admin_ok=False)
        line = await get_line(conn, line_id)
        if line.general_chat or (line.caller_projects and not current):
            raise ValueError("This line does not accept fixed project attachments.")
        if line.assigned_ids and access != "verified":
            raise ValueError("Remove additional assignments before changing verification.")
        if current is not None and current != project_id:
            raise LineTaken(f"phone line {line_id} is on another project")
        await conn.execute(
            "UPDATE phone_lines SET project_id = %s, profile_id = %s, access = %s, updated_at = now(), "
            "caller_projects = caller_projects AND %s = 'verified' AND project_id IS NOT NULL, "
            "attached_by = CASE WHEN project_id IS NULL THEN %s ELSE attached_by END, "
            "attached_at = CASE WHEN project_id IS NULL THEN now() ELSE attached_at END WHERE id = %s",
            (project_id, profile_id, access, access, principal.user_id, line_id))
        await put_member(conn, principal, project_id, user_id, "reader", show_email=False, line=True)
    logger.info("phone line %s attached to project %s by %s", line_id, project_id, principal.user_id)
    return await get_line(conn, line_id)


async def detach(conn, principal, line_id: str) -> Line:
    """Take the project off the line: its user leaves every project, the profile, access and who-attached-it are
    cleared (access goes back to 'anyone') and the line is switched off. No project role is checked here: shrinking
    who can hear a project is always allowed; the router decides who may ask."""
    async with conn.transaction():
        _, user_id = await _locked(conn, line_id)
        line = await get_line(conn, line_id)
        if line.assigned_ids or line.general_chat or (line.caller_projects and not line.project_id):
            raise ValueError("Remove shared assignments individually before changing line mode.")
        await _drop_memberships(conn, principal, user_id, keep_project=None)
        await conn.execute(
            "UPDATE phone_lines SET project_id = NULL, profile_id = NULL, attached_by = NULL, attached_at = NULL, "
            "access = 'anyone', caller_projects = FALSE, enabled = FALSE, updated_at = now() WHERE id = %s", (line_id,))
    logger.info("phone line %s detached by %s", line_id, principal.user_id)
    return await get_line(conn, line_id)


async def restore_access(conn, principal, line_id: str) -> Line:
    """Make the line's user a reader of its current project again, after a maintainer removed it (R11.4). The same
    attach path, so only a maintainer or owner may; a line that has access keeps it unchanged. Raises LookupError
    for no such line, ValueError for a line with no project."""
    async with conn.transaction():
        # the row lock holds across the read and the attach, so a switch of access or a detach that commits in
        # between can't be undone with stale values
        project_id, _ = await _locked(conn, line_id)
        if project_id is None:
            raise ValueError("a line without a project has no access to restore")
        line = await get_line(conn, line_id)
        return await attach(conn, principal, line_id, project_id=project_id, profile_id=line.profile_id,
                            access=line.access)


async def set_managers(conn, principal, line_id: str, user_ids: list[str]) -> None:
    """Replace the line's managers. Every id must be an active person (never a phone line's user): UnknownPerson
    otherwise, and nothing changes. People who stay keep their original added_by and added_at."""
    try:
        wanted = sorted({str(uuid.UUID(str(u))) for u in user_ids})
    except ValueError:
        raise UnknownPerson("not a person") from None
    async with conn.transaction():
        await _locked(conn, line_id)
        cur = await conn.execute(
            "SELECT count(*) FROM users WHERE id = ANY(%s::uuid[]) AND kind = 'person' AND status = 'active'",
            (wanted,))
        if (await cur.fetchone())[0] != len(wanted):
            raise UnknownPerson("not a person")
        await conn.execute("DELETE FROM phone_line_managers WHERE line_id = %s AND user_id <> ALL(%s::uuid[])",
                           (line_id, wanted))
        for user_id in wanted:
            await conn.execute("INSERT INTO phone_line_managers (line_id, user_id, added_by) VALUES (%s,%s,%s) "
                               "ON CONFLICT DO NOTHING", (line_id, user_id, principal.user_id))
    logger.info("phone line %s: %d manager(s) set by %s", line_id, len(wanted), principal.user_id)


async def list_managers(conn, line_ids: list[str]) -> dict[str, list[dict]]:
    """Each line's managers as `{id, name}`, in the order they were added; every asked line has an entry. Names are
    the one people label, with email hidden."""
    out: dict[str, list[dict]] = {lid: [] for lid in line_ids}
    cur = await conn.execute(
        f"SELECT m.line_id, {people.person_cols('u')} FROM phone_line_managers m JOIN users u ON u.id = m.user_id "
        "WHERE m.line_id = ANY(%s::uuid[]) ORDER BY m.added_at, m.user_id", (line_ids,))
    for row in await cur.fetchall():
        out[str(row[0])].append(people.person_from(row[1:], False))
    return out


async def managed_line_ids(conn, user_id: str) -> set[str]:
    """The ids of the lines this person manages."""
    cur = await conn.execute("SELECT line_id FROM phone_line_managers WHERE user_id = %s", (user_id,))
    return {str(row[0]) for row in await cur.fetchall()}


async def delete_line(conn, principal, line_id: str) -> int:
    """Delete a line, then its service user (its call chats and project membership cascade). Returns how many
    call transcripts went. The line goes first because phone_lines.service_user_id is ON DELETE RESTRICT."""
    async with conn.transaction():
        cur = await conn.execute("DELETE FROM phone_lines WHERE id = %s RETURNING service_user_id", (line_id,))
        row = await cur.fetchone()
        if row is None:
            raise LookupError(f"no phone line {line_id}")
        user_id = str(row[0])
        cur = await conn.execute("SELECT count(*) FROM chat_sessions WHERE user_id = %s", (user_id,))
        transcripts = (await cur.fetchone())[0]
        await conn.execute("DELETE FROM users WHERE id = %s AND kind = 'line'", (user_id,))
    logger.info("phone line %s deleted by %s (%d transcripts)", line_id, principal.user_id, transcripts)
    return transcripts


async def save_clips(conn, line_id: str, clips: list[Clip]) -> None:
    """Replace the line's whole set of clips, so a re-render always moves clips_stamp."""
    async with conn.transaction():
        await conn.execute("DELETE FROM phone_line_clips WHERE line_id = %s", (line_id,))
        for c in clips:
            await conn.execute(
                "INSERT INTO phone_line_clips (line_id, kind, ordinal, text, voice_key, pcm, rendered_at) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (line_id, c.kind, c.ordinal, c.text, c.voice_key, c.pcm, c.rendered_at))


async def load_clips(conn, line_id: str) -> list[Clip]:
    cur = await conn.execute(
        "SELECT kind, ordinal, text, voice_key, pcm, rendered_at FROM phone_line_clips "
        "WHERE line_id = %s ORDER BY kind, ordinal", (line_id,))
    return [Clip(k, o, t, vk, bytes(p), at) for k, o, t, vk, p, at in await cur.fetchall()]


async def clip_kinds(conn, line_id: str) -> set[str]:
    """The kinds of clip the line has recorded."""
    cur = await conn.execute("SELECT DISTINCT kind FROM phone_line_clips WHERE line_id = %s", (line_id,))
    return {row[0] for row in await cur.fetchall()}


async def clips_stamp(conn, line_id: str) -> datetime | None:
    """The newest rendered_at among the line's clips; None when it has none (the ClipCache's change check)."""
    cur = await conn.execute("SELECT max(rendered_at) FROM phone_line_clips WHERE line_id = %s", (line_id,))
    return (await cur.fetchone())[0]


async def project_allowed(conn, line_id: str, user_id: str, project_id: str) -> bool:
    cur = await conn.execute(
        "SELECT 1 FROM phone_lines l JOIN phone_project_routes r ON r.line_id = l.id "
        "JOIN project_members m ON m.project_id = r.project_id AND r.project_id = %s AND m.user_id = %s "
        "JOIN users u ON u.id = m.user_id WHERE l.id = %s AND l.enabled AND l.caller_projects "
        "AND l.access = 'verified' AND u.status = 'active' AND 'chat' = ANY(u.capabilities) FOR SHARE OF l, m",
        (project_id, user_id, line_id))
    return await cur.fetchone() is not None


async def caller_projects(conn, line_id: str, user_id: str) -> list[tuple[str, str]]:
    """Direct memberships only, including for administrators."""
    cur = await conn.execute(
        "SELECT p.id, p.name FROM projects p JOIN project_members m ON m.project_id = p.id "
        "JOIN users u ON u.id = m.user_id JOIN phone_lines l ON l.id = %s "
        "JOIN phone_project_routes r ON r.line_id = l.id AND r.project_id = p.id "
        "WHERE m.user_id = %s AND u.status = 'active' AND 'chat' = ANY(u.capabilities) "
        "AND l.enabled AND l.caller_projects AND l.access = 'verified' "
        "ORDER BY lower(p.name), p.id", (line_id, user_id))
    return [(str(pid), name) for pid, name in await cur.fetchall()]


async def start_call(conn, line: Line) -> str:
    """A call to a members-only line, as its keypad phase starts: the row alone, with no chat
    and no caller yet. Voice selection leaves the project empty until confirmation. It is in progress from now (the console's view, the delete-line guard), and a refused call
    gets its real length. `open_call(call_id=...)` attaches the chat after a match. Returns the call id."""
    async with conn.transaction():
        cur = await conn.execute("INSERT INTO phone_calls (line_id, project_id) VALUES (%s, %s) RETURNING id",
                                 (line.id, None if line.caller_projects else line.project_id))
        call_id = str((await cur.fetchone())[0])
    logger.info("phone call %s started on line %s", call_id, line.id)
    return call_id


async def open_call(conn, line: Line, *, session_id: str, now_ms: int, call_id: str | None = None,
                    caller_user_id: str | None = None) -> str:
    """Start a call's chat: the greeting as its first assistant message, scoped to the line's project, marked as a
    phone call. Returns the call id. The chat is written as chat.store.begin_turn writes one, so the first turn can
    claim it.

    With no `caller_user_id` (an "anyone" line) the chat is the line's user's, titled with the local time, and the
    row is written here. With one (a verified caller) the chat is the caller's own, titled `Phone call · <line>`,
    which stays readable after the line is gone (spec 5.8). `call_id` is the row `start_call` wrote: it gets the
    chat and caller, and the confirmed project on a choice line. LookupError when that row is gone,
    and nothing is written. ValueError, before any write, for a `call_id` with no `caller_user_id`: a verified call
    is never given to the line's own user."""
    if call_id is not None and caller_user_id is None:
        raise ValueError("a verified call's chat needs its caller")
    async with conn.transaction():
        if line.caller_projects:
            if not caller_user_id or not call_id or line.access != "verified":
                raise ValueError("Project choice needs a verified caller")
            if not await project_allowed(conn, line.id, caller_user_id, line.project_id):
                raise ValueError("Project unavailable")
        if caller_user_id is None:
            zone = await deployment_zone(conn, os.environ)
            title = "Call " + datetime.fromtimestamp(now_ms / 1000, zone).strftime("%Y-%m-%d %H:%M")
            owner = line.service_user_id
        else:
            title = f"Phone call · {line.name}"
            owner = caller_user_id
        # title_source 'person': the helper only renames 'default' and 'cut' titles, and this one should stay.
        await conn.execute(
            "INSERT INTO chat_sessions (id, title, title_source, model, pins, user_id, scope_project_id, channel) "
            "VALUES (%s, %s, 'person', %s, %s, %s, %s, 'phone')",
            (session_id, title, line.model_id, Jsonb([]), owner, line.project_id))
        await conn.execute(
            "INSERT INTO chat_messages (id, session_id, role, content, timestamp, status, model) "
            "VALUES (%s, %s, 'assistant', %s, %s, 'complete', %s)",
            (new_message_id("a"), session_id, line.greeting, now_ms, line.model_id))
        if call_id is None:
            cur = await conn.execute(
                "INSERT INTO phone_calls (line_id, session_id, project_id, caller_user_id) VALUES (%s, %s, %s, %s) "
                "RETURNING id", (line.id, session_id, line.project_id, caller_user_id))
        elif line.caller_projects:
            cur = await conn.execute(
                "UPDATE phone_calls SET session_id = %s, caller_user_id = %s, project_id = %s "
                "WHERE id = %s AND line_id = %s AND session_id IS NULL AND ended_at IS NULL RETURNING id",
                (session_id, caller_user_id, line.project_id, call_id, line.id))
        else:
            cur = await conn.execute(
                "UPDATE phone_calls SET session_id = %s, caller_user_id = %s WHERE id = %s RETURNING id",
                (session_id, caller_user_id, call_id))
        row = await cur.fetchone()
        if row is None:
            raise LookupError(f"no phone call {call_id}")    # rolls the chat back with it
        call_id = str(row[0])
    logger.info("phone call %s opened on line %s", call_id, line.id)
    return call_id


async def record_refused_call(conn, line: Line, end_reason: str) -> str:
    """A call refused at connect ('busy', 'closed' or 'refused'): a row with no chat, ended the moment it started,
    on the project the line has now."""
    async with conn.transaction():
        cur = await conn.execute(
            "INSERT INTO phone_calls (line_id, project_id, ended_at, end_reason, turns) "
            "VALUES (%s, %s, now(), %s, 0) RETURNING id", (line.id, line.project_id, end_reason))
        call_id = str((await cur.fetchone())[0])
    logger.info("phone call %s refused on line %s (%s)", call_id, line.id, end_reason)
    return call_id


async def close_call(conn, call_id: str, *, end_reason: str, turns: int, stats: list[dict]) -> None:
    """End a call. A call already ended keeps its first end reason."""
    async with conn.transaction():
        await conn.execute(
            "UPDATE phone_calls SET ended_at = now(), end_reason = %s, turns = %s, stats = %s "
            "WHERE id = %s AND ended_at IS NULL", (end_reason, turns, Jsonb(stats), call_id))
    logger.info("phone call %s closed (%s, %d turns)", call_id, end_reason, turns)


async def close_stale_calls(conn, older_than_s: int) -> int:
    """End calls still open after `older_than_s` seconds (a crash left them): reason 'shutdown'. Returns how many."""
    async with conn.transaction():
        cur = await conn.execute(
            "UPDATE phone_calls SET ended_at = now(), end_reason = 'shutdown' "
            "WHERE ended_at IS NULL AND started_at < now() - make_interval(secs => %s::double precision) "
            "RETURNING id", (older_than_s,))
        closed = len(await cur.fetchall())
    if closed:
        logger.warning("closed %d stale phone call(s)", closed)
    return closed


# An open call older than its line's longest call plus this was left by a crash: it is not in progress any more (R11.2).
LIVE_GRACE_S = 60
_LIVE_SQL = "c.ended_at IS NULL AND c.started_at > now() - (l.max_call_s + %s) * interval '1 second'"
_CALL_COLS = ("c.id, c.line_id, c.session_id, c.started_at, c.ended_at, c.end_reason, c.turns, c.stats, "
              f"({_LIVE_SQL}), "
              f"c.project_id, c.caller_user_id, {people.person_cols('cu')}")
_CALL_FROM = ("FROM phone_calls c JOIN phone_lines l ON l.id = c.line_id "
              "LEFT JOIN users cu ON cu.id = c.caller_user_id")


def _call(row) -> dict:
    cid, line_id, session_id, started_at, ended_at, end_reason, turns, stats, live, project_id, caller_id = row[:11]
    return {"id": str(cid), "line_id": str(line_id), "session_id": session_id, "started_at": started_at,
            "ended_at": ended_at, "end_reason": end_reason, "turns": turns, "stats": stats, "in_progress": live,
            "project_id": _str_or_none(project_id), "caller_user_id": _str_or_none(caller_id),
            "caller": people.person_from(row[11:17], False)}


async def live_call_exists(conn, *, line_id: str | None = None, call_id: str | None = None) -> bool:
    """Whether a call is in progress on the line, or this call is: open, and younger than its line's longest call plus
    LIVE_GRACE_S (an older one was left by a crash). The one definition every live-call guard uses (R11.2)."""
    column, key = ("c.line_id", line_id) if line_id is not None else ("c.id", call_id)
    cur = await conn.execute(
        f"SELECT 1 FROM phone_calls c JOIN phone_lines l ON l.id = c.line_id WHERE {column} = %s AND {_LIVE_SQL} "
        "LIMIT 1", (key, LIVE_GRACE_S))
    return await cur.fetchone() is not None


async def list_calls(conn, line_id: str, limit: int = 50, project_ids: list[str] | None = None) -> list[dict]:
    """The line's calls, newest first. `project_ids`, when given, keeps only the calls made on one of those
    projects (a maintainer who doesn't manage the line sees only their own projects' calls)."""
    where, params = "c.line_id = %s", [LIVE_GRACE_S, line_id]
    if project_ids is not None:
        where += " AND c.project_id = ANY(%s::uuid[])"
        params.append(project_ids)
    cur = await conn.execute(
        f"SELECT {_CALL_COLS} {_CALL_FROM} WHERE {where} ORDER BY c.started_at DESC, c.id LIMIT %s",
        (*params, limit))
    return [_call(r) for r in await cur.fetchall()]


def encode_cursor(call: dict) -> str:
    """Where the next page of `list_all_calls` starts: the last row's start and id."""
    return f"{call['started_at'].isoformat()}|{call['id']}"


def decode_cursor(text: str) -> tuple[datetime, str] | None:
    """The (start, id) a cursor names, or None when it isn't one `encode_cursor` made."""
    when, sep, cid = text.partition("|")
    try:
        at = datetime.fromisoformat(when)
        cid = str(uuid.UUID(cid))
    except ValueError:
        return None
    return (at, cid) if sep and at.tzinfo is not None else None


async def list_all_calls(conn, limit: int, before: tuple[datetime, str] | None = None) -> tuple[list[dict], str | None]:
    """Every line's calls, newest first, with each line's name as `line_name`. `before` is a decoded cursor: only
    calls after it in that order. Returns the rows and the cursor of the next page (None on the last one)."""
    where, params = "", [LIVE_GRACE_S]
    if before is not None:
        # the order is (started_at DESC, id ASC), so "after" a row is an earlier start, or the same start and a later id
        where = "WHERE c.started_at < %s OR (c.started_at = %s AND c.id > %s::uuid)"
        params += [before[0], before[0], before[1]]
    cur = await conn.execute(
        f"SELECT {_CALL_COLS}, l.name {_CALL_FROM} {where} ORDER BY c.started_at DESC, c.id LIMIT %s",
        (*params, limit + 1))
    rows = await cur.fetchall()
    calls = [{**_call(r[:-1]), "line_name": r[-1]} for r in rows[:limit]]
    return calls, (encode_cursor(calls[-1]) if len(rows) > limit else None)


async def get_call(conn, call_id: str) -> dict | None:
    """One call with its transcript: `messages`, oldest first (empty for a refused call, a deleted chat, or a
    verified call, whose words stay with its caller). A
    question and its reply in the same millisecond keep that order, as in the chat store (R11.9)."""
    try:
        uuid.UUID(str(call_id))
    except ValueError:
        return None
    cur = await conn.execute(f"SELECT {_CALL_COLS} {_CALL_FROM} WHERE c.id = %s", (LIVE_GRACE_S, str(call_id)))
    row = await cur.fetchone()
    if row is None:
        return None
    call = _call(row)
    messages: list[dict] = []
    # a verified call's words are the caller's own chat, never shown through the line (spec 5.6)
    if call["session_id"] and call["caller_user_id"] is None:
        cur = await conn.execute(
            "SELECT id, role, content, timestamp, status, finish_reason FROM chat_messages "
            "WHERE session_id = %s ORDER BY timestamp, CASE role WHEN 'user' THEN 1 ELSE 3 END, created_at, id",
            (call["session_id"],))
        messages = [{"id": i, "role": r, "content": c, "timestamp": t, "status": s, "finish_reason": f}
                    for i, r, c, t, s, f in await cur.fetchall()]
    call["messages"] = messages
    return call


async def delete_call(conn, call_id: str) -> None:
    """Delete the row, and an anonymous call's chat (its messages cascade). A verified call's chat is its caller's:
    only they delete it (spec 5.8)."""
    async with conn.transaction():
        cur = await conn.execute("SELECT session_id, caller_user_id FROM phone_calls WHERE id = %s", (call_id,))
        row = await cur.fetchone()
        if row and row[0] and row[1] is None:
            await conn.execute("DELETE FROM chat_sessions WHERE id = %s", (row[0],))
        await conn.execute("DELETE FROM phone_calls WHERE id = %s", (call_id,))
