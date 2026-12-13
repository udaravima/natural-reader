"""Show existing pictures from the current document scope or opt-in SearXNG results."""
import asyncio
import re

from ...llm.types import ToolSpec
from ...services import doc_storage, web_search as web
from ..prompt import display_name
from .scope import resolve_document, scope_docs
from .web_search import copies_document, COPIED, QUERY_MAX_CHARS


class DocumentFigure:
    name = "show_figure"
    source = "document"
    reads_documents = True
    spec = ToolSpec(name=name, description=(
        "Display an existing numbered picture from a converted document in this chat. "
        "Use its document number and the picture number from the text. This does not inspect the image."),
        parameters={"type": "object", "properties": {
            "document": {"type": "integer", "minimum": 1},
            "number": {"type": "integer", "minimum": 1}}, "required": ["number"]})

    def available(self, ctx):
        return getattr(ctx, "show_figures", False) and bool(scope_docs(ctx))

    async def execute(self, args, ctx):
        scope = scope_docs(ctx)
        doc = resolve_document(scope, args.get("document")) if "document" in args else (
            scope[0] if len(scope) == 1 else None)
        number = args.get("number")
        if not doc or type(number) is not int or not 1 <= number <= 100000:
            return {"error": "Specify a document and a positive picture number."}
        if not await asyncio.to_thread(doc_storage.figure_path(doc.doc.doc_id, number).is_file):
            return {"error": "This picture was not retained by document conversion."}
        return {"message": f"Displayed picture {number} from {doc.name}.", "_doc": doc.doc.doc_id}

    def summarize(self, args, result, ctx):
        return {"ok": True, "summary_text": result["message"],
                "media": {"doc": result["_doc"], "number": args["number"]}}


class MediaSearch:
    name = "search_media"
    source = "web"
    reads_documents = False
    spec = ToolSpec(name=name, description=(
        "Find existing public images, videos or audio by topic. The links appear in the chat for the person "
        "to open. Never include private details or copied document text. Results are links, not inspected media."),
        parameters={"type": "object", "properties": {
            "kind": {"type": "string", "enum": ["image", "video", "audio"]},
            "query": {"type": "string", "maxLength": QUERY_MAX_CHARS}}, "required": ["kind", "query"]})

    def available(self, ctx):
        return bool(getattr(ctx, "media_search", False) and ctx.web_mode == "auto" and web.SEARXNG_URL)

    async def execute(self, args, ctx):
        query = str(args.get("query") or "").strip()
        category = {"image": "images", "video": "videos", "audio": "music"}.get(args.get("kind"))
        if not category or not query or len(query) > QUERY_MAX_CHARS:
            return {"error": "Supply a media type and a short search topic."}
        if copies_document(query, ctx.seen_text):
            return {"error": COPIED}
        links = []
        for hit in await web.searxng_search(query, 5, category=category):
            url = hit["url"]
            if isinstance(url, str) and len(url) <= 2048 and re.match(r"^https://", url):
                links.append({"title": display_name(hit["title"] or url), "url": url})
            if len(links) == 3:
                break
        return {"message": f"Found {len(links)} links. They are shown in the reply.", "_links": links}

    def summarize(self, args, result, ctx):
        return {"ok": True, "summary_text": result["message"], "media": {"links": result["_links"]}}


FIGURE = DocumentFigure()
SEARCH = MediaSearch()
