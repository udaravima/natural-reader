"""The step-timings switch (Admin → Deployment → Log step timings): run_turn writes one INFO line per model step and
one per turn while it is on, nothing while it is off, and never a word of what anyone wrote."""
from __future__ import annotations

import dataclasses
import logging
import re

import pytest

from server.auth.users import SEED_ADMIN_ID
from server.chat import context as ctx_mod
from server.chat import orchestrator, store
from server.chat.config import ChatConfig
from server.chat.orchestrator import run_turn
from server.chat.tools import search_documents as sd_tool
from server.chat.tools import web_search as ws_tool
from server.llm.types import Finish, ProviderTimeout, ReasoningDelta, TextDelta, ToolCall, ToolCallReady, Usage
from server.services import console_settings, deployment_settings
from server.tests.chat_harness import FakeRouter, member, shim_pool
from server.tests.test_chat_orchestrator import _start

MARKER = "zebra-quartz-4471"   # stands for anything a person or a tool wrote: it must reach no log line

STEP = re.compile(r"^timing chat step session=(\S+) turn=(\S+) step=(\d+) model=(\S+) first_ms=(\d+|-) "
                  r"step_ms=(\d+) finish=(\S+) tools=(\S+)$")
TURN = re.compile(r"^timing chat turn session=(\S+) turn=(\S+) status=(\S+) setup_ms=(\d+) "
                  r"(?:web_search_ms=(\d+) (?:web_search=failed )?)?context_ms=(\d+) steps=(\d+) total_ms=(\d+)$")


@pytest.fixture
def conn(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, store, orchestrator, ctx_mod, sd_tool)
    monkeypatch.setenv("CHAT_WEB_SEARCH", "auto")
    return db_conn


async def _switch(conn, on: bool) -> None:
    await console_settings.save(conn, deployment_settings.SECTION, {"step_timings": on}, updated_by=SEED_ADMIN_ID)


async def _turn(conn, router, *, text="Hi", sid="s-1", cfg=ChatConfig(max_tool_rounds=2)):
    user = await member(conn, "alice")
    claim, req = await _start(user, text=text, sid=sid)
    events = [e async for e in run_turn(req, claim, router=router, cfg=cfg, deployment_budget=None)]
    return events, claim


def _timing(caplog) -> list[logging.LogRecord]:
    return [r for r in caplog.records if r.getMessage().startswith("timing ")]


async def test_off_by_default_a_turn_logs_no_timing_lines(conn, caplog):
    caplog.set_level(logging.DEBUG)   # not even DEBUG lines
    await _turn(conn, FakeRouter(steps=[[TextDelta("Hello."), Usage(1, 1), Finish("stop")]]))
    assert _timing(caplog) == []
    assert not [r for r in caplog.records if "timing" in r.getMessage()]


async def test_on_a_plain_turn_logs_one_step_line_and_one_turn_line_at_info(conn, caplog):
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    _, claim = await _turn(conn, FakeRouter(steps=[[TextDelta("Hello."), Usage(1, 1), Finish("stop")]]))
    lines = _timing(caplog)
    assert [r.levelno for r in lines] == [logging.INFO, logging.INFO]
    step = STEP.match(lines[0].getMessage())
    assert step, lines[0].getMessage()
    assert step.groups()[:4] == ("s-1", claim.turn_id, "1", "ollama:m")
    assert (step[7], step[8]) == ("stop", "-")
    turn = TURN.match(lines[1].getMessage())
    assert turn, lines[1].getMessage()
    assert (turn[1], turn[2], turn[3], turn[5], turn[7]) == ("s-1", claim.turn_id, "complete", None, "1")
    assert int(turn[8]) >= int(step[6]) >= int(step[5]) >= 0
    assert int(turn[8]) >= int(turn[4]) + int(turn[6])


async def test_a_tool_round_logs_two_step_lines_with_the_tool_and_no_text(conn, caplog, monkeypatch):
    async def fake_web_search(query, count):
        return {"query": query, "results": [{"title": MARKER, "url": "https://example.com", "summary": MARKER}]}

    monkeypatch.setattr(ws_tool, "web_search", fake_web_search)
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    router = FakeRouter(steps=[
        [ReasoningDelta(f"thinking about {MARKER}"),
         ToolCallReady(ToolCall("c1", "web_search", {"query": f"news {MARKER}"})), Usage(5, 2), Finish("tool_calls")],
        [TextDelta(f"Here is {MARKER}."), Usage(20, 4), Finish("stop")]])
    await _turn(conn, router, text=f"What about {MARKER}?")
    lines = [r.getMessage() for r in _timing(caplog)]
    assert len(lines) == 3, lines
    first, second, turn = STEP.match(lines[0]), STEP.match(lines[1]), TURN.match(lines[2])
    assert first and second and turn, lines
    assert (first[3], first[7]) == ("1", "tool_calls") and re.fullmatch(r"web_search=\d+", first[8])
    assert (second[3], second[7], second[8]) == ("2", "stop", "-")
    assert turn[7] == "2"
    # Nothing anyone wrote, at any level: the question, the reasoning, the tool's query and result, the answer.
    assert not [r.getMessage() for r in caplog.records if MARKER in r.getMessage()]


async def test_an_approved_web_search_is_timed_on_the_turn_line(conn, caplog, monkeypatch):
    async def fake_web_search(query, count):
        return {"query": query, "results": [{"title": "t", "url": "https://example.com", "summary": "s"}]}

    monkeypatch.setattr(ws_tool, "web_search", fake_web_search)
    monkeypatch.setattr("server.services.web_search.SEARXNG_URL", "http://searx.test")
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    user = await member(conn, "alice")
    claim, req = await _start(user, text="Any news?")
    req = dataclasses.replace(req, web_query=f"news {MARKER}")
    _ = [e async for e in run_turn(req, claim, router=FakeRouter(), cfg=ChatConfig(), deployment_budget=None)]
    turn = TURN.match(_timing(caplog)[-1].getMessage())
    assert turn and turn[5] is not None and int(turn[5]) >= 0
    assert not [r.getMessage() for r in caplog.records if MARKER in r.getMessage()]


async def test_an_approved_web_search_that_fails_is_marked_failed_on_the_turn_line(conn, caplog, monkeypatch):
    # A search engine that is down answers fast: unmarked, the failure would read as a quick success.
    async def down(query, count):
        raise ConnectionError(f"no route for {MARKER}")

    monkeypatch.setattr(ws_tool, "web_search", down)
    monkeypatch.setattr("server.services.web_search.SEARXNG_URL", "http://searx.test")
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    user = await member(conn, "alice")
    claim, req = await _start(user, text="Any news?")
    req = dataclasses.replace(req, web_query=f"news {MARKER}")
    _ = [e async for e in run_turn(req, claim, router=FakeRouter(), cfg=ChatConfig(), deployment_budget=None)]
    line = _timing(caplog)[-1].getMessage()
    turn = TURN.match(line)
    assert turn and turn[5] is not None, line
    assert " web_search=failed context_ms=" in line
    assert not [r.getMessage() for r in caplog.records if MARKER in r.getMessage()]


async def test_an_approved_web_search_that_works_is_not_marked_failed(conn, caplog, monkeypatch):
    async def fake_web_search(query, count):
        return {"query": query, "results": [{"title": "t", "url": "https://example.com", "summary": "s"}]}

    monkeypatch.setattr(ws_tool, "web_search", fake_web_search)
    monkeypatch.setattr("server.services.web_search.SEARXNG_URL", "http://searx.test")
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    user = await member(conn, "alice")
    claim, req = await _start(user, text="Any news?")
    req = dataclasses.replace(req, web_query="news")
    _ = [e async for e in run_turn(req, claim, router=FakeRouter(), cfg=ChatConfig(), deployment_budget=None)]
    assert "failed" not in _timing(caplog)[-1].getMessage()


async def test_a_tool_the_model_ran_that_fails_is_marked_failed_in_its_step(conn, caplog, monkeypatch):
    async def down(query, count):
        raise ConnectionError(f"no route for {MARKER}")

    monkeypatch.setattr(ws_tool, "web_search", down)
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    router = FakeRouter(steps=[
        [ToolCallReady(ToolCall("c1", "web_search", {"query": "news"})), Usage(5, 2), Finish("tool_calls")],
        [TextDelta("It failed."), Usage(1, 1), Finish("stop")]])
    await _turn(conn, router)
    step = STEP.match(_timing(caplog)[0].getMessage())
    assert step and re.fullmatch(r"web_search=\d+:failed", step[8]), step and step[8]
    assert not [r.getMessage() for r in caplog.records if MARKER in r.getMessage()]


async def test_a_tool_name_the_model_made_up_is_logged_as_other(conn, caplog):
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    router = FakeRouter(steps=[
        [ToolCallReady(ToolCall("c1", MARKER, {})), Usage(5, 2), Finish("tool_calls")],
        [TextDelta("Done."), Usage(1, 1), Finish("stop")]])
    await _turn(conn, router)
    step = STEP.match(_timing(caplog)[0].getMessage())
    assert step and re.fullmatch(r"other=\d+:failed", step[8])   # an unknown tool is an error result
    assert not [r.getMessage() for r in caplog.records if MARKER in r.getMessage()]


async def test_a_turn_that_fails_still_logs_its_step_and_turn(conn, caplog):
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    await _turn(conn, FakeRouter(steps=[([TextDelta("Hal")], ProviderTimeout())]))
    lines = [r.getMessage() for r in _timing(caplog)]
    assert len(lines) == 2, lines
    assert STEP.match(lines[0])[7] == "error"
    assert TURN.match(lines[1])[3] == "error"


async def test_a_turn_stopped_mid_step_logs_it_as_aborted_not_error(conn, caplog):
    """A Stop in the browser, or a caller cutting in, closes the stream mid-step: that is not a provider failure."""
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    user = await member(conn, "alice")
    claim, req = await _start(user)
    router = FakeRouter(steps=[[TextDelta("Hal"), TextDelta("f way"), Usage(1, 1), Finish("stop")]])
    events = run_turn(req, claim, router=router, cfg=ChatConfig(), deployment_budget=None)
    async for e in events:
        if e["type"] == "text-delta":
            break
    await events.aclose()
    lines = [r.getMessage() for r in _timing(caplog)]
    assert len(lines) == 2, lines
    assert STEP.match(lines[0])[7] == "aborted" and TURN.match(lines[1])[3] == "aborted"


async def test_a_step_with_no_output_logs_first_ms_as_a_dash(conn, caplog):
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    await _turn(conn, FakeRouter(steps=[[Usage(1, 0), Finish("stop")]]))
    step = STEP.match(_timing(caplog)[0].getMessage())
    assert step and step[5] == "-" and step[7] == "stop"


async def test_a_text_tool_call_recovered_from_the_reply_is_a_tool_calls_step(conn, caplog):
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    router = FakeRouter(steps=[[TextDelta('{"name": "current_time", "arguments": {}}'), Usage(5, 2), Finish("stop")],
                               [TextDelta("It is noon."), Usage(1, 1), Finish("stop")]])
    await _turn(conn, router)
    first = STEP.match(_timing(caplog)[0].getMessage())
    assert first and first[7] == "tool_calls" and re.fullmatch(r"current_time=\d+", first[8])


async def test_an_offers_answer_step_that_fails_is_an_error_step_in_a_complete_turn(conn, caplog, monkeypatch):
    """The model offered a web search and wrote nothing; its answer step then fails. The turn still ends with the
    offer (complete), but the step says what happened to it."""
    monkeypatch.delenv("CHAT_WEB_SEARCH", raising=False)        # "ask": the model offers instead of searching
    monkeypatch.setattr("server.services.web_search.SEARXNG_URL", "http://searx.test")
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    offer = {"query": "RHEL 9 packages", "reason": "The documents don't cover RHEL."}
    router = FakeRouter(steps=[[ToolCallReady(ToolCall("o1", "offer_web_search", offer)), Usage(5, 5),
                                Finish("tool_calls")],
                               ([TextDelta("The documents don't ")], ProviderTimeout())])
    events, _ = await _turn(conn, router)
    assert events[-2]["type"] == "data-web-offer"
    lines = [r.getMessage() for r in _timing(caplog)]
    assert len(lines) == 3, lines
    assert re.fullmatch(r"offer_web_search=\d+", STEP.match(lines[0])[8])
    assert STEP.match(lines[1])[7] == "error" and TURN.match(lines[2])[3] == "complete"


async def test_a_toggle_applies_from_the_next_turn(conn, caplog):
    caplog.set_level(logging.INFO)
    await _turn(conn, FakeRouter(), sid="s-1")
    assert _timing(caplog) == []
    await _switch(conn, True)
    await _turn(conn, FakeRouter(), sid="s-2")
    assert [r.getMessage().split()[2] for r in _timing(caplog)] == ["step", "turn"]
    caplog.clear()
    await _switch(conn, False)
    await _turn(conn, FakeRouter(), sid="s-3")
    assert _timing(caplog) == []


async def test_an_unreadable_switch_means_off_and_the_turn_goes_on(conn, caplog, monkeypatch):
    async def broken(_conn, env=None):
        raise RuntimeError("db down")

    monkeypatch.setattr(deployment_settings, "step_timings", broken)
    caplog.set_level(logging.INFO)
    events, _ = await _turn(conn, FakeRouter())
    assert events[-1]["type"] == "finish" and _timing(caplog) == []


async def test_a_reply_of_only_a_control_token_is_a_dropped_step_and_its_retry_has_its_own_line(conn, caplog):
    await _switch(conn, True)
    caplog.set_level(logging.INFO)
    router = FakeRouter(steps=[
        [TextDelta("<|tool_response>"), Usage(3, 1), Finish("stop")],
        [TextDelta("Hello."), Usage(3, 1), Finish("stop")]])
    await _turn(conn, router)
    lines = [r.getMessage() for r in _timing(caplog)]
    assert len(lines) == 3, lines
    first, second, turn = STEP.match(lines[0]), STEP.match(lines[1]), TURN.match(lines[2])
    assert first and second and turn, lines
    assert (first[3], first[7], first[8]) == ("1", "dropped", "-")
    assert (second[3], second[7]) == ("2", "stop")
    assert (turn[3], turn[7]) == ("complete", "2")
