"""Small, structured admin history written in the caller's transaction."""
from psycopg.types.json import Jsonb


async def record(conn, actor, action, changes, *, subject=None, project=None):
    await conn.execute(
        "INSERT INTO admin_activity(actor, subject, project, action, changes) VALUES (%s,%s,%s,%s,%s)",
        (actor, subject, project, action, Jsonb(changes)))


async def account(conn, actor, before=None, after=None):
    changes = {}
    for field in ("status", "capabilities", "project_limit", "inference_daily_token_budget"):
        old, new = (before or {}).get(field), (after or {}).get(field)
        if field == "capabilities":
            old, new = sorted(old or []), sorted(new or [])
        if old != new:
            changes[field] = [old, new]
    if changes:
        action = "Account created" if not before else "Account deleted" if not after else "Account updated"
        await record(conn, actor, action, changes, subject=(before or after)["id"])


async def recent(conn, *, subject=None, before=None, limit=50):
    conditions, args = [], []
    if subject:
        conditions.append("a.subject = %s")
        args.append(subject)
    if before:
        conditions.append("a.id < %s")
        args.append(before)
    where = " WHERE " + " AND ".join(conditions) if conditions else ""
    rows = await conn.execute(
        "SELECT a.id,a.occurred_at,a.actor,a.subject,a.project,a.action,a.changes,u.email,t.email,p.name "
        "FROM admin_activity a LEFT JOIN users u ON u.id=a.actor LEFT JOIN users t ON t.id=a.subject "
        "LEFT JOIN projects p ON p.id=a.project" + where + " ORDER BY a.id DESC LIMIT %s", (*args, limit))
    return [dict(id=i, at=at, actor=email or str(actor), subject=target or subject_id,
                 project=name or pid, action=action, changes=changes)
            for i, at, actor, subject_id, pid, action, changes, email, target, name in await rows.fetchall()]


def _setting_value(name, value):
    # Never persist free text, model names, voices, or cloud identifiers.
    if value is None or isinstance(value, (int, bool, float)) or name in {
        "timezone", "web_search", "speech_engine", "think", "thinkMax", "chatTtsMode"
    }:
        return value
    return "configured"


async def setting(conn, actor, section, name, old, new):
    if actor is None:
        return
    previous = _setting_value(name, old)
    following = _setting_value(name, new) if new is not None else "server default"
    await record(conn, actor, f"Settings · {section}", {name: [previous, following]})
