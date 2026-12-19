from types import SimpleNamespace
from unittest.mock import AsyncMock

from server.auth.users import resolve_or_provision_user
from server.services import helper
from server.tests.test_projects_router import _client_for, _reader, _mk_project, _mk_doc, DOC_A
from server.tests import seed


async def test_groups_are_personal_and_drafts_use_only_current_metadata(db_conn, monkeypatch):
    owner, reader = [await resolve_or_provision_user(db_conn, iss="test", sub=n, email=n+"@example.com")
                     for n in ("owner", "reader")]
    pid = await _mk_project(db_conn, owner["id"], "Harbor")
    await seed.add_member(db_conn, pid, reader["id"], role="reader")
    await _mk_doc(db_conn, DOC_A, owner["id"])
    ask = AsyncMock(return_value=" Lighthouse notes. ")
    monkeypatch.setattr(helper, "ask", ask)
    monkeypatch.setattr(helper, "load_config", AsyncMock(return_value=SimpleNamespace(input_chars=2000)))
    groups = "/v1/projects/groups"
    project = f"/v1/projects/{pid}"
    async with _client_for(db_conn, _reader(owner)) as a, _client_for(db_conn, _reader(reader)) as b:
        assert (await a.put(f"{project}/docs/{DOC_A}")).status_code == 201
        await db_conn.execute("UPDATE project_documents SET gen_description='Beacon' WHERE project_id=%s", (pid,))
        gid = (await b.post(groups, json={"name": "Notes"})).json()["id"]
        assert (await a.get(groups)).json() == []
        assert (await a.put(project+"/group", json={"group_id": gid})).status_code == 404
        assert (await b.put(project+"/group", json={"group_id": gid})).status_code == 204
        assert "personal_group" not in (await a.get("/v1/projects")).json()[0]
        assert (await b.get("/v1/projects")).json()[0]["personal_group"]["id"] == gid
        assert (await b.post(project+"/description-draft")).status_code == 403
        assert (await a.post(groups+"/"+gid+"/description-draft")).status_code == 404
        ask.assert_not_awaited()
        for client, path in [(a, project), (b, groups+"/"+gid)]:
            result = await client.post(path+"/description-draft")
            assert result.json()["description"] == "Lighthouse notes."
            assert "Beacon" in ask.await_args.args[2] and "f.pdf" in ask.await_args.args[2]
        assert not (await a.get(project)).json()["description"]
        assert not (await b.get(groups)).json()[0]["description"]
        assert (await b.delete(groups+"/"+gid)).status_code == 204
        assert "personal_group" not in (await b.get("/v1/projects")).json()[0]


async def test_group_order_and_revoked_memberships(db_conn):
    owner, reader = [await resolve_or_provision_user(db_conn, iss="test", sub=n, email=n+"@example.com")
                     for n in ("maintainer", "member")]
    pid = await _mk_project(db_conn, owner["id"])
    await seed.add_member(db_conn, pid, reader["id"], role="reader")
    groups = "/v1/projects/groups"
    async with _client_for(db_conn, _reader(reader)) as client:
        first, second = [(await client.post(groups, json={"name": name})).json()["id"]
                         for name in ("A", "B")]
        assert (await client.post(groups, json={"name": " a "})).status_code == 409
        assert (await client.post(f"{groups}/{second}/move/up")).status_code == 204
        assert [g["id"] for g in (await client.get(groups)).json()] == [second, first]
        assert (await client.put(f"{groups}/{first}", json={"name": "Changed"})).status_code == 200
        path = f"/v1/projects/{pid}/group"
        for gid in (first, second, None, first):
            assert (await client.put(path, json={"group_id": gid})).status_code == 204
            project = (await client.get("/v1/projects")).json()[0]
            assert project.get("personal_group", {}).get("id") == gid
        for gid in (second, second):
            assert (await client.put(path, json={"group_id": gid, "action": "add"})).status_code == 204
        project = (await client.get("/v1/projects")).json()[0]
        assert [g["id"] for g in project["personal_groups"]] == [second, first]
        assert (await client.put(path, json={"group_id": second, "action": "remove"})).status_code == 204
        assert (await client.get("/v1/projects")).json()[0]["personal_group"]["id"] == first
        await db_conn.execute("DELETE FROM project_members WHERE user_id=%s AND project_id=%s", (reader["id"], pid))
        assert (await client.put(path, json={"group_id": second})).status_code == 404
        assert (await client.post(f"{groups}/{first}/description-draft")).status_code == 422
        await seed.add_member(db_conn, pid, reader["id"], role="reader")
        assert "personal_group" not in (await client.get("/v1/projects")).json()[0]
