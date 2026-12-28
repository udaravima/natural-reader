import pytest

from server.auth.sessions import create_session, resolve_session
from server.auth.users import (
    resolve_or_provision_user, get_user, set_status, set_capabilities,
)

SEED = "00000000-0000-0000-0000-000000000001"


async def test_first_login_links_seed_admin(db_conn):
    # Fresh DB: only the unlinked seed admin exists -> first login becomes admin.
    u = await resolve_or_provision_user(
        db_conn, iss="https://kc/realms/nr", sub="abc", email="me@x.io"
    )
    assert u["id"] == SEED
    assert u["role"] == "admin" and u["status"] == "active"
    assert u["oidc_sub"] == "abc"


async def test_verified_email_links_preseeded_row(db_conn):
    await db_conn.execute("UPDATE users SET email='real@x.io' WHERE id=%s", (SEED,))
    u = await resolve_or_provision_user(
        db_conn, iss="i", sub="s1", email="real@x.io", email_verified=True
    )
    assert u["id"] == SEED and u["oidc_sub"] == "s1"


async def test_unverified_email_cannot_claim_preseeded_row(db_conn):
    # An unverified email matching the pre-seeded admin must be refused, not linked.
    await db_conn.execute("UPDATE users SET email='real@x.io' WHERE id=%s", (SEED,))
    with pytest.raises(ValueError):
        await resolve_or_provision_user(
            db_conn, iss="i", sub="s1", email="real@x.io", email_verified=False
        )
    # Seed stays unlinked.
    assert (await get_user(db_conn, SEED))["oidc_sub"] is None


async def test_disabling_user_revokes_sessions(db_conn):
    await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")  # admin
    u = await resolve_or_provision_user(db_conn, iss="i", sub="s2", email="b@x.io")
    await set_status(db_conn, u["id"], "active")
    tok = await create_session(db_conn, u["id"])
    assert await resolve_session(db_conn, tok) is not None
    await set_status(db_conn, u["id"], "disabled")
    assert await resolve_session(db_conn, tok) is None


async def test_second_identity_is_pending_member(db_conn):
    await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")
    u2 = await resolve_or_provision_user(db_conn, iss="i", sub="s2", email="b@x.io")
    assert u2["role"] == "member" and u2["status"] == "pending"


async def test_returning_user_matched_by_sub(db_conn):
    a = await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")
    b = await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")
    assert a["id"] == b["id"]


@pytest.mark.parametrize("verified,stored", [(False, "a@x.io"), (True, "boss@x.io")])
async def test_a_changed_email_is_taken_up_only_when_the_sign_in_server_verified_it(db_conn, verified, stored):
    """People may be able to edit their own address there. Taken on trust, it would receive what others share with
    its real owner, and that owner's first sign-in would be refused."""
    u1 = await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")
    u2 = await resolve_or_provision_user(
        db_conn, iss="i", sub="s1", email="boss@x.io", display_name="A", email_verified=verified)
    assert (u2["id"], u2["email"], u2["display_name"]) == (u1["id"], stored, "A")


async def test_a_verified_email_another_account_holds_doesnt_stop_the_sign_in(db_conn):
    u1 = await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")
    await resolve_or_provision_user(db_conn, iss="i", sub="s2", email="b@x.io")
    u2 = await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="b@x.io", email_verified=True)
    assert (u2["id"], u2["email"]) == (u1["id"], "a@x.io")


async def test_set_status(db_conn):
    await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")
    u = await resolve_or_provision_user(db_conn, iss="i", sub="s2", email="b@x.io")
    await set_status(db_conn, u["id"], "active")
    assert (await get_user(db_conn, u["id"]))["status"] == "active"


async def test_first_login_claims_seed_admin_with_bootstrap_caps(db_conn):
    # Neutralize migration 008's backfill so this test can't pass on stale
    # state alone — it must prove branch 3 itself forces the bootstrap set.
    await set_capabilities(db_conn, SEED, [])
    # Pass a non-bootstrap capabilities value to prove branch 3 ignores it.
    u = await resolve_or_provision_user(
        db_conn, iss="i", sub="s1", email="a@x.io", capabilities=["reader"]
    )
    assert u["id"] == SEED
    assert set(u["capabilities"]) == {"admin", "reader", "chat"}
    assert u["role"] == "admin"


async def test_a_pinned_seed_admin_isnt_claimed_by_whoever_signs_in_first(db_conn):
    # BOOTSTRAP_ADMIN_EMAIL re-points the seed's email (server/db.py bootstrap_admin).
    # Someone else signing in first on the fresh database must not become admin.
    await db_conn.execute("UPDATE users SET email='founder@x.io' WHERE id=%s", (SEED,))
    tess = await resolve_or_provision_user(
        db_conn, iss="i", sub="tess", email="tess@x.io", email_verified=True,
        capabilities=["admin", "reader", "chat"],
    )
    assert tess["id"] != SEED
    assert tess["status"] == "pending" and tess["role"] == "member"
    seed = await get_user(db_conn, SEED)
    assert seed["oidc_sub"] is None and seed["email"] == "founder@x.io"
    # The founder still claims it afterwards.
    founder = await resolve_or_provision_user(
        db_conn, iss="i", sub="f", email="founder@x.io", email_verified=True,
    )
    assert founder["id"] == SEED


async def test_the_founder_claiming_the_pinned_seed_gets_the_admin_capabilities(db_conn):
    # The founder-lockout trap: a Keycloak user with no realm roles claimed the pinned
    # seed through the email branch and was left with nothing. The seed's first claim
    # gets the bootstrap set whichever branch claims it.
    await set_capabilities(db_conn, SEED, [])
    await db_conn.execute("UPDATE users SET email='founder@x.io' WHERE id=%s", (SEED,))
    u = await resolve_or_provision_user(
        db_conn, iss="i", sub="f", email="founder@x.io", email_verified=True, capabilities=[],
    )
    assert u["id"] == SEED
    assert set(u["capabilities"]) == {"admin", "reader", "chat"}
    assert u["role"] == "admin"


async def test_an_enrolled_member_claiming_their_row_keeps_the_tokens_roles(db_conn):
    # Only the seed gets the floor: any other pre-provisioned row mirrors the token.
    await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")  # seed
    await db_conn.execute(
        "INSERT INTO users (email, role, status) VALUES ('m@x.io', 'member', 'active')")
    m = await resolve_or_provision_user(
        db_conn, iss="i", sub="m", email="m@x.io", email_verified=True, capabilities=["reader"],
    )
    assert set(m["capabilities"]) == {"reader"}


async def test_brand_new_user_is_pending_with_no_caps(db_conn):
    await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")  # seed
    m = await resolve_or_provision_user(db_conn, iss="i", sub="s2", email="b@x.io",
                                        capabilities=[])
    assert m["status"] == "pending" and m["capabilities"] == []


async def test_known_identity_caps_synced_from_token(db_conn):
    await resolve_or_provision_user(db_conn, iss="i", sub="s1", email="a@x.io")  # seed
    await resolve_or_provision_user(db_conn, iss="i", sub="s2", email="b@x.io",
                                    capabilities=[])
    synced = await resolve_or_provision_user(db_conn, iss="i", sub="s2", email="b@x.io",
                                             capabilities=["reader"])
    assert set(synced["capabilities"]) == {"reader"} and synced["role"] == "member"
