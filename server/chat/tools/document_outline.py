"""document_outline: the full outline of one document of a project (C2.1 spec 5.4).

The project map (chat/project_map.py) carries each document's outline, but
when the project is too big for the map's budget it is shortened. Then this tool
is offered, and returns what the map left out: every heading, all levels,
each with its page. It reads the outlines the turn already loaded for the map
(ToolContext.outlines), so it costs no query, and only for indexed documents:
a stale outline of a document that isn't indexed is never shown."""
from __future__ import annotations

from typing import Any

from ...llm.types import ToolSpec
from ..prompt import display_name
from .scope import named_in_project, scope_docs

_DOC_SPEC = ToolSpec(
    name="document_outline",
    description=(
        "The full outline of the open document: every heading of every level in reading order, each with its "
        "page. Use it when the document outline says it is shortened and you need all sections to choose pages."),
    parameters={"type": "object", "properties": {}},
)

_PROJECT_SPEC = ToolSpec(
    name="document_outline",
    # Names no other tool (test_no_tool_description_names_another_tool): routing between tools is the rules'.
    description=(
        "The full outline of one document of the project: every heading of every level in reading order, each "
        "with its page. Use it when the project map says outlines are shortened and you need a document's "
        "sections to decide where to look."),
    parameters={
        "type": "object",
        "properties": {
            "document": {"type": ["integer", "string"], "description": (
                "Which document: its number or exact name, as the project map lists it.")},
        },
        "required": ["document"],
    },
)


class _DocumentOutline:
    name = "document_outline"
    spec = _PROJECT_SPEC
    doc_spec = _DOC_SPEC
    project_spec = _PROJECT_SPEC
    reads_documents = True   # headings are document text (brings the data rule)
    source = "document"

    def available(self, ctx) -> bool:
        if ctx.project is not None:
            return bool(ctx.map_shortened)
        return bool(ctx.doc is not None and ctx.doc.state == "indexed" and getattr(ctx, "doc_outline_shortened", False))

    async def execute(self, args: dict[str, Any], ctx) -> dict[str, Any]:
        scope = scope_docs(ctx)
        if ctx.project is None:
            if not scope:
                return {"error": "No indexed document is open."}
            chosen = scope[0]
        else:
            chosen = named_in_project(scope, args.get("document"), ctx, open_if_missing=True)
            if isinstance(chosen, dict):
                return chosen
        outline = ctx.outlines.get(chosen.doc.doc_id)
        entries = [{"level": e.level, "text": display_name(e.text), "page": e.page}
                   for e in (outline.entries if outline else ())]
        result: dict[str, Any] = {"document": {"ref": chosen.ref, "name": chosen.name}, "outline": entries}
        if not entries:
            result["message"] = "This document has no outline."
            if opening := display_name(outline.opening) if outline else "":
                result["starts"] = opening   # the document's words, so not in the app's message
                ctx.seen_text.append(opening)
        ctx.seen_text.extend(e["text"] for e in entries)   # document text the model now has: web_search won't send it out
        result["_doc"] = {"docId": chosen.doc.doc_id, "docName": chosen.doc.name}   # for summarize() only
        result["_count"] = len(entries)
        return result

    def summarize(self, args: dict[str, Any], result: dict[str, Any], ctx) -> dict[str, Any]:
        n = result.get("_count", 0)
        text = f"Outline of {result['_doc']['docName']}: {n} heading{'' if n == 1 else 's'}."
        if ctx.project is None:
            return {"ok": True, "chunk_count": None, "query": None, "summary_text": text, **result["_doc"]}
        # No top-level docId: a project reply names no single document (see read_document_pages).
        return {"ok": True, "chunk_count": None, "query": None, "summary_text": text, "document": result["_doc"]}


TOOL = _DocumentOutline()
