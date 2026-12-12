"""remember_about_user: unmetered tool offered on adaptive (`personalize=True`)
profiles so explicit user preferences, background, learning goals, or mastery
notes are persisted immediately without invalidating the active session's KV
prefix cache."""
from __future__ import annotations

from typing import Any

from ...db import get_pool
from ...llm.types import ToolSpec
from ...services import user_memory

_SPEC = ToolSpec(
    name="remember_about_user",
    description=(
        "Save one concise, durable note about the person chatting (their background, skill level, preferred "
        "explanation style such as examples or diagrams, learning goals, or a topic they mastered or struggled "
        "with) so future conversations adapt to them. Never save secrets, passwords, or temporary small talk."),
    parameters={
        "type": "object",
        "properties": {
            "note": {
                "type": "string",
                "minLength": 3,
                "maxLength": user_memory.NOTE_MAX_CHARS,
                "description": "One short, factual sentence under 150 characters, e.g. 'Prefers step-by-step math derivations with visual Mermaid diagrams.'",
            },
            "scope": {
                "type": "string",
                "enum": ["global", "current"],
                "description": "'global' for enduring preferences/background across all chats; 'current' for progress or goals specific to this project or profile.",
            },
        },
        "required": ["note"],
    },
)


class _RememberAboutUser:
    name = "remember_about_user"
    spec = _SPEC
    source = "memory"
    reads_documents = False
    unmetered = True

    def available(self, ctx) -> bool:
        if ctx is None:
            return False
        privacy = getattr(ctx, "privacy", None)
        if privacy is not None and not privacy.allows_user_memory:
            return False
        return bool(getattr(ctx, "personalize", False))

    async def execute(self, args: dict[str, Any], ctx) -> dict[str, Any]:
        raw = str(args.get("note") or "").strip()
        cleaned = user_memory.clean_note(raw)
        if not cleaned:
            return {"error": "note is required: one short sentence about the person's preference or progress."}
        where = str(args.get("scope") or "global").strip().lower()
        scope_kind, scope_id = "global", ""
        if where == "current":
            if getattr(ctx, "project", None) is not None and ctx.project.project_id is not None:
                scope_kind, scope_id = "project", str(ctx.project.project_id)
            elif getattr(ctx, "profile_id", None):
                scope_kind, scope_id = "profile", str(ctx.profile_id)
        async with get_pool().connection() as conn:
            if not await user_memory.is_memory_enabled(conn, ctx.user_id):
                return {"saved": False, "message": "Personalization memory is turned off in the user's settings."}
            notes = await user_memory.upsert_note(
                conn, user_id=ctx.user_id, note=cleaned, scope_kind=scope_kind, scope_id=scope_id,
            )
        return {"saved": True, "scope": scope_kind, "note": cleaned, "count": len(notes)}

    def summarize(self, args: dict[str, Any], result: dict[str, Any], ctx) -> dict[str, Any]:
        text = f"Remembered: {result.get('note')}" if result.get("saved") else (result.get("message") or "Not saved.")
        return {"ok": True, "chunk_count": None, "query": None, "summary_text": text}


TOOL = _RememberAboutUser()
