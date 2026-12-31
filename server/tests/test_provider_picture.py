"""The picture of the sign-in account (the OIDC `picture` claim): copied at sign-in without holding it up, and never
over a picture the person chose or after they removed one."""
import asyncio
import gzip
import logging
import socket
from contextlib import asynccontextmanager

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from psycopg import AsyncConnection
from starlette.middleware.sessions import SessionMiddleware

from server.auth import deps
from server.auth.users import resolve_or_provision_user
from server.routers import auth as auth_router
from server.routers import profile as profile_router
from server.services import avatars
from server.services import web_search as ws
from server.tests.dbutil import apply_migrations, url_for
from server.tests.test_migration_017 import _drop, _one, _scratch_db, _user

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
PNG2 = b"\x89PNG\r\n\x1a\n" + b"\x01" * 64
OWN = b"\xff\xd8\xff\xe0" + b"\x02" * 64
URL = "https://pictures.test/ada.png"


# ---------- fetching a small file from outside ----------

@pytest.fixture
def web(monkeypatch):
    """`pictures.test` resolves to a public address, and answers what the test sets."""
    real = socket.getaddrinfo

    def lookup(host, *args, **kwargs):
        if host == "pictures.test":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        return real(host, *args, **kwargs)

    monkeypatch.setattr(ws.socket, "getaddrinfo", lookup)

    class Web:
        seen: list = []

        def answers(self, handler):
            def note(request):
                self.seen.append(request)
                return handler(request)
            monkeypatch.setattr(ws, "_client", httpx.AsyncClient(transport=httpx.MockTransport(note)))
    web = Web()
    web.seen = []
    return web


async def test_a_small_file_is_fetched_whole_whatever_its_type(web):
    web.answers(lambda r: httpx.Response(200, content=PNG, headers={"content-type": "image/png"}))
    assert await ws.fetch_file(URL, cap=len(PNG)) == PNG
    assert web.seen[0].headers["host"] == "pictures.test" and web.seen[0].url.host == "93.184.216.34"


async def test_a_file_over_the_cap_is_refused_not_cut(web):
    web.answers(lambda r: httpx.Response(200, content=PNG, headers={"content-type": "image/png"}))
    assert await ws.fetch_file(URL, cap=len(PNG) - 1) is None


async def test_a_compressed_file_is_refused(web, monkeypatch):
    """Asked for as it is; a server that compresses it anyway is refused."""
    unpacked = []
    monkeypatch.setattr(httpx.Response, "aiter_bytes", lambda self, *a: unpacked.append(self))
    packed = gzip.compress(b"\0" * 5_000_000)
    web.answers(lambda r: httpx.Response(200, headers={"content-encoding": "gzip"}, stream=httpx.ByteStream(packed)))
    assert len(packed) < 10_000 and await ws.fetch_file(URL, cap=10_000) is None
    assert unpacked == [] and web.seen[0].headers["accept-encoding"] == "identity"


async def test_a_file_that_says_it_is_too_big_is_not_read(web):
    read = []

    async def body():
        read.append(1)
        yield PNG
    web.answers(lambda r: httpx.Response(200, headers={"content-length": "5000"}, content=body()))
    assert await ws.fetch_file(URL, cap=1000) is None and read == []


@pytest.mark.parametrize("url", ["http://pictures.test/ada.png", "https://127.0.0.1/ada.png", "https://10.0.0.5/ada.png"])
async def test_a_file_comes_only_over_https_from_a_public_address(web, url):
    web.answers(lambda r: httpx.Response(200, content=PNG))
    assert await ws.fetch_file(url, cap=1000) is None and web.seen == []


@pytest.mark.parametrize("to", ["http://pictures.test/x.png", "https://127.0.0.1/x.png"])
async def test_a_redirect_is_held_to_the_same_rules(web, to):
    web.answers(lambda r: httpx.Response(302, headers={"location": to}))
    assert await ws.fetch_file(URL, cap=1000) is None and len(web.seen) == 1


async def test_a_slow_file_is_given_up(web):
    async def slow(request):
        await asyncio.sleep(5)
    web.answers(slow)
    assert await ws.fetch_file(URL, cap=1000, total_s=0.05) is None


async def test_a_failed_file_names_only_its_host_in_the_log(web, caplog):
    web.answers(lambda r: httpx.Response(404))
    with caplog.at_level(logging.DEBUG, logger="server"):      # logging_config keeps httpx's own lines out
        await ws.fetch_file("https://pictures.test/u/ada?signature=abc", cap=1000)
        await ws.fetch_file("https://127.0.0.1/u/ada?signature=abc", cap=1000)
    assert "pictures.test" in caplog.text and "signature" not in caplog.text and "ada" not in caplog.text


# ---------- signing in ----------

@pytest.fixture
def site(db_conn, monkeypatch):
    """The real sign-in and profile routes on the test's own connection. `claims` is what the provider says."""
    class _Pool:
        held = 0

        @asynccontextmanager
        async def connection(self):
            _Pool.held += 1
            try:
                yield db_conn
            finally:
                _Pool.held -= 1

    class _Provider:
        async def load_server_metadata(self):
            return {"end_session_endpoint": "https://auth.example.com/logout"}

        async def authorize_access_token(self, request):
            return {"userinfo": dict(Site.claims), "id_token": Site.id_token}

    class Site:
        claims = {"sub": "ada", "iss": "i", "email": "ada@example.com", "email_verified": True, "name": "Ada Example"}
        files = {URL: PNG}
        gate = None      # an Event: fetches wait for it
        id_token = "header.short.signature"

        def __init__(self):
            Site.claims = {**Site.claims}
            Site.claims.pop("picture", None)
            self.fetched, self.held_during = [], []

        async def fetch(self, url, *, cap, **_):
            self.fetched.append(url)
            self.held_during.append(_Pool.held)
            if self.gate is not None:
                await self.gate.wait()
            return self.files.get(url)

        async def sign_in(self, picture=None, wait=True):
            Site.claims.pop("picture", None)
            if picture is not None:
                Site.claims["picture"] = picture
            r = await self.req("GET", "/v1/auth/callback?code=x&state=y")
            assert r.status_code == 303, r.text
            cur = await db_conn.execute("SELECT id, email FROM users WHERE email = 'ada@example.com'")
            uid, email = await cur.fetchone()
            app.dependency_overrides[deps.get_current_user] = lambda: deps.Principal(
                user_id=str(uid), email=email, role="member", capabilities=frozenset({"reader"}))
            self.uid = str(uid)
            if wait:
                await self.settled()
            return r

        async def settled(self):
            while avatars._BACKGROUND:
                await asyncio.gather(*avatars._BACKGROUND)

        async def req(self, method, path, **kw):
            async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                return await c.request(method, path, **kw)

        async def me(self):
            return (await self.req("GET", "/v1/auth/me")).json()

        async def shown(self):
            url = (await self.me())["avatar_url"]
            return (await self.req("GET", url)).content if url else None

    app = FastAPI()
    app.add_middleware(SessionMiddleware, secret_key="test")

    async def _conn():
        yield db_conn
    app.dependency_overrides[deps.get_conn] = _conn
    app.dependency_overrides[deps.get_kc_admin] = lambda: None
    app.include_router(auth_router.router)
    app.include_router(profile_router.router)
    monkeypatch.setattr(auth_router, "_client", lambda: _Provider())
    monkeypatch.setattr(avatars, "get_pool", lambda: _Pool())
    monkeypatch.setenv("OIDC_CLIENT_ID", "reader-app")
    Site.id_token = "header.short.signature"
    s = Site()
    s.app = app
    s.files = {URL: PNG}
    monkeypatch.setattr(avatars.web_search, "fetch_file", s.fetch)
    return s


async def test_signing_in_brings_the_picture_of_the_sign_in_account(site):
    await site.sign_in(URL)
    assert await site.shown() == PNG
    me = await site.me()
    assert me["avatar_source"] == "provider" and me["provider_picture"] is True and me["avatar_pending"] is False


async def test_an_account_without_a_picture_signs_in_as_before(site):
    await site.sign_in()
    me = await site.me()
    assert (me["avatar_url"], me["provider_picture"], me["avatar_pending"]) == (None, False, False)
    assert site.fetched == []


async def test_the_sign_in_never_waits_for_the_picture(site):
    site.gate = asyncio.Event()
    r = await asyncio.wait_for(site.sign_in(URL, wait=False), timeout=3)
    assert r.status_code == 303
    me = await site.me()
    assert me["avatar_url"] is None and me["avatar_pending"] is True       # the page may ask again
    site.gate.set()
    await site.settled()
    me = await site.me()
    assert me["avatar_url"] and me["avatar_pending"] is False


@pytest.mark.parametrize("answer", [None, b"<html>sign in first</html>", b"GIF89a" + b"\x00" * 30])
async def test_a_picture_that_cant_be_had_leaves_the_sign_in_and_the_old_picture_alone(site, answer):
    await site.sign_in(URL)
    site.files[URL] = answer
    await site.sign_in(URL)
    assert await site.shown() == PNG and (await site.me())["avatar_pending"] is False


async def test_a_crash_while_fetching_is_logged_and_ends_the_wait(site, monkeypatch, caplog):
    async def broken(url, **_):
        raise RuntimeError("boom")
    monkeypatch.setattr(avatars.web_search, "fetch_file", broken)
    await site.sign_in(URL)
    assert (await site.me())["avatar_pending"] is False and "RuntimeError" in caplog.text


@pytest.mark.parametrize("claim", [7, ["https://pictures.test/ada.png"], "", "  ", "http://pictures.test/ada.png",
                                   "data:image/png;base64,AAAA", "https://", "https://pictures.test/" + "a" * 2100])
async def test_a_claim_that_is_no_https_address_is_ignored(site, claim):
    await site.sign_in(claim)
    assert site.fetched == [] and (await site.me())["provider_picture"] is False


@pytest.mark.parametrize("claim,says", [
    ("http://pictures.test/u/ada.png", "isn't an https address, from pictures.test"),
    ("https://pictures.test/" + "a" * 2100, "longer than 2048 characters"),
    ("data:image/png;base64,AAAA", "isn't an https address"), (7, "isn't an https address")])
async def test_an_ignored_claim_leaves_its_reason_in_the_log_and_no_more(site, caplog, claim, says):
    """Without it the operator sees no picture, no button and no line, and suspects a mapper that works."""
    await site.sign_in(claim)
    assert says in caplog.text and "ada" not in caplog.text and "AAAA" not in caplog.text


async def test_no_picture_at_all_is_nothing_to_log(site, caplog):
    await site.sign_in()
    await site.sign_in("")
    assert "picture" not in caplog.text


async def test_no_database_connection_is_held_while_a_picture_is_fetched(site):
    """A slow picture host would otherwise take the pool's ten connections one by one."""
    await site.sign_in(URL)
    await site.req("POST", "/v1/auth/me/avatar/provider")
    assert site.held_during == [0, 0]


async def test_a_new_picture_at_the_provider_replaces_its_old_one_and_the_same_one_changes_nothing(site, db_conn):
    await site.sign_in(URL)
    await db_conn.execute("UPDATE user_avatars SET updated_at = updated_at - interval '1 day'")
    before = (await site.me())["avatar_url"]
    await site.sign_in(URL)
    assert (await site.me())["avatar_url"] == before            # same bytes: browsers keep their copy
    site.files[URL] = PNG2                                       # some providers keep the address when the picture changes
    await site.sign_in(URL)
    assert await site.shown() == PNG2 and (await site.me())["avatar_url"] != before


async def test_a_sign_in_without_the_claim_keeps_the_picture(site):
    await site.sign_in(URL)
    await site.sign_in()
    assert await site.shown() == PNG and (await site.me())["provider_picture"] is True


@pytest.mark.parametrize("length", [200, 1200, 2000, 2400, 2401, 3000, 6000])
async def test_a_long_token_never_breaks_the_sign_in(site, length):
    """The token carries the picture's address, and the app keeps the token in a cookie for the logout. nginx gives an
    answer's headers 4 KB, and refused the whole sign-in over it; a browser drops a cookie over 4 KB."""
    type(site).id_token = "t" * length
    r = await site.sign_in(URL)
    assert sum(len(k) + len(v) + 4 for k, v in r.headers.multi_items()) < 3800
    kept = "session=" in r.headers.get("set-cookie", "") and length <= 2400
    async with httpx.AsyncClient(transport=ASGITransport(app=site.app), base_url="http://t", cookies=r.cookies) as c:
        out = (await c.get("/v1/auth/logout")).headers["location"]
    assert ("id_token_hint=" in out) is kept and ("client_id=" in out) is not kept


async def test_a_long_token_doesnt_leave_the_last_ones_behind(site):
    type(site).id_token = "a" * 100
    first = await site.sign_in()
    type(site).id_token = "b" * 5000
    async with httpx.AsyncClient(transport=ASGITransport(app=site.app), base_url="http://t", cookies=first.cookies) as c:
        assert (await c.get("/v1/auth/callback?code=x&state=y")).status_code == 303
        assert "id_token_hint=" not in (await c.get("/v1/auth/logout")).headers["location"]


# ---------- the person's own choice ----------

async def test_a_picture_you_uploaded_is_never_replaced(site):
    await site.sign_in(URL)
    await site.req("PUT", "/v1/auth/me/avatar", content=OWN)
    site.fetched.clear()
    await site.sign_in(URL)
    assert await site.shown() == OWN and (await site.me())["avatar_source"] == "own"
    assert site.fetched == []


async def test_a_picture_you_removed_stays_away(site):
    await site.sign_in(URL)
    await site.req("DELETE", "/v1/auth/me/avatar")
    await site.sign_in(URL)
    me = await site.me()
    assert me["avatar_url"] is None and me["avatar_source"] == "none" and me["avatar_pending"] is False


@pytest.mark.parametrize("change,left", [("PUT", OWN), ("DELETE", None)])
async def test_a_choice_made_while_the_picture_is_on_its_way_wins(site, change, left):
    site.gate = asyncio.Event()
    await site.sign_in(URL, wait=False)
    await asyncio.sleep(0)
    await site.req(change, "/v1/auth/me/avatar", **({"content": OWN} if change == "PUT" else {}))
    assert (await site.me())["avatar_pending"] is False
    site.gate.set()
    await site.settled()
    assert site.fetched == [URL] and await site.shown() == left


async def test_going_back_to_the_sign_in_picture(site):
    await site.sign_in(URL)
    await site.req("PUT", "/v1/auth/me/avatar", content=OWN)
    r = await site.req("POST", "/v1/auth/me/avatar/provider")
    assert r.status_code == 200 and r.json()["avatar_url"] == (await site.me())["avatar_url"]
    assert await site.shown() == PNG and (await site.me())["avatar_source"] == "provider"
    site.files[URL] = PNG2
    await site.sign_in(URL)                                      # and it follows the account again
    assert await site.shown() == PNG2


async def test_going_back_when_the_picture_cant_be_had_says_so_and_changes_nothing(site):
    await site.sign_in(URL)
    await site.req("PUT", "/v1/auth/me/avatar", content=OWN)
    site.files.clear()
    r = await site.req("POST", "/v1/auth/me/avatar/provider")
    assert r.status_code == 502 and r.json()["detail"]["error"] == "picture_unavailable"
    assert await site.shown() == OWN and (await site.me())["avatar_source"] == "own"


async def test_going_back_without_a_sign_in_picture_is_a_404(site):
    await site.sign_in()
    assert (await site.req("POST", "/v1/auth/me/avatar/provider")).status_code == 404


async def test_a_scoped_token_cant_go_back_to_it(site, db_conn):
    await site.sign_in(URL)
    app = FastAPI()

    async def _conn():
        yield db_conn
    app.dependency_overrides[deps.get_conn] = _conn
    app.dependency_overrides[deps.get_current_user] = lambda: deps.Principal(
        user_id=site.uid, email="ada@example.com", role="member", capabilities=frozenset({"reader"}),
        scopes=frozenset({"read_aloud"}))
    app.include_router(profile_router.router)
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        assert (await c.post("/v1/auth/me/avatar/provider")).status_code == 403


async def test_the_address_is_told_to_nobody(site, db_conn):
    """It can carry a person's id at the provider: /me says only that there is one."""
    await site.sign_in(URL)
    assert URL not in (await site.req("GET", "/v1/auth/me")).text


# ---------- two connections, and the upgrade ----------

async def test_an_upload_that_is_being_saved_wins_over_the_copy():
    """Two real transactions: the copy waits for the upload to finish, sees the choice and stands back."""
    admin, name = await _scratch_db()
    try:
        url = url_for(name)
        await apply_migrations(url)
        async with await AsyncConnection.connect(url) as upload, await AsyncConnection.connect(url) as copy:
            uid = await _user(upload, "member")
            await upload.commit()
            assert await avatars.expect_from_provider(upload, uid, URL)
            await upload.commit()
            await avatars.save(upload, uid, OWN, "image/jpeg")
            task = asyncio.create_task(avatars.save_from_provider(copy, uid, PNG, "image/png"))
            await asyncio.sleep(0.2)
            assert not task.done()
            await upload.commit()
            await asyncio.wait_for(task, 5)
            await copy.commit()
            assert bytes((await _one(upload, "SELECT data FROM user_avatars WHERE user_id = %s", (uid,)))[0]) == OWN
    finally:
        await _drop(admin, name)


async def test_pictures_uploaded_before_the_upgrade_count_as_the_persons_own():
    admin, name = await _scratch_db()
    try:
        url = url_for(name)
        await apply_migrations(url, max_version=47)
        async with await AsyncConnection.connect(url) as conn:
            has, hasnt = await _user(conn, "has"), await _user(conn, "hasnt")
            await conn.execute("INSERT INTO user_avatars (user_id, content_type, data) VALUES (%s, 'image/png', %s)",
                               (has, PNG))
        await apply_migrations(url)
        async with await AsyncConnection.connect(url) as conn:
            source = "SELECT picture_source FROM users WHERE id = %s"
            assert await _one(conn, source, (has,)) == ("own",)
            assert await _one(conn, source, (hasnt,)) == ("provider",)
            await resolve_or_provision_user(conn, iss="i", sub="new", email="new@example.com")
    finally:
        await _drop(admin, name)
