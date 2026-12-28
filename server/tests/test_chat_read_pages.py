"""v2.3 Task C: read_document_pages — the exact text of up to 3 whole pages
of the open document (journeys J3, J4, J9 in the plan)."""
from __future__ import annotations

import json
from dataclasses import replace

import pytest

from server.chat import tools as chat_tools
from server.chat.config import ChatConfig, load_chat_config
from server.chat.project_scope import ProjectScope
from server.chat.strategies import PROFILE_MODES, pages_per_call_for
from server.chat.tools import ToolContext, available_tools, run_tool
from server.chat.tools import read_document_pages as rp_tool, show_media
from server.llm.types import ToolCall
from server.services import doc_search, doc_storage
from server.tests import seed
from server.tests.chat_harness import member, shim_pool

DOC = "d" * 64


async def _chunk(conn, ord_, page, text, chunk_type="page"):
    cur = await conn.execute(
        "INSERT INTO doc_chunks (doc_id, ord, page, chunk_type, text, text_hash) "
        "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id", (DOC, ord_, page, chunk_type, text, f"h{ord_}"))
    return (await cur.fetchone())[0]


@pytest.fixture(autouse=True)
def _no_clock(monkeypatch):
    """These tests pin which web and document tools each case offers. current_time is offered on every turn and is
    tested on its own (test_chat_current_time.py, and in test_chat_orchestrator.py's tool lists): left out here."""
    from server.chat.tools import current_time as ct_tool
    monkeypatch.setattr(ct_tool.TOOL, "available", lambda ctx: False)


@pytest.fixture
async def book(db_conn, monkeypatch):
    """Five pages; page 2 is two chunks (a markdown page has several blocks)."""
    shim_pool(monkeypatch, db_conn, rp_tool, show_media)
    alice = await member(db_conn, "alice")
    await seed.seed_doc(db_conn, DOC, alice.user_id, file_name="Thesis.pdf", state="indexed")
    await db_conn.execute("UPDATE documents SET page_count = 5 WHERE doc_id = %s", (DOC,))
    ids = {}
    ids[1] = await _chunk(db_conn, 0, 1, "Page one.")
    ids[2] = await _chunk(db_conn, 1, 2, "Table 4.2 shows the results.")
    ids[3] = await _chunk(db_conn, 2, 2, "Accuracy rose to 91%.")
    ids[4] = await _chunk(db_conn, 3, 3, "Page three.")
    ids[5] = await _chunk(db_conn, 4, 4, "Page four.")
    ids[6] = await _chunk(db_conn, 5, 5, "Page five.")
    doc = await doc_search.readable_doc(db_conn, DOC, alice.user_id)
    return ToolContext(alice.user_id, doc), ids


async def _read(ctx, args, call_id="c1"):
    return await run_tool(ToolCall(call_id, "read_document_pages", args), ctx, available_tools(ctx))


async def test_offered_with_the_document_search_and_only_for_an_indexed_document(book):
    ctx, _ = book
    assert [t.name for t in available_tools(ctx)] == ["search_documents", "read_document_pages", "extract_from_documents", "offer_web_search"]
    assert "read_document_pages" not in [t.name for t in available_tools(ToolContext("u", None))]
    extracting = doc_search.ReadableDoc(DOC, "x", "extracting", 5)
    assert "read_document_pages" not in [t.name for t in available_tools(ToolContext("u", extracting))]


async def test_one_page_is_its_chunks_joined_in_order(book):
    ctx, ids = book
    run = await _read(ctx, {"first_page": 2})
    assert run.ok
    assert run.result["documents"] == [{"ref": 1, "name": "Thesis.pdf"}]
    assert run.result["pages"] == [{"ref": 1, "page": 2,
                                    "text": "Table 4.2 shows the results.\n\nAccuracy rose to 91%."}]
    # Its chunks now count as shown: a later search won't send them again.
    assert {ids[2], ids[3]} <= ctx.shown
    assert run.summary["result_summary"] == {
        "ok": True, "chunk_count": None, "query": None, "summary_text": "Read page 2.",
        "docId": DOC, "docName": "Thesis.pdf", "pages": [2]}


async def test_a_range_reads_up_to_three_pages(book):
    ctx, _ = book
    run = await _read(ctx, {"first_page": 3, "last_page": 5})
    assert [p["page"] for p in run.result["pages"]] == [3, 4, 5]
    assert run.summary["result_summary"]["summary_text"] == "Read pages 3-5."


async def test_more_than_three_pages_reads_the_first_three_and_says_where_to_continue(book):
    ctx, _ = book
    run = await _read(ctx, {"first_page": 1, "last_page": 5})
    assert [p["page"] for p in run.result["pages"]] == [1, 2, 3]
    assert run.result["message"] == "Not read: pages 4-5. Read from page 4 next."


@pytest.mark.parametrize("args,error", [
    ({"first_page": 0}, "This document has pages 1-5."),
    ({"first_page": 6}, "This document has pages 1-5."),
    ({"first_page": 4, "last_page": 9}, "This document has pages 1-5."),
    ({"first_page": 3, "last_page": 2}, "last_page must not be before first_page."),
    ({}, "first_page is required: a page number."),
    ({"first_page": "two"}, "first_page is required: a page number."),
    ({"first_page": True}, "first_page is required: a page number."),
])
async def test_out_of_range_or_malformed_pages_say_what_is_valid(book, args, error):
    ctx, _ = book
    run = await _read(ctx, args)
    assert not run.ok and run.result == {"error": error}


async def test_a_page_number_sent_as_a_string_is_accepted(book):
    """Small models often send "2" for an integer argument."""
    ctx, _ = book
    run = await _read(ctx, {"first_page": "2", "last_page": 2.0})
    assert [p["page"] for p in run.result["pages"]] == [2]


async def test_the_text_is_capped_with_a_marker(book):
    ctx, ids = book
    small = ToolContext(ctx.user_id, ctx.doc, cfg=ChatConfig(read_pages_max_chars=20))
    run = await _read(small, {"first_page": 2, "last_page": 3})
    text = "".join(p["text"] for p in run.result["pages"])
    assert len(text.replace(rp_tool.CUT_MARKER, "")) == 20
    assert run.result["pages"][0]["text"].endswith(rp_tool.CUT_MARKER)
    assert [p["page"] for p in run.result["pages"]] == [2]     # nothing left for page 3
    assert run.result["message"] == ("Page 2 is longer than 20 characters: only its start is shown. "
                                     "Not read: page 3. Read from page 3 next.")
    assert not ({ids[2], ids[3]} & small.shown)                # a cut page isn't "shown"


def test_overlapping_chunks_are_joined_without_the_repeat():
    """Task E splits long pages with an overlap and marks each later part a
    continuation; reading a page must not show the overlapped text twice."""
    a = "The first part ends with this shared sentence."
    b = "this shared sentence. And the second part goes on."
    assert rp_tool.join_chunks([(a, False), (b, True)]) == (
        "The first part ends with this shared sentence. And the second part goes on.")
    assert rp_tool.join_chunks([("One.", False), ("Two.", False)]) == "One.\n\nTwo."
    assert rp_tool.join_chunks([]) == ""


def test_blocks_that_merely_repeat_text_are_never_merged():
    """Review minor: a refrain ending one stanza and starting the next is real
    text. Only a continuation part's overlap is removed."""
    a = "Stanza one ends with the refrain line here."
    b = "with the refrain line here. Stanza two goes on."
    assert rp_tool.join_chunks([(a, False), (b, False)]) == a + "\n\n" + b


async def test_a_converted_document_reads_its_markdown_pages(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, rp_tool)
    alice = await member(db_conn, "alice")
    await seed.seed_doc(db_conn, DOC, alice.user_id, file_name="Scan.pdf", state="indexed")
    await _chunk(db_conn, 0, 1, "# Title\n\n| a | b |\n|---|---|\n| 1 | 2 |", "page-md")
    ctx = ToolContext(alice.user_id, await doc_search.readable_doc(db_conn, DOC, alice.user_id))
    run = await _read(ctx, {"first_page": 1})
    assert run.result["pages"][0]["text"] == "# Title\n\n| a | b |\n|---|---|\n| 1 | 2 |"
    # page_count is unknown for a converted document: its last chunk's page bounds it.
    bad = await _read(ctx, {"first_page": 2}, "c2")
    assert bad.result == {"error": "This document has pages 1-1."}


async def test_a_cut_later_page_says_to_read_it_on_its_own(book):
    """Review I1: the continuation hint comes from what was returned."""
    ctx, _ = book
    small = ToolContext(ctx.user_id, ctx.doc, cfg=ChatConfig(read_pages_max_chars=30))
    run = await _read(small, {"first_page": 1, "last_page": 5})
    assert [p["page"] for p in run.result["pages"]] == [1, 2]   # page 1 whole, page 2 cut
    assert run.result["message"] == ("Page 2 was cut at the size limit: read it on its own for the rest. "
                                     "Not read: pages 2-5. Read from page 2 next.")


async def test_a_page_ending_exactly_at_the_limit_says_what_was_not_read(book):
    ctx, _ = book
    exact = ToolContext(ctx.user_id, ctx.doc, cfg=ChatConfig(read_pages_max_chars=len("Page one.")))
    run = await _read(exact, {"first_page": 1, "last_page": 3})
    assert [p["page"] for p in run.result["pages"]] == [1]
    assert run.result["message"] == "Not read: pages 2-3. Read from page 2 next."


async def test_refs_come_from_the_scope(book):
    ctx, _ = book
    run = await _read(ctx, {"first_page": 1})
    assert run.result["pages"][0]["ref"] == run.result["documents"][0]["ref"] == 1


async def test_a_converted_document_counts_trailing_pages_with_no_text(db_conn, monkeypatch):
    """Review minor: chunks_from_pages skips empty pages, so max(page) of the
    chunks can miss the last pages; doc_pages knows them."""
    shim_pool(monkeypatch, db_conn, rp_tool)
    alice = await member(db_conn, "alice")
    await seed.seed_doc(db_conn, DOC, alice.user_id, file_name="Scan.pdf", state="indexed")
    await _chunk(db_conn, 0, 1, "text", "page-md")
    for page, md in ((1, "text"), (2, "")):
        await db_conn.execute("INSERT INTO doc_pages (doc_id, page, markdown) VALUES (%s,%s,%s)",
                              (DOC, page, md))
    ctx = ToolContext(alice.user_id, await doc_search.readable_doc(db_conn, DOC, alice.user_id))
    run = await _read(ctx, {"first_page": 2})
    assert run.result["message"] == "Page 2 has no text (it may be an image)."


async def test_a_page_with_no_text_says_so(book, db_conn):
    ctx, ids = book
    await db_conn.execute("DELETE FROM doc_chunks WHERE id = %s", (ids[4],))
    run = await _read(ctx, {"first_page": 3})
    assert run.result["pages"] == [{"ref": 1, "page": 3, "text": ""}]
    assert run.result["message"] == "Page 3 has no text (it may be an image)."


def test_the_description_names_no_other_tool():
    text = json.dumps({"d": rp_tool.TOOL.spec.description, "p": rp_tool.TOOL.spec.parameters})
    for other in chat_tools.REGISTRY:
        if other is not rp_tool.TOOL:
            assert other.name not in text
    assert "3 pages" in rp_tool.TOOL.spec.description


@pytest.mark.parametrize("mode", PROFILE_MODES)
@pytest.mark.parametrize("project", [None, ProjectScope("p", "P", ())])
def test_the_spec_names_the_pages_one_call_reads_in_this_mode(mode, project):
    """The guide, analyst and open modes read 6 pages a call: the model asks for them only if it is told."""
    limit = pages_per_call_for(mode)
    ctx = ToolContext("u", doc_search.ReadableDoc(DOC, "Book", "indexed"), project=project, pages_per_call=limit)
    spec = chat_tools.tool_spec(rp_tool.TOOL, ctx)
    assert f"up to {limit} pages" in spec.description
    assert f"at most first_page + {limit - 1}" in spec.parameters["properties"]["last_page"]["description"]
    assert "saved pictures" not in spec.description
    assert chat_tools.tool_spec(rp_tool.TOOL, ctx) is spec   # the same bytes every turn: the prefix cache


async def _markdown(conn, page, text):
    await conn.execute("INSERT INTO doc_pages (doc_id, page, markdown) VALUES (%s, %s, %s)", (DOC, page, text))


@pytest.fixture
async def illustrated(book, db_conn, monkeypatch, tmp_path):
    """Page 2 shows a logo (saved picture 1), then the figure its caption calls Figure 3 (saved picture 2)."""
    monkeypatch.setenv("DOC_STORAGE_DIR", str(tmp_path))
    doc_storage.replace_figures(DOC, [b"logo", b"chart"])
    await _markdown(db_conn, 2, "![Image](figures/1.png)\n\nTable 4.2 shows the results.\n\n"
                                "Figure 3: Accuracy by year.\n\n![Image](figures/2.png)\n\nAccuracy rose to 91%.")
    # Somebody's own Markdown may name a file like ours: with no saved picture behind it, it isn't one.
    await _markdown(db_conn, 3, "Page three.\n\n![Image](figures/9.png)")
    return replace(book[0], show_figures=True)


async def test_a_page_lists_its_saved_pictures_with_the_text_beside_each(illustrated):
    run = await _read(illustrated, {"first_page": 1, "last_page": 3})
    one, two, three = run.result["pages"]
    assert "pictures" not in one and "pictures" not in three
    assert two["pictures"] == [
        {"number": 1, "text_after": "Table 4.2 shows the results."},
        {"number": 2, "text_before": "Figure 3: Accuracy by year.", "text_after": "Accuracy rose to 91%."}]
    assert "figures/" not in two["text"]
    assert "Figure 3: Accuracy by year." in illustrated.seen_text   # document text: a web query may not copy it
    assert "saved pictures" in chat_tools.tool_spec(rp_tool.TOOL, illustrated).description


async def test_pictures_are_listed_only_where_the_chat_can_show_them(illustrated):
    run = await _read(replace(illustrated, show_figures=False), {"first_page": 2})
    assert "pictures" not in run.result["pages"][0]


async def test_a_page_with_many_pictures_lists_what_fits_and_says_so(illustrated, db_conn, tmp_path):
    doc_storage.replace_figures(DOC, [b"%d" % n for n in range(60)])
    await _markdown(db_conn, 4, "\n\n".join(f"Figure {n}: {'x' * 100}\n\n![Image](figures/{n}.png)" for n in range(1, 61)))
    run = await _read(illustrated, {"first_page": 4})
    listed = run.result["pages"][0]["pictures"]
    assert 5 < len(listed) < 60 and [p["number"] for p in listed] == list(range(1, len(listed) + 1))
    assert f"Page 4 has {60 - len(listed)} more pictures that aren't listed." in run.result["message"]


async def _show(ctx, args):
    return await run_tool(ToolCall("c2", "show_figure", args), ctx, available_tools(ctx))


@pytest.mark.parametrize("args", [
    {"figure": "Figure 3"}, {"figure": "fig. 3"}, {"figure": "Figure 3: Accuracy by year."},
    {"figure": "Figure 3", "number": 3},   # the number a model guesses from the name never wins
    {"number": 2}])                        # from the page's pictures list
async def test_the_figure_shown_is_the_one_its_caption_names(illustrated, args):
    """The journey: "show me Figure 3" shows saved picture 2, with the caption beside it so the model can tell. A live
    gemma4:e4b (2026-12-28) called this with 3 at once instead of reading the page, so the tool does the matching."""
    run = await _show(illustrated, args)
    assert run.result == {"message": "Displayed picture 2.", "document": "Thesis.pdf", "page": 2,
                          "text_before": "Figure 3: Accuracy by year.", "text_after": "Accuracy rose to 91%."}
    assert run.summary["result_summary"]["media"] == {"doc": DOC, "number": 2}


async def test_a_whole_long_caption_finds_its_picture(illustrated, db_conn):
    caption = "Figure 9: " + "rain in the hills " * 20
    await _markdown(db_conn, 4, caption + "\n\n![Image](figures/1.png)")
    assert (await _show(illustrated, {"figure": caption})).result["message"] == "Displayed picture 1."


async def test_the_tool_line_names_the_figure_the_person_asked_for(illustrated):
    line = lambda run: run.summary["result_summary"]["summary_text"]
    assert line(await _show(illustrated, {"figure": "Figure 3"})) == "Displayed Figure 3 from Thesis.pdf."
    assert line(await _show(illustrated, {"number": 2})) == "Displayed picture 2 from Thesis.pdf."


@pytest.mark.parametrize("figure", ["Figure 1", "Figure 31", "Figure", "Fig", "Accuracy", "3", "Figure 4"])
async def test_a_name_no_caption_has_shows_nothing_and_says_what_to_do(illustrated, db_conn, figure):
    """"Figure 31" and "Figure 3.1" are other figures, and a sentence that mentions Figure 4 isn't its caption."""
    await _markdown(db_conn, 4, "Figure 3.1: Costs.\n\n![Image](figures/1.png)\n\nAs Figure 4 shows, costs fell.")
    run = await _show(illustrated, {"figure": figure})
    assert not run.ok and "media" not in run.summary["result_summary"]
    assert "pictures" in run.result["message"]


@pytest.mark.parametrize("page_four,want", [
    ("**Figure 3.** Costs.\n\n![Image](figures/1.png)", [(2, 2), (4, 1)]),           # the same caption on two pages
    ("Text.\n\n![Image](figures/1.png)\n\nFigure 3: Costs.\n\n![Image](figures/2.png)", [(2, 2), (4, 1)])])
async def test_a_name_that_could_mean_two_pictures_lists_them_and_shows_neither(illustrated, db_conn, page_four, want):
    await _markdown(db_conn, 4, page_four)
    run = await _show(illustrated, {"figure": "Figure 3"})
    assert not run.ok and "media" not in run.summary["result_summary"]
    assert [(p["page"], p["number"]) for p in run.result["pictures"]] == want
    assert run.result["message"].startswith("Nothing was displayed. Call this again with the number")
    assert any("Figure 3" in t for t in illustrated.seen_text)   # document text: a web query may not copy it


async def test_a_caption_whose_picture_was_not_kept_shows_no_other_picture(illustrated, db_conn):
    await _markdown(db_conn, 4, "![Image](figures/1.png)\n\nFigure 7: Costs.\n\n<!-- image -->\n\nFigure 8: Rain.\n\n"
                                "<!-- image -->")
    run = await _show(illustrated, {"figure": "Figure 8"})
    assert not run.ok and run.result["error"] == "No saved picture has that caption."


def test_chat_read_pages_max_chars_is_read_from_the_environment():
    assert load_chat_config({}).read_pages_max_chars == 12000
    assert load_chat_config({"CHAT_READ_PAGES_MAX_CHARS": "4000"}).read_pages_max_chars == 4000
    assert load_chat_config({"CHAT_READ_PAGES_MAX_CHARS": "10"}).read_pages_max_chars == 12000
