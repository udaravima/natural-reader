"""Upgrade an existing project without changing its documents or enabling limits."""
import pytest
from psycopg import AsyncConnection

from server.tests import seed
from server.tests.dbutil import apply_migrations, url_for
from server.tests.test_migration_017 import _drop, _one, _scratch_db, _user


@pytest.mark.asyncio
async def test_038_preserves_project_and_defaults_to_no_limits():
    admin, name = await _scratch_db()
    try:
        url = url_for(name)
        await apply_migrations(url, max_version=37)
        query = "SELECT * FROM project_documents WHERE project_id = %s"
        async with await AsyncConnection.connect(url) as conn:
            owner = await _user(conn, "owner")
            project = await seed.make_project(conn, owner)
            doc = "a" * 64
            await seed.seed_doc(conn, doc, owner, file_name="before.pdf")
            await seed.place_doc(conn, project, doc, owner)
            before = await _one(conn, query, (project,))
            assert before
        await apply_migrations(url, max_version=38)
        await apply_migrations(url, max_version=38)
        async with await AsyncConnection.connect(url) as conn:
            assert await _one(conn, query, (project,)) == before
            for table in ("project_reviews", "project_snapshots", "project_history_policy"):
                assert await _one(conn, f"SELECT count(*) FROM {table}") == (0,)
            assert await _one(conn, "SELECT count(*) FROM schema_migrations WHERE version=38") == (1,)
    finally:
        await _drop(admin, name)
