"""Show existing pictures from the current document scope or opt-in SearXNG results."""
import asyncio
import re

from ...db import get_pool
from ...llm.types import ToolSpec
from ...services import doc_storage, web_search as web
from ...services.docling_convert import figure_ref, figure_refs, named_figures
from ..prompt import display_name
from .read_document_pages import picture_entry, picture_pages, saved_pictures
from .scope import resolve_document, scope_docs
from .web_search import copies_document, COPIED, QUERY_MAX_CHARS


async def _where(doc_id: str, number: int) -> dict:
    """The page a saved picture is on and the text beside it, so the model can tell what it has just shown."""
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "SELECT page, markdown FROM doc_pages WHERE doc_id = %s AND position(%s in markdown) > 0 "
            "ORDER BY page LIMIT 1", (doc_id, f"({figure_ref(number)})"))
        row = await cur.fetchone()
    ref = next((r for r in figure_refs(row[1]) if r.number == number), None) if row else None
    return {"page": row[0], **{k: v for k, v in picture_entry(ref).items() if k != "number"}} if ref else {}


LISTED_MAX = 8   # pictures a name could mean, for the model to choose from


async def _named(doc_id: str, figure: str) -> tuple[list[tuple[int, dict]], bool]:
    """The saved pictures that name could mean, each with its page, and whether it is certain."""
    async with get_pool().connection() as conn:
        pages = await picture_pages(conn, doc_id)
    named = await asyncio.to_thread(lambda: [(page, n) for page, markdown in pages for n in named_figures(markdown, figure)])
    if any(n.titled for _, n in named):   # "Figure 3: Costs", where a page also says "Figure 3 shows the costs"
        named = [(page, n) for page, n in named if n.titled]
    wanted = {page for page, _ in named}
    saved = await saved_pictures(doc_id, [(page, markdown) for page, markdown in pages if page in wanted])
    entries = {(page, e["number"]): e for page, listed in saved.items() for e in listed}
    found: dict[int, tuple[int, dict]] = {}
    for page, n in named:
        if (page, n.number) in entries:
            found.setdefault(n.number, (page, entries[page, n.number]))
    return list(found.values()), len(found) == 1 and all(n.certain for _, n in named if n.number in found)


class DocumentFigure:
    name = "show_figure"
    source = "document"
    reads_documents = True
    spec = ToolSpec(name=name, description=(
        "Display a saved picture from a converted document in this chat. Give \"figure\" when it has a name, such as "
        "\"Figure 3\". For a picture without one, give \"number\" from the \"pictures\" list that reading its page "
        "returns. This does not inspect the image."),
        parameters={"type": "object", "properties": {
            "document": {"type": "integer", "minimum": 1, "description": (
                "The document's number in the project map. Leave it out when the chat has only one document.")},
            "figure": {"type": "string", "description": (
                "The start of its caption, in the document's own words: \"Figure 3\".")},
            "number": {"type": "integer", "minimum": 1, "description": (
                "Its number in the page's \"pictures\" list. The 3 in \"Figure 3\" is not this number.")}}})

    def available(self, ctx):
        return getattr(ctx, "show_figures", False) and bool(scope_docs(ctx))

    async def execute(self, args, ctx):
        scope = scope_docs(ctx)
        doc = resolve_document(scope, args.get("document")) if "document" in args else (
            scope[0] if len(scope) == 1 else None)
        number, figure = args.get("number"), str(args.get("figure") or "").strip()
        if not doc or not (figure or (type(number) is int and 1 <= number <= 100000)):
            return {"error": "Specify a document, and a figure's name or a positive picture number."}
        if figure:   # a number beside a name is a guess from the name: the caption decides
            found, certain = await _named(doc.doc.doc_id, figure)
            if not found:
                return {"error": "No saved picture has that caption.", "message": (
                    "Nothing was displayed. Read the page the figure is on: if its \"pictures\" list has the figure, call "
                    "this again with only the number. If not, say the document's conversion didn't keep that picture.")}
            if not certain:
                listed = [{"page": page, **picture} for page, picture in found[:LISTED_MAX]]
                ctx.seen_text.extend(p[k] for p in listed for k in ("text_before", "text_after") if k in p)
                return {"error": "It isn't certain which picture has that name.", "pictures": listed, "message": (
                    "Nothing was displayed. Call this again with the number of the picture whose text fits. If you "
                    "can't tell, ask the person which page it is on.")}
            number = found[0][1]["number"]
        if not await asyncio.to_thread(doc_storage.figure_path(doc.doc.doc_id, number).is_file):
            return {"error": "This picture was not retained by document conversion."}
        # The name and the text beside it are the document's words, so they aren't in the app's message.
        beside = await _where(doc.doc.doc_id, number)
        ctx.seen_text.extend(v for k, v in beside.items() if k != "page")
        return {"message": f"Displayed picture {number}.", "document": doc.name, **beside,
                "_doc": doc.doc.doc_id, "_number": number, "_name": display_name(figure) or f"picture {number}"}

    def summarize(self, args, result, ctx):
        return {"ok": True, "summary_text": f"Displayed {result['_name']} from {result['document']}.",
                "media": {"doc": result["_doc"], "number": result["_number"]}}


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
            return COPIED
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
