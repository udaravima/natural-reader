"""Migration 039 never enables pruning on an existing project."""
import pytest
from psycopg import AsyncConnection

from server.tests import seed
from server.tests.dbutil import apply_migrations, url_for
from server.tests.test_migration_017 import _drop, _one, _scratch_db, _user


@pytest.mark.asyncio
async def test_039_preserves_existing_policy_and_requires_explicit_opt_in():
    admin, name = await _scratch_db()
    try:
        url = url_for(name)
        await apply_migrations(url, max_version=38)
        async with await AsyncConnection.connect(url) as conn:
            owner = await _user(conn, "owner")
            pid = await seed.make_project(conn, owner)
            await conn.execute(
                "INSERT INTO project_history_policy(project_id,max_bytes,max_versions,review_required) "
                "VALUES (%s,1024,1,true)", (pid,))
        await apply_migrations(url)
        async with await AsyncConnection.connect(url) as conn:
            row = await _one(conn, "SELECT max_bytes,max_versions,review_required,prune_versions "
                             "FROM project_history_policy WHERE project_id=%s", (pid,))
            assert row == (1024, 1, True, False)
    finally:
        await _drop(admin, name)
