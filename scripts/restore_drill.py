"""Run with python -m scripts.restore_drill. Uses only synthetic data and new containers."""
import asyncio
from contextlib import contextmanager
import hashlib
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import time

import httpx
from fastapi import HTTPException
from psycopg_pool import AsyncConnectionPool

from scripts.backup_checksums import record, verify
from server import db
from server.auth.authz import assert_can_read_doc, project_role
from server.auth.users import resolve_or_provision_user, set_status
from server.tests.seed import make_project, seed_doc

PG = "docker.io/pgvector/pgvector:pg16"
KC = "quay.io/keycloak/keycloak:26.8.0"
DATA = b"Private restore fixture"
DOC = hashlib.sha256(DATA).hexdigest()
NAMES = ("owner", "visitor")


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def podman(*args, **kwargs):
    return subprocess.run(["podman", *args], check=True, stdout=subprocess.PIPE,
                          timeout=120, **kwargs).stdout


@contextmanager
def container(*args):
    cid = podman("run", "--pull=never", "-d", "--rm", "--memory=1g", "--cpus=2",
                 *args).decode().strip()
    try:
        yield cid
    finally:
        podman("stop", "--time", "10", cid)


def wait_for(probe):
    for _ in range(120):
        if probe():
            return
        time.sleep(1)
    raise TimeoutError("Disposable service did not start")


@contextmanager
def postgres():
    password = secrets.token_hex(20)
    with container("-p", "127.0.0.1::5432", "-p", "127.0.0.1::8080",
                   "-e", "POSTGRES_USER=natural_reader", "-e", f"POSTGRES_PASSWORD={password}",
                   PG) as cid:
        wait_for(lambda: subprocess.call(
            ["podman", "exec", cid, "pg_isready", "-h", "127.0.0.1", "-U", "natural_reader"],
            stdout=subprocess.DEVNULL, timeout=10) == 0)
        port, http = [int(podman("port", cid, str(p)).split(b":")[-1]) for p in (5432, 8080)]
        yield cid, password, f"postgresql://natural_reader:{password}@127.0.0.1:{port}/natural_reader", http


def identities(stack, password, create):
    cid, dbpass, _, port = stack
    args = ["--network", "container:" + cid, "-e", "KC_DB=postgres",
            "-e", "KC_DB_URL=jdbc:postgresql://127.0.0.1/natural_reader",
            "-e", "KC_DB_SCHEMA=keycloak", "-e", "KC_DB_USERNAME=natural_reader",
            "-e", "KC_DB_PASSWORD=" + dbpass, "-e", "JAVA_OPTS_KC_HEAP=-Xms64m -Xmx512m"]
    if create:
        args.extend(["-e", "KC_BOOTSTRAP_ADMIN_USERNAME=admin",
                     "-e", "KC_BOOTSTRAP_ADMIN_PASSWORD=" + password])
    with container(*args, KC, "start-dev") as kc, httpx.Client(
            base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=15) as client:
        def ready():
            check(podman("inspect", "-f", "{{.State.Running}}", kc).strip() == b"true",
                  "Keycloak exited")
            try:
                return client.get("/realms/master").is_success
            except httpx.TransportError:
                return False

        wait_for(ready)
        token = "/protocol/openid-connect/token"
        grant = dict(grant_type="password", password=password)
        if create:
            admin = client.post("/realms/master" + token, data=dict(
                grant, username="admin", client_id="admin-cli")).raise_for_status().json()
            users = [dict(username=n, email=n+"@example.org", enabled=True, emailVerified=True,
                          firstName=n, lastName="Test",
                          credentials=[dict(type="password", value=password, temporary=False)])
                     for n in NAMES]
            client.post("/admin/realms", headers={"Authorization": "Bearer " + admin["access_token"]},
                        json=dict(realm="drill", enabled=True, users=users,
                                  clients=[dict(clientId="test", publicClient=True,
                                                directAccessGrantsEnabled=True)])).raise_for_status()
        result = []
        for name in NAMES:
            auth = client.post("/realms/drill" + token, data=dict(
                grant, username=name, client_id="test", scope="openid")).raise_for_status().json()
            info = client.get("/realms/drill/protocol/openid-connect/userinfo",
                              headers={"Authorization": "Bearer " + auth["access_token"]})
            result.append(info.raise_for_status().json()["sub"])
        return result


async def database(url, subjects, expected=None):
    async with AsyncConnectionPool(url, min_size=1, max_size=1, open=False) as pool:
        if not expected:
            await db._run_migrations(pool)
        async with pool.connection() as conn:
            ids = []
            for name, sub in zip(NAMES, subjects):
                user = await resolve_or_provision_user(conn, iss="drill", sub=sub,
                                                       email=name+"@example.org")
                ids.append(user["id"])
                if not expected:
                    await set_status(conn, user["id"], "active")
            owner, visitor = ids
            if not expected:
                project = await make_project(conn, owner)
                await seed_doc(conn, DOC, owner, project_ids=[project], file_type="txt",
                               file_name="private.txt", bytes_path=DOC)
            else:
                check(ids == expected[0], "User mapping changed")
                project = expected[1]
            check(await project_role(conn, owner, project) == "owner", "Missing owner")
            check(await project_role(conn, visitor, project) is None, "Unexpected membership")
            row = await (await conn.execute(
                "SELECT bytes_path FROM documents WHERE doc_id=%s", (DOC,))).fetchone()
            check(row and row[0] == DOC, "Document storage reference changed")
            await assert_can_read_doc(conn, DOC, owner)
            try:
                await assert_can_read_doc(conn, DOC, visitor)
            except HTTPException as exc:
                check(exc.status_code == 404, "Wrong denial")
            else:
                raise RuntimeError("Private document exposed")
            return ids, project


def expect_rejection(folder):
    try:
        verify(folder)
    except ValueError:
        return
    raise RuntimeError("Damaged backup accepted")


def drill(root):
    password = secrets.token_hex(20)
    source, backup, restored = [root / n for n in ("custom-storage", "backup", "restored")]
    source.mkdir()
    (source / DOC).write_bytes(DATA)
    backup.mkdir()
    dump = backup / "natural_reader.dump"
    with postgres() as stack:
        cid = stack[0]
        podman("exec", cid, "psql", "-U", "natural_reader", "-c", "CREATE SCHEMA keycloak")
        print("Seeding isolated realm and migrated database", flush=True)
        subjects = identities(stack, password, True)
        expected = asyncio.run(database(stack[2], subjects))
        dump.write_bytes(podman("exec", cid, "pg_dump", "-U", "natural_reader", "-Fc", "natural_reader"))
        shutil.copytree(source, backup / "pdfs")
        (backup / "env").write_text("SESSION_SECRET=" + secrets.token_hex(24))
        record(backup)
        shutil.rmtree(source)
    print("Source removed. Testing missing and corrupted inputs.", flush=True)
    doc = backup / "pdfs" / DOC
    doc.unlink()
    expect_rejection(backup)
    doc.write_bytes(DATA + b"x")
    expect_rejection(backup)
    doc.write_bytes(DATA)
    start = time.monotonic()
    verify(backup)
    with postgres() as stack:
        print("Restoring into fresh database", flush=True)
        podman("exec", "-i", stack[0], "pg_restore", "--exit-on-error", "-U", "natural_reader",
               "-d", "natural_reader", "--no-owner", input=dump.read_bytes())
        shutil.copytree(backup, restored)
        verify(restored)
        check((restored / "pdfs" / DOC).read_bytes() == DATA,
              "Restored bytes differ")
        again = identities(stack, password, False)
        check(again == subjects, "Keycloak subjects changed")
        asyncio.run(database(stack[2], again, expected))
        print(f"Restored and verified sign-in, access and file hash in {time.monotonic()-start:.1f}s")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="nr-drill-") as tmp:
        drill(Path(tmp))
