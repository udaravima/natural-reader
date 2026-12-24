"""Compact waits on the helper model, and memory helper calls run one at a time for the whole server, so a request
can wait minutes in that queue. It must not hold a pooled connection meanwhile: ten such requests would take the
whole pool of ten and every other request would wait. One person has at most one Compact running."""
import asyncio
import uuid

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport

from server.auth import deps
from server.routers import user_memory as memory_router
from server.services import user_memory

ALICE, BOB = str(uuid.uuid4()), str(uuid.uuid4())


@pytest.fixture
def compact(monkeypatch):
    """The route on stubs: `held` counts pooled connections in use; `gate` lets the helper's answer through."""
    state = {"held": 0, "held_during": [], "started": 0, "gate": asyncio.Event(), "raise": None, "user": ALICE}

    async def counting_conn():
        state["held"] += 1
        try:
            yield object()
        finally:
            state["held"] -= 1

    async def compact_scope(user_id, kind, sid, **_kw):
        state["started"] += 1
        state["held_during"].append(state["held"])
        await state["gate"].wait()
        if state["raise"]:
            raise state["raise"]
        return True, "ok"

    async def list_memories(_conn, user_id):
        assert state["held"] >= 1        # the final read does run on a connection
        return {"global": [], "for": user_id}

    monkeypatch.setattr(user_memory, "compact_scope", compact_scope)
    monkeypatch.setattr(user_memory, "list_memories", list_memories)
    app = FastAPI()
    app.dependency_overrides[deps.get_conn] = counting_conn
    app.dependency_overrides[deps.get_current_user] = lambda: deps.Principal(
        user_id=state["user"], email="alice@example.com", role="member", capabilities=frozenset({"chat"}))
    app.include_router(memory_router.router)
    state["client"] = httpx.AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False),
                                        base_url="http://t")
    return state


def _press(state):
    post = state["client"].post("/v1/me/memory/compact", json={"scopeKind": "global"})
    return asyncio.create_task(asyncio.wait_for(post, 5))     # a request that should be refused must not wait


async def _started(state, n):
    for _ in range(200):
        if state["started"] >= n:
            return
        await asyncio.sleep(0.005)
    raise AssertionError(f"only {state['started']} of {n} started")


async def test_compact_holds_no_connection_while_the_helper_works(compact):
    first = _press(compact)
    await _started(compact, 1)
    assert compact["held_during"] == [0]
    compact["gate"].set()
    res = await first
    assert res.status_code == 200
    assert res.json() == {"global": [], "for": ALICE, "compacted": True, "localSkipped": False}
    assert compact["held"] == 0


async def test_a_second_compact_by_the_same_person_is_refused_while_one_runs(compact):
    first = _press(compact)
    await _started(compact, 1)
    second = await _press(compact)
    assert second.status_code == 409
    assert second.json()["detail"]["error"] == "compacting"
    assert "already" in second.json()["detail"]["message"]
    assert compact["started"] == 1
    compact["gate"].set()
    assert (await first).status_code == 200
    assert (await _press(compact)).status_code == 200      # free again


async def test_one_persons_compact_does_not_refuse_anothers(compact):
    first = _press(compact)
    await _started(compact, 1)
    compact["user"] = BOB
    other = _press(compact)
    await _started(compact, 2)
    compact["gate"].set()
    assert [(await t).status_code for t in (first, other)] == [200, 200]


async def test_a_compact_that_fails_does_not_block_the_next(compact):
    compact["gate"].set()
    compact["raise"] = RuntimeError("helper died")
    assert (await _press(compact)).status_code == 500
    compact["raise"] = None
    assert (await _press(compact)).status_code == 200
