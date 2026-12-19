"""Profile task modes (`librarian`, `guide`, `analyst`, `open`): both their
interactive chat procedures (swapped cleanly in `prompt.py` without stacking
contradictory rules) and their compact specialist worker contracts for running
the four modes in parallel over a shared `EvidencePool`.

Token-efficiency and accuracy rules enforced across all modes:
1. Only offered tools are ever named (`_named(text) <= offered`).
2. `librarian` is delegated to `prompt._procedure` unchanged (0-byte drift on
   existing golden prompts and `CHAT_RULES_DIGEST`).
3. `guide` and `analyst` explicitly mark outlines and descriptions as routing
   indexes — never content — so the model reads actual pages before teaching
   or reviewing, and enforce 3-way attribution: `(page 7)` / `(Doc, page 7)`
   for document facts, `(example.com)` for web facts, and no page number on
   analogies, examples, critiques, or outside knowledge.
4. `open` lets the profile's own Rules lead the workflow while keeping accurate
   tool instructions and source attribution.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ..services.doc_search import ReadableDoc
    from .project_scope import ProjectScope

PROFILE_MODES = ("librarian", "guide", "analyst", "open")

DOC_SEARCH, DOC_READ, WEB = "search_documents", "read_document_pages", "web_search"
EXTRACT, OUTLINE = "extract_from_documents", "document_outline"
WEB_READ, WEB_OFFER = "read_web_pages", "offer_web_search"
CLOCK = "current_time"
REMEMBER = "remember_about_user"

NO_OFFER_IN_WORDS = " Don't ask in words whether to search: offer_web_search asks the user."
SITE_SENTENCE = " After each fact from the web, name its site like this: (example.com)."
CLOCK_LINE = "   - The time now, or how long until or since a time: call current_time."

# Mode-specific bridge replacing STEPS_WIN so custom profiles aren't forced into literal-fact-only reporting.
MODE_BRIDGE = {
    "guide": (
        "Teach in your voice from what you read: inspect pages first, and keep cited document facts distinct "
        "from examples."
    ),
    "analyst": (
        "Analyze and synthesize from what you read: inspect sections first, and cite pages for every document claim."
    ),
    "open": "",  # `open` lets the profile's own Rules set the workflow; grounding & tool facts follow below.
}

MODE_BRIDGE_PHONE = {
    "guide": "Teach and guide in your voice, grounded in what you read from the documents.",
    "analyst": "Analyze and synthesize in your voice, grounded in what you read from the documents.",
    "open": "",
}


@dataclass(frozen=True)
class ModeSpec:
    """Metadata and parallel multi-agent contract for one of the four modes."""
    mode: str
    label: str
    default_sources: frozenset[str]
    pages_per_call: int
    worker_goal: str

    def worker_brief(self, goal: str) -> str:
        """Compact JSON-only brief (~110 tokens) for running this mode as one
        parallel specialist worker over a shared `EvidencePool`."""
        return (
            f"Role: {self.label} ({self.mode}). {self.worker_goal}\n"
            f"Task goal: {goal}\n"
            "Rules:\n"
            "- Never treat titles, descriptions or outlines as document content; inspect passages or pages.\n"
            "- Every document claim must include a verbatim quote and its (ref, page) so it can be verified.\n"
            "- Reply with JSON only: "
            '{"role":"' + self.mode + '","claims":[{"claim":"...","quote":"...","ref":1,"page":1}],'
            '"gaps":["..."],"synthesis":"..."}'
        )


SPECS: dict[str, ModeSpec] = {
    "librarian": ModeSpec(
        mode="librarian",
        label="Evidence & Reference Librarian",
        default_sources=frozenset({"document", "app"}),
        pages_per_call=3,
        worker_goal="Locate exact facts, definitions and verbatim quotes in the documents with page numbers.",
    ),
    "guide": ModeSpec(
        mode="guide",
        label="Tutor & Pedagogical Guide",
        default_sources=frozenset({"document", "web", "app", "memory"}),
        pages_per_call=6,
        worker_goal="Explain concepts step by step, build intuition and examples, and adapt to the learner.",
    ),
    "analyst": ModeSpec(
        mode="analyst",
        label="Analyst & Critical Reviewer",
        default_sources=frozenset({"document", "web", "app"}),
        pages_per_call=6,
        worker_goal="Compare across sections, test assumptions, surface gaps or contradictions, and synthesize.",
    ),
    "open": ModeSpec(
        mode="open",
        label="Open Task & Web Specialist",
        default_sources=frozenset({"document", "web", "app", "memory"}),
        pages_per_call=6,
        worker_goal="Carry out open-ended goals, gather external context, and structure actionable outputs.",
    ),
}


def pages_per_call_for(mode: str, default: int = 3) -> int:
    spec = SPECS.get(mode)
    return max(default, spec.pages_per_call) if spec else default


def _enrichment_web_line(offered: set[str], noun: str | None, names_sites: bool) -> str:
    """Step 1 web line for `guide`, `analyst`, and `open`: permits related
    examples, current documentation, and outside context as well as live info."""
    head = "   - Live information, current documentation, or related examples and outside context"
    colon = ": "
    read = "read_web_pages on the one to three best results, saying in need exactly what to bring back"
    if WEB in offered:
        line = "use web_search with the topic in a few words" + (f", then {read}." if WEB_READ in offered else ".")
    elif WEB_READ in offered:
        line = f"the results of the web search the user approved are above; call {read}."
        if WEB_OFFER in offered:
            line += " For a different search, call offer_web_search." + NO_OFFER_IN_WORDS
    elif WEB_OFFER in offered:
        line = (f"{head}{colon}call offer_web_search with the topic in a few words and why it helps. "
                "The user decides whether to search; don't answer as if you had searched.")
        if noun:
            line += f" Check the {noun} first when {'it' if noun == 'document' else 'they'} may cover it."
        return line + NO_OFFER_IN_WORDS
    else:
        return "   - Live information (news, prices, weather, anything about today): say you can't look it up here."
    if noun:
        line += f" If it concerns something in the {noun}, check the {noun} first."
    if names_sites and WEB_READ in offered:
        line += SITE_SENTENCE
    return head + colon + line


def _read_step(
    offered: set[str],
    *,
    project: bool,
    prefetch: bool,
    has_doc_outline: bool,
    project_tag: str,
    outline_tag: str,
) -> str:
    """Step 2 for `guide` and `analyst`: explicitly forbids answering from
    metadata (`About` / `Outline`) and uses outlines to target `read_document_pages`."""
    if project:
        step = (
            f"2. Read the actual content in the project's documents. <{project_tag}> lists each document's number, "
            "name, pages, description and outline as an index to pick where to look — never teach, review or "
            "summarize content from titles, descriptions or outlines alone."
        )
        if DOC_READ in offered:
            step += " Use the outline to call read_document_pages on the relevant section's pages."
        if EXTRACT in offered:
            step += (" Call extract_from_documents with documents and a need to gather verified facts across many "
                     "pages.")
        step += (" Call search_documents with a short phrase or distinctive term in the documents' language to "
                 "locate topics; add documents to narrow it, and retry with other words if needed.")
        if OUTLINE in offered:
            step += " When outlines are shortened, call document_outline for a document's full outline."
    else:
        step = "2. Read the actual content in the document: never rely on its title or outline alone."
        if has_doc_outline:
            step += f" Use <{outline_tag}> as an index to locate the right section."
        if DOC_READ in offered:
            step += (" Call read_document_pages to read whole pages or sections in full (first choice when a "
                     "section or page range is known, or when a passage is cut short or references a table or figure).")
        step += (" Call search_documents with a short phrase, or distinctive names, labels or numbers, in the "
                 "document's language; retry with other words if the first results don't cover it.")
        if EXTRACT in offered:
            step += " Call extract_from_documents with a need to scan many pages for one goal."
        if OUTLINE in offered:
            step += " When the outline is shortened, call document_outline for the full outline."
    if prefetch:
        step += (" When the app already ran a first search_documents call just before your turn, inspect it and "
                 "read full pages or search again if needed.")
    return step


def _web_tail(offered: set[str]) -> str:
    out = ""
    if WEB_OFFER in offered:
        out += " If current or outside sources would help, call offer_web_search."
    if WEB_READ in offered:
        out += SITE_SENTENCE
    return out


def _mode_answer_step(mode: str, offered: set[str], *, project: bool, phone: bool) -> str:
    cite = "(Guide.md, page 7), with the name exactly as listed" if project else "(page 7)"
    noun = "documents" if project else "document"
    if phone:
        if mode == "guide":
            base = (f"4. Teach and guide in plain spoken sentences, without page numbers or file names in brackets. "
                    f"Say plainly when something comes from general knowledge rather than the {noun}.")
        else:
            base = (f"4. Present your analysis in plain spoken sentences, without page numbers or file names in "
                    f"brackets. Say plainly what the {noun} cover and what comes from general knowledge.")
        return base + _web_tail(offered)
    if mode == "guide":
        base = (
            f"4. Teach and guide: explain clearly step by step, using analogies, worked examples or a brief "
            f"check-in question when helpful. Keep sources distinct: cite each fact from the {noun} like {cite}; "
            f"when adding your own examples, analogies or general knowledge not in the {noun}, frame them as such "
            "and never give them a page."
        )
    else:  # analyst
        base = (
            f"4. Synthesize and review: connect findings across sections, surface assumptions, gaps or trade-offs, "
            f"or draft what was asked. Cite every fact taken from the {noun} like {cite}; keep your own critique, "
            f"synthesis or outside knowledge clearly distinct and never give it a page."
        )
    return base + _web_tail(offered)


def _memory_line(offered: set[str]) -> str | None:
    if REMEMBER not in offered:
        return None
    return ("   - Durable facts or preferences the person shares about themselves (level, goals, how they like "
            "things explained): call remember_about_user if not already in <user_context> (pass replaces to "
            "update an existing note in place).")


def build_mode_procedure(
    mode: str,
    doc: ReadableDoc | None,
    offered: set[str],
    *,
    prefetch: bool = False,
    project: ProjectScope | None = None,
    phone: bool = False,
    has_doc_outline: bool = False,
    project_tag: str = "project_documents",
    outline_tag: str = "doc_outline",
    passages_tag: str = "document_passages",
) -> str:
    """The procedure for `guide`, `analyst`, or `open` (`librarian` uses
    `prompt._procedure` directly so existing golden hashes never drift)."""
    doc_tools = DOC_SEARCH in offered
    prefetched_only = not doc_tools and doc is not None and doc.state == "indexed"
    noun = ("documents" if project is not None else "document") if doc_tools else None

    if mode == "open":
        return _open_procedure(
            doc, offered, doc_tools=doc_tools, prefetched_only=prefetched_only,
            prefetch=prefetch, project=project, phone=phone, has_doc_outline=has_doc_outline,
            project_tag=project_tag, outline_tag=outline_tag, passages_tag=passages_tag,
        )

    lines = [
        "How to handle each message:",
        "1. Decide what it needs:",
        "   - Greetings, thanks, or a quick rewording of your last reply: reply directly, without tools.",
    ]
    if doc_tools and project is not None:
        lines.append("   - Teaching, explaining, reviewing, or any question that may connect to the project's "
                     "documents: go to step 2 first.")
    elif doc_tools:
        lines.append("   - Teaching, explaining, reviewing, or any question that may connect to the open "
                     "document: go to step 2 first.")
    elif prefetched_only:
        lines.append("   - Anything about the open document: go to step 2.")
    elif doc is not None:
        lines.append("   - Questions about the open document: say it can't be searched yet, as explained above.")
    if mem := _memory_line(offered):
        lines.append(mem)
    if CLOCK in offered:
        lines.append(CLOCK_LINE)
    lines.append(_enrichment_web_line(offered, noun, names_sites=not (doc_tools or prefetched_only)))
    lines.append("   - Purely general topics unrelated to open sources: answer from your own knowledge.")

    if doc_tools:
        lines += [
            _read_step(
                offered, project=project is not None, prefetch=prefetch,
                has_doc_outline=has_doc_outline, project_tag=project_tag, outline_tag=outline_tag,
            ),
            "3. Check before you explain: search returns closest matches even when none answers. Attribute to a "
            "document only what its text actually supports.",
            _mode_answer_step(mode, offered, project=project is not None, phone=phone),
        ]
    elif prefetched_only:
        lines += [
            f"2. Passages from the document, if any matched, are in <{passages_tag}> in the user's message.",
            "3. Check before you explain: attribute to the document only what those passages actually say.",
            _mode_answer_step(mode, offered, project=False, phone=phone),
        ]
    return "\n".join(lines)


def _open_procedure(
    doc: ReadableDoc | None,
    offered: set[str],
    *,
    doc_tools: bool,
    prefetched_only: bool,
    prefetch: bool,
    project: ProjectScope | None,
    phone: bool,
    has_doc_outline: bool,
    project_tag: str,
    outline_tag: str,
    passages_tag: str,
) -> str:
    """`open` mode: concise capability & attribution rules without forcing a
    fixed 4-step QA script over the profile's own Rules."""
    lines = ["Tools and grounding for this turn:"]
    lines.append("- Follow your profile rules above; reply directly without tools for greetings or simple rewrites.")
    if doc_tools:
        where = f"the project's documents (listed as an index in <{project_tag}>)" if project else "the open document"
        tools_line = f"- To work with {where}, read actual text rather than titles or outlines alone:"
        if has_doc_outline and not project:
            tools_line += f" use <{outline_tag}> to spot sections;"
        tools_line += " call search_documents with short phrases or distinctive terms;"
        if DOC_READ in offered:
            tools_line += " call read_document_pages to read full pages or sections;"
        if EXTRACT in offered:
            tools_line += " call extract_from_documents with a need to scan many pages;"
        if OUTLINE in offered:
            tools_line += " call document_outline when an outline is shortened;"
        tools_line = tools_line.rstrip(";") + "."
        if prefetch:
            tools_line += " Check any search_documents call already run before your turn."
        lines.append(tools_line)
    elif prefetched_only:
        lines.append(f"- Matching passages from the open document, if any, appear in <{passages_tag}>.")
    elif doc is not None:
        lines.append("- The open document can't be searched yet, as explained above.")

    if mem := _memory_line(offered):
        lines.append("-" + mem[4:])
    if CLOCK in offered:
        lines.append("- For the current time or time intervals: call current_time.")

    noun = ("documents" if project is not None else "document") if doc_tools else None
    web_line = _enrichment_web_line(offered, noun, names_sites=not (doc_tools or prefetched_only))
    lines.append("-" + web_line[4:])

    if doc_tools or prefetched_only:
        if phone:
            lines.append("- Answer in plain spoken sentences without bracketed page numbers or file names; keep "
                         "document facts distinct from outside knowledge.")
        else:
            cite = "(Guide.md, page 7)" if project else "(page 7)"
            lines.append(f"- Keep sources honest: cite document facts like {cite}, never give a page to outside "
                         "knowledge or your own synthesis." + _web_tail(offered))
    return "\n".join(lines)
