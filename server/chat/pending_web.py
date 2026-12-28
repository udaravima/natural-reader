"""Turn-owned web searches. Only the orchestrator publishes results and updates history."""
from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

from ..llm.types import Message, ToolCall
from .tools import ToolRun, result_text

# Most local lookups complete without spending another inference step.
GRACE_SECONDS = 0.35
INTERIM_RULE = (
    "A web search is still pending. Do only independent work in this step, such as checking the document "
    "or explaining background. Never guess search findings, repeat the search or give the final answer. "
    "If everything depends on the search, return no text. Results will be supplied automatically next step."
)
# What stands in the search's place until its result does. The rule is here, in the app's own field, and not in the system
# message: everything before it stays the same bytes, so a provider's prefix cache survives the step.
PENDING = result_text({"status": "pending", "message": INTERIM_RULE})


@dataclass
class Search:
    event_id: str
    task: asyncio.Task[ToolRun]
    started: float
    summary: dict
    history: dict
    position: int
    approved: bool
    last_round: bool


class PendingWeb:
    def __init__(self):
        self.searches: list[Search] = []
        self.assistant_index = 0
        self.overlapped = False

    def start(self, call: ToolCall, event_id: str, work, state, messages: list[Message], *, approved=False, last_round=False):
        summary = dict(name=call.name, arguments=call.arguments, result_summary=None,
                       offset=len(state.content.encode("utf-16-le")) // 2,
                       thinkingOffset=len(state.thinking.encode("utf-16-le")) // 2)
        state.tool_calls.append(summary)
        history = dict(id=call.id, name=call.name, arguments=call.arguments,
                       hot_result='{"status":"interrupted"}', cold_digest='{"status":"interrupted"}')
        self.searches.append(Search(event_id, asyncio.create_task(work), time.monotonic(), summary, history,
                                    len(messages), approved, last_round))
        messages.append(Message("tool", PENDING, tool_call_id=call.id, name=call.name))
        return history

    async def slow(self):
        if self.overlapped or not self.searches:
            return False
        _, unfinished = await asyncio.wait([s.task for s in self.searches], timeout=GRACE_SECONDS)
        self.overlapped = bool(unfinished)
        return self.overlapped

    async def close(self):
        tasks = [s.task for s in self.searches]
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
