"""The profile library: the admin's house rules and named assistant profiles
(docs/superpowers/specs/2026-11-16-profile-library-design.md).

House rules apply to every chat; one profile, chosen per chat, follows them; the app's own rules come last
(server/chat/profile_text.py puts the three together). Both texts are the deployer's trusted instruction, so they
aren't fenced, and only admins change them. Their text is never logged: a log line carries who, which profile and
a length.

While any profile exists exactly one is the default, and the default is always on. Changes take a table lock:
the table is a handful of rows that only admins write, and a turn's reads don't wait for it.

The Librarian (character profiles spec) is the one `builtin` row: the app's own document assistant, added at
start-up by ensure_librarian. It can be renamed, described, reordered and made the default; it can't be deleted,
turned off or given text, so a plain, careful assistant is always one pick away.
"""
from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass

from psycopg import errors
from psycopg.types.json import Jsonb

from .assistant_profile import clean_profile

logger = logging.getLogger(__name__)

HOUSE_RULES_KEY = "assistant_house_rules"
HOUSE_RULES_MAX_CHARS = 2000   # characters; read before every reply, as the profile is
NAME_MAX_CHARS = 60
DESCRIPTION_MAX_CHARS = 200
BACKSTORY_MAX_CHARS = 6000   # characters; read before every reply, as the rules are
PROFILE_MODES = ("librarian", "guide", "analyst", "open")
WEB_MODES = ("auto", "ask", "off")
MODEL_MAX_CHARS = 300
MAX_TOOL_ROUNDS_LIMIT = 15
_COLUMNS = ("id::text, name, description, text, enabled, is_default, position, builtin, backstory, "
            "mode, web_mode, default_model, max_tool_rounds, personalize, tool_policy")
_LOCK = "LOCK TABLE assistant_profiles IN SHARE ROW EXCLUSIVE MODE"
LIBRARIAN_NAME = "The Librarian"
LIBRARIAN_DESCRIPTION = "Careful answers from your documents, with page numbers."
_BUILTIN_REFUSED = "The Librarian is always here: it can be renamed, not deleted, turned off or given text."


@dataclass(frozen=True)
class ProfileRow:
    id: str
    name: str
    description: str
    text: str
    enabled: bool
    is_default: bool
    position: int
    builtin: bool = False
    backstory: str = ""
    mode: str = "librarian"
    web_mode: str | None = None
    default_model: str | None = None
    max_tool_rounds: int | None = None
    personalize: bool = False
    tool_policy: dict | None = None


class LibraryError(ValueError):
    """code: not_found | name_taken | default_required | builtin | invalid."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _one_line(value: str) -> str:
    return " ".join(clean_profile(value or "").split())


def _name(value: str) -> str:
    name = _one_line(value)
    if not 1 <= len(name) <= NAME_MAX_CHARS:
        raise LibraryError("invalid", f"A profile's name is 1 to {NAME_MAX_CHARS} characters.")
    return name


def _description(value: str) -> str:
    description = _one_line(value)
    if len(description) > DESCRIPTION_MAX_CHARS:
        raise LibraryError("invalid", f"A description is at most {DESCRIPTION_MAX_CHARS} characters.")
    return description


def _text(value: str) -> str:
    text = clean_profile(value or "").strip()
    if not text:
        raise LibraryError("invalid", "Write the profile first.")
    return text


def _backstory(value: str) -> str:
    backstory = clean_profile(value or "").strip()
    if len(backstory) > BACKSTORY_MAX_CHARS:
        raise LibraryError("invalid", f"A backstory is at most {BACKSTORY_MAX_CHARS:,} characters.")
    return backstory


def _mode(value: str | None) -> str:
    mode = (value or "librarian").strip().lower()
    if mode not in PROFILE_MODES:
        raise LibraryError("invalid", f"A profile's mode must be one of {', '.join(PROFILE_MODES)}.")
    return mode


def _web_mode(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    wm = str(value).strip().lower()
    if wm not in WEB_MODES:
        raise LibraryError("invalid", f"web_mode must be one of {', '.join(WEB_MODES)}, or null to inherit.")
    return wm


def _default_model(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = _one_line(str(value))
    if not cleaned:
        return None
    if len(cleaned) > MODEL_MAX_CHARS:
        raise LibraryError("invalid", f"A model id is at most {MODEL_MAX_CHARS} characters.")
    return cleaned


def _max_tool_rounds(value: int | None) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_TOOL_ROUNDS_LIMIT:
        raise LibraryError("invalid", f"max_tool_rounds must be 1 to {MAX_TOOL_ROUNDS_LIMIT}, or null.")
    return value


def _tool_policy(value: dict | None) -> dict | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise LibraryError("invalid", "tool_policy must be a JSON object or null.")
    allowed = value.get("sources")
    if allowed is not None:
        if not isinstance(allowed, list) or not all(isinstance(s, str) for s in allowed):
            raise LibraryError("invalid", "tool_policy.sources must be a list of source names.")
    tools = value.get("tools")
    if tools is not None:
        if not isinstance(tools, list) or not all(isinstance(t, str) for t in tools):
            raise LibraryError("invalid", "tool_policy.tools must be a list of tool names.")
    return dict(value)


def _uuid(profile_id: str) -> str | None:
    try:
        return str(uuid.UUID(str(profile_id)))
    except (ValueError, AttributeError, TypeError):
        return None


async def list_profiles(conn, *, enabled_only: bool = False) -> list[ProfileRow]:
    where = "WHERE enabled" if enabled_only else ""
    cur = await conn.execute(f"SELECT {_COLUMNS} FROM assistant_profiles {where} ORDER BY position, created_at, id")
    return [ProfileRow(*r) for r in await cur.fetchall()]


async def get_profile(conn, profile_id: str | None) -> ProfileRow | None:
    pid = _uuid(profile_id) if profile_id else None
    if pid is None:
        return None
    cur = await conn.execute(f"SELECT {_COLUMNS} FROM assistant_profiles WHERE id = %s", (pid,))
    row = await cur.fetchone()
    return ProfileRow(*row) if row else None


async def default_profile(conn) -> ProfileRow | None:
    cur = await conn.execute(f"SELECT {_COLUMNS} FROM assistant_profiles WHERE is_default")
    row = await cur.fetchone()
    return ProfileRow(*row) if row else None


async def chats_using(conn, profile_id: str) -> int:
    pid = _uuid(profile_id)
    if pid is None:
        return 0
    cur = await conn.execute("SELECT count(*) FROM chat_sessions WHERE profile_id = %s", (pid,))
    return (await cur.fetchone())[0]


async def create_profile(conn, *, name: str, description: str, text: str, updated_by: str | None,
                         backstory: str = "", mode: str = "librarian", web_mode: str | None = None,
                         default_model: str | None = None, max_tool_rounds: int | None = None,
                         personalize: bool = False, tool_policy: dict | None = None) -> ProfileRow:
    """Add a profile at the end of the list. The first one is the default."""
    name, description, text, backstory = _name(name), _description(description), _text(text), _backstory(backstory)
    mode_val, web_val = _mode(mode), _web_mode(web_mode)
    model_val, rounds_val = _default_model(default_model), _max_tool_rounds(max_tool_rounds)
    policy_val = _tool_policy(tool_policy)
    pers_val = bool(personalize)
    try:
        async with conn.transaction():
            await conn.execute(_LOCK)
            cur = await conn.execute(
                f"INSERT INTO assistant_profiles (name, description, text, backstory, mode, web_mode, default_model, "
                f"max_tool_rounds, personalize, tool_policy, updated_by, is_default, position) "
                f"SELECT %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOT EXISTS (SELECT 1 FROM assistant_profiles), "
                f"coalesce((SELECT max(position) + 1 FROM assistant_profiles), 0) RETURNING {_COLUMNS}",
                (name, description, text, backstory, mode_val, web_val, model_val, rounds_val, pers_val,
                 Jsonb(policy_val) if policy_val is not None else None, updated_by))
            row = ProfileRow(*await cur.fetchone())
    except errors.UniqueViolation:
        raise LibraryError("name_taken", "Another profile has that name.") from None
    logger.info("assistant profile %s added by %s (mode=%s, %d chars, backstory %d)", row.id, updated_by or "-",
                row.mode, len(text), len(backstory))
    return row


_UNSET = object()


async def update_profile(conn, profile_id: str, *, name: str | None = None, description: str | None = None,
                         text: str | None = None, enabled: bool | None = None, is_default: bool | None = None,
                         updated_by: str | None, backstory: str | None = None, mode: str | None = None,
                         web_mode: object = _UNSET, default_model: object = _UNSET,
                         max_tool_rounds: object = _UNSET, personalize: bool | None = None,
                         tool_policy: object = _UNSET) -> ProfileRow:
    """Change what is given. `is_default=True` moves the default here; the default can't be turned off, and its
    mark can't be taken away without giving it to another."""
    sets: dict[str, object] = {}
    if name is not None:
        sets["name"] = _name(name)
    if description is not None:
        sets["description"] = _description(description)
    if text is not None:
        sets["text"] = _text(text)
    if backstory is not None:
        sets["backstory"] = _backstory(backstory)
    if mode is not None:
        sets["mode"] = _mode(mode)
    if web_mode is not _UNSET:
        sets["web_mode"] = _web_mode(web_mode)
    if default_model is not _UNSET:
        sets["default_model"] = _default_model(default_model)
    if max_tool_rounds is not _UNSET:
        sets["max_tool_rounds"] = _max_tool_rounds(max_tool_rounds)
    if personalize is not None:
        sets["personalize"] = bool(personalize)
    if tool_policy is not _UNSET:
        pol = _tool_policy(tool_policy)
        sets["tool_policy"] = Jsonb(pol) if pol is not None else None
    builtin_guarded = (
        enabled is False or text is not None or backstory is not None
        or (mode is not None and sets.get("mode") != "librarian")
        or (web_mode is not _UNSET and sets.get("web_mode") is not None)
        or (default_model is not _UNSET and sets.get("default_model") is not None)
        or (max_tool_rounds is not _UNSET and sets.get("max_tool_rounds") is not None)
        or bool(personalize)
        or (tool_policy is not _UNSET and tool_policy is not None)
    )
    try:
        async with conn.transaction():
            await conn.execute(_LOCK)
            now = await get_profile(conn, profile_id)
            if now is None:
                raise LibraryError("not_found", "That profile no longer exists.")
            if now.builtin and builtin_guarded:
                raise LibraryError("builtin", _BUILTIN_REFUSED)
            will_be_on = now.enabled if enabled is None else enabled
            if now.is_default and (enabled is False or is_default is False):
                raise LibraryError("default_required", "Make another profile the default first.")
            if is_default and not will_be_on:
                raise LibraryError("invalid", "Turn the profile on before making it the default.")
            if enabled is not None:
                sets["enabled"] = enabled
            if is_default and not now.is_default:
                await conn.execute("UPDATE assistant_profiles SET is_default = FALSE WHERE is_default")
                sets["is_default"] = True
            if sets:
                cols = ", ".join(f"{c} = %s" for c in sets)
                await conn.execute(
                    f"UPDATE assistant_profiles SET {cols}, updated_by = %s, updated_at = now() WHERE id = %s",
                    (*sets.values(), updated_by, now.id))
            row = await get_profile(conn, now.id)
    except errors.UniqueViolation:
        raise LibraryError("name_taken", "Another profile has that name.") from None
    logger.info("assistant profile %s changed by %s (%s; %d chars, backstory %d)", row.id, updated_by or "-",
                ", ".join(sorted(sets)) or "nothing", len(row.text), len(row.backstory))
    return row


async def delete_profile(conn, profile_id: str) -> int:
    """Delete a profile; its chats keep its name and use the default from their next turn. Returns how many chats
    used it. The default can be deleted only when it is the last profile."""
    async with conn.transaction():
        await conn.execute(_LOCK)
        now = await get_profile(conn, profile_id)
        if now is None:
            raise LibraryError("not_found", "That profile no longer exists.")
        if now.builtin:
            raise LibraryError("builtin", _BUILTIN_REFUSED)
        if now.is_default:
            cur = await conn.execute("SELECT count(*) FROM assistant_profiles")
            if (await cur.fetchone())[0] > 1:
                raise LibraryError("default_required", "Make another profile the default first.")
        used = await chats_using(conn, now.id)
        await conn.execute("DELETE FROM assistant_profiles WHERE id = %s", (now.id,))
    logger.info("assistant profile %s deleted (%d chats used it)", now.id, used)
    return used


async def ensure_librarian(conn) -> ProfileRow:
    """The built-in profile, added when missing: last in the list, and the default only where there is none (an
    empty library). A profile already holding the name keeps it; this one takes the first free of "The Librarian",
    "The Librarian (built in)", "The Librarian (built in) 2", and so on. Every worker calls it at start; the table
    lock makes the second one find the row."""
    async with conn.transaction():
        await conn.execute(_LOCK)
        cur = await conn.execute(f"SELECT {_COLUMNS} FROM assistant_profiles WHERE builtin")
        row = await cur.fetchone()
        if row:
            return ProfileRow(*row)
        cur = await conn.execute("SELECT lower(name) FROM assistant_profiles")
        taken = {r[0] for r in await cur.fetchall()}
        name = LIBRARIAN_NAME
        n = 1
        while name.lower() in taken:
            name = f"{LIBRARIAN_NAME} (built in)" + (f" {n}" if n > 1 else "")
            n += 1
        cur = await conn.execute(
            f"INSERT INTO assistant_profiles (name, description, text, builtin, is_default, position) "
            f"SELECT %s, %s, '', TRUE, NOT EXISTS (SELECT 1 FROM assistant_profiles WHERE is_default), "
            f"coalesce((SELECT max(position) + 1 FROM assistant_profiles), 0) RETURNING {_COLUMNS}",
            (name, LIBRARIAN_DESCRIPTION))
        row = ProfileRow(*await cur.fetchone())
    logger.info("assistant profile %s added: the built-in one%s", row.id, " (the default)" if row.is_default else "")
    return row


async def reorder(conn, ids: list[str]) -> None:
    """Put the named profiles first, in this order; any left out keep their order after them."""
    wanted = [pid for pid in (_uuid(i) for i in ids) if pid]
    async with conn.transaction():
        await conn.execute(_LOCK)
        rest = [p.id for p in await list_profiles(conn) if p.id not in wanted]
        for position, pid in enumerate([*dict.fromkeys(wanted), *rest]):
            await conn.execute("UPDATE assistant_profiles SET position = %s WHERE id = %s", (position, pid))


async def house_rules(conn) -> str:
    cur = await conn.execute("SELECT value FROM app_settings WHERE key = %s", (HOUSE_RULES_KEY,))
    row = await cur.fetchone()
    value = row[0] if row and isinstance(row[0], dict) else {}   # a row edited by hand into another shape: none
    return clean_profile(str(value.get("text") or ""))[:HOUSE_RULES_MAX_CHARS]


async def save_house_rules(conn, text: str, *, updated_by: str | None) -> None:
    """Save the house rules; empty text removes them."""
    text = clean_profile(text or "").strip()
    if len(text) > HOUSE_RULES_MAX_CHARS:
        raise LibraryError("invalid", f"House rules are at most {HOUSE_RULES_MAX_CHARS:,} characters.")
    if not text:
        await conn.execute("DELETE FROM app_settings WHERE key = %s", (HOUSE_RULES_KEY,))
    else:
        await conn.execute(
            "INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (%s, %s, %s, now()) "
            "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, "
            "updated_at = now()", (HOUSE_RULES_KEY, Jsonb({"text": text}), updated_by))
    logger.info("house rules %s by %s (%d chars)", "set" if text else "cleared", updated_by or "-", len(text))
