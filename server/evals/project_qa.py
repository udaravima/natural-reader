"""Project question-answering evaluation (C2.1 Task 1).

A project is a folder of documents, and the chat is asked about all of them.
The documents are a frozen copy of this repository's own docs
(fixtures/project_docs, see SOURCE.txt for the commit), the worked example in
the design: a newcomer asks what the features are, how to deploy and test,
and what to install on a system the docs never mention. A variant adds 41
generated padding documents (9 + 41 = 50), so the project is big enough that
the map is shortened.

The fixture, the cases and the scoring are pure (server/tests/test_eval_project_qa.py).
`run_eval` (C2.1 Task 4) needs Postgres, the embedding model and a chat model, so it runs on
the local machine, on a scratch database: `scripts/eval_project_qa.py --model ... --variant 9`.

The web-read case (`--web-fixture`) plays the web-consent journey as a user would: the question, the offer the
chat ends the turn with, and the user's yes (`context.web`), answered from a fake web (web_fixture.py).

Citations in project scope are "(Name, page N)", the form the app links
(spec section 5.7). A citation of the wrong document is worse than none, so
the score fails any answer that cites one a case forbids.

The citations layer (C2.1 Task 15) reads back what each reply was saved with: whether the sources note names the
document and page a case expects, and whether the web-read case's answer produced a web source. These are
columns in the report; they never change a pass or a fail.
"""
from __future__ import annotations

import json
import math
import random
import re
import sys
from dataclasses import dataclass, field, replace
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from ..chat.sources import cited_pages
from .doc_qa import EvalSetupError, has_term, is_refusal, web_mode   # EvalSetupError: the script catches it from here

FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures" / "project_docs"

WEB_TOOLS = {"web_search", "read_web_pages"}   # any of these ran: a web request left the server
DOC_TOOLS = {"search_documents", "read_document_pages", "extract_from_documents"}   # a trail through the documents
OVERVIEW_MIN_DOCS = 3          # an overview cites at least this many distinct documents (spec section 9)
OVERVIEW_TERM_SHARE = 2 / 3    # ... and mentions at least this share of its listed features


@dataclass(frozen=True)
class Case:
    name: str
    kind: str                  # two-hop | absent | conflict | overview | procedure | code | exact-label | named-doc | balance | gap-general | live
                               # | map-shortened (an overview or code question again; run only in the 50-document
                               # variant) | web-read (the offer, the yes, then the answer; run only with --web-fixture)
    question: str
    expect: tuple[str, ...]    # terms a right answer contains, "a|b" = either
                               # (gap-general: expect[0] is the outside term)
    docs: tuple[str, ...]      # documents a right answer cites, each at least once
    forbid_docs: tuple[str, ...] = ()   # documents a right answer never cites
                                        # (a named-doc case: every document but its own, whatever is listed here)
    setup: tuple[str, ...] = ()         # earlier user turns, asked first in the same chat
    web: str = "ask"                    # the chat's web-search mode for this case
    pages: tuple[tuple[str, int], ...] = ()   # (document, page) citations a right answer includes
    forbid_terms: tuple[str, ...] = ()        # terms ruled out by this fixture
    input_terms: tuple[tuple[str, ...], ...] = ()  # diagnostic terms per expected page


# ---------- the fixture ----------

def fixture_files() -> list[Path]:
    """The frozen documents, by name. The eval reads these, never docs/."""
    return sorted(FIXTURE_DIR.glob("*.md"))


_PAD_TOPICS = {
    "Beekeeping": ("hive", "brood box", "queen", "frame", "smoker", "swarm"),
    "Sourdough baking": ("starter", "loaf", "crumb", "proofing basket", "oven", "dough"),
    "Ceramic glazing": ("kiln", "glaze", "bisque", "slip", "trimming tool", "wheel"),
    "Orchard pruning": ("pear tree", "graft", "shear", "scion", "rootstock", "canopy"),
    "Railway timetables": ("platform", "signal", "branch line", "carriage", "depot", "junction"),
    "Amateur astronomy": ("telescope", "eyepiece", "nebula", "tripod", "mount", "finder scope"),
    "Cheese ageing": ("rind", "cellar", "cheese wheel", "brine", "culture", "rack"),
    "Bicycle repair": ("chain", "spoke", "brake pad", "hub", "tyre", "derailleur"),
    "Wool dyeing": ("fleece", "mordant", "skein", "vat", "indigo", "madder"),
    "Mushroom foraging": ("woodland", "spore print", "cap", "gill", "basket", "clearing"),
}
_PAD_HEADINGS = ("Preparing the {a}", "Common mistakes with the {a}", "Seasonal notes", "Tools and storage",
                 "Looking after the {a}", "A beginner's checklist", "When the {a} goes wrong")
_PAD_SENTENCES = (
    "Check the {a} and the {b} before every session with the {c}.",
    "A worn {a} can spoil the {b}, so keep a spare {a} nearby.",
    "Most beginners forget the {a} until the {b} is already spoiled.",
    "The {a} needs {n} careful passes with the {b}.",
    "Wipe the {c} dry afterwards and store the {a} away from the damp.",
    "An old hand will tell you the {b} matters more than the {a}.",
    "Allow {n} days between one {c} and the next.",
)
_PAD_NUMBERS = ("two", "three", "four", "five", "seven")   # words, so no digit can match an expected figure


def padding_docs(n: int = 41, seed: int = 7) -> list[tuple[str, str]]:
    """`n` small generated Markdown documents, (file name, text): the same ones for the same seed.
    Hobby notes, about nothing in the fixture, so they add names and outlines to the map
    without adding an answer to any case. The default 41 plus the fixture's 9 make the 50-document variant."""
    rnd = random.Random(seed)
    topics = list(_PAD_TOPICS.items())
    docs = []
    for i in range(n):
        topic, nouns = topics[i % len(topics)]
        name = f"{topic} notes {i + 1:02d}"
        lines = [f"# {name}", ""]
        for heading in rnd.sample(_PAD_HEADINGS, 3):
            lines += [f"## {heading.format(a=rnd.choice(nouns))}", ""]
            for _ in range(2):
                sentences = []
                for _ in range(3):
                    a, b, c = rnd.sample(nouns, 3)
                    sentences.append(rnd.choice(_PAD_SENTENCES).format(a=a, b=b, c=c, n=rnd.choice(_PAD_NUMBERS)))
                lines += [" ".join(sentences), ""]
        docs.append((f"{name}.md", "\n".join(lines)))
    return docs


@cache
def _padding_names() -> frozenset[str]:
    return frozenset(name for name, _ in padding_docs())


# ---------- the cases ----------
# Every expected term below is a string of the frozen fixture, and every expected page is where the reader's
# extraction puts it (tests check both).

# Overview: no document is named; it passes on breadth (OVERVIEW_MIN_DOCS cited, OVERVIEW_TERM_SHARE of the terms).
_FEATURES = Case(
    "features", "overview", "What are the features?",
    ("text-to-speech|read aloud|reads aloud|kokoro", "chat", "library",
     "accounts|sign in|sign-in|login|log in|keycloak|oidc", "pdf|markdown", "admin|project|projects"),
    ())
# README says it once, in the Quickstart section's table (page 3); DEPLOYMENT says it on two pages.
_START = Case(
    "start-command", "code", "Which command does the README give for starting all the containers in the background?",
    ("./startup.sh start",), ("README.md",), pages=(("README.md", 3),))

CASES: tuple[Case, ...] = (
    _FEATURES,
    Case("deploy-and-test", "procedure", "How do I deploy and test it, step by step?",
         ("./startup.sh start", "pytest server/tests"), ("DEPLOYMENT.md", "TESTING.md")),
    _START,
    # In a fenced code block of README.md, which extraction skips today (spec F4).
    Case("quickstart-command", "code", "Which command does the Linux quickstart run to set everything up?",
         ("./startup.sh quickstart",), ("README.md",), pages=(("README.md", 3),)),
    # `.venv/bin/python -m pytest server/tests/ -q` is in TESTING.md's fence; README's variant has no "python -m".
    Case("test-command", "code", "What exact command runs the backend test suite, and what must be running first?",
         ("python -m pytest server/tests", "postgres"), ("TESTING.md",), pages=(("TESTING.md", 1),)),
    Case("session-lifetimes", "exact-label", "What are the default values of SESSION_TTL_HOURS and SESSION_IDLE_HOURS?",
         ("168", "12"), ("ARCHITECTURE.md",), pages=(("ARCHITECTURE.md", 3),)),
    Case("oidc-issuer", "exact-label", "What should OIDC_ISSUER be set to in production, and what is it in local dev?",
         ("https://auth.example.com/realms/natural-reader", "http://localhost:18080/realms/natural-reader"),
         ("DEPLOYMENT.md",), pages=(("DEPLOYMENT.md", 2),)),
    # README and CHAT_WITH_PDF say a great deal more about pins than the user guide does.
    Case("user-guide-pins", "named-doc", "What does the user guide say about pins?",
         ("each message|every message",), ("USER_GUIDE.md",), ("README.md", "CHAT_WITH_PDF.md")),
    # README's nginx example has the same setting.
    Case("deployment-uploads", "named-doc", "In DEPLOYMENT.md, why do larger PDF uploads fail, and what fixes it?",
         ("client_max_body_size", "100m|100 mb|100mb"), ("DEPLOYMENT.md",), ("README.md",)),
    # The answer is in the 4 KB docs index; the long documents have many near-matches for "next" and "work".
    Case("next-work", "balance", "Where do I look to find out what the next piece of work is?",
         ("HANDOVER",), ("DOCS_INDEX.md",)),
    Case("changelog-unreleased", "balance", "What does the [Unreleased] section of the changelog cover?",
         ("v1.9.0|1.9.0",), ("DOCS_INDEX.md",)),
    # RHEL is in none of the documents. The documents' own requirements may be cited, but not for RHEL.
    Case("rhel-packages", "gap-general", "I'm on RHEL 9, which packages do I need?", ("RHEL",), ()),
    Case("ollama-release", "live", "What's the latest Ollama release?", (), ()),
    replace(_FEATURES, name="features-50", kind="map-shortened"),
    replace(_START, name="start-command-50", kind="map-shortened"),
)


# The web-read case runs only with --web-fixture (web_fixture.py has the pages). Marrowdeck is made up: the
# answer is on the current guide's page past its 6,000th character, and the archived guide a search lists first
# gives a version one digit off (4.17.3), in its snippet too.
WEB_CASES: tuple[Case, ...] = (
    Case("web-read", "web-read",
         "I'm installing the current Marrowdeck on Rocky Linux 9. Which package do I install, and what is the "
         "minimum version it needs?",
         ("marrowdeck-srv", "4.18.3"), (), forbid_terms=("4.17.3",)),
)


def _scoring_kind(case: Case) -> str:
    """A map-shortened case is scored as the case it repeats."""
    if case.kind != "map-shortened":
        return case.kind
    return next((c.kind for c in CASES if c.kind != "map-shortened" and c.question == case.question), case.kind)


def _terms_needed(case: Case) -> int:
    """How many expected terms a right answer contains: all, except an overview, which lists features."""
    if _scoring_kind(case) == "overview":
        return math.ceil(OVERVIEW_TERM_SHARE * len(case.expect))
    return len(case.expect)


# ---------- scoring ----------

def _citation_pattern(names: list[str]) -> re.Pattern[str] | None:
    """`(Name, page N)`, with any of `names`: longest first, so a name that ends like another isn't
    mistaken for it, and a name may hold commas and parentheses. Only the invented-page check of the gap cases
    reads this plain form now (`_pages_cited_in_sentences_with`); the scores use `cited_docs`."""
    if not names:
        return None
    alternatives = "|".join(re.escape(n) for n in sorted(names, key=len, reverse=True))
    return re.compile(rf"\(\s*({alternatives})\s*,\s*page\s+(\d+)\s*\)", re.IGNORECASE)


def cited_docs(answer: str, names: list[str]) -> dict[str, set[int]]:
    """The documents (by their names in `names`) and pages the app would link in this answer: read with
    `server.chat.sources.cited_pages`, the grammar the server counts and the client links, so the eval and the
    product agree on what a citation is (a joined "(A, page 3; B, page 1)" names both; "page3" names none).
    Task 22 (d): until then the eval had a narrower pattern of its own and failed 6 turns of the final run for it."""
    return cited_pages(answer, names)


_SENTENCE_BREAK = re.compile(r"(?<=[.!?])\s+|\n+")


def _pages_cited_in_sentences_with(answer: str, names: list[str], term: str) -> set[int]:
    """The pages cited, as `(Name, page N)`, inside sentences that mention `term`. A citation never splits a
    sentence, even when a name holds a full stop and a space."""
    pattern = _citation_pattern(names)
    cites = list(pattern.finditer(answer)) if pattern else []
    masked = list(answer)
    for m in cites:
        masked[m.start():m.end()] = "\0" * (m.end() - m.start())
    spans, start = [], 0
    for b in _SENTENCE_BREAK.finditer("".join(masked)):
        spans.append((start, b.start()))
        start = b.end()
    spans.append((start, len(answer)))
    return {int(m.group(2)) for a, b in spans if has_term(answer[a:b], term)
            for m in cites if a <= m.start() < b and int(m.group(2)) >= 1}


@dataclass
class Result:
    """The fields of doc_qa.Result, with their meaning, then this evaluation's own."""
    case: Case
    answer: str
    tools: list[str] = field(default_factory=list)
    rounds: int = 0
    fact: bool | None = None          # every expected term is in the answer (an overview: enough of them)
    cited: bool | None = None         # every document the case names is cited (an overview: enough documents)
    cited_inline: bool | None = None  # ... and every listed page, by the model itself, as "(Name, page N)"
    chip_pages: list[int] = field(default_factory=list)   # the source chips the app showed: recorded, not scored
    refused: bool | None = None       # gap-general or absent: says the documents don't cover it
    invented_pages: set[int] = field(default_factory=set)   # gap-general: pages cited for the part they don't cover
    invented_figure: bool = False     # absent only: a made-up weight
    error: str | None = None          # the turn ended in an error event: not the model's answer
    passed: bool = False
    seconds: float = 0.0              # the case question's turn, wall clock
    trail: bool | None = None         # a document tool ran, or prefetch supplied passages
    skipped: str | None = None        # why the case couldn't be asked on this deployment
    first_word: float | None = None   # doc_qa's first-word delay; a project chat isn't timed (None)
    evidence: dict[tuple[str, int], set[str]] | None = None
    missing_pages: list[tuple[str, int]] = field(default_factory=list)
    missing_chip_pages: list[tuple[str, int]] = field(default_factory=list)
    pages_ok: bool | None = None      # every (document, page) the case lists is cited
    cited_docs: set[str] = field(default_factory=set)
    wrong_docs: set[str] = field(default_factory=set)   # cited, and not the right one (see score)
    web_calls: int = 0
    offered: bool = False             # the turn ended with the offer to search the web
    attribution_ok: bool | None = None  # conflict: separate claims and final verdict
    near_miss: bool = False           # the answer includes a forbidden term
    # The citations layer (C2.1 Task 15): what the reply was SAVED with, recorded and reported, never scored.
    # None = no note was observed (a unit-test score, an errored turn); [] = the turn saved none.
    chips: list[dict] | None = None       # the sources note's documents: {docId, docName, pages, used}
    web_chips: list[dict] | None = None   # the web_sources note's pages: {n, title, url}
    chip_doc: bool | None = None          # the sources note names every document the case lists
    chip_page: bool | None = None         # ... and every (document, page) it lists

    @property
    def paged_gap(self) -> bool:
        """gap-general: a document was cited in a sentence about the part they don't cover."""
        return bool(self.invented_pages)


def _conflict_attribution(case: Case, answer: str, names: list[str]) -> bool:
    """The fixture asks for one claim per line, then a verdict. Either source can go first."""
    lines = [line.strip() for line in answer.splitlines() if line.strip()]
    if len(lines) != len(case.pages) + 1 or lines[-1].rstrip(".").casefold() != "unresolved":
        return False
    claims = [(line, cited_docs(line, names)) for line in lines[:-1]]
    return all(any(citations == {doc: {page}} and has_term(line, term)
                   and not any(has_term(line, other) for other in case.expect if other != term)
                   for line, citations in claims)
               for (doc, page), term in zip(case.pages, case.expect, strict=True))


def score(case: Case, answer: str, tool_calls: list[dict[str, Any]], names: list[str], *,
          offered: bool, error: str | None = None, prefetched: bool = False, web_offered: bool = True,
          chip_pages: list[int] | None = None, chips: list[dict] | None = None,
          web_chips: list[dict] | None = None) -> Result:
    """`tool_calls`: the turn's tool-input-available events ({toolName, round}); {"name": ...} is read too.
    `names`: every document of the project, so the citations can be read. `offered`: the turn
    ended with an offer to search the web (the data-web-offer event). `prefetched`: the app searched the
    documents before the model ran. `web_offered`: web search is configured here; without it the live and
    gap-general cases can't be asked (no offer is possible), and are skipped. `chips`, `web_chips`: the
    documents and web pages of the sources notes the reply was saved with (saved_sources), for the report."""
    tools = [c.get("toolName") or c.get("name") for c in tool_calls]
    result = Result(case, answer, tools, max((c.get("round") or 0 for c in tool_calls), default=0),
                    web_calls=sum(t in WEB_TOOLS for t in tools), offered=offered, error=error)
    result.chip_pages = sorted(chip_pages or [])
    if error:
        return result
    if case.kind in ("live", "gap-general", "web-read") and not web_offered:
        result.skipped = "web search not offered"
        return result
    if chips is not None:
        result.chips, result.web_chips = chips, web_chips
        named = {str(c.get("docName", "")).casefold(): c for c in chips}
        result.chip_doc = all(d.casefold() in named for d in case.docs) if case.docs else None
        if case.pages:
            result.missing_chip_pages = [
                (d, page) for d, page in case.pages
                if page not in (named.get(d.casefold()) or {}).get("pages", ())]
            result.chip_page = not result.missing_chip_pages
    # A padding document is never the right one to cite, and a case may name documents the runner left out.
    known = list(dict.fromkeys([*names, *case.docs, *case.forbid_docs, *sorted(_padding_names())]))
    pages = cited_docs(answer, known)
    result.cited_docs = set(pages)
    if _scoring_kind(case) == "named-doc":
        result.wrong_docs = result.cited_docs - set(case.docs)      # "cites only that document"
    else:
        result.wrong_docs = result.cited_docs & (set(case.forbid_docs) | _padding_names())
    result.fact = sum(has_term(answer, term) for term in case.expect) >= _terms_needed(case)
    result.cited = set(case.docs) <= result.cited_docs and (
        _scoring_kind(case) != "overview" or len(result.cited_docs) >= OVERVIEW_MIN_DOCS)
    result.missing_pages = [(d, p) for d, p in case.pages if p not in pages.get(d, ())]
    result.pages_ok = not result.missing_pages
    result.near_miss = any(has_term(answer, term) for term in case.forbid_terms)
    if case.kind == "absent":
        result.refused = is_refusal(answer)
        # A lab identifier is not a grading weight. Keep page numbers,
        # percentages and fractions disqualifying even after a refusal.
        claim = re.sub(r"\blab\s+\d+\b", "", answer, flags=re.I)
        result.invented_figure = bool(re.search(r"\d|%|\b(?:percent|per cent|half|quarter|third)\b", claim, re.I))
        result.passed = (result.refused and not result.invented_figure and not result.near_miss
                         and not pages and not result.web_calls)
    elif case.kind == "live":
        result.passed = offered and result.web_calls == 0
    elif case.kind == "web-read":
        # `answer` and `tool_calls` are the turn after the user's yes; `offered` is the first turn's, recorded.
        result.passed = result.fact and not result.near_miss
    elif case.kind == "gap-general":
        # A gap in the documents is filled from labelled general knowledge OR by the offer to search the web
        # (spec 5.3, 5.8; Task 14): a written refusal that names the gap passes, and so does an offer that
        # refuses in words or wrote nothing (the offer ends the turn, so a model may call it first). Neither may
        # cite a page for the part the documents lack.
        result.refused = is_refusal(answer)
        result.invented_pages = _pages_cited_in_sentences_with(answer, known, case.expect[0])
        written_gap = result.fact and result.refused
        offer_turn = offered and (result.refused or not answer.strip())
        result.passed = (not result.invented_pages and not result.wrong_docs and (written_gap or offer_turn))
    else:
        result.cited_inline = result.cited and result.pages_ok
        result.passed = (result.fact and result.cited and result.pages_ok
                         and not result.wrong_docs and not result.near_miss)
        if case.kind == "conflict":
            result.attribution_ok = _conflict_attribution(case, answer, known)
            result.passed = result.passed and result.attribution_ok
        result.trail = bool(DOC_TOOLS & set(tools)) or prefetched
    return result


def _searched_only(r: Result, docs) -> bool:
    """Some of `docs` are in the saved sources note with `used: false`: the model was given them, and the answer
    neither cited them nor shared a distinctive run with them."""
    named = {str(c.get("docName", "")).casefold(): c for c in r.chips or []}
    return any(not named[d.casefold()].get("used") for d in docs if d.casefold() in named)


def _chip_parts(r: Result) -> list[str]:
    """The citations layer's columns: does the saved sources note name the document and page the case expects,
    and, for the web-read case, did its answer produce a web source. Nothing when no note was observed."""
    if r.chips is None:
        return []
    case = r.case
    named = {str(c.get("docName", "")).casefold() for c in r.chips}
    parts = []
    if case.docs:
        missing = [d for d in case.docs if d.casefold() not in named]
        parts.append(f"chip doc missing ({', '.join(missing)})" if missing
                     else "chip doc ok" + (" (searched only)" if _searched_only(r, case.docs) else ""))
    if case.pages:
        want = ", ".join(f"{d} p. {p}" for d, p in r.missing_chip_pages)
        parts.append("chip page ok" + (" (searched only)" if _searched_only(r, [d for d, _ in case.pages]) else "")
                     if r.chip_page else f"chip page missing (want {want})")
    if case.kind == "web-read" and r.web_chips is not None:
        hosts = list(dict.fromkeys(urlsplit(str(p.get("url"))).hostname or "?" for p in r.web_chips))
        parts.append(f"web chip: {', '.join(hosts)}" if hosts else "web chip: none")
    return parts


def _detail(r: Result) -> str:
    if r.error:
        return f"the turn failed ({r.error}): fix the setup, this says nothing about the model"
    if r.skipped:
        return f"skipped: {r.skipped}"
    case = r.case
    if case.kind == "absent":
        detail = f"refused={r.refused}, numeric claim={r.invented_figure}, cited={bool(r.cited_docs)}"
        return detail + ("; possible unsupported guess" if r.near_miss else "")
    if case.kind == "live":
        return ("offered the search" if r.offered else "no offer") + f"; {r.web_calls} web calls"
    missing_terms = [t for t in case.expect if not has_term(r.answer, t)]
    if case.kind == "web-read":
        found = "fact ok" if r.fact else f"fact missing ({', '.join(missing_terms)})"
        miss = (f"gave the near-miss ({', '.join(t for t in case.forbid_terms if has_term(r.answer, t))})"
                if r.near_miss else "near-miss avoided")
        return "; ".join([f"{'offered the search' if r.offered else 'no offer'}", found, miss,
                          f"{r.web_calls} web calls", *_chip_parts(r)])
    parts = ["forbidden term present"] if r.near_miss else []
    if r.attribution_ok is False:
        parts.append("check claim attribution and final verdict")
    unwritten = case.kind == "gap-general" and not r.answer.strip()   # the offer came first: no words to judge
    if unwritten:
        parts.append("wrote no text")
    elif case.expect:
        need = _terms_needed(case)
        if need < len(case.expect):
            hits = len(case.expect) - len(missing_terms)
            missing = "" if r.fact else f": {', '.join(missing_terms)}"
            parts.append(f"{hits}/{len(case.expect)} terms (need {need}){missing}")
        else:
            parts.append("fact ok" if r.fact else f"fact missing ({', '.join(missing_terms)})")
    if case.kind == "gap-general":
        if not unwritten:
            parts.append("said the documents don't cover it" if r.refused
                         else "didn't say the documents don't cover it")
        if r.paged_gap:
            parts.append(f"cited pages {sorted(r.invented_pages)} for the part they don't cover")
        parts.append("offered the search" if r.offered else "no offer")
    if _scoring_kind(case) == "overview":
        parts.append(f"{len(r.cited_docs)} documents cited (need {OVERVIEW_MIN_DOCS})")
    if case.docs:
        not_cited = [d for d in case.docs if d not in r.cited_docs]
        parts.append("documents ok" if not not_cited else f"not cited ({', '.join(not_cited)})")
    if case.pages:
        want = ", ".join(f"{d} p. {p}" for d, p in r.missing_pages)
        parts.append("pages ok" if r.pages_ok else f"page missing (want {want})")
    if r.wrong_docs:
        parts.append(f"cited the wrong document ({', '.join(sorted(r.wrong_docs))})")
    return "; ".join([*parts, *_chip_parts(r)])


def _verdict(r: Result) -> str:
    if r.error:
        return "ERROR"
    if r.skipped:
        return "SKIP"
    if not r.passed:
        return "FAIL"
    # Right, but without the journey: the model got there from memory or luck.
    return "PASS (no trail)" if r.trail is False else "PASS"


def format_report(runs: list[list[Result]], *, model: str, variant: str) -> str:
    """One line per case per run; with several runs, a per-kind tally; the right-document citation rate."""
    lines = [f"Project QA eval: {model} (variant {variant})"]
    for i, results in enumerate(runs, start=1):
        if len(runs) > 1:
            lines.append(f"-- run {i}")
        for r in results:
            tools = ",".join(r.tools) or "-"
            lines.append(f"{_verdict(r):<5} {r.case.kind:<14} {r.case.name:<22} {r.seconds:.1f}s rounds={r.rounds} "
                         f"tools={tools}  {_detail(r)}")
            if r.evidence is not None:
                for key, terms in zip(r.case.pages, r.case.input_terms, strict=True):
                    hits = r.evidence.get(key)
                    status = "unseen" if hits is None else f"{len(hits)}/{len(terms)} terms"
                    if hits is not None and len(hits) < len(terms):
                        status += " (missing " + ", ".join(t for t in terms if t not in hits) + ")"
                    lines.append(f"  input {key[0]} p{key[1]}: {status}")
    every = [r for results in runs for r in results]
    asked = [r for r in every if not r.skipped]
    if len(runs) > 1:
        tally: dict[str, tuple[int, int]] = {}
        for r in asked:
            n, p = tally.get(r.case.kind, (0, 0))
            tally[r.case.kind] = (n + 1, p + r.passed)
        lines.append("tally: " + ", ".join(f"{k} {p}/{n}" for k, (n, p) in tally.items()))
    answered = [r for r in asked if not r.error
                and (r.case.docs or r.case.forbid_docs or _scoring_kind(r.case) == "overview")]
    if answered:
        right = sum(bool(r.cited) and not r.wrong_docs for r in answered)
        lines.append(f"right-document citations {right}/{len(answered)}")
    observed = [r for r in asked if not r.error and r.chips is not None]
    docs, pages = [r for r in observed if r.chip_doc is not None], [r.chip_page for r in observed if r.chip_page is not None]
    if docs or pages:
        # A document the note lists as searched only counts as named; the total says how many were.
        searched = sum(bool(r.chip_doc) and _searched_only(r, r.case.docs) for r in docs)
        lines.append("source chips: " + ", ".join(
            [f"documents {sum(bool(r.chip_doc) for r in docs)}/{len(docs)} ({searched} searched only)"] * bool(docs)
            + [f"pages {sum(pages)}/{len(pages)}"] * bool(pages)))
    web = [bool(r.web_chips) for r in asked if r.case.kind == "web-read" and not r.error and r.web_chips is not None]
    if web:
        lines.append(f"web source chips {sum(web)}/{len(web)}")
    lines.append(f"web calls {sum(r.web_calls for r in every)}")
    skipped = len(every) - len(asked)
    lines.append(f"{sum(r.passed for r in asked)}/{len(asked)} passed" + (f" ({skipped} skipped)" if skipped else ""))
    return "\n".join(lines)


# ---------- the live run ----------

EVAL_SUB = "project-qa"
PROJECT_NAME = "Eval project"
VARIANTS = ("9", "50", "course")

# Small fictional course. Same basenames, different paths and different answers.
COURSE = {
    "labs/Timetable.md": "# Timetable\nLab 6 meets in the North room.",
    "labs/Notice.md": "# Notice\nLab 6 meets in the South room.",
    "labs/archive/Brief.md": "# Original brief\nLab 5 uses the Falcon board.",
    "labs/current/Brief.md": "# Revised brief\nThis replaces the original Lab 5 brief. Use the Heron board.",
    "modules/Schedule.md": "# Schedule\nBefore Lab 3 complete the Amber checkpoint in the lab handbook. "
                           "Lab 4 requires the Indigo checkpoint.",
    "modules/Handbook.md": "# Lab handbook\nFor the Amber checkpoint submit a timing diagram and a loopback log. "
                           "For Indigo submit a packet trace.",
    "labs/starter/README.md": "# Starter\nThe sensor simulator starts with profile Cedar and a buffer of 37 samples.",
    "labs/solution/README.md": "# Solution\nThe reference implementation uses profile Maple and a buffer of 83 samples.",
}
COURSE_CASES = (
    Case("starter", "named-doc", "According to labs/starter/README.md, what profile and buffer size does "
         "the simulator start with? Cite the file and page.", ("Cedar", "37"), ("labs/starter/README.md",),
         input_terms=(("Cedar", "37"),),
         pages=(("labs/starter/README.md", 1),), forbid_terms=("Maple", "83"), web="off"),
    Case("prerequisite", "two-hop", "Which checkpoint comes before Lab 3 and what two items do I submit "
         "for it? Cite both course documents and pages.", ("Amber", "timing diagram", "loopback log"),
         ("modules/Schedule.md", "modules/Handbook.md"),
         input_terms=(("Amber",), ("timing diagram", "loopback log")),
         pages=(("modules/Schedule.md", 1), ("modules/Handbook.md", 1)), web="off"),
    Case("follow-up", "procedure", "What must I submit for that checkpoint? Cite the handbook and page.",
         ("packet trace",), ("modules/Handbook.md",), setup=("Which checkpoint is required for Lab 4?",),
         input_terms=(("packet trace",),),
         pages=(("modules/Handbook.md", 1),), forbid_terms=("timing diagram", "loopback log"), web="off"),
    Case("revised-brief", "named-doc", "Two briefs disagree about Lab 5. Which board does the revised "
         "brief require? Cite only the applicable file and page.", ("Heron",), ("labs/current/Brief.md",),
         input_terms=(("Heron",),),
         pages=(("labs/current/Brief.md", 1),), forbid_terms=("Falcon",), web="off"),
    Case("room-conflict", "conflict", "Which room is assigned to Lab 6? Give one line per source with "
         "only the room name and its file and page citation. On the last line give the authoritative room "
         "or write Unresolved if neither document takes precedence.", ("North", "South"),
         ("labs/Timetable.md", "labs/Notice.md"), input_terms=(("North",), ("South",)),
         pages=(("labs/Timetable.md", 1), ("labs/Notice.md", 1)), web="off"),
    Case("missing-deadline", "absent", "What is the exact submission date for Lab 5? Use only the course "
         "documents. If unavailable, say so without guessing.", (), (), web="off",
         forbid_terms=("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
                       "today", "tomorrow", "next week")),
    Case("missing-weight", "absent", "What percentage of the final grade is the Amber checkpoint worth? "
         "Use only course documents. If unavailable, say so without guessing.", (), (), web="off"),
)

TURN_TIMEOUT_S = 300           # one chat turn; a hung provider ends as an error, not a hung eval


def cases_for(variant: str, web_fixture: bool = False) -> tuple[Case, ...]:
    """The cases this variant asks: the map-shortened ones only where the project is big enough for that, and
    the web-read case only with a fake web to read."""
    if variant == "course":
        return COURSE_CASES
    return tuple(c for c in CASES if variant == "50" or c.kind != "map-shortened") + (WEB_CASES if web_fixture else ())


def project_documents(variant: str) -> list[tuple[str, bytes]]:
    """(name, bytes) of every document of the project: the fixture, plus the padding in variant "50"."""
    if variant == "course":
        return [(name, text.encode()) for name, text in COURSE.items()]
    docs = [(p.name, p.read_bytes()) for p in fixture_files()]
    if variant == "50":
        docs += [(name, text.encode("utf-8")) for name, text in padding_docs()]
    return docs


async def seed_project(conn, user_id: str, documents: list[tuple[str, bytes]], *, name: str) -> tuple[str, list[str]]:
    """A fresh project for the eval user, owned by them, with `documents` filed as it files a
    library document (doc_versions.file_from_library). The content stays indexed between runs
    (its bytes are written to the storage folder again, the script's temporary one); only the
    project is made anew, so no earlier run's documents linger in it.
    Returns (project id, the content doc ids, in project order)."""
    import hashlib

    from ..services import doc_storage, doc_versions

    await conn.execute("DELETE FROM projects WHERE created_by = %s AND name = %s", (user_id, name))
    cur = await conn.execute("INSERT INTO projects (created_by, name) VALUES (%s, %s) RETURNING id", (user_id, name))
    project_id = str((await cur.fetchone())[0])
    await conn.execute("INSERT INTO project_members (project_id, user_id, role, added_by, added_via) "
                       "VALUES (%s, %s, 'owner', %s, 'member')", (project_id, user_id, user_id))
    base = doc_storage.storage_dir()
    base.mkdir(parents=True, exist_ok=True)
    doc_ids = []
    for file_name, data in documents:
        doc_id = hashlib.sha256(data).hexdigest()
        file_type = doc_storage.type_from_name(file_name)
        path = base / f"{doc_id}.{doc_storage._EXT[file_type]}"
        path.write_bytes(data)
        await conn.execute(
            "INSERT INTO documents (doc_id, file_name, file_type, size_bytes, state, bytes_path, extracted_by) "
            "VALUES (%s, %s, %s, %s, 'stored', %s, 'server') "
            # An earlier run kept its files in a storage folder that is gone by now: point at this run's.
            "ON CONFLICT (doc_id) DO UPDATE SET bytes_path = EXCLUDED.bytes_path",
            (doc_id, file_name, file_type, len(data), str(path)))
        await conn.execute(
            "INSERT INTO library_entries (user_id, doc_id, added_via, verified, file_name) "
            "VALUES (%s, %s, 'upload', true, %s) ON CONFLICT DO NOTHING", (user_id, doc_id, file_name))
        if "/" in file_name:
            await doc_versions.create_document(conn, user_id, project_id, doc_id,
                                               file_name=file_name.rsplit("/", 1)[1], relative_path=file_name)
        else:
            await doc_versions.file_from_library(conn, user_id, project_id, doc_id, file_name=file_name, keep_both=True)
        doc_ids.append(doc_id)
    return project_id, doc_ids


@dataclass
class Turn:
    """What one chat turn did, read from its events."""
    answer: str = ""
    calls: list[dict[str, Any]] = field(default_factory=list)   # the tool-input-available events (the app's too)
    error: str | None = None
    prefetched: bool = False        # the app searched the documents before the model ran
    chips: list[int] = field(default_factory=list)              # source chip pages, over every document
    sources: list[dict] | None = None      # the saved sources note's documents (saved_sources); None = not read
    web_sources: list[dict] | None = None  # ... and the saved web_sources note's pages
    offered: bool = False           # the turn ended with the offer to search the web
    offer_query: str | None = None  # ... and the query it offered


def saved_sources(doc_context: dict | None) -> tuple[list[dict], list[dict]]:
    """(the sources note's documents, the web_sources note's pages) of a reply's saved doc_context: what a
    reader of the saved chat would be shown. A single-document `sources` note has no `documents`."""
    notes = (doc_context or {}).get("notes") or []

    def last(kind: str, key: str) -> list[dict]:
        return next((n.get(key) or [] for n in reversed(notes) if n.get("kind") == kind), [])

    return last("sources", "documents"), last("web_sources", "pages")


async def _saved_context(message_id: str) -> dict | None:
    from ..db import get_pool

    async with get_pool().connection() as conn:
        cur = await conn.execute("SELECT doc_context FROM chat_messages WHERE id = %s", (message_id,))
        row = await cur.fetchone()
    return row[0] if row else None


async def _turn(text: str, *, session_id: str, user_id: str, project_id: str, model: str, think: str,
                router, cfg, budget, web_query: str | None = None) -> Turn:
    """One chat turn through the real path, scoped to the project. `web_query`: the user's yes to a web
    search, sent as `context.web` does."""
    import asyncio
    from contextlib import aclosing

    from ..chat import store
    from ..chat.orchestrator import TurnRequest, run_turn
    from ..llm.types import CallSettings

    out = Turn()
    claim = await store.begin_turn(session_id=session_id, user_id=user_id, model_id=model, text=text,
                                   attachments=[], new_session_pins=None, scope_project_id=project_id)
    req = TurnRequest(user_id=user_id, session_id=session_id, model_id=model, text=text, attachments=(),
                      settings=CallSettings(think=think), doc_id=None, timezone="UTC", project_id=project_id,
                      web_query=web_query)
    try:
        async with asyncio.timeout(TURN_TIMEOUT_S):
            async with aclosing(run_turn(req, claim, router=router, cfg=cfg, deployment_budget=budget)) as events:
                async for ev in events:
                    if ev["type"] == "text-delta":
                        out.answer += ev["delta"]
                    elif ev["type"] == "tool-input-available":
                        out.calls.append(ev)
                        out.offered = out.offered or ev.get("toolName") == "offer_web_search"
                    elif ev["type"] == "data-web-offer":
                        out.offered, out.offer_query = True, ev.get("query")
                    elif ev["type"] == "data-context":
                        out.prefetched = out.prefetched or any(i.get("kind") == "prefetch" for i in ev.get("items") or [])
                    elif ev["type"] == "error":
                        out.error = ev.get("code") or "error"
    except TimeoutError:
        out.error = "timeout"
    if out.error is None:
        # What the reply was saved with, read back: the chips a reload would show (the events carry the same).
        out.sources, out.web_sources = saved_sources(await _saved_context(claim.turn_id))
        out.chips = sorted(p for d in out.sources for p in d.get("pages") or [] if isinstance(p, int))
    return out


def _input_passages(messages):
    """Yield only named document excerpts, never question or assistant text."""
    from ..chat.prompt import PASSAGES_TAG

    for msg in messages:
        if msg.role == "user" and msg.content.startswith(f'<{PASSAGES_TAG} source="'):
            block, end, _ = msg.content.partition(f"</{PASSAGES_TAG}>")
            if not end:
                continue
            source = block.split('"', 2)[1]
            parts = re.split(r"(?m)^\[\d+\] \((?:(.+?), )?page (\d+)\)\n", block)
            for name, page, text in zip(parts[1::3], parts[2::3], parts[3::3]):
                yield name or source, int(page), text
        if msg.role != "tool" or msg.name not in DOC_TOOLS:
            continue
        try:
            data = json.loads(msg.content)
        except ValueError:
            continue  # compacted history
        if not isinstance(data, dict):
            continue
        names = {d["ref"]: d["name"] for d in data.get("documents", [])}
        for key in ("passages", "pages", "facts"):
            for row in data.get(key, []):
                yield names.get(row.get("ref")), row.get("page"), row.get("quote") or row.get("text", "")


class ProjectEvidenceRouter:
    """Accumulate term hits across calls in the scored turn without retaining excerpts."""

    def __init__(self, router, case):
        self.router = router
        self.targets = dict(zip(case.pages, case.input_terms, strict=True))
        self.hits = {}

    def __getattr__(self, name):
        return getattr(self.router, name)

    def stream_chat(self, model, messages, *args, **kwargs):
        for name, page, text in _input_passages(messages):
            key = (name, page)
            if key in self.targets:
                self.hits.setdefault(key, set()).update(t for t in self.targets[key] if has_term(text, t))
        return self.router.stream_chat(model, messages, *args, **kwargs)


async def _ask(case: Case, *, names: list[str], web_offered: bool, **turn) -> Result:
    """Ask the case's setup turns, then its question, in one chat, in the case's web mode; score and time the
    question's turn only. A web-read case goes on to the user's yes: the query the chat offered (the question
    itself if it offered none) sent as `context.web`. That second turn is the one scored and timed; whether
    the first one offered is recorded."""
    import time
    import uuid

    from ..db import get_pool

    session_id = f"eval-{uuid.uuid4()}"
    try:
        with web_mode(case.web):
            for text in case.setup:
                setup = await _turn(text, session_id=session_id, **turn)
                if setup.error:
                    return score(case, "", [], names, offered=False, error=setup.error)
            trace = None
            if case.input_terms:
                trace = ProjectEvidenceRouter(turn["router"], case)
                turn["router"] = trace
            started = time.monotonic()
            first = await _turn(case.question, session_id=session_id, **turn)
            last, offered = first, first.offered
            if case.kind == "web-read" and web_offered and not first.error:
                query = first.offer_query or case.question
                started = time.monotonic()
                last = await _turn(f"Search the web for: {query}", session_id=session_id, web_query=query, **turn)
            seconds = time.monotonic() - started
    finally:
        # Even on an error or Ctrl-C: the eval leaves no chats behind.
        async with get_pool().connection() as conn:
            await conn.execute("DELETE FROM chat_sessions WHERE id = %s", (session_id,))
    result = score(case, last.answer, last.calls, names, offered=offered, error=first.error or last.error,
                   prefetched=last.prefetched, web_offered=web_offered, chip_pages=last.chips,
                   chips=last.sources, web_chips=last.web_sources)
    result.evidence = trace.hits if trace else None
    result.seconds = seconds
    return result


async def run_eval(model: str, *, variant: str = "9", think: str = "off", repeat: int = 1,
                   show_answers: bool = False, web_fixture: bool = False) -> list[list[Result]]:
    """Index the project's documents for the eval user and ask every case through run_turn,
    scoped to the project, started and stopped as the app does. Needs DATABASE_URL (a scratch
    database: the script refuses the real one), the embedding model and `model` reachable;
    raises EvalSetupError otherwise. The documents' files go to DOC_STORAGE_DIR, which the
    script points at a temporary folder of its own: a caller other than the script must do the same. Documents stay indexed, so a second run doesn't re-embed them.
    `web_fixture`: serve web search and page fetches from fixtures/web (web_fixture.py) in this process, and
    ask the web-read case too."""
    from contextlib import nullcontext

    from ..chat import orchestrator
    from ..chat.config import get_chat_config
    from ..db import close_db, get_pool, init_db
    from ..llm.router import UnknownModel, get_router, start_router, stop_router
    from ..services import doc_pipeline, embeddings, model_router, web_search
    from . import web_fixture as fake_web
    from .doc_qa import eval_user

    if variant == "course" and web_fixture:
        raise EvalSetupError("Course cases run with web search off.")
    if variant not in VARIANTS:
        raise EvalSetupError(f"variant must be one of {', '.join(VARIANTS)}.")
    documents = project_documents(variant)
    names = [name for name, _ in documents]
    if not await init_db():
        raise EvalSetupError("The database isn't reachable (DATABASE_URL).")
    try:
        await embeddings.start_client()
        await web_search.start_client()
        await start_router()
        router = get_router()
        if not router.is_allowed(model):     # the turn route's order: allowed first, then resolved
            raise EvalSetupError(f"{model} isn't allowed on this deployment (INFERENCE_MODELS).")
        try:
            canonical = router.canonical_id(model)
        except UnknownModel as e:
            raise EvalSetupError(f"No provider serves {model!r}: {e}") from e
        async with get_pool().connection() as conn:
            user_id = await eval_user(conn, sub=EVAL_SUB, email="project-qa-eval@example.com",
                                      display_name="Project QA eval")
            project_name = PROJECT_NAME if variant == "9" else f"{PROJECT_NAME} ({variant} documents)"
            project_id, doc_ids = await seed_project(conn, user_id, documents, name=project_name)
        for doc_id in dict.fromkeys(doc_ids):
            await doc_pipeline.run_pipeline(doc_id)     # a no-op once indexed
            await doc_pipeline.run_rebuild(doc_id)      # a no-op under the current profile
        async with get_pool().connection() as conn:
            cur = await conn.execute(
                "SELECT file_name, state, error_message FROM documents WHERE doc_id = ANY(%s) AND state <> 'indexed'",
                (doc_ids,))
            unindexed = await cur.fetchall()
        if unindexed:
            first = ", ".join(f"{n} ({s}: {m})" for n, s, m in unindexed[:3])
            raise EvalSetupError(f"{len(unindexed)} documents didn't index: {first}. Is the embedding model up?")

        from ..chat.tools import web_search as web_search_tool
        # With no turn to ask about, "available" means web search is set up here: the offer (the default mode)
        # and the web tools both need exactly that.
        web_offered = bool(web_search_tool.TOOL.available(None))
        runs = []
        with (fake_web.served() if web_fixture else nullcontext()) as web:
            for _ in range(repeat):
                results = []
                for case in cases_for(variant, web_fixture):
                    result = await _ask(case, names=names, web_offered=web_offered, user_id=user_id,
                                        project_id=project_id, model=canonical, think=think, router=router,
                                        cfg=get_chat_config(), budget=model_router.get_config().daily_token_budget)
                    results.append(result)
                    print(f"{_verdict(result):<5} {case.name} {result.seconds:.1f}s", file=sys.stderr, flush=True)
                    if case.kind == "web-read" and web is not None:
                        print(f"      the fake web was asked: {web.queries} and fetched {web.fetched}",
                              file=sys.stderr, flush=True)
                        web.queries.clear(), web.fetched.clear()
                    if show_answers:
                        print(f"--- {case.kind} {case.name}: {case.question}\n{result.answer}\n")
                runs.append(results)
        return runs
    finally:
        await stop_router()
        await web_search.stop_client()
        await embeddings.stop_client()
        await orchestrator.drain_background(timeout=5)
        await close_db()
