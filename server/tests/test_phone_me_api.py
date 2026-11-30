"""/v1/auth/me/phone (spec 5.4; Task 6): a person's own phone id and PIN. A PIN is a credential: it needs a signed-in
session (a token is refused, a full-access one too), and it is never in a response body or a log line."""
import logging

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport

from server.auth import deps
from server.auth.sessions import create_session
from server.auth.tokens import create_token
from server.routers import phone_me
from server.tests.test_auth_deps import _app as _auth_app, _get as _auth_get
from server.tests.test_project_members import _user

URL = "/v1/auth/me/phone"


def _real_auth_app(db_conn):
    """The phone router behind the REAL credential check (no get_current_user override), on the test's connection."""
    app = FastAPI()

    async def _conn():
        yield db_conn
    app.dependency_overrides[deps.get_conn] = _conn
    app.include_router(phone_me.router)
    return app


@pytest.fixture
async def session_client(db_conn, monkeypatch):
    """A client signed in with a session cookie, as the browser is."""
    monkeypatch.setenv("AUTH_ENABLED", "true")
    uid = await _user(db_conn, "me-session")
    raw = await create_session(db_conn, uid)
    async with httpx.AsyncClient(transport=ASGITransport(app=_real_auth_app(db_conn)), base_url="http://t",
                                 cookies={deps.COOKIE_NAME: raw}) as c:
        yield c


@pytest.fixture
async def token_client(db_conn, monkeypatch):
    """A client holding a FULL-ACCESS personal access token: the strongest token there is."""
    monkeypatch.setenv("AUTH_ENABLED", "true")
    uid = await _user(db_conn, "me-token")
    _, raw = await create_token(db_conn, uid, "cli")
    async with httpx.AsyncClient(transport=ASGITransport(app=_real_auth_app(db_conn)), base_url="http://t",
                                 headers={"Authorization": f"Bearer {raw}"}) as c:
        yield c


async def test_get_assigns_an_id_and_never_says_locked(session_client):
    r = await session_client.get(URL)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"phoneId", "pinSet", "pinSetAt"}
    assert len(body["phoneId"]) == 6 and body["phoneId"].isdigit() and body["pinSet"] is False and body["pinSetAt"] is None
    assert (await session_client.get(URL)).json()["phoneId"] == body["phoneId"]


async def test_setting_a_pin(session_client):
    r = await session_client.put(f"{URL}/pin", json={"pin": "1357"})
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"phoneId", "pinSet", "pinSetAt"} and body["pinSet"] is True and body["pinSetAt"]
    assert "1357" not in r.text
    assert (await session_client.get(URL)).json()["pinSet"] is True


@pytest.mark.parametrize("pin, error", [("123", "pin_length"), ("123456789", "pin_length"), ("12a4", "pin_length"),
                                        ("١٢٣٤", "pin_length"), ("5678", "pin_weak"), ("0000", "pin_weak")])
async def test_a_bad_pin_is_refused_with_its_reason_and_never_echoed(session_client, pin, error):
    r = await session_client.put(f"{URL}/pin", json={"pin": pin})
    assert r.status_code == 422
    assert r.json()["detail"]["error"] == error
    assert pin not in r.text
    assert (await session_client.get(URL)).json()["pinSet"] is False


async def test_the_refusal_words(session_client):
    length = (await session_client.put(f"{URL}/pin", json={"pin": "12"})).json()["detail"]["message"]
    weak = (await session_client.put(f"{URL}/pin", json={"pin": "1234"})).json()["detail"]["message"]
    assert length == "A PIN is 4 to 8 digits."
    assert weak == "Pick a PIN that isn't one digit repeated or a straight run like 1234."


@pytest.mark.parametrize("content", [
    b'{"pin": 1234}', b'{"pin": null}', b'{"pin": ["1234"]}', b'["1234"]', b'"1234"', b'1234', b'{"pin": "1234", "x": 1}',
    b'{"pin": 1234', b'', b'{"x": "1234"}', b'1234 not json'])
async def test_a_malformed_body_is_answered_without_the_pin(session_client, content):
    """FastAPI's own 422 quotes the input back. A PIN-shaped value must not come back in any body, valid JSON or not."""
    r = await session_client.put(f"{URL}/pin", content=content, headers={"Content-Type": "application/json"})
    assert r.status_code == 422
    assert "1234" not in r.text
    assert r.json()["detail"] == {"error": "pin_length", "message": "A PIN is 4 to 8 digits."}
    assert (await session_client.get(URL)).json()["pinSet"] is False


async def test_a_token_cannot_set_a_pin(token_client):
    r = await token_client.put(f"{URL}/pin", json={"pin": "1357"})
    assert r.status_code == 403
    assert r.json()["detail"] == {"error": "session_required", "message": "Sign in to the app to change your phone PIN."}
    assert "1357" not in r.text


async def test_a_token_cannot_read_or_remove_either(token_client):
    for r in (await token_client.get(URL), await token_client.delete(f"{URL}/pin")):
        assert r.status_code == 403 and r.json()["detail"]["error"] == "session_required"


async def test_no_credential_is_401(db_conn):
    async with httpx.AsyncClient(transport=ASGITransport(app=_real_auth_app(db_conn)), base_url="http://t") as c:
        assert (await c.get(URL)).status_code == 401


async def test_remove_pin(session_client):
    await session_client.put(f"{URL}/pin", json={"pin": "1357"})
    before = (await session_client.get(URL)).json()
    r = await session_client.delete(f"{URL}/pin")
    assert r.status_code == 200
    assert r.json() == {"phoneId": before["phoneId"], "pinSet": False, "pinSetAt": None}


async def test_a_pin_is_never_logged(session_client, caplog):
    caplog.set_level(logging.DEBUG)
    for path_pin in ("86420975", "2468", "00"):
        await session_client.put(f"{URL}/pin", json={"pin": path_pin})
    await session_client.put(f"{URL}/pin", content=b'{"pin": 86420975}', headers={"Content-Type": "application/json"})
    assert "86420975" not in caplog.text


# ---- Principal.via: how the credential reached us ----

async def test_via_is_session_for_a_cookie_and_token_for_a_bearer(db_conn, monkeypatch):
    from fastapi import Depends
    monkeypatch.setenv("AUTH_ENABLED", "true")
    app = _auth_app(db_conn)

    @app.get("/via")
    async def via(p: deps.Principal = Depends(deps.get_current_user)):
        return {"via": p.via}
    uid = await _user(db_conn, "via-user")
    cookie = await create_session(db_conn, uid)
    _, raw = await create_token(db_conn, uid, "cli")
    assert (await _auth_get(app, "/via", {"Cookie": f"{deps.COOKIE_NAME}={cookie}"})).json() == {"via": "session"}
    assert (await _auth_get(app, "/via", {"Authorization": f"Bearer {raw}"})).json() == {"via": "token"}


async def test_the_dev_bypass_counts_as_a_session(db_conn, monkeypatch):
    from fastapi import Depends
    monkeypatch.setenv("AUTH_ENABLED", "false")
    monkeypatch.setenv("HOST", "127.0.0.1")
    app = _auth_app(db_conn)

    @app.get("/via")
    async def via(p: deps.Principal = Depends(deps.get_current_user)):
        return {"via": p.via}
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost:8000") as c:
        assert (await c.get("/via")).json() == {"via": "session"}
