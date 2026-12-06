"""GET /v1/settings/diagrams: the label style every signed-in browser draws mermaid diagrams with."""
from __future__ import annotations

import pytest
from fastapi import FastAPI

from server.auth import deps
from server.routers import settings as settings_router
from server.services import console_settings, deployment_settings
from server.tests.test_chat_options import _client, _principal


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch):
    monkeypatch.delenv("DIAGRAM_HTML_LABELS", raising=False)
    console_settings._warned.clear()


def _app(db_conn, principal=None):
    app = FastAPI()

    async def _conn():
        yield db_conn

    app.dependency_overrides[deps.get_conn] = _conn
    if principal is not None:
        app.dependency_overrides[deps.get_current_user] = lambda: principal
    app.include_router(settings_router.router)
    return app


async def test_diagrams_needs_a_signed_in_user(db_conn):
    async with _client(_app(db_conn)) as c:
        assert (await c.get("/v1/settings/diagrams")).status_code in (401, 403)


async def test_a_member_reads_plain_labels_by_default(db_conn):
    member = await _principal(db_conn, "m1", "m@x.io", "member")
    async with _client(_app(db_conn, member)) as c:
        r = await c.get("/v1/settings/diagrams")
    assert r.status_code == 200 and r.json() == {"html_labels": False}


async def test_the_route_follows_the_console_then_the_env(db_conn, monkeypatch):
    member = await _principal(db_conn, "m1", "m@x.io", "member")
    monkeypatch.setenv("DIAGRAM_HTML_LABELS", "true")
    async with _client(_app(db_conn, member)) as c:
        assert (await c.get("/v1/settings/diagrams")).json() == {"html_labels": True}
        await console_settings.save(db_conn, deployment_settings.SECTION, {"diagram_html_labels": False},
                                    updated_by=member.user_id)
        assert (await c.get("/v1/settings/diagrams")).json() == {"html_labels": False}
