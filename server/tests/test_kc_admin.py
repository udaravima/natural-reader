import time
import httpx
import pytest
from server.auth.kc_admin import KeycloakAdmin

pytestmark = pytest.mark.asyncio
ISSUER = "http://kc.test/realms/nr"


def _client(handler):
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def test_token_is_fetched_and_cached():
    calls = {"n": 0}

    def handler(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/realms/nr/protocol/openid-connect/token"
        assert b"grant_type=client_credentials" in req.content
        calls["n"] += 1
        return httpx.Response(200, json={"access_token": "T", "expires_in": 300})

    kc = KeycloakAdmin(ISSUER, "svc", "sec", http=_client(handler))
    assert await kc._token() == "T"
    assert await kc._token() == "T"        # second call served from cache
    assert calls["n"] == 1


async def test_token_error_raises_kcadminerror():
    from server.auth.kc_admin import KCAdminError

    def handler(req):
        return httpx.Response(401, json={"error": "invalid_client"})

    kc = KeycloakAdmin(ISSUER, "svc", "bad", http=_client(handler))
    with pytest.raises(KCAdminError):
        await kc._token()


def _authed(handler):
    def wrapped(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith("/openid-connect/token"):
            return httpx.Response(200, json={"access_token": "T", "expires_in": 300})
        return handler(req)
    return httpx.AsyncClient(transport=httpx.MockTransport(wrapped))


async def test_create_user_returns_sub_from_location():
    def handler(req):
        assert req.method == "POST" and req.url.path.endswith("/users")
        return httpx.Response(201, headers={
            "Location": "http://kc.test/admin/realms/nr/users/abc-123"})
    kc = KeycloakAdmin(ISSUER, "svc", "sec", http=_authed(handler))
    assert await kc.create_user(email="b@x.io", email_verified=True) == "abc-123"


async def test_create_user_raises_on_missing_location():
    from server.auth.kc_admin import KCAdminError
    def handler(req):
        return httpx.Response(201)  # 201 without Location header
    kc = KeycloakAdmin(ISSUER, "svc", "sec", http=_authed(handler))
    with pytest.raises(KCAdminError) as exc_info:
        await kc.create_user(email="b@x.io")
    assert "Location header" in str(exc_info.value)


async def test_find_user_by_email_exact():
    def handler(req):
        assert req.url.params.get("email") == "b@x.io"
        assert req.url.params.get("exact") == "true"
        return httpx.Response(200, json=[{"id": "u9", "email": "b@x.io"}])
    kc = KeycloakAdmin(ISSUER, "svc", "sec", http=_authed(handler))
    assert await kc.find_user_by_email("b@x.io") == "u9"


async def test_find_user_by_email_none():
    kc = KeycloakAdmin(ISSUER, "svc", "sec",
                       http=_authed(lambda req: httpx.Response(200, json=[])))
    assert await kc.find_user_by_email("nobody@x.io") is None


async def test_assign_realm_roles_looks_up_then_posts():
    seen = {}
    def handler(req):
        if req.url.path.endswith("/roles/chat"):
            return httpx.Response(200, json={"id": "r-chat", "name": "chat"})
        if req.url.path.endswith("/roles/reader"):
            return httpx.Response(200, json={"id": "r-read", "name": "reader"})
        if req.method == "POST" and "role-mappings/realm" in req.url.path:
            seen["body"] = req.content
            return httpx.Response(204)
        raise AssertionError(req.url.path)
    kc = KeycloakAdmin(ISSUER, "svc", "sec", http=_authed(handler))
    await kc.assign_realm_roles("u1", ["chat", "reader"])
    assert b"r-chat" in seen["body"] and b"r-read" in seen["body"]


async def test_missing_realm_role_raises_role_missing():
    """A realm without the role (an existing realm predating `docling`) is told
    apart from other failures, so the admin learns which role to create."""
    from server.auth.kc_admin import KCAdminError, KCRoleMissing
    def handler(req):
        if req.url.path.endswith("/roles/docling"):
            return httpx.Response(404, json={"error": "Could not find role"})
        raise AssertionError(req.url.path)
    kc = KeycloakAdmin(ISSUER, "svc", "sec", http=_authed(handler))
    with pytest.raises(KCRoleMissing) as e:
        await kc.assign_realm_roles("u1", ["docling"])
    assert e.value.role == "docling"
    assert isinstance(e.value, KCAdminError)


async def test_realm_smtp_configured():
    def on(req): return httpx.Response(200, json={"smtpServer": {"host": "smtp.x"}})
    def off(req): return httpx.Response(200, json={"smtpServer": {}})
    assert await KeycloakAdmin(ISSUER, "s", "s", http=_authed(on)).realm_smtp_configured() is True
    assert await KeycloakAdmin(ISSUER, "s", "s", http=_authed(off)).realm_smtp_configured() is False


async def test_create_user_sends_username_and_names():
    import json
    seen = []

    def handler(req):
        seen.append(json.loads(req.content))
        return httpx.Response(201, headers={"Location": "http://kc.test/admin/realms/nr/users/u1"})
    kc = KeycloakAdmin(ISSUER, "svc", "sec", http=_authed(handler))
    await kc.create_user(email="n@x.io", username="newbie", first_name="New", last_name="Person")
    await kc.create_user(email="d@x.io", display_name="Dee")
    assert (seen[0]["username"], seen[0]["firstName"], seen[0]["lastName"]) == ("newbie", "New", "Person")
    assert seen[1]["username"] == "d@x.io" and seen[1]["firstName"] == "Dee"
    assert "lastName" not in seen[1]


@pytest.mark.parametrize("origin", ["http://127.0.0.1:18080", "http://keycloak:8080", "https://internal.example.com"])
async def test_admin_origin_routes_token_and_role_requests_only(origin):
    from server.auth.config import load_auth_config
    from server.auth.kc_admin import build_kc_admin

    public = "https://auth.example.com/realms/nr"
    cfg = load_auth_config({"OIDC_ISSUER": public, "KC_ADMIN_BASE_URL": origin + "/",
                            "KC_ADMIN_CLIENT_ID": "svc", "KC_ADMIN_CLIENT_SECRET": "test"})
    seen = []

    def handler(req):
        seen.append((req.method, str(req.url)))
        if req.method == "POST":
            return httpx.Response(200, json={"access_token": "test"})
        assert req.headers["Authorization"] == "Bearer test"
        return httpx.Response(200, json={"id": "1", "name": "chat"})

    async with _client(handler) as http:
        await build_kc_admin(cfg, http=http).check_role_access()
    assert cfg.oidc_issuer == public
    assert seen == [("POST", origin + "/realms/nr/protocol/openid-connect/token"),
                    ("GET", origin + "/admin/realms/nr/roles/chat")]


@pytest.mark.parametrize("origin", ["invalid", "ftp://host", "http://", "http://host:99999", "http://user@host",
                                   "http://host/realms/test", "http://host/a/..", "http://host?q=x", "http://host#fragment"])
async def test_invalid_admin_origin_never_sends_credentials(origin):
    from server.auth.kc_admin import KCAdminConfigError

    async with _client(lambda _: pytest.fail("unexpected request")) as http:
        kc = KeycloakAdmin(ISSUER, "svc", "test", base_url=origin, http=http)
        with pytest.raises(KCAdminConfigError):
            await kc.check_role_access()


async def test_blank_override_preserves_public_issuer():
    from server.auth.config import load_auth_config
    from server.auth.kc_admin import build_kc_admin

    cfg = load_auth_config({"OIDC_ISSUER": ISSUER, "KC_ADMIN_BASE_URL": "  ",
                            "KC_ADMIN_CLIENT_ID": "svc", "KC_ADMIN_CLIENT_SECRET": "test"})

    def handler(req):
        assert req.url.host == "kc.test"
        if req.method == "POST":
            assert req.url.path == "/realms/nr/protocol/openid-connect/token"
            return httpx.Response(200, json={"access_token": "test"})
        assert req.url.path == "/admin/realms/nr/roles/chat"
        return httpx.Response(200, json={"id": "1"})

    async with _client(handler) as http:
        await build_kc_admin(cfg, http=http).check_role_access()
