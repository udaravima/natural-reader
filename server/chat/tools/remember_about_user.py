"""remember_about_user: unmetered tool offered on adaptive (`personalize=True`)
profiles so explicit user preferences, background, learning goals, or mastery
notes are persisted immediately without invalidating the active session's KV
prefix cache."""
from __future__ import annotations

from typing import Any

from ...db import get_pool
from ...llm.types import ToolSpec
from ...services import helper, user_memory

_SPEC = ToolSpec(
    name="remember_about_user",
    description=(
        "Save or update one concise, durable note about the person chatting (their background, skill level, "
        "preferred explanation style such as plain English, examples, or diagrams, learning goals, or a topic "
        "they mastered or struggled with) so future conversations adapt to them. Check <user_context> first: "
        "do NOT call this tool if the same preference or fact is already recorded there. To update an existing "
        "note, pass its current text in `replaces`. Never save secrets, passwords, or temporary small talk."),
    parameters={
        "type": "object",
        "properties": {
            "note": {
                "type": "string",
                "minLength": 3,
                "maxLength": 500,
                "description": "One short, factual sentence, e.g. 'Prefers step-by-step math derivations with visual Mermaid diagrams.'",
            },
            "scope": {
                "type": "string",
                "enum": ["global", "current"],
                "description": "'global' for enduring preferences/background across all chats; 'current' for progress or goals specific to this project or profile.",
            },
            "replaces": {
                "type": "string",
                "maxLength": 500,
                "description": "Optional existing note from <user_context> to update in place instead of adding a duplicate bullet.",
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
        replaces_raw = str(args.get("replaces") or "").strip() or None
        where = str(args.get("scope") or "global").strip().lower()
        scope_kind, scope_id = "global", ""
        if where == "current":
            if getattr(ctx, "project", None) is not None and ctx.project.project_id is not None:
                scope_kind, scope_id = "project", str(ctx.project.project_id)
            elif getattr(ctx, "profile_id", None):
                scope_kind, scope_id = "profile", str(ctx.profile_id)
        chat_model = str(getattr(ctx, "model", "") or "")
        privacy = getattr(ctx, "privacy", None)
        local_only = bool(getattr(privacy, "local_only", False))
        async with get_pool().connection() as conn:
            if not await user_memory.is_memory_enabled(conn, ctx.user_id):
                return {"saved": False, "message": "Personalization memory is turned off in the user's settings."}
            if not local_only and chat_model:
                try:
                    local_only = await helper.chat_model_is_local(conn, chat_model)
                except Exception:  # noqa: BLE001
                    local_only = False
            res = await user_memory.upsert_note_detailed(
                conn,
                user_id=ctx.user_id,
                note=cleaned,
                scope_kind=scope_kind,
                scope_id=scope_id,
                replaces=replaces_raw,
                mark_local_only=local_only,
            )
        if res.evicted and chat_model:
            user_memory.schedule_scope_compaction(
                ctx.user_id, scope_kind, scope_id,
                chat_model=chat_model, include_notes=res.evicted,
            )
        out: dict[str, Any] = {
            "saved": True,
            "scope": scope_kind,
            "note": cleaned,
            "active": res.active,
            "count": len(res.notes),
        }
        if res.replaced:
            out["replaced"] = res.replaced
        if res.evicted:
            out["archived"] = res.evicted
        if res.blocked_pinned:
            out["message"] = "That existing note is pinned by the user and was not overwritten."
        elif not res.active:
            out["message"] = "Active memory is full of pinned notes; saved to inactive notes for user review."
        return out

    def summarize(self, args: dict[str, Any], result: dict[str, Any], ctx) -> dict[str, Any]:
        if not result.get("saved"):
            text = result.get("message") or "Not saved."
        elif result.get("replaced"):
            text = f"Updated memory: {result.get('note')}"
        elif result.get("active") is False:
            text = f"Saved to inactive memory: {result.get('note')}"
        else:
            text = f"Remembered: {result.get('note')}"
        return {"ok": True, "chunk_count": None, "query": None, "summary_text": text}


TOOL = _RememberAboutUser()
