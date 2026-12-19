"""Rehearse an upgrade and a restore of a stopped, single-filing database."""
import pytest
from psycopg import AsyncConnection

from server.tests import seed
from server.tests.dbutil import apply_migrations, url_for
from server.tests.test_migration_017 import _drop, _one, _scratch_db, _user


@pytest.mark.asyncio
async def test_existing_filing_survives_upgrade_and_backup_supports_old_writes():
    admin, name = await _scratch_db()
    backup = name + "_backup"
    try:
        url = url_for(name)
        await apply_migrations(url, max_version=41)
        async with await AsyncConnection.connect(url) as conn:
            uid = await _user(conn, "member")
            pid = await seed.make_project(conn, uid)
            first, second = [(await _one(conn, "INSERT INTO personal_project_groups(user_id,name) "
                                        "VALUES (%s,%s) RETURNING id", (uid, label)))[0] for label in ("A", "B")]
            insert = "INSERT INTO personal_project_filing(user_id,project_id,group_id) VALUES (%s,%s,%s)"
            await conn.execute(insert, (uid, pid, first))
        await admin.execute(f'CREATE DATABASE "{backup}" TEMPLATE "{name}"')
        await apply_migrations(url)
        async with await AsyncConnection.connect(url) as conn:
            await conn.execute(insert, (uid, pid, second))
            assert await _one(conn, "SELECT count(*) FROM personal_project_filing") == (2,)
        async with await AsyncConnection.connect(url_for(backup)) as conn:
            assert await _one(conn, "SELECT group_id FROM personal_project_filing") == (first,)
            await conn.execute(insert + " ON CONFLICT(project_id,user_id) DO UPDATE SET group_id=excluded.group_id",
                               (uid, pid, second))
            assert await _one(conn, "SELECT group_id FROM personal_project_filing") == (second,)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{backup}"')
        await _drop(admin, name)
