"""Project history limits and text comparisons. Only owners can enable automatic removal."""
from __future__ import annotations

import asyncio
from difflib import unified_diff

from ..auth.authz import project_role, role_at_least
from ..http_errors import refusal


async def usage(conn, project_id):
    # Each distinct file is charged once per project, independent of other projects.
    cur = await conn.execute(
        "SELECT COALESCE(sum(size_bytes),0) FROM documents WHERE doc_id IN "
        "(SELECT doc_id FROM project_documents WHERE project_id = %s)", (project_id,))  # HISTORY
    return int((await cur.fetchone())[0])


async def check_write(conn, project_id, *, document_id=None, actor=None, content=None, extra=1):
    # Document locks come first. Serialize writes to a capped project before counting.
    cur = await conn.execute(
        "SELECT max_bytes, max_versions, review_required, prune_versions FROM project_history_policy "
        "WHERE project_id = %s FOR UPDATE", (project_id,))
    row = await cur.fetchone()
    if row is None:
        return
    max_bytes, max_versions, review, prune = row
    victim = None
    if document_id and review and not role_at_least(await project_role(conn, actor, project_id), "maintainer"):
        raise refusal(409, "review_required", "Submit a library file for review before changing this version.")
    if document_id and max_versions:
        cur = await conn.execute("SELECT count(*) FROM project_documents WHERE project_doc_id = %s",
                                 (document_id,))  # HISTORY
        count = (await cur.fetchone())[0]
        if count + extra > max_versions:
            # Only a single append at the cap can expire a version. A merge or
            # lowering the cap must never silently discard a batch of history.
            if prune and content and count == max_versions:
                cur = await conn.execute(
                    "SELECT v.version FROM project_documents v WHERE v.project_doc_id=%s "  # HISTORY
                    "AND v.verified AND NOT v.is_current AND NOT EXISTS ("
                    "SELECT 1 FROM project_snapshots s WHERE s.project_id=v.project_id AND "
                    "s.manifest @> jsonb_build_array(jsonb_build_object('doc_id', v.doc_id))) "
                    "ORDER BY v.version LIMIT 1", (document_id,))
                victim = await cur.fetchone()
            if not victim:
                raise refusal(409, "version_limit", "Version limit reached. Ask the owner to review stored history.")
    if max_bytes and content:
        cur = await conn.execute(
            "SELECT size_bytes FROM documents WHERE doc_id = %s AND NOT EXISTS "
            "(SELECT 1 FROM project_documents WHERE project_id = %s AND doc_id = %s)",
            (content, project_id, content))  # HISTORY
        addition = await cur.fetchone()
        if addition and await usage(conn, project_id) + addition[0] > max_bytes:
            raise refusal(409, "storage_limit", "This file would exceed the project's storage limit.")

    return victim[0] if victim else None


async def compare_text(conn, before, after):
    """Only called after verifying both files in the same project or review."""
    async def lines(doc_id):
        cur = await conn.execute(
            "SELECT left(text, 4097) FROM doc_chunks WHERE doc_id = %s ORDER BY ord LIMIT 1001", (doc_id,))
        rows = await cur.fetchall()
        if not rows:
            raise refusal(409, "no_text", "Both files need extracted text before comparison.")
        text = '\n'.join(r[0] for r in rows)
        result = text.splitlines()
        if len(text) > 200000 or len(result) > 2000 or len(rows) > 1000 or any(len(r[0]) > 4096 for r in rows):
            raise refusal(409, "comparison_too_large", "These files are too large for an inline comparison.")
        return result

    left, right = await lines(before), await lines(after)
    return {"lines": await asyncio.to_thread(lambda: list(unified_diff(left, right, lineterm=""))[2:])}
