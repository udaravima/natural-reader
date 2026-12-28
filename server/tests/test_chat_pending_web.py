"""Gate the search on observable progress, not wall-clock timing."""
import asyncio
import dataclasses
import json

import pytest

from server.chat import orchestrator, pending_web
from server.chat.config import ChatConfig
from server.chat.tools import web_search as ws_tool
from server.llm.types import Finish, ToolCall, ToolCallReady, Usage
from server.services import web_search as service
from server.tests.chat_harness import FakeRouter, member, reply
from server.tests.test_chat_orchestrator import _start, _msg, conn, fake_web_search  # noqa: F401


def call(*calls):
    return [*(ToolCallReady(c) for c in calls), Usage(5, 2), Finish("tool_calls")]


SEARCH = ToolCall("search", "web_search", {"query": "news"})
CLOCK = ToolCall("clock", "current_time", {})


@pytest.fixture
def gate(monkeypatch):
    monkeypatch.setenv("CHAT_WEB_SEARCH", "auto")
    monkeypatch.setattr(service, "SEARXNG_URL", "http://example.test")
    monkeypatch.setattr(pending_web, "GRACE_SECONDS", 0.01)
    started, release, done = asyncio.Event(), asyncio.Event(), asyncio.Event()

    async def slow(query, count):
        started.set()
        try:
            await release.wait()
            return await fake_web_search(query, count)
        finally:
            done.set()

    monkeypatch.setattr(ws_tool, "web_search", slow)
    return started, release, done


async def stream(conn, steps, approved=False):
    claim, req = await _start(await member(conn, "alice"))
    req = dataclasses.replace(req, interactive=True, web_query="news" if approved else None)
    router = FakeRouter(steps=steps)
    events = orchestrator.run_turn(req, claim, router=router, cfg=ChatConfig(), deployment_budget=None)
    return events, router, claim


@pytest.mark.parametrize("approved", [True, False])
async def test_slow_web_can_write_before_search_finishes(conn, gate, monkeypatch, approved):
    if approved:
        monkeypatch.setenv("CHAT_WEB_SEARCH", "ask")
    started, release, done = gate
    steps = [] if approved else [call(SEARCH)]
    steps += [reply("Independent background."), reply("Verified answer.")]
    events, router, claim = await stream(conn, steps, approved)
    outputs = []
    async with asyncio.timeout(4):
        async for event in events:
            if event.get("delta") == "Independent background.":
                assert started.is_set() and not done.is_set()
                release.set()
            if event["type"] == "tool-output-available":
                outputs.append(event)
    assert done.is_set() and len(outputs) == 1
    interim, final = router.calls[-2:]
    pending = json.loads(interim["messages"][-1].content)
    assert pending == {"status": "pending", "message": pending_web.INTERIM_RULE}
    # The same system message and tools as the steps around it: a change there makes a local model read the whole
    # prompt again (8.8 s against 0.7 s for 2,000 tokens on a CPU, 2026-12-28).
    assert interim["messages"][0] == final["messages"][0]
    assert interim["tools"] == final["tools"]
    assert "pending" not in "".join(m.content for m in final["messages"][1:])
    assert final["messages"][0].role == "system"
    assert "Independent background." in final["messages"][-2].content
    assert json.loads(final["messages"][-1].content)["results"][0]["n"] == 1
    assert ("web_search" in final["tools"]) != approved
    status, _, content, _, tools, _, _ = await _msg(conn, claim.turn_id)
    assert status == "complete" and content == "Independent background.\n\nVerified answer."
    assert len(tools) == 1 and tools[0]["offset"] == 0 and tools[0]["result_summary"]["ok"]


@pytest.mark.parametrize("same_batch", [True, False])
async def test_independent_call_does_not_wait(conn, gate, same_batch):
    started, release, done = gate
    steps = [call(SEARCH, CLOCK)] if same_batch else [call(SEARCH), call(CLOCK)]
    events, router, claim = await stream(conn, steps + [reply("Answer")])
    async with asyncio.timeout(4):
        async for event in events:
            if event["type"] == "tool-output-available" and event["toolCallId"] == "clock":
                assert started.is_set() and not done.is_set()
                release.set()
    assert done.is_set()
    assert [t["name"] for t in (await _msg(conn, claim.turn_id))[4]] == ["web_search", "current_time"]
    assert any("example.com" in m.content for m in router.calls[-1]["messages"] if m.role == "tool")


@pytest.mark.parametrize("again", [
    call(dataclasses.replace(SEARCH, id="again", arguments={"query": "more news"})),
    reply('{"name": "web_search", "arguments": {"query": "more news"}}'),   # a small model writes the call as text
    call(ToolCall("ask", "ask_user", {"question": "Which news?"}))])         # nor is anything the person would act on
async def test_a_call_that_must_wait_for_the_search_is_neither_run_nor_shown(conn, gate, monkeypatch, again):
    started, release, done = gate
    router_calls = []
    events, router, claim = await stream(conn, [call(SEARCH), again, reply("Answer")])
    stream_chat = router.stream_chat

    def spy(*args, **kwargs):   # the search ends once the waiting step has been asked for
        router_calls.append(args)
        if len(router_calls) == 2:
            asyncio.get_running_loop().call_later(0.05, release.set)
        return stream_chat(*args, **kwargs)

    monkeypatch.setattr(router, "stream_chat", spy)
    async with asyncio.timeout(4):
        seen = [e async for e in events]
    assert {"web_search", "ask_user"} <= set(router.calls[1]["tools"]) and len(router.calls) == 3
    assert [e["toolName"] for e in seen if e["type"] == "tool-input-available"] == ["web_search"]
    status, _, content, _, tools, _, _ = await _msg(conn, claim.turn_id)
    assert (status, content) == ("complete", "Answer") and len(tools) == 1


async def test_stop_cancels_search(conn, gate):
    started, _, done = gate
    events, _, claim = await stream(conn, [call(SEARCH), reply("Background")])
    async with asyncio.timeout(4):
        async for event in events:
            if event.get("delta") == "Background":
                assert started.is_set()
                await events.aclose()
                break
    assert done.is_set()
    assert (await _msg(conn, claim.turn_id))[0] == "aborted"


async def test_fast_search_skips_extra_step(conn, gate):
    gate[1].set()
    events, router, _ = await stream(conn, [call(SEARCH), reply("Complete")])
    assert [e async for e in events][-1]["type"] == "finish"
    assert len(router.calls) == 2
    assert "example.com" in router.calls[-1]["messages"][-1].content


async def test_reused_call_id_and_failure_while_doing_independent_work(conn, gate, monkeypatch):
    started, release, _ = gate

    async def unavailable(query, count):
        started.set()
        await release.wait()
        raise TimeoutError()

    monkeypatch.setattr(ws_tool, "web_search", unavailable)
    clock = dataclasses.replace(CLOCK, id=SEARCH.id)
    events, router, claim = await stream(conn, [call(SEARCH), call(clock), reply("No web results.")])
    ids = {}
    async with asyncio.timeout(4):
        async for event in events:
            if event["type"] == "tool-input-available":
                ids[event["toolName"]] = event["toolCallId"]
            if event["type"] == "tool-output-available":
                assert event["toolCallId"] == ids["current_time"] != ids["web_search"]
                release.set()
            if event["type"] == "tool-output-error":
                assert event["toolCallId"] == ids["web_search"]
    status, _, _, _, tools, _, _ = await _msg(conn, claim.turn_id)
    assert status == "complete" and "error" in tools[0]["result_summary"] and tools[1]["result_summary"]["ok"]
    assert any("TimeoutError" in m.content for m in router.calls[-1]["messages"])
