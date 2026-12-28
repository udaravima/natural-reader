"""Chat media works without a real GPU or provider account."""
import asyncio
import base64
import json
from dataclasses import replace

import httpx
import pytest
from fastapi import FastAPI

from server.auth import deps
from server.chat import store, context, orchestrator
from server.llm.types import ToolCallReady, ToolCall, TextDelta, Finish
from server.routers import media
from server.services import chat_media, media_providers as providers
from server.tests.chat_harness import FakeRouter, shim_pool, member, reply
from server.tests.test_chat_orchestrator import _run

PNG = b"\x89PNG\r\n\x1a\nbytes"
CONFIG = {"studio": {"adapter": "images", "url": "http://localhost:8888", "local": True,
                     "model": "qwen", "options": {"steps": 12}}}


@pytest.fixture
async def setup(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, chat_media, store, context, orchestrator)
    monkeypatch.setenv("CHAT_MEDIA_PROVIDERS", json.dumps(CONFIG))
    alice, bob = await member(db_conn, "alice"), await member(db_conn, "bob")
    who = [replace(alice, role="admin")]
    app = FastAPI()
    app.include_router(media.router)
    app.dependency_overrides[deps.get_current_user] = lambda: who[0]
    app.dependency_overrides[deps.get_conn] = lambda: db_conn
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.put("/v1/admin/media", json={"image": "studio", "daily": 2})).status_code == 200
        who[0] = alice
        router = FakeRouter(steps=[
            [TextDelta("Here 👋"), ToolCallReady(ToolCall("g", "generate_media", {
                "kind": "image", "prompt": "a bicycle"})), Finish("tool_calls")], reply("Next paragraph.")])
        events, claim = await _run(db_conn, router, user=alice)
        assert events[-1]["type"] == "finish"
        assert events[-2]["type"] != "error"
        tool = next(t for t in router.calls[0]["specs"] if t.name == "generate_media")
        assert tool.parameters["properties"]["kind"]["enum"] == ["image"]
        result = next(e["output"] for e in events if e["type"] == "tool-output-available")
        assert result["media"]["offset"] == 7
        assert "Next paragraph." in "".join(e["delta"] for e in events if e["type"] == "text-delta")
        yield client, who, bob, "/v1/chat/media/" + result["media"]["id"], claim


async def test_render_is_separate_owner_scoped_and_seekable(setup, db_conn, monkeypatch):
    client, who, bob, url, claim = setup
    assert (await client.get(url)).json()["state"] == "offered"
    assert await chat_media.claim(db_conn) is None
    assert (await client.get("/v1/admin/media")).status_code == 403
    alice = who[0]
    who[0] = bob
    assert (await client.post(url + "/start")).status_code == 404
    assert (await client.get(url)).status_code == 404
    who[0] = alice
    assert (await client.post(url + "/start")).status_code == 200
    assert (await client.post(url + "/start")).status_code == 409
    row = await chat_media.claim(db_conn)
    assert await chat_media.claim(db_conn) is None
    gate = asyncio.Event()

    async def render(name, provider, prompt, progress):
        assert name == "studio" and prompt == "a bicycle"
        await gate.wait()
        return "image/png", PNG

    monkeypatch.setattr(providers, "render", render)
    task = asyncio.create_task(chat_media.run_job(row))
    assert (await client.get(url)).json()["state"] == "running"
    # A new message is accepted while the render is running.
    await store.begin_turn(session_id=claim.session_id, user_id=alice.user_id, model_id="ollama:m",
                           text="next", attachments=[], new_session_pins=None)
    gate.set()
    await task
    assert (await client.get(url)).json()["state"] == "ready"
    assert (await client.get(url + "/file")).content == PNG
    r = await client.get(url + "/file", headers={"Range": "bytes=1-5"})
    assert r.status_code == 206 and r.content == PNG[1:6]
    who[0] = bob
    assert (await client.get(url + "/file")).status_code == 404
    await db_conn.execute("DELETE FROM chat_sessions WHERE id=%s", (claim.session_id,))
    who[0] = alice
    assert (await client.get(url)).status_code == 404


async def test_cancel_retry_and_stale_leases(setup, db_conn, monkeypatch):
    client, _, _, url, _ = setup
    await client.post(url + "/start")
    first = await chat_media.claim(db_conn)
    await client.post(url + "/cancel")
    assert (await client.post(url + "/start")).status_code == 200
    await chat_media.claim(db_conn)

    async def late(*args):
        return "image/png", PNG

    monkeypatch.setattr(providers, "render", late)
    await chat_media.run_job(first)
    assert (await client.get(url)).json()["state"] == "running"
    await db_conn.execute("UPDATE chat_media SET heartbeat=now()-interval '4 minutes'")
    assert await chat_media.claim(db_conn) is None
    assert (await client.get(url)).json()["state"] == "failed"
    assert (await client.post(url + "/start")).status_code == 429


async def test_studio_request_and_format_guards(monkeypatch):
    def handle(req):
        assert req.url.path == "/v1/images/generations"
        assert req.headers["authorization"] == "Bearer test"
        assert json.loads(req.content) == {"prompt": "test", "model": "qwen", "steps": 12,
                                          "response_format": "b64_json", "n": 1}
        return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(PNG).decode()}]})
    client = httpx.AsyncClient
    monkeypatch.setenv("CHAT_MEDIA_KEY_studio", "test")
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(transport=httpx.MockTransport(handle), **kw))
    p = providers.Provider(**CONFIG["studio"])
    assert await providers.render("studio", p, "test", None) == ("image/png", PNG)
    with pytest.raises(providers.RenderError):
        providers.checked("image", b"<svg></svg>")
    assert not chat_media.Settings(image="studio", profiles=[]).choices("clara")


async def test_video_download_requires_matching_recipe(monkeypatch):
    calls = []
    async def handle(client, method, path, *args, **kwargs):
        calls.append((method, path, kwargs))
        if method == "POST":
            return b'{"status":"started"}'
        if path.endswith("progress"):
            return json.dumps({"phase": "completed", "video": {
                "id": "clip1", "prompt": "test", "seed": calls[0][2]["json"]["seed"]}}).encode()
        return b"1234ftypmp42"
    async def tick(seconds):
        pass
    monkeypatch.setattr(providers, "_read", handle)
    monkeypatch.setattr(asyncio, "sleep", tick)
    assert await providers._video(None, {"prompt": "test"}, None) == b"1234ftypmp42"
    assert calls[-1][1] == "/api/inference/video/gallery/clip1/file"
    with pytest.raises(providers.RenderError):
        await providers._video(None, {"prompt": "other"}, None)


async def test_media_lookup_obeys_chat_scope_and_web_consent(monkeypatch, tmp_path):
    from server.chat.tools import show_media, ToolContext
    from server.services.doc_search import ReadableDoc
    doc = ReadableDoc("d" * 64, "Guide", "indexed")
    ctx = ToolContext("u", doc, media_search=True, show_figures=True)
    monkeypatch.setattr(show_media.web, "SEARXNG_URL", "https://example.com")
    assert not show_media.SEARCH.available(ctx)
    ctx = replace(ctx, web_mode="auto")
    assert show_media.SEARCH.available(ctx)

    async def search(query, count, category):
        assert category == "images"
        return [{"title": "A", "url": "https://example.com/a.jpg"}, {"title": "B", "url": "data:bad"}]
    monkeypatch.setattr(show_media.web, "searxng_search", search)
    result = await show_media.SEARCH.execute({"kind": "image", "query": "bikes"}, ctx)
    assert result["_links"] == [{"title": "A", "url": "https://example.com/a.jpg"}]
    monkeypatch.setattr(show_media.doc_storage, "figure_path", lambda doc_id, number: tmp_path / str(number))
    (tmp_path / "1").write_bytes(PNG)

    async def nothing_beside(doc_id, number):   # test_chat_read_pages.py covers the text beside a picture
        return {}
    monkeypatch.setattr(show_media, "_where", nothing_beside)
    assert (await show_media.FIGURE.execute({"number": 1}, ctx))["_doc"] == doc.doc_id
    assert "error" in await show_media.FIGURE.execute({"number": 1, "document": 2}, ctx)
    assert not show_media.FIGURE.available(replace(ctx, doc=None))


async def test_saving_media_settings_is_logged_without_provider_names(setup, db_conn, caplog):
    client, who, _bob, _url, _claim = setup
    who[0] = replace(who[0], role="admin")

    async def lines():
        cur = await db_conn.execute("SELECT action, changes FROM admin_activity ORDER BY id")
        return await cur.fetchall()

    # the fixture's save: image off -> studio, 10 -> 2 a day; untouched fields aren't in the line
    assert await lines() == [("Settings · media", {"image": ["off", "configured"], "daily": [10, 2]})]
    assert (await client.put("/v1/admin/media", json={"image": "studio", "daily": 2})).status_code == 200
    assert len(await lines()) == 1  # nothing changed, nothing written
    caplog.set_level("INFO")
    body = {"daily": 2, "search": True, "profiles": ["a", "b"]}
    assert (await client.put("/v1/admin/media", json=body)).status_code == 200
    assert (await lines())[-1] == ("Settings · media", {
        "search": [False, True], "image": ["configured", "off"], "profiles": ["everyone", 2]})
    assert "chat_options.media" in caplog.text and "studio" not in caplog.text
    assert (await client.put("/v1/admin/media", json={**body, "profiles": ["b", "a", "b"]})).status_code == 200
    assert len(await lines()) == 2
    assert (await client.put("/v1/admin/media", json={"image": "nope"})).status_code == 422
    assert len(await lines()) == 2  # a refused save writes nothing
