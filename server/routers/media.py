"""Owner-only media jobs. Admins choose among deployer-defined provider recipes."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..auth import deps
from ..services import chat_media, chat_options, media_providers

router = APIRouter(prefix="/v1", tags=["media"])
admin = Depends(deps.require_admin)
chat = Depends(deps.require_capability("chat"))
db = Depends(deps.get_conn, scope="function")


@router.get("/admin/media")
async def options(principal=admin, conn=db):
    profiles = await (await conn.execute(
        "SELECT id::text,name FROM assistant_profiles WHERE enabled ORDER BY position")).fetchall()
    return {"settings": (await chat_media.settings(conn)).model_dump(),
            "profiles": [{"id": i, "name": n} for i, n in profiles],
            "providers": [{"name": name, "kind": p.kind, "model": p.model, "local": p.local}
                          for name, p in media_providers.catalogue().items()]}


@router.put("/admin/media")
async def save(settings: chat_media.Settings, principal=admin, conn=db):
    available = media_providers.catalogue()
    for kind in ("image", "audio", "video"):
        name = getattr(settings, kind)
        if name and (name not in available or available[name].kind != kind):
            raise HTTPException(422, "Select an available provider for each media type.")
    await chat_options._set_key(conn, "media", settings.model_dump(), principal.user_id)
    return settings


_OWNER = (" FROM chat_media j JOIN chat_messages m ON m.id=j.message_id "
          "JOIN chat_sessions s ON s.id=m.session_id WHERE j.id=%s AND s.user_id=%s")


async def _owned(conn, principal, jid, columns, lock=False):
    cur = await conn.execute("SELECT " + columns + _OWNER + (" FOR UPDATE OF j" if lock else ""),
                             (jid, principal.user_id))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(404, "Media unavailable.")
    return row


@router.get("/chat/media/{jid}")
async def status(jid: UUID, response: Response, principal=chat, conn=db):
    response.headers["Cache-Control"] = "private, no-store"
    fields = ("kind", "provider", "prompt", "state", "progress", "error", "started_at", "mime")
    row = await _owned(conn, principal, jid, ",".join("j." + key for key in fields))
    return dict(zip(fields, row))


@router.post("/chat/media/{jid}/start")
async def start(jid: UUID, principal=chat, conn=db):
    state, name, kind, profile, recipe = await _owned(
        conn, principal, jid, "j.state,j.provider,j.kind,j.profile,j.recipe", True)
    if state not in ("offered", "cancelled", "failed"):
        raise HTTPException(409, "This request already started.")
    config = await chat_media.settings(conn)
    provider = media_providers.catalogue().get(name)
    if not provider or provider.fingerprint != recipe or config.choices(profile).get(kind) != name:
        raise HTTPException(409, "Media settings changed. Ask for a new proposal.")
    if kind == "audio" and not principal.can_read_aloud:
        raise HTTPException(403, "Audio generation needs read-aloud access.")
    cur = await conn.execute(
        "INSERT INTO chat_media_usage(user_id,day,requests) VALUES (%s,current_date,1) "
        "ON CONFLICT(user_id,day) DO UPDATE SET requests=chat_media_usage.requests+1 "
        "WHERE chat_media_usage.requests < %s RETURNING requests", (principal.user_id, config.daily))
    if not await cur.fetchone():
        raise HTTPException(429, "Your daily media limit has been reached.")
    await conn.execute("UPDATE chat_media SET state='queued',queued_at=now(),started_at=NULL,lease=NULL,"
                       "progress=NULL,error=NULL WHERE id=%s", (jid,))
    return {"state": "queued"}


@router.post("/chat/media/{jid}/cancel")
async def cancel(jid: UUID, principal=chat, conn=db):
    await _owned(conn, principal, jid, "j.id", True)
    await conn.execute("UPDATE chat_media SET state='cancelled',lease=NULL,progress=NULL "
                       "WHERE id=%s AND state IN ('queued','running')", (jid,))
    return {"ok": True}


@router.get("/chat/media/{jid}/file")
async def file(jid: UUID, request: Request, download: bool = False, principal=chat, conn=db):
    mime, length = await _owned(conn, principal, jid, "j.mime,octet_length(j.data)")
    if not length:
        raise HTTPException(404, "Media unavailable.")
    headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
               "Content-Security-Policy": "default-src 'none'; sandbox", "Accept-Ranges": "bytes"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="media-{jid}.{mime.split("/")[1]}"'
    start, end = 0, length - 1
    part = request.headers.get("range")
    if part:
        try:
            unit, span = part.split("=", 1)
            first, last = span.split("-", 1)
            if unit != "bytes" or not (first or last):
                raise ValueError()
            start = int(first) if first else max(0, length - int(last))
            if first and last:
                end = min(end, int(last))
            if not 0 <= start <= end:
                raise ValueError()
        except ValueError:
            raise HTTPException(416, headers={"Content-Range": f"bytes */{length}"})
        headers["Content-Range"] = f"bytes {start}-{end}/{length}"
    data = await (await conn.execute("SELECT substring(data FROM %s FOR %s) FROM chat_media WHERE id=%s",
                                    (start + 1, end - start + 1, jid))).fetchone()
    if not data:
        raise HTTPException(404, "Media unavailable.")
    return Response(bytes(data[0]), status_code=206 if part else 200, media_type=mime, headers=headers)
