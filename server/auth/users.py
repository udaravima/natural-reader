"""User records + JIT provisioning (spec §4). Every function takes an explicit
connection so it composes inside a request transaction and is unit-testable
against a rolled-back test connection."""
from __future__ import annotations

from typing import Any

from psycopg import errors as pg_errors

SEED_ADMIN_ID = "00000000-0000-0000-0000-000000000001"
# Migration 005 seeds it with this email. BOOTSTRAP_ADMIN_EMAIL re-points it (server/db.py
# bootstrap_admin); from then on the seed is pinned: only that email, verified, claims it.
SEED_SENTINEL_EMAIL = "admin@localhost"

_KEYS = [
    "id", "email", "display_name", "role", "status", "oidc_iss", "oidc_sub",
    "inference_daily_token_budget", "capabilities", "created_at",
    "username", "first_name", "last_name", "project_limit",
]
_COLS = ", ".join(_KEYS)


def _row(record) -> dict[str, Any] | None:
    if record is None:
        return None
    d = dict(zip(_KEYS, record))
    d["id"] = str(d["id"])
    return d


async def get_user(conn, user_id: str) -> dict[str, Any] | None:
    cur = await conn.execute(f"SELECT {_COLS} FROM users WHERE id = %s", (user_id,))
    return _row(await cur.fetchone())


async def is_line(conn, user_id: str) -> bool:
    """True for a phone line's service user. The admin user routes refuse it: it is edited through its line."""
    cur = await conn.execute("SELECT kind FROM users WHERE id = %s", (user_id,))
    row = await cur.fetchone()
    return row is not None and row[0] == "line"


async def list_users(conn) -> list[dict[str, Any]]:
    cur = await conn.execute(f"SELECT {_COLS} FROM users WHERE kind = 'person' ORDER BY created_at")
    return [_row(r) for r in await cur.fetchall()]


def _like_escape(text: str) -> str:
    """Make `%`, `_` and `\\` match themselves inside an ILIKE pattern."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# What `q` is matched against. `first_name || ' ' || last_name` is NULL when either
# part is missing, and NULL never matches: so "Ada Lovelace" finds her, and a
# space-only query can't match everyone who has no name.
_SEARCH_FIELDS = (
    "email", "username", "display_name", "first_name", "last_name",
    "first_name || ' ' || last_name",
)


async def search_users(
    conn, *, q: str | None, status: str | None, capability: str | None,
    limit: int | None, offset: int,
) -> tuple[list[dict[str, Any]], int]:
    """One page of users and the total number of matches (before paging).

    `q` is a case-insensitive substring of any name/email field; `status` and
    `capability` narrow further (all given conditions must hold). Order is
    `created_at, id`, so a page boundary is stable. `limit=None` = no limit.
    Everything user-supplied goes in as a parameter; the SQL text is fixed.
    """
    where: list[str] = ["kind = 'person'"]  # a phone line's service user is never a person
    params: dict[str, Any] = {}
    q = (q or "").strip()
    if q:
        params["pat"] = f"%{_like_escape(q)}%"
        where.append("(" + " OR ".join(f"{f} ILIKE %(pat)s ESCAPE '\\'" for f in _SEARCH_FIELDS) + ")")
    if status:
        params["status"] = status
        where.append("status = %(status)s")
    if capability:
        params["cap"] = capability
        where.append("%(cap)s = ANY(capabilities)")
    clause = f" WHERE {' AND '.join(where)}" if where else ""
    cur = await conn.execute(f"SELECT count(*) FROM users{clause}", params)
    total = (await cur.fetchone())[0]
    cur = await conn.execute(
        f"SELECT {_COLS} FROM users{clause} ORDER BY created_at, id "
        "LIMIT %(limit)s OFFSET %(offset)s",
        {**params, "limit": limit, "offset": offset},
    )
    return [_row(r) for r in await cur.fetchall()], total


async def set_status(conn, user_id: str, status: str) -> None:
    await conn.execute(
        "UPDATE users SET status=%s, updated_at=now() WHERE id=%s", (status, user_id)
    )
    if status != "active":
        # Hard-revoke: a disabled/pending user's live sessions die immediately.
        # get_current_user also re-checks status on every request as a backstop.
        await conn.execute("DELETE FROM sessions WHERE user_id=%s", (user_id,))


async def set_inference_budget(conn, user_id: str, budget: int | None) -> None:
    """Daily inference token budget. NULL = deployment default; 0 = unlimited."""
    await conn.execute(
        "UPDATE users SET inference_daily_token_budget=%s, updated_at=now() "
        "WHERE id=%s",
        (budget, user_id),
    )


async def set_capabilities(conn, user_id: str, capabilities) -> None:
    """Overwrite a user's capabilities; keep the legacy role column in sync
    (admin iff the admin capability is present)."""
    caps = sorted(set(capabilities))
    role = "admin" if "admin" in caps else "member"
    await conn.execute(
        "UPDATE users SET capabilities=%s, role=%s, updated_at=now() WHERE id=%s",
        (caps, role, user_id),
    )


async def _fetch_by(conn, where: str, params) -> dict[str, Any] | None:
    """A person's row. A line's service user (kind 'line') is never found here, so no sign-in can link to it."""
    cur = await conn.execute(f"SELECT {_COLS} FROM users WHERE kind = 'person' AND {where}", params)
    return _row(await cur.fetchone())


_NAMES_SET = ("username=COALESCE(%s, username), first_name=COALESCE(%s, first_name), "
              "last_name=COALESCE(%s, last_name)")


async def resolve_or_provision_user(
    conn,
    *,
    iss: str,
    sub: str,
    email: str,
    display_name: str | None = None,
    username: str | None = None,
    first_name: str | None = None,
    last_name: str | None = None,
    email_verified: bool = False,
    capabilities: list[str] | None = None,
) -> dict[str, Any]:
    """Resolve an OIDC identity to a local user, provisioning on first sight.

    `username`, `first_name`, `last_name` come from the token's `preferred_username`,
    `given_name`, `family_name`; a claim the token lacks leaves the stored value
    unchanged (A0 §3.1).

    `email_verified` must reflect the OIDC `email_verified` claim: an email is
    only trusted to CLAIM a pre-provisioned account, or to replace a known
    person's stored one, when the IdP verified it.
    The first-user-admin path (branch 3) is not email-based and so is unaffected.

    `capabilities`, when not None, is the token's realm-role-derived capability
    set (see `caps_from_claims`) and is synced onto the resolved user on every
    login for known/linked identities. The seed admin's first claim always
    forces `BOOTSTRAP_ADMIN_CAPABILITIES` regardless of the token (branch 3, or
    branch 2 once BOOTSTRAP_ADMIN_EMAIL has pinned it), and a brand-new
    self-registered user is provisioned with no capabilities.
    """
    # 1) Known identity — refresh its names, and its email if the IdP verified
    #    the new one and no other account holds it. People can often edit their
    #    own address at the IdP; unchecked, they could take a colleague's.
    found = await _fetch_by(conn, "oidc_iss=%s AND oidc_sub=%s", (iss, sub))
    if found:
        await conn.execute(
            "UPDATE users SET display_name=COALESCE(%s, display_name), "
            f"{_NAMES_SET}, updated_at=now() WHERE id=%s AND kind = 'person'",
            (display_name, username, first_name, last_name, found["id"]),
        )
        if email_verified:
            await conn.execute(
                "UPDATE users SET email=%(email)s WHERE id=%(id)s "
                "AND NOT EXISTS (SELECT 1 FROM users WHERE email=%(email)s)",
                {"email": email, "id": found["id"]},
            )
        if capabilities is not None:
            await set_capabilities(conn, found["id"], capabilities)
        return await get_user(conn, found["id"])

    # 2) A row already carries this email.
    by_email = await _fetch_by(conn, "email=%s", (email,))
    if by_email:
        if by_email["oidc_sub"] is not None:
            raise ValueError("email already linked to another identity")
        if not email_verified:
            # An unverified email must never claim a pre-provisioned account —
            # otherwise anyone who can mint a token with the admin's email wins.
            raise ValueError("email not verified; cannot claim pre-provisioned account")
        await conn.execute(
            "UPDATE users SET oidc_iss=%s, oidc_sub=%s, "
            f"display_name=COALESCE(%s, display_name), {_NAMES_SET}, updated_at=now() "
            "WHERE id=%s AND kind = 'person'",
            (iss, sub, display_name, username, first_name, last_name, by_email["id"]),
        )
        if by_email["id"] == SEED_ADMIN_ID:
            # The founder named by BOOTSTRAP_ADMIN_EMAIL gets what branch 3 gives, or a
            # Keycloak user with no realm roles yet is left an admin with no access.
            from .capabilities import BOOTSTRAP_ADMIN_CAPABILITIES
            await set_capabilities(conn, SEED_ADMIN_ID, BOOTSTRAP_ADMIN_CAPABILITIES)
        elif capabilities is not None:
            await set_capabilities(conn, by_email["id"], capabilities)
        return await get_user(conn, by_email["id"])

    # A line's service user can hold the email without being found above; the email is taken either way.
    cur = await conn.execute("SELECT 1 FROM users WHERE email=%s AND kind = 'line'", (email,))
    if await cur.fetchone():
        raise ValueError("email already linked to another identity")

    # 3) Brand-new identity. Atomically claim the still-unlinked seed admin
    #    (first-user-admin). The conditional UPDATE serializes concurrent first
    #    logins via a row lock: exactly one flips oidc_sub from NULL, the rest
    #    see rowcount 0 and fall through to a pending member. A seed pinned by
    #    BOOTSTRAP_ADMIN_EMAIL is never claimed here: only branch 2 claims it.
    cur = await conn.execute(
        "UPDATE users SET oidc_iss=%s, oidc_sub=%s, email=%s, "
        f"display_name=COALESCE(%s, display_name), {_NAMES_SET}, updated_at=now() "
        "WHERE id=%s AND oidc_sub IS NULL AND email=%s AND kind = 'person'",
        (iss, sub, email, display_name, username, first_name, last_name, SEED_ADMIN_ID,
         SEED_SENTINEL_EMAIL),
    )
    if cur.rowcount == 1:
        from .capabilities import BOOTSTRAP_ADMIN_CAPABILITIES
        await set_capabilities(conn, SEED_ADMIN_ID, BOOTSTRAP_ADMIN_CAPABILITIES)
        return await get_user(conn, SEED_ADMIN_ID)

    cur = await conn.execute(
        "INSERT INTO users (oidc_iss, oidc_sub, email, display_name, username, first_name, "
        "last_name, role, status) VALUES (%s, %s, %s, %s, %s, %s, %s, 'member', 'pending') "
        "RETURNING id",
        (iss, sub, email, display_name, username, first_name, last_name),
    )
    new_id = (await cur.fetchone())[0]
    return await get_user(conn, str(new_id))


async def enroll_user(
    conn,
    *,
    email: str,
    display_name: str | None = None,
    role: str = "member",
    status: str = "pending",
    inference_daily_token_budget: int | None = None,
    capabilities: list[str] | None = None,
    username: str | None = None,
    first_name: str | None = None,
    last_name: str | None = None,
) -> dict[str, Any]:
    """Admin-side pre-provisioning: a row with oidc_sub NULL that waits for
    its owner's first verified-email login (resolver branch 2 claims it,
    preserving role/status/budget). Raises ValueError on a taken email."""
    try:
        cur = await conn.execute(
            "INSERT INTO users (email, display_name, role, status, "
            "inference_daily_token_budget, capabilities, username, first_name, last_name) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (email, display_name, role, status, inference_daily_token_budget,
             sorted(set(capabilities or [])), username, first_name, last_name),
        )
    except pg_errors.UniqueViolation:
        raise ValueError("email already exists")
    return await get_user(conn, str((await cur.fetchone())[0]))


async def enroll_linked_user(conn, *, iss, sub, email, display_name=None,
                             capabilities=None, status="active",
                             inference_daily_token_budget=None, username=None,
                             first_name=None, last_name=None) -> dict[str, Any]:
    """A row already bound to its Keycloak identity (created via the admin API)."""
    caps = sorted(set(capabilities or []))
    role = "admin" if "admin" in caps else "member"
    try:
        cur = await conn.execute(
            "INSERT INTO users (oidc_iss, oidc_sub, email, display_name, role, "
            "status, inference_daily_token_budget, capabilities, "
            "username, first_name, last_name) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (iss, sub, email, display_name, role, status,
             inference_daily_token_budget, caps, username, first_name, last_name),
        )
    except pg_errors.UniqueViolation:
        raise ValueError("email already exists")
    return await get_user(conn, str((await cur.fetchone())[0]))


async def set_project_limit(conn, user_id: str, limit: int | None) -> None:
    """Per-user override of PROJECT_LIMIT_PER_USER. NULL = deployment default; 0 = unlimited."""
    await conn.execute(
        "UPDATE users SET project_limit=%s, updated_at=now() WHERE id=%s", (limit, user_id))


async def delete_user(conn, user_id: str) -> None:
    """Hard delete. Every referencing table cascades (sessions, PATs,
    inference_usage, library entries, project memberships (projects themselves survive, A0), chat_sessions +
    messages/events). Content is NOT deleted by the cascade — callers must
    collect the user's docs BEFORE this and GC them after (A1 spec §3).

    Refuses a phone line's service user: it goes with its line (phone store), never alone."""
    cur = await conn.execute("SELECT kind FROM users WHERE id=%s", (user_id,))
    row = await cur.fetchone()
    if row is not None and row[0] == "line":
        raise ValueError("a phone line's service user is deleted with its line")
    await conn.execute("DELETE FROM users WHERE id=%s", (user_id,))
