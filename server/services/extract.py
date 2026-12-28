"""Server-side text extraction (A1 spec §4).

The chunk layout must equal the reader's (src/utils/segmentation.js,
`chunkLayout`): a citation carries a chunk's `page`, and the reader jumps to
ITS page with that number. So this module replicates the reader's rules
exactly — JavaScript's whitespace class, UTF-16 string lengths, mdast block
boundaries and mdast-util-to-string's text — and the committed fixtures in
server/tests/fixtures/segmentation pin it.

One addition that is not the reader's: a Markdown code block becomes a `code`
chunk on the page it already occupies (C2.1). Leave those out and what remains
is the reader's layout exactly. Extraction also reports an outline (headings or
PDF bookmarks, with pages) and the document's opening line.
"""
from __future__ import annotations

import threading
import logging
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple

from markdown_it import MarkdownIt
from mdit_py_plugins.footnote import footnote_plugin

logger = logging.getLogger(__name__)

SENTENCES_PER_PAGE = 40  # src/constants.js SENTENCES_PER_TEXT_PAGE
# chunk_type suffix of a split part after a page's first (v2.3 Task E): it
# starts with the end of the part before it, and a reader drops that repeat.
CONTINUATION_SUFFIX = "+cont"
# chunk_type of a fenced or indented code block (C2.1 Task 5). Not part of the
# reader's layout: the reader packs code blocks onto their page but has no
# chunk for them, so a code chunk only adds a row on the page it already sits on.
CODE = "code"
OUTLINE_MAX_LEVEL = 3
OUTLINE_TEXT_CHARS = 120   # characters (code points), not UTF-16 units
OPENING_CHARS = 120

# JavaScript's \s and String.prototype.trim set. Python's \s differs both ways:
# it lacks U+FEFF and adds \x1c-\x1f.
_JS_WS_CHARS = (
    "\t\n\v\f\r \xa0\u1680"
    + "".join(chr(c) for c in range(0x2000, 0x200B))
    + "\u2028\u2029\u202f\u205f\u3000\ufeff"
)
_WS_CLASS = "[" + re.escape(_JS_WS_CHARS) + "]"
_WS_RUN = re.compile(_WS_CLASS + "+")
_SENT_SPLIT = re.compile(r"(?<=[.!?])" + _WS_CLASS + "+")
_TASK_MARKER = re.compile(r"^\[[ xX]\][ \t]+")  # GFM task item; mdast drops it and the space


@dataclass(frozen=True)
class Chunk:
    ord: int
    page: int
    chunk_type: str
    text: str


@dataclass(frozen=True)
class OutlineEntry:
    level: int   # 1-3: heading depth (a PDF bookmark's nesting, from 1)
    text: str    # collapsed, at most OUTLINE_TEXT_CHARS characters
    page: int    # reader page, 1-based


@dataclass(frozen=True)
class Extraction:
    chunks: list[Chunk]
    page_count: int
    outline: tuple[OutlineEntry, ...] = ()
    opening: str = ""   # first OPENING_CHARS characters of the first prose chunk


class TooMuch(ValueError):
    """The document is past what this server reads from one. The message is for people; it follows a colon."""


def check_length(chars: int, most: int | None) -> None:
    if most is not None and chars > most:
        raise TooMuch(f"the document has more than {most:,} characters, the most this server reads from one")


def _js_trim(s: str) -> str:
    return s.strip(_JS_WS_CHARS)


def _js_len(s: str) -> int:
    """String.length: UTF-16 code units, so an emoji counts 2."""
    return len(s.encode("utf-16-le")) // 2


def _collapse(s: str) -> str:
    return _js_trim(_WS_RUN.sub(" ", s))


def _is_code(chunk_type: str) -> bool:
    return chunk_type in (CODE, CODE + CONTINUATION_SUFFIX)


def opening_line(chunks: list[Chunk]) -> str:
    """The first non-code chunk's text, cut at OPENING_CHARS code points. Python
    slices code points, so an astral character (an emoji) is never split."""
    for c in chunks:
        if not _is_code(c.chunk_type):
            return c.text[:OPENING_CHARS]
    return ""


def _outline_text(raw: str) -> str:
    return _collapse(raw.replace("\x00", ""))[:OUTLINE_TEXT_CHARS]   # Postgres TEXT cannot hold NUL


# ---------- plain text (usePdfEngine segmentSentences + paginateSentences) ----------

def _segment_sentences(raw: str) -> list[str]:
    return [s for s in _SENT_SPLIT.split(_WS_RUN.sub(" ", raw)) if _js_len(_js_trim(s)) > 5]


def extract_text(raw: str) -> Extraction:
    sentences = _segment_sentences(raw)
    pages = [sentences[i:i + SENTENCES_PER_PAGE]
             for i in range(0, len(sentences), SENTENCES_PER_PAGE)] or [[]]
    chunks: list[Chunk] = []
    for pi, page in enumerate(pages):
        text = _collapse(" ".join(page))
        if text:
            chunks.append(Chunk(len(chunks), pi + 1, "page", text))
    return Extraction(chunks, len(pages), opening=opening_line(chunks))


# ---------- markdown (segmentMarkdown + paginateMarkdownBlocks + splitSentences) ----------

def _split_sentences(text: str) -> list[str]:
    return [t for t in (_js_trim(s) for s in _SENT_SPLIT.split(_collapse(text))) if t]


def _parser() -> MarkdownIt:
    # CommonMark + the GFM parts that change block structure or text:
    # tables, strikethrough, footnotes. Task items are handled in _inline_text.
    return MarkdownIt("commonmark").enable("table").enable("strikethrough").use(footnote_plugin)


def _strip_one_newline(s: str) -> str:
    return s[:-1] if s.endswith("\n") else s


def _inline_text(inline, strip_task: bool) -> str:
    """mdast-util-to-string over one inline run: text values concatenated with
    no separators; soft breaks stay "\n"; hard breaks and footnote refs add
    nothing; images contribute their alt text; inline html its raw source."""
    parts: list[str] = []
    for i, c in enumerate(inline.children or []):
        if c.type in ("text", "text_special", "code_inline", "html_inline"):
            s = c.content
            if strip_task and i == 0 and c.type == "text":
                s = _TASK_MARKER.sub("", s, count=1)
            parts.append(s)
        elif c.type == "softbreak":
            parts.append("\n")
        elif c.type == "image":
            parts.append(c.content)
    return "".join(parts)


def _block_text(tokens, separate_cells: bool = False) -> str:
    """The block's text by mdast-util-to-string's rules: runs concatenated with
    nothing between them, so a table's cells come out glued ("OIDC_ISSUERhttp://x").
    With `separate_cells`, a table cell ends in a space and a table row in a
    newline: the reader's text plus whitespace, never different words. That is
    the text to search and show; the reader's own text still decides the pages."""
    parts: list[str] = []
    for i, t in enumerate(tokens):
        if separate_cells and t.type in ("th_close", "td_close"):
            parts.append(" ")
        elif separate_cells and t.type == "tr_close":
            parts.append("\n")
        elif t.type == "inline":
            strip_task = (i >= 2 and tokens[i - 1].type == "paragraph_open"
                          and tokens[i - 2].type == "list_item_open")
            parts.append(_inline_text(t, strip_task))
        elif t.type in ("fence", "code_block", "html_block"):
            parts.append(_strip_one_newline(t.content))
    return "".join(parts)


def _top_level_blocks(tokens):
    """Yield (first_token, tokens_of_block) per top-level block, skipping the
    footnote block (mdast skips footnoteDefinition; markdown-it collects
    footnotes at the end). Link reference definitions emit no tokens, just as
    mdast's `definition` nodes are skipped by the reader."""
    i = 0
    while i < len(tokens):
        t = tokens[i]
        if t.nesting == 1:
            j = i + 1
            while not (tokens[j].nesting == -1 and tokens[j].level == t.level):
                j += 1
            if t.type != "footnote_block_open":
                yield t, tokens[i:j + 1]
            i = j + 1
        else:
            yield t, [t]
            i += 1


def _headings(tokens, atx_only: bool = False):
    """(level, text) of each h1-h3 in a token run, in order. A heading's text is
    the inline run that follows its heading_open; `atx_only` drops setext
    headings (text over === or ---)."""
    for i, t in enumerate(tokens):
        if t.type != "heading_open" or t.tag not in ("h1", "h2", "h3"):
            continue
        if atx_only and not t.markup.startswith("#"):
            continue
        if i + 1 < len(tokens) and tokens[i + 1].type == "inline":
            text = _outline_text(_inline_text(tokens[i + 1], False))
            if text:
                yield int(t.tag[1]), text


class _Block(NamedTuple):
    plain: str                              # the block's text, cells of a table apart ("" for code)
    sentences: int                          # what the page packing counts, from the reader's own text
    code: str | None                        # the code, verbatim, when the block is a code block
    headings: tuple[tuple[int, str], ...]   # (level, text) of its h1-h3, for the outline


def extract_markdown(raw: str) -> Extraction:
    blocks: list[_Block] = []
    for first, toks in _top_level_blocks(_parser().parse(raw)):
        if first.type in ("fence", "code_block"):
            # content ends with the newline before the closing fence (and any blank
            # lines before it): not part of the code. Nothing else is touched.
            blocks.append(_Block("", 0, first.content.rstrip("\n"), ()))
        else:
            # The reader's text (table cells glued) is what the pages are counted on, so a
            # page never moves; the chunk gets the same text with the cells kept apart.
            glued = _block_text(toks)
            has_table = any(t.type == "table_open" for t in toks)
            plain = _block_text(toks, separate_cells=True) if has_table else glued
            blocks.append(_Block(plain, len(_split_sentences(glued)), None, tuple(_headings(toks))))
    # Greedy packing: close a page when the next block would push it past the
    # cap. Zero-sentence blocks (code, hr) still occupy the page they land on.
    pages: list[list[_Block]] = []
    current: list[_Block] = []
    count = 0
    for block in blocks:
        if current and count + block.sentences > SENTENCES_PER_PAGE:
            pages.append(current)
            current, count = [], 0
        current.append(block)
        count += block.sentences
    if current:
        pages.append(current)
    pages = pages or [[]]
    chunks: list[Chunk] = []
    outline: list[OutlineEntry] = []
    for pi, page in enumerate(pages):
        for block in page:
            outline.extend(OutlineEntry(level, text, pi + 1) for level, text in block.headings)
            if block.code is not None:
                # Interleaved with the prose in document order (R2): a procedure
                # reads as written. The reader has no chunk for code, so this is
                # the only place the page's code is searchable or readable.
                if _js_trim(block.code):
                    chunks.append(Chunk(len(chunks), pi + 1, CODE, block.code))
                continue
            text = _collapse(block.plain)
            if text:
                chunks.append(Chunk(len(chunks), pi + 1, "block", text))
    return Extraction(chunks, len(pages), tuple(outline), opening_line(chunks))


def outline_from_markdown_pages(pages: list[tuple[int, str]]) -> tuple[OutlineEntry, ...]:
    """Outline of a converted document (Docling stores one Markdown string per
    page): the ATX headings `#` to `###` of each (page number, markdown). The
    Markdown is parsed, not scanned by line, so a `# comment` inside a code
    fence is not a heading."""
    parser = _parser()
    return tuple(OutlineEntry(level, text, page)
                 for page, md in pages
                 for level, text in _headings(parser.parse(md), atx_only=True))


# ---------- PDF (one chunk per non-empty page, like pdf.js in the reader) ----------

_PDFIUM_LOCK = threading.Lock()


def pdfium_lock() -> threading.Lock:
    """The one lock every PDFium call is made under. PDFium isn't thread-safe, and these run on worker threads:
    two uploads at once, or an upload during a conversion, could crash the process. Docling calls PDFium too,
    under its own lock, so when Docling is installed that lock is the one to share."""
    try:
        from docling.utils.locks import pypdfium2_lock
        return pypdfium2_lock
    except Exception:
        return _PDFIUM_LOCK


def _pdf_page_texts(path: Path, max_pages: int | None = None, max_chars: int | None = None) -> tuple[list[str], int]:
    import pypdfium2 as pdfium  # imported lazily: only PDF jobs pay for it

    with pdfium_lock():
        pdf = pdfium.PdfDocument(str(path))
        try:
            count = len(pdf)
            if max_pages is not None and count > max_pages:   # a page may be listed any number of times
                raise TooMuch(f"the document has {count:,} pages, and this server reads at most {max_pages:,}")
            texts = []
            chars = 0
            for i in range(count):
                page = pdf[i]
                textpage = page.get_textpage()
                try:
                    chars += textpage.count_chars()
                    check_length(chars, max_chars)
                    texts.append(textpage.get_text_range())
                finally:
                    textpage.close()
                    page.close()
            return texts, count
        finally:
            pdf.close()


def pdf_page_count(path: Path) -> int:
    """A PDF's page count, read from the file (the page limit on conversions needs it before indexing has
    recorded one). Raises if the file isn't a readable PDF."""
    import pypdfium2 as pdfium

    with pdfium_lock():
        pdf = pdfium.PdfDocument(str(path))
        try:
            return len(pdf)
        finally:
            pdf.close()


class _TocItem(NamedTuple):
    level: int               # 0 = top level
    title: str
    page_index: int | None   # 0-based; None when the bookmark points at no page


def _pdf_toc_items(path: Path) -> list[_TocItem]:
    """The document's bookmarks as (level, title, page_index). pypdfium2 5.x
    yields PdfBookmark handles (level, get_title(), get_dest().get_index());
    4.x yielded ready tuples with .level/.title/.page_index. Both are read."""
    import pypdfium2 as pdfium

    with pdfium_lock():
        pdf = pdfium.PdfDocument(str(path))
        try:
            items: list[_TocItem] = []
            for item in pdf.get_toc():
                if hasattr(item, "get_title"):
                    dest = item.get_dest()
                    items.append(_TocItem(item.level, item.get_title(), dest.get_index() if dest else None))
                else:
                    items.append(_TocItem(item.level, item.title, item.page_index))
            return items
        finally:
            pdf.close()


def toc_entries(items) -> tuple[OutlineEntry, ...]:
    """Outline entries from bookmark items (attributes level, title, page_index):
    level 0 becomes 1, anything deeper than OUTLINE_MAX_LEVEL is left out, the
    page is page_index + 1, and a bookmark with no page or no title is skipped."""
    out: list[OutlineEntry] = []
    for item in items:
        level = item.level + 1
        if level > OUTLINE_MAX_LEVEL or item.page_index is None or item.page_index < 0:
            continue
        text = _outline_text(item.title)
        if text:
            out.append(OutlineEntry(level, text, item.page_index + 1))
    return tuple(out)


def _pdf_outline(path: Path) -> tuple[OutlineEntry, ...]:
    # The outline is a bonus: a malformed bookmark tree must not fail the text.
    try:
        return toc_entries(_pdf_toc_items(path))
    except Exception:
        logger.warning("PDF outline unreadable; indexing without it", exc_info=True)
        return ()


def extract_pdf(path: Path, max_pages: int | None = None, max_chars: int | None = None) -> Extraction:
    texts, page_count = _pdf_page_texts(path, max_pages, max_chars)
    chunks: list[Chunk] = []
    for pi, raw in enumerate(texts):
        text = _collapse(raw.replace("\x00", ""))  # Postgres TEXT cannot hold NUL
        if text:
            chunks.append(Chunk(len(chunks), pi + 1, "page", text))
    return Extraction(chunks, page_count, _pdf_outline(path), opening_line(chunks))


def extract_file(path: Path, file_type: str, *, max_pages: int | None = None,
                 max_chars: int | None = None) -> Extraction:
    """The file's text. The server never calls this on an uploaded file itself: extract_worker does, in a process
    with limits."""
    if file_type == "pdf":
        return extract_pdf(path, max_pages, max_chars)
    if file_type not in ("text", "markdown"):
        raise ValueError(f"unsupported file_type {file_type!r}")
    raw = Path(path).read_bytes().decode("utf-8-sig")  # BOM stripped, like FileReader
    check_length(len(raw), max_chars)
    return extract_markdown(raw) if file_type == "markdown" else extract_text(raw)


# ---------- sub-page chunks (v2.3 Task E) ----------
#
# A PDF page runs 3,000-4,000 characters, but the embedding input is capped
# (EMBEDDING_MAX_CHARS) and a passage shown to the model at 1,500: most of
# every page used to be invisible. After extraction (which must match the
# reader, above), a chunk longer than CHUNK_MAX_CHARS is split into parts.
# Each part keeps the chunk's page; every part after the first starts with
# the end of the one before (at least _MIN_OVERLAP, at most the overlap
# setting) and is typed chunk_type + CONTINUATION_SUFFIX, so
# read_document_pages.join_chunks puts the page back together exactly.

_MIN_OVERLAP = 16
_SENTENCE_END = re.compile(r"[.!?][\"')\]]*(?=" + _WS_CLASS + ")")
_WS_ONE = re.compile(_WS_CLASS)


def _read_int(env, key: str, default: int, lo: int, hi: int) -> int:
    raw = (env.get(key) or "").strip()
    try:
        value = int(raw or default)
    except ValueError:
        value = None
    if value is None or not lo <= value <= hi:
        logger.warning("%s=%r is not a whole number from %d to %d; using %d", key, raw, lo, hi, default)
        return default
    return value


_PREFIX_ROOM = 64   # room left in the embedding input for the model's prefix


def embedding_max_chars(env) -> int:
    """EMBEDDING_MAX_CHARS: characters sent to the embedding model per text
    (longer is truncated). The one parse, shared with services.embeddings."""
    return _read_int(env, "EMBEDDING_MAX_CHARS", 2000, 100 + _PREFIX_ROOM, 1_000_000)


def chunk_settings(env) -> tuple[int, int]:
    """(CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS). A part plus the embedding
    prefix always fits the embedding input, or its tail would be cut off
    before it is embedded: the size is clamped to that, the default included.
    The overlap is at most a quarter of a part, so every part moves the text
    forward; unreadable or out-of-range values fall back to defaults."""
    fit = max(100, embedding_max_chars(env) - _PREFIX_ROOM)
    max_chars = min(_read_int(env, "CHUNK_MAX_CHARS", 1200, 100, 8000), fit)
    overlap = _read_int(env, "CHUNK_OVERLAP_CHARS", 200, _MIN_OVERLAP, max_chars // 4)
    return max_chars, min(overlap, max_chars // 4)


# Changing either value changes the embedding profile (doc_pipeline), so every
# indexed document rebuilds on its next use; until its swap, the old chunks
# answer. Lowering CHUNK_OVERLAP_CHARS has a visible cost in that window:
# read_document_pages joins a page's parts dropping at most the CURRENT
# overlap, so old parts made with a longer one show their extra overlap twice.
# Harmless (the text is right, only repeated) and gone after the swap.
#
# The trailing "code1" marks the extraction that indexes code blocks and saves
# outlines (C2.1): bump it when what extraction produces changes, so existing
# documents are re-chunked on their next use. The rebuild embeds only text that
# has no vector yet (doc_pipeline._reusable_vectors), so such a bump costs the
# new chunks, not the whole library. "cells1" marks the extraction that keeps a
# Markdown table's cells apart in the chunk text (before it, "OIDC_ISSUER|http://x"
# became one unsearchable word); only the table chunks get new text.
CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS = chunk_settings(os.environ)
CHUNKER_VERSION = f"split1:{CHUNK_MAX_CHARS}:{CHUNK_OVERLAP_CHARS}:code1:cells1"


def _cut(text: str, start: int, limit: int) -> int:
    """Where a part starting at `start` ends: after the last sentence end, else
    before the last whitespace, in the second half of the window; else at the
    window's end (text with no spaces, e.g. Chinese or Japanese)."""
    lo = start + (limit - start) // 2
    ends = [m.end() for m in _SENTENCE_END.finditer(text, lo, limit + 1) if m.end() <= limit]
    if ends:
        return ends[-1]
    spaces = [m.start() for m in _WS_ONE.finditer(text, lo, limit)]
    spaces = [p for p in spaces if not _WS_ONE.match(text, p - 1)]   # the first of a run
    return spaces[-1] if spaces else limit


def _resume(text: str, end: int, overlap: int) -> int:
    """Where the next part starts: the earliest word start in the overlap
    window, else exactly `overlap` characters back."""
    for p in range(end - overlap, end - _MIN_OVERLAP + 1):
        if not _WS_ONE.match(text, p) and _WS_ONE.match(text, p - 1):
            return p
    return end - overlap


def _split_text(text: str, max_chars: int, overlap: int) -> list[str]:
    parts: list[str] = []
    start = 0
    while len(text) - start > max_chars:
        end = _cut(text, start, start + max_chars)
        parts.append(text[start:end])
        start = _resume(text, end, overlap)
    parts.append(text[start:])
    return parts


def split_chunks(chunks: list[Chunk], max_chars: int = CHUNK_MAX_CHARS,
                 overlap: int = CHUNK_OVERLAP_CHARS) -> list[Chunk]:
    out: list[Chunk] = []
    for c in chunks:
        for i, part in enumerate(_split_text(c.text, max_chars, overlap)):
            kind = c.chunk_type if i == 0 or c.chunk_type.endswith(CONTINUATION_SUFFIX) \
                else c.chunk_type + CONTINUATION_SUFFIX
            out.append(Chunk(len(out), c.page, kind, part))
    return out
