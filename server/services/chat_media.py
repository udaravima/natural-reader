"""Durable chat media jobs. A queue slot holds no database connection while rendering."""
from __future__ import annotations

import asyncio
import logging

import httpx
from pydantic import BaseModel, ConfigDict, Field

from ..audit import audit
from ..db import get_pool
from . import admin_activity, chat_options, media_providers as providers

logger = logging.getLogger(__name__)


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    figures: bool = False
    search: bool = False
    image: str = ""
    audio: str = ""
    video: str = ""
    daily: int = Field(default=10, ge=1, le=1000)
    parallel: int = Field(default=1, ge=1, le=4)
    profiles: list[str] | None = None

    def allows(self, profile):
        return self.profiles is None or (profile or "") in self.profiles

    def choices(self, profile, local_only=False):
        if not self.allows(profile):
            return {}
        available = providers.catalogue()
        return {p.kind: name for name, p in available.items()
                if getattr(self, p.kind) == name and (not local_only or p.local)}


async def settings(conn):
    return Settings.model_validate((await chat_options.load_chat_options(conn)).media)


def _shown(name, value):
    """A setting as the history shows it: a provider is on or off, never named; profiles are counted."""
    if name in ("image", "audio", "video"):
        return "configured" if value else "off"
    if name == "profiles":
        return "everyone" if value is None else len(value)
    return value


async def save_settings(conn, new: Settings, by) -> None:
    """Save, and record who changed what: one activity line with the fields that changed, one audit line each.
    Nothing changed, nothing recorded."""
    old = (await settings(conn)).model_dump()
    values = new.model_dump()
    for settings_dict in (old, values):
        if settings_dict["profiles"] is not None:
            settings_dict["profiles"] = sorted(set(settings_dict["profiles"]))
    await chat_options._set_key(conn, "media", values, by)
    changes = {name: [_shown(name, old[name]), _shown(name, value)]
               for name, value in values.items() if value != old[name]}
    if not changes:
        return
    await admin_activity.record(conn, by, "Settings · media", changes)
    for name, (before, after) in changes.items():
        audit("chat_options.media", by=by, setting=name, old=before, new=after)


async def propose(message_id, profile, kind, name, prompt):
    provider = providers.catalogue()[name]
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "INSERT INTO chat_media(message_id,profile,kind,provider,recipe,prompt) "
            "VALUES (%s,%s,%s,%s,%s,%s) RETURNING id::text",
            (message_id, profile or "", kind, name, provider.fingerprint, prompt))
        return (await cur.fetchone())[0]


async def claim(conn):
    # Serialize slot counting across ASGI workers. Lost leases are never silently resubmitted or billed twice.
    await conn.execute("SELECT pg_advisory_xact_lock(63902340)")
    await conn.execute(
        "UPDATE chat_media SET state='failed',error='The media worker stopped. Check your provider before retrying.' "
        "WHERE state='running' AND heartbeat < now() - interval '2 minutes'")
    counts = await (await conn.execute(
        "SELECT count(*),count(*) FILTER (WHERE kind='video') FROM chat_media WHERE state='running'")).fetchone()
    config = await settings(conn)
    if counts[0] >= config.parallel:
        return None
    cur = await conn.execute(
        "UPDATE chat_media SET state='running',heartbeat=now(),started_at=now(),lease=gen_random_uuid() "
        "WHERE id=(SELECT id FROM chat_media WHERE state='queued' AND (%s OR kind<>'video') "
        "ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,lease,provider,recipe,prompt,profile,kind",
        (counts[1] == 0,))
    return await cur.fetchone()


async def run_job(row):
    jid, lease, name, recipe, prompt, profile, kind = row
    progress = None

    def update(percent):
        nonlocal progress
        progress = percent

    async def generate():
        async with get_pool().connection() as conn:
            config = await settings(conn)
        provider = providers.catalogue().get(name)
        if (not provider or provider.fingerprint != recipe or config.choices(profile).get(kind) != name):
            raise providers.RenderError("This provider is no longer enabled for the profile.")
        async with asyncio.timeout(provider.timeout):
            return await providers.render(name, provider, prompt, update)

    task = asyncio.create_task(generate())
    mime = data = error = None
    try:
        while not (await asyncio.wait({task}, timeout=4))[0]:
            async with get_pool().connection() as conn:
                cur = await conn.execute(
                    "UPDATE chat_media SET heartbeat=now(),progress=%s WHERE id=%s AND lease=%s AND state='running'",
                    (progress, jid, lease))
                if not cur.rowcount:
                    return
        mime, data = task.result()
    except providers.RenderError as exc:
        error = str(exc)
    except (TimeoutError, httpx.TimeoutException):
        error = "Generation timed out. Check the provider before retrying."
    except httpx.HTTPStatusError as exc:
        error = f"The provider returned HTTP {exc.response.status_code}. Check its model and credentials."
    except Exception as exc:
        logger.warning("Media job %s failed (%s)", jid, type(exc).__name__)
        error = "Could not generate this file. Check the provider and loaded model."
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    async with get_pool().connection() as conn:
        await conn.execute(
            "UPDATE chat_media SET state=%s,error=%s,data=%s,mime=%s,progress=NULL "
            "WHERE id=%s AND lease=%s AND state='running'",
            ("failed" if error else "ready", error, data, mime, jid, lease))


async def worker():
    running = set()
    try:
        while True:
            try:
                for task in list(running):
                    if task.done():
                        running.remove(task)
                        task.result()
                async with get_pool().connection() as conn:
                    row = await claim(conn)
                if row:
                    running.add(asyncio.create_task(run_job(row)))
                    continue
            except Exception as exc:
                logger.warning("Media queue unavailable (%s)", type(exc).__name__)
            await asyncio.sleep(3)
    finally:
        for task in running:
            task.cancel()
        await asyncio.gather(*running, return_exceptions=True)
