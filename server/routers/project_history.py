"""Review, compare and manage a project's retained documents."""
from pathlib import PurePath
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from ..auth import deps
from ..auth.authz import assert_holds_upload, project_role, require_project_role, role_at_least
from ..http_errors import refusal
from ..services import doc_pipeline, doc_versions, project_events, project_history, project_paths
from .project_documents import FromLibraryIn, queue_helper

router = APIRouter(prefix="/v1/projects/{project_id}/history", tags=["projects"])
Reader = Annotated[deps.Principal, Depends(deps.require_capability("reader"))]
Connection = Annotated[object, Depends(deps.get_conn, scope="function")]


class Policy(BaseModel):
    model_config = ConfigDict(extra="forbid")
    max_bytes: int | None = Field(ge=1, le=2**53 - 1)
    max_versions: int | None = Field(ge=1, le=1_000_000)
    review_required: bool
    prune_versions: bool = False


class Name(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=255, pattern=r'^[^/\\\x00-\x1f]+$')


class Rename(Name):
    previous_name: str | None = Field(None, max_length=1024)
    name: str = Field(min_length=1, max_length=1024)
    version: int = Field(ge=1)


class Decision(BaseModel):
    approve: bool


@router.get("")
async def overview(project_id: UUID, principal: Reader, conn: Connection):
    access = await require_project_role(conn, principal, project_id, None, admin_ok=False)
    cur = await conn.execute("SELECT max_bytes, max_versions, review_required, prune_versions FROM project_history_policy "
                             "WHERE project_id = %s", (project_id,))
    size, count, review, prune = await cur.fetchone() or (None, None, False, False)
    cur = await conn.execute("SELECT id, label, taken_at, jsonb_array_length(manifest) FROM project_snapshots "
                             "WHERE project_id = %s ORDER BY taken_at DESC", (project_id,))
    snapshots = [dict(id=r[0], label=r[1], taken_at=r[2], count=r[3]) for r in await cur.fetchall()]
    cur = await conn.execute(
        "SELECT r.id, r.file_name, r.note, r.base_version, r.submitter, v.file_name, v.version "
        "FROM project_reviews r JOIN project_documents v ON v.project_doc_id=r.document_id "
        "AND v.is_current AND v.verified WHERE r.project_id=%s AND (r.submitter=%s OR %s) "
        "ORDER BY r.submitted_at", (project_id, principal.user_id, role_at_least(access.role, "maintainer")))
    reviews = [dict(id=r[0], name=r[1], note=r[2], base=r[3], mine=str(r[4]) == str(principal.user_id),
                    target=r[5], stale=r[3] != r[6]) for r in await cur.fetchall()]
    return dict(max_bytes=size, max_versions=count, review_required=review, prune_versions=prune,
                used_bytes=await project_history.usage(conn, project_id), snapshots=snapshots, reviews=reviews)


@router.put("/policy", status_code=204)
async def policy(project_id: UUID, body: Policy, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, "owner", lock=True, admin_ok=False)
    if body.prune_versions and (body.max_versions or 0) < 2:
        raise refusal(422, "invalid_limit", "Set a limit of at least two versions for automatic removal.")
    await conn.execute(
        "INSERT INTO project_history_policy(project_id,max_bytes,max_versions,review_required,prune_versions) VALUES (%s,%s,%s,%s,%s) "
        "ON CONFLICT (project_id) DO UPDATE SET max_bytes=excluded.max_bytes, "
        "max_versions=excluded.max_versions, review_required=excluded.review_required, "
        "prune_versions=excluded.prune_versions",
        (project_id, body.max_bytes, body.max_versions, body.review_required, body.prune_versions))
    await project_events.record(conn, project_id, principal.user_id, "project.history_policy", details=body.model_dump())
    return Response(status_code=204)


@router.post("/snapshots", status_code=201)
async def snapshot(project_id: UUID, body: Name, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, "maintainer", lock=True, admin_ok=False)
    rows = await doc_versions.list_project_documents(conn, project_id, show_email=False)
    manifest = [{k: d[k] for k in ("id", "name", "version", "doc_id")} for d in rows]
    cur = await conn.execute("INSERT INTO project_snapshots(project_id,label,manifest) VALUES (%s,%s,%s) RETURNING id",
                             (project_id, body.name, Jsonb(manifest)))
    await project_events.record(conn, project_id, principal.user_id, "project.snapshot", details={"name": body.name})
    return {"id": (await cur.fetchone())[0]}


@router.get("/snapshots/{snapshot_id}")
async def manifest(project_id: UUID, snapshot_id: UUID, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, None, admin_ok=False)
    cur = await conn.execute("SELECT manifest FROM project_snapshots WHERE project_id=%s AND id=%s",
                             (project_id, snapshot_id))
    row = await cur.fetchone()
    if row is None:
        raise refusal(404, "not_found", "Snapshot not found.")
    cur = await conn.execute("SELECT doc_id FROM project_documents WHERE project_id=%s AND verified",
                             (project_id,))  # HISTORY
    available = {r[0] for r in await cur.fetchall()}
    return [{**item, "doc_id": item["doc_id"] if item["doc_id"] in available else None} for item in row[0]]


@router.post("/snapshots/{snapshot_id}/restore")
async def restore_snapshot(project_id: UUID, snapshot_id: UUID, principal: Reader, conn: Connection):
    """Restore the recorded files together. Never remove files added after capture."""
    await require_project_role(conn, principal, project_id, "maintainer", lock=True, admin_ok=False)
    items = await manifest(project_id, snapshot_id, principal, conn)
    current = {d["id"]: d for d in await doc_versions.list_project_documents(conn, project_id, show_email=False)}
    changed = 0
    wake = False
    async with conn.transaction():
        for item in items:
            key = item["id"]
            now = current.get(key)
            if not now or not item["doc_id"]:
                raise refusal(409, "snapshot_incomplete", "A file was removed or merged. No changes were made.")
            content_changed = now["doc_id"] != item["doc_id"]
            if content_changed:
                versions = await doc_versions.list_versions(conn, project_id, key, show_email=False)
                source = next((v for v in versions if v["doc_id"] == item["doc_id"]), None)
                if not source:
                    raise refusal(409, "snapshot_incomplete", "A version is unavailable. No changes were made.")
                await doc_versions.restore_version(conn, principal.user_id, project_id, key, source["version"])
                wake |= await queue_helper(conn, key, principal.user_id)
            if content_changed or now["name"] != item["name"]:
                await project_paths.relocate(conn, project_id, key, item["name"])
                changed += 1
        if changed:
            await project_events.record(conn, project_id, principal.user_id, "project.snapshot_restored",
                                        details={"count": changed})
    if wake:
        doc_pipeline.wake()
    return {"changed": changed}


@router.delete("/snapshots/{snapshot_id}", status_code=204)
async def forget(project_id: UUID, snapshot_id: UUID, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, "maintainer", lock=True, admin_ok=False)
    cur = await conn.execute("DELETE FROM project_snapshots WHERE project_id=%s AND id=%s RETURNING label",
                             (project_id, snapshot_id))
    row = await cur.fetchone()
    if not row:
        raise refusal(404, "not_found", "Snapshot not found.")
    await project_events.record(conn, project_id, principal.user_id, "project.snapshot_removed", details={"name": row[0]})
    return Response(status_code=204)


@router.patch("/{document_id}/name", status_code=204)
async def rename(project_id: UUID, document_id: UUID, body: Rename, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, "maintainer", lock=True, admin_ok=False)
    await doc_versions.lock_document(conn, project_id, document_id)
    current = await doc_versions.document_ref(conn, document_id)
    if current["version"] != body.version or (body.previous_name and current["name"] != body.previous_name):
        raise refusal(409, "stale_version", "The current version changed. Refresh and try again.")
    if PurePath(current["name"]).suffix.lower() != PurePath(body.name).suffix.lower():
        raise refusal(422, "extension", "Keep the original file extension.")
    await project_paths.relocate(conn, project_id, document_id, project_paths.validate(body.name))
    await project_events.record(conn, project_id, principal.user_id, "document.renamed",
                                details={"old_name": current["name"], "name": body.name})
    return Response(status_code=204)


@router.get("/{document_id}/compare")
async def compare(project_id: UUID, document_id: UUID, before: int, after: int, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, None, admin_ok=False)
    versions = await doc_versions.list_versions(conn, project_id, document_id, show_email=False)
    by_number = {v["version"]: v["doc_id"] for v in versions}
    if before not in by_number or after not in by_number:
        raise refusal(404, "not_found", "Version not found.")
    return await project_history.compare_text(conn, by_number[before], by_number[after])


@router.post("/{document_id}/reviews", status_code=201)
async def propose(project_id: UUID, document_id: UUID, body: FromLibraryIn, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, "contributor", lock=True, admin_ok=False)
    await doc_versions.lock_document(conn, project_id, document_id)
    await assert_holds_upload(conn, body.doc_id, principal.user_id)
    target = await doc_versions.document_row(conn, project_id, document_id, show_email=False)
    if target["doc_id"] == body.doc_id:
        raise refusal(409, "already_current", "That file is already current.")
    name = await doc_versions.filed_name(conn, body.doc_id, principal.user_id)
    cur = await conn.execute(
        "INSERT INTO project_reviews(project_id,document_id,base_version,submitter,doc_id,file_name,note) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id",
        (project_id, document_id, target["version"], principal.user_id, body.doc_id, name,
         doc_versions.clean_note(body.note)))
    row = await cur.fetchone()
    if not row:
        raise refusal(409, "pending", "Withdraw the existing proposal before resubmitting.")
    await project_events.record(conn, project_id, principal.user_id, "document.proposed", details={"name": target["name"]})
    return {"id": row[0]}


async def _proposal(conn, project_id, review_id):
    cur = await conn.execute(
        "SELECT r.document_id, r.base_version, r.submitter, r.doc_id, r.file_name, r.note "
        "FROM project_reviews r WHERE r.project_id=%s AND r.id=%s", (project_id, review_id))
    row = await cur.fetchone()
    if not row:
        raise refusal(404, "not_found", "Proposal not found.")
    return row


@router.get("/reviews/{review_id}/changes")
async def preview(project_id: UUID, review_id: UUID, principal: Reader, conn: Connection):
    await require_project_role(conn, principal, project_id, "maintainer", admin_ok=False)
    target, base, user, content, _, _ = await _proposal(conn, project_id, review_id)
    await assert_holds_upload(conn, content, user)
    current = await doc_versions.document_row(conn, project_id, target, show_email=False)
    if not current or current["version"] != base:
        raise refusal(409, "stale_version", "The base version changed. Request a new proposal.")
    return await project_history.compare_text(conn, current["doc_id"], content)


@router.post("/reviews/{review_id}", status_code=204)
async def decide(project_id: UUID, review_id: UUID, body: Decision, principal: Reader, conn: Connection):
    access = await require_project_role(conn, principal, project_id, None, lock=True, admin_ok=False)
    target, base, user, content, name, note = await _proposal(conn, project_id, review_id)
    mine = str(user) == str(principal.user_id)
    if not (mine and not body.approve) and not role_at_least(access.role, "maintainer"):
        raise refusal(403, "insufficient_role", "A maintainer must review this proposal.")
    if body.approve:
        if not role_at_least(await project_role(conn, user, project_id), "contributor"):
            raise refusal(409, "role_changed", "The submitter can no longer contribute.")
        if mine:
            raise refusal(403, "self_review", "Another maintainer must approve your proposal.")
        await assert_holds_upload(conn, content, user)
        await doc_versions.lock_document(conn, project_id, target)
        if (await doc_versions.document_ref(conn, target))["version"] != base:
            raise refusal(409, "stale_version", "The base version changed. Request a new proposal.")
        await doc_versions.add_version(conn, principal.user_id, project_id, target,
                                       doc_id=content, file_name=name, note=note)
        if await queue_helper(conn, target, principal.user_id):
            doc_pipeline.wake()
    await conn.execute("DELETE FROM project_reviews WHERE id=%s", (review_id,))
    await project_events.record(conn, project_id, principal.user_id,
                                "document.approved" if body.approve else "document.rejected",
                                subject_user_id=str(user))
    return Response(status_code=204)
