"""Offline first-request context benchmark. Run with python -m scripts.bench_chat_context.

No inference, database, web or user documents. The size estimate counts message
text and compact tool definitions at four characters per token. It excludes
provider formatting, special tokens and subsequent tool calls.
"""
import asyncio
import json
import math
import statistics
import time
from dataclasses import asdict
from datetime import datetime, timezone

from server.chat.config import ChatConfig
from server.chat.context import TurnInput, build_context
from server.chat.project_map import build_map
from server.chat.project_scope import ProjectScope, ScopeDoc
from server.chat.store import StoredMessage
from server.chat.tools import ToolContext, available_tools, tool_spec
from server.services.doc_search import ReadableDoc


async def measure(files, pairs, window, selected):
    cfg = ChatConfig(prefetch="off")
    docs = []
    for i in range(files):
        name = f"Course-{i % 5}/module-{i:03}/labs/starter/Guide.md"
        doc = ReadableDoc(f"{i:064x}", name, "indexed", 12)
        docs.append(ScopeDoc(i + 1, doc, name, False))
    scope = ProjectScope(None if selected else "course", "Courses", tuple(docs), selected=selected)
    history = []
    for i in range(pairs):
        history.append(StoredMessage(f"u{i}", "user", f"What does lab {i} require?", []))
        history.append(StoredMessage(f"a{i}", "assistant", "Check the timing diagram and the log. " * 20, []))
    question = "Give a short briefing with linked evidence and flag conflicting requirements."
    timings = []
    for run in range(55):
        start = time.perf_counter()
        mapping = build_map(scope, {}, cfg.project_map_chars)
        ctx = ToolContext("reader", None, cfg, project=scope, map_shortened=mapping.shortened)
        tools = tuple(t for t in available_tools(ctx) if t.source == "document")
        turn = TurnInput(user_id="reader", text=question, attachments=(), doc=None, timezone="UTC",
                         pins=[], history=history, window=window, now=datetime(2026, 1, 1, tzinfo=timezone.utc),
                         tools=tools, tool_ctx=ctx, scope=scope.docs, project_map=mapping.text)
        result = await build_context(turn, cfg)
        if run >= 5:
            timings.append((time.perf_counter() - start) * 1000)
    specs = json.dumps([asdict(tool_spec(t, ctx)) for t in tools], separators=(",", ":"), ensure_ascii=False)
    chars = sum(len(m.content) for m in result.messages)
    estimate = math.ceil((chars + len(specs)) / 4)
    remaining = window - cfg.reply_reserve_tokens - estimate
    assert result.messages[-1].content == question
    print(f"{'selected' if selected else 'single':8} {files=:3} {pairs=:3} {window=:5} "
          f"map={len(mapping.text):5} retained={(len(result.messages)-2)//2:3} "
          f"estimated_tokens={estimate:5} spare={remaining:6} "
          f"p50={statistics.median(timings):.2f}ms p95={sorted(timings)[47]:.2f}ms")


async def main():
    for case in [(8, 0, 8192, False), (50, 40, 8192, True), (250, 150, 32768, True),
                 (250, 0, 8192, False), (250, 40, 8192, False)]:
        await measure(*case)


if __name__ == "__main__":
    asyncio.run(main())
