"""
Document content, library entries and the jobs that derive text/embeddings.

`documents` is content owned by nobody; a user holds it through a library
entry (`library_entries`), a project through a placement (`project_documents`).
Who-holds-what writes and garbage collection live in `services/doc_content.py`
(A1 spec §3, §5). The content state machine (spec §4):

    stored → extracting → extracted → indexing → indexed | failed

`registered` is legacy only: rows from the client-chunk era with neither
bytes nor chunks, until their first verified upload.

Extraction writes a doc's chunks with `doc_pipeline.replace_chunks`: the whole
set is deleted and re-inserted in one transaction, so a re-index or legacy
re-extraction swaps the index atomically — search sees the old chunks until
commit, never a half-written set.
"""
from __future__ import annotations

import asyncio
import logging
import re
import uuid
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path as PathParam, Request, Response
from fastapi.responses import FileResponse
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, field_validator

from ..audit import audit
from ..auth.authz import (
    assert_can_read_doc,
    assert_holds_upload,
    effective_holding_sql,
    listed_docs_params,
    listed_docs_where,
    visible_projects_params,
    visible_projects_where,
)
from ..auth.deps import Principal, require_capability
from ..db import get_pool, is_ready
from ..http_body import COUNTS_ITS_OWN, upload_docs, upload_form
from ..http_errors import BUSY_MESSAGE, refusal
from ..services import (
    doc_content, doc_describe, doc_pipeline, doc_storage, doc_versions, docling_convert, docling_limits,
    describe_queue, embedding_state, extract, helper, index_queue, people,
)
from ..services.doc_search import ReadableDoc, search_chunks
from ..services.embeddings import embed_query


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/v1/docs", tags=["docs"])

# doc_id is the server-computed sha256 hex digest of the content's bytes.
# Path parameters are constrained to exactly that shape (SEC-1): FastAPI
# otherwise accepts arbitrary strings, and a doc id ends up in SQL, logs and
# (via doc_storage.place) a filesystem path.
DOC_ID_PATTERN = r"^[0-9a-f]{64}$"
DocId = Annotated[str, PathParam(pattern=DOC_ID_PATTERN)]


# ---------- request / response models ----------

class SearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    k: int = Field(default=5, ge=1, le=20)


class DocPatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_name: str | None = Field(default=None, max_length=255)
    tags: list[str] | None = None


class ConvertOptionsIn(BaseModel):
    preset: str = Field(default="standard", pattern="^(fast|standard|accurate)$")
    ocr: bool = False
    tables: bool = True
    images: str = Field(default="drop", pattern="^(drop|embed|describe)$")
    # Inclusive 1-based [start, end]. None = whole document.
    page_range: list[int] | None = None

    @field_validator("page_range")
    @classmethod
    def _page_range_is_start_then_end(cls, value: list[int] | None) -> list[int] | None:
        if value is not None and not (len(value) == 2 and 1 <= value[0] <= value[1]):
            raise ValueError("page_range must be [start, end], counted from 1, with start <= end")
        return value


# ---------- helpers ----------

def _ensure_ready() -> None:
    if not is_ready():
        raise HTTPException(
            status_code=503,
            detail="Database unavailable — doc indexing is offline",
        )


def _epoch_ms(ts) -> int:
    return int(ts.timestamp() * 1000)


def _doc_projects_sql(alias: str) -> str:
    """JSON array `[{id, name, document_id, version, versions_count}]`: the
    visible projects where `<alias>` is a document's verified CURRENT version
    (V1 spec §5.2). An old version is never a chip — `newer_in` covers it.
    Everyone, including whoever uploaded it, sees only projects they belong
    to: listing others would leak their names. Sorted by name, then id. Bind
    with `_doc_projects_params(user_id)`; SELECT-list params come BEFORE join
    and WHERE params."""
    return (
        "COALESCE((SELECT json_agg(json_build_object('id', _vp.id, 'name', _vp.name, "
        "'document_id', _vpd.project_doc_id, 'version', _vpd.version, "
        "'versions_count', (SELECT count(*) FROM project_documents _vc "  # HISTORY
        "WHERE _vc.project_doc_id = _vpd.project_doc_id AND _vc.verified))::jsonb "
        "|| CASE WHEN _vpd.relative_path IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('path',_vpd.relative_path) END "
        "ORDER BY _vp.name, _vp.id) "
        "FROM project_documents _vpd JOIN projects _vp ON _vp.id = _vpd.project_id "  # CURRENT
        f"WHERE _vpd.doc_id = {alias}.doc_id AND _vpd.is_current "
        f"AND {effective_holding_sql('_vpd')} AND {visible_projects_where('_vp')}), '[]'::json)"
    )


def _doc_projects_params(user_id: str) -> list[str]:
    return visible_projects_params(user_id)


# The caller's own entry (if any) and who shared it. Bind `_ENTRY_JOIN` with
# [user_id], after SELECT-list params and before WHERE params.
_ENTRY_JOIN = (
    "LEFT JOIN library_entries _me ON _me.doc_id = d.doc_id AND _me.user_id = %s "
    "LEFT JOIN users _sb ON _sb.id = _me.shared_by"
)
# The name the caller sees (V1 spec §7): their entry's; for a row they see
# only through a project, the name stored on a visible version (as filed —
# never borrowed live from the filer's entry); else the canonical name.
# Needs `_ENTRY_JOIN`; bind with `_display_name_params`.
_DISPLAY_NAME = doc_versions.display_name_sql("d", "_me")
_display_name_params = doc_versions.display_name_params


# Bind with `_display_name_params(user_id)`.
_ENTRY_COLS = (
    f"{_DISPLAY_NAME} AS file_name, "
    "COALESCE(_me.tags, '{}') AS tags, _me.added_via AS added_via, "
    "_me.shared_by AS shared_by_id, COALESCE(_sb.display_name, _sb.email) AS shared_by_name"
)


# What the helper wrote for MY entry (helper spec §5.1, §5.4): its description, else what a project I'm a member of
# shows for the file; and the tags it suggests that aren't among my own (in the helper's order). Never what was
# written for another person's entry. Needs `_ENTRY_JOIN`; bind `_description_params(user_id)`.
_DESCRIPTION = f"COALESCE(_me.gen_description, {doc_versions.project_description_sql('d')})"
_GENERATED_COLS = (
    f"{_DESCRIPTION} AS description, _me.gen_at IS NOT NULL AS generated, "
    "ARRAY(SELECT _g.t FROM unnest(COALESCE(_me.gen_tags, '{}')) WITH ORDINALITY AS _g(t, n) "
    "      WHERE NOT (_g.t = ANY(COALESCE(_me.tags, '{}'))) ORDER BY _g.n) AS suggested_tags"
)


def _description_params(user_id: str) -> list[str]:
    return doc_versions.project_description_params(user_id)


def _entry_fields(rec: dict[str, Any]) -> dict[str, Any]:
    sid, sname = rec.pop("shared_by_id", None), rec.pop("shared_by_name", None)
    rec["shared_by"] = {"id": str(sid), "name": sname} if sid else None
    rec["in_library"] = rec.get("added_via") is not None
    return rec


async def _fetch_doc_status(conn, doc_id: str, user_id: str) -> dict[str, Any] | None:
    async with conn.cursor() as cur:
        await cur.execute(
            f"""
            SELECT d.doc_id, d.file_type, d.size_bytes, d.page_count,
                   d.state, d.embedding_model, d.embedding_dim, d.error_message,
                   d.created_at, d.updated_at,
                   d.conversion_state, d.conversion_options, d.conversion_error,
                   d.converted_at, d.conversion_progress, d.bytes_path, {_ENTRY_COLS},
                   {_doc_projects_sql('d')} AS projects,
                   {doc_versions.versions_in_sql('d')} AS versions_in,
                   COALESCE(c.cnt, 0) AS chunk_count,
                   COALESCE(c.embedded, 0) AS embedded_count,
                   COALESCE(p.page_cnt, 0) AS converted_page_count
            FROM documents d
            {_ENTRY_JOIN}
            LEFT JOIN (
                SELECT doc_id,
                       COUNT(*) AS cnt,
                       COUNT(embedding) AS embedded
                FROM doc_chunks
                GROUP BY doc_id
            ) c ON c.doc_id = d.doc_id
            LEFT JOIN (
                SELECT doc_id, COUNT(*) AS page_cnt FROM doc_pages GROUP BY doc_id
            ) p ON p.doc_id = d.doc_id
            WHERE d.doc_id = %s
            """,
            [*_display_name_params(user_id), *_doc_projects_params(user_id),
             *doc_versions.versions_in_params(user_id), user_id, doc_id],
        )
        row = await cur.fetchone()
        if not row:
            return None
        cols = [d.name for d in cur.description]
    rec = dict(zip(cols, row))
    rec["created_at"] = _epoch_ms(rec["created_at"])
    rec["updated_at"] = _epoch_ms(rec["updated_at"])
    if rec.get("converted_at") is not None:
        rec["converted_at"] = _epoch_ms(rec["converted_at"])
    # Don't leak the absolute filesystem path to the client.
    rec["has_pdf"] = bool(rec.pop("bytes_path", None)) and rec["file_type"] == "pdf"
    return _entry_fields(rec)


# ---------- authz ----------

async def _require_upload_holder(
    doc_id: DocId,
    principal: Principal = Depends(require_capability("reader")),
) -> Principal:
    """Route dependency: 401 if unauthenticated, 403 if the caller lacks the
    `reader` capability, 404 unless the caller holds an UPLOAD entry for the
    doc (missing and not-held are indistinguishable to the caller)."""
    _ensure_ready()
    pool = get_pool()
    async with pool.connection() as conn:
        await assert_holds_upload(conn, doc_id, principal.user_id)
    return principal


async def _require_doc_reader(
    doc_id: DocId,
    principal: Principal = Depends(require_capability("reader")),
) -> Principal:
    """Read gate: 403 if the caller lacks the `reader` capability, then a
    library entry for the doc, or owner/member of any project it is placed in
    (404 otherwise — missing and not-readable are indistinguishable to the
    caller). See `server/auth/authz.py`'s `readable_docs_where`."""
    _ensure_ready()
    pool = get_pool()
    async with pool.connection() as conn:
        await assert_can_read_doc(conn, doc_id, principal.user_id)
    return principal


async def _require_content_op(doc_id: DocId,
                              principal: Principal = Depends(_require_doc_reader)) -> Principal:
    """Content-changing ops (convert, delete converted markdown) change the
    document for everyone who uses it: only the sole holder or an admin
    (spec §5). Readers who may not get 409 content_shared with a reason;
    non-readers already got 404 from _require_doc_reader."""
    async with get_pool().connection() as conn:
        reason = await doc_content.content_ops_refusal(
            conn, doc_id, principal.user_id, is_admin=principal.role == "admin")
    if reason:
        raise _content_shared(reason, doc_id, principal.user_id)
    return principal


# ---------- routes ----------

@router.get("")
async def list_documents(
    q: str | None = None,
    project_id: uuid.UUID | None = None,
    tag: str | None = None,
    principal: Principal = Depends(require_capability("reader")),
) -> list[dict[str, Any]]:
    """
    List docs in my library (uploaded or shared with me) plus the CURRENT
    versions of documents in projects I belong to (V1 spec §2: old versions
    are readable, never listed). Access is resolved in SQL via
    `listed_docs_where` — never post-filtered in Python — so a doc nobody
    gave me can never appear, even if it happens to match `q`/`tag`. Name,
    tags, `added_via` and `shared_by` come from MY entry; a project-only row
    has `in_library: false` and the name its filer gave it (`_DISPLAY_NAME`).
    """
    _ensure_ready()
    uid = principal.user_id
    where = [listed_docs_where("d")]
    where_params: list[Any] = listed_docs_params(uid)
    if q:
        # Match the name the caller is shown, never a name they can't see.
        # ...and the helper's words as the row shows them (helper spec §5.4: search matches both).
        where.append(f"({_DISPLAY_NAME} ILIKE %s OR %s = ANY(_me.tags) "
                     f"OR {_DESCRIPTION} ILIKE %s OR %s = ANY(_me.gen_tags))")
        where_params += [*_display_name_params(uid), f"%{q}%", q, *_description_params(uid), f"%{q}%", q.lower()]
    if project_id:
        # Only a project the caller can see: filtering a shared doc by a
        # guessed project id must not reveal whether someone placed it there.
        where.append(
            "EXISTS (SELECT 1 FROM project_documents _fpd "
            "JOIN projects _fp ON _fp.id = _fpd.project_id "
            f"WHERE _fpd.doc_id = d.doc_id AND _fpd.project_id = %s AND _fpd.is_current "  # CURRENT
            f"AND {effective_holding_sql('_fpd')} AND {visible_projects_where('_fp')})"
        )
        where_params += [project_id, *visible_projects_params(uid)]
    if tag:
        where.append("(%s = ANY(_me.tags) OR %s = ANY(_me.gen_tags))")
        where_params += [tag, tag]
    sql = (
        f"SELECT d.doc_id, d.state, {_ENTRY_COLS}, {_GENERATED_COLS}, {_doc_projects_sql('d')} AS projects, "
        f"{doc_versions.versions_in_sql('d', only_old=True)} AS newer_in "
        f"FROM documents d {_ENTRY_JOIN} "
        f"WHERE {' AND '.join(where)} ORDER BY d.updated_at DESC"
    )
    # psycopg binds by position: SELECT-list params, then the join, then WHERE.
    params = [*_display_name_params(uid), *_description_params(uid), *_doc_projects_params(uid),
              *doc_versions.versions_in_params(uid), uid, *where_params]
    pool = get_pool()
    async with pool.connection() as conn:
        cur = await conn.execute(sql, params)
        cols = [c.name for c in cur.description]
        rows = [dict(zip(cols, r)) for r in await cur.fetchall()]
        await index_queue.mark_queued(conn, rows)
        busy = await describe_queue.waiting_entries(conn, uid, [r["doc_id"] for r in rows])
    for r in rows:
        r["describing"] = r["doc_id"] in busy
    return [_entry_fields(r) for r in rows]


async def _lock_existing(conn, doc_id: str):
    """Lock existing content FOR SHARE before adding an entry, so a concurrent
    GC (FOR UPDATE) either finishes first — we then see no row — or waits for
    us. Returns (state, extracted_by, bytes_path, conversion_state, file_type) or None."""
    cur = await conn.execute(
        "SELECT state, extracted_by, bytes_path, conversion_state, file_type FROM documents "
        "WHERE doc_id = %s FOR SHARE", (doc_id,))
    return await cur.fetchone()


class LibraryUploadIn(BaseModel):
    """The text fields beside an upload's `file`."""
    file_name: str | None = None
    tags: list[str] = []
    client_doc_id: str | None = None


@router.post("", max_body_size=COUNTS_ITS_OWN, openapi_extra=upload_docs(LibraryUploadIn))
async def register_document(
    request: Request,
    response: Response,
    principal: Principal = Depends(require_capability("reader")),
) -> dict[str, Any]:
    """Add a file to my library (A1 spec §4). The server hashes the uploaded
    bytes — that hash IS the doc id; `client_doc_id` is only a hint. Existing
    content → 200 dedupe, no rework. New content → 202 and an extract + embed
    job in the queue (`queued`). Proof of possession: nobody gets an entry without
    sending the bytes."""
    _ensure_ready()
    async with upload_form(request, LibraryUploadIn, limit_mb=doc_storage.largest_cap_mb()) as (file, form):
        name = (form.file_name or file.filename or "").strip()[:255] or "document"
        staged = await doc_storage.stage_upload(file, name)
    client_doc_id = form.client_doc_id
    try:
        doc_id = staged.sha256
        if client_doc_id and client_doc_id != doc_id:
            # The hint is free text from the client: log it only when it has
            # the shape of an id, so a WARNING line never carries anything else.
            hint = client_doc_id if re.fullmatch(DOC_ID_PATTERN, client_doc_id) else "(malformed)"
            logger.warning("Client hash hint mismatch for user %s: hint %s, server %s",
                           principal.user_id, hint, doc_id)
        created, existing = await _add_upload_entry(principal.user_id, staged, name, form.tags)
        job = await _after_upload(doc_id, staged, created, existing)
    finally:
        doc_storage.discard(staged)  # no-op once placed
    await _queue_after_upload(doc_id, job, principal.user_id)
    await _queue_helper_for_entry(principal.user_id, doc_id)
    state, queued = await _state_and_queued(doc_id)
    response.status_code = 202 if job == "pipeline" else 200
    return {"doc_id": doc_id, "dedup": not created, "state": state, "queued": queued}


async def _queue_helper_for_entry(user_id: str, doc_id: str) -> None:
    """After a Library upload (helper spec §5.3): queue the helper for the uploader's entry, which waits for indexing.
    Never fails an upload whose file is already safe: the row's Generate still works."""
    try:
        async with get_pool().connection() as conn:
            queued = await doc_describe.queue_entry(conn, user_id, doc_id)
    except Exception:  # noqa: BLE001 — see above
        logger.warning("Could not queue the helper for %s", doc_id, exc_info=True)
        return
    if queued:
        doc_pipeline.wake()


# What a `prelock` returns when it decided nothing is to be stored (bulk upload: unchanged, skipped, left alone).
STORE_NOTHING = object()


async def _store_and_hold(staged, name: str, hold, *, prelock=None):
    """Create-or-find the content and insert ONE holding for it, in one
    transaction (A1 spec §3, races): the content row is inserted, or locked
    FOR SHARE if it exists, then `hold(conn, created)` inserts the holding —
    a library entry, or (V1) a project document's version — and returns its
    outcome; raising rolls it all back. `prelock(conn)` runs FIRST in the
    same transaction: a version upload locks its document there, so the lock
    order is project_docs → documents everywhere (V1 spec §4.4). Retries ONCE
    if a GC removed the row between our conflicting INSERT and our lock — the
    caller never sees a 5xx. Returns (created, existing, outcome). A `prelock` that returns STORE_NOTHING ends
    there: its own writes commit, no content is written, and the answer is (False, None, STORE_NOTHING).

    Identical bytes are one row with one type, for every project, so a document's type wins over download-only: a
    document upload turns the row into a document to index, and a download-only upload takes the document as it is.
    `staged.file_type` ends as the row's."""
    for attempt in (1, 2):
        async with get_pool().connection() as conn:
            async with conn.transaction():
                if prelock is not None and await prelock(conn) is STORE_NOTHING:
                    return False, None, STORE_NOTHING
                cur = await conn.execute(
                    # 'stored' until a runner takes its job: a second upload of the same bytes meanwhile
                    # queues nothing more, because a document has one job at most (doc_index_jobs).
                    "INSERT INTO documents (doc_id, file_name, file_type, size_bytes, state, "
                    "extracted_by) VALUES (%s,%s,%s,%s,%s,'server') "
                    "ON CONFLICT (doc_id) DO NOTHING RETURNING doc_id",
                    (staged.sha256, name, staged.file_type, staged.size,
                     "attachment" if staged.file_type == "attachment" else "stored"))
                created = await cur.fetchone() is not None
                existing = None
                if not created:
                    if staged.file_type != "attachment":
                        # Before the shared lock: two uploads each holding it and then writing would deadlock.
                        cur = await conn.execute(
                            "UPDATE documents SET file_type = %s, state = 'stored', error_message = NULL, "
                            "updated_at = now() WHERE doc_id = %s AND file_type = 'attachment'",
                            (staged.file_type, staged.sha256))
                        if cur.rowcount:
                            logger.info("Download-only content %s is now a document (%s)",
                                        staged.sha256, staged.file_type)
                    existing = await _lock_existing(conn, staged.sha256)
                    if existing is None:
                        if attempt == 1:
                            logger.warning("Upload of %s lost a race with GC; retrying once",
                                           staged.sha256)
                            continue
                        raise refusal(503, "busy", BUSY_MESSAGE)
                    staged.file_type = existing[-1]
                outcome = await hold(conn, created)
        return created, existing, outcome
    raise AssertionError("unreachable")


async def _add_upload_entry(user_id: str, staged, name: str, tags: list[str]):
    """The library holding: an upload entry — the one caller that verifies,
    because the bytes are in hand."""
    async def hold(conn, created):
        return await doc_content.add_entry(
            conn, user_id, staged.sha256, via="upload", verified=True, tags=tags,
            file_name=None if created else name)

    created, existing, outcome = await _store_and_hold(staged, name, hold)
    if outcome != "exists":
        audit("entry.added", user=user_id, doc=staged.sha256, via="upload",
              dedup=str(not created).lower())
    return created, existing


async def _queue_after_upload(doc_id: str, job: str | None, user_id: str) -> None:
    """Queue what _after_upload decided. The uploader hears how a new document's indexing ended; a legacy swap is no
    news. A full pool doesn't fail an upload whose file is already safe: the answer says `queued: false`, the screen
    offers Retry index, and the next start queues every stuck document anyway."""
    if job is None:
        return
    try:
        await doc_pipeline.enqueue_index(doc_id, job=job, requested_by=user_id if job == "pipeline" else None)
    except Exception:  # noqa: BLE001 — see above
        logger.warning("Indexing of %s not queued: no database connection free", doc_id, exc_info=True)


async def _state_and_queued(doc_id: str) -> tuple[str, bool]:
    async with get_pool().connection() as conn:
        cur = await conn.execute("SELECT state, EXISTS (SELECT 1 FROM doc_index_jobs j WHERE j.doc_id = d.doc_id) "
                                 "FROM documents d WHERE d.doc_id = %s", (doc_id,))
        return await cur.fetchone()


BUSY_DOCUMENT = "This document is being indexed. Try again when it has finished."


async def _after_upload(doc_id: str, staged, created: bool, existing) -> str | None:
    """Put verified bytes in place (after the INSERT committed) and decide
    what, if anything, runs next. Returns the job to queue ('pipeline',
    'legacy_swap'; see _queue_after_upload), or None."""
    if created:
        try:
            await _place(doc_id, staged)
        except Exception:
            logger.exception("Could not store uploaded bytes for %s", doc_id)
            try:
                async with get_pool().connection() as conn:
                    await conn.execute(
                        "UPDATE documents SET state = CASE WHEN file_type = 'attachment' THEN 'attachment' ELSE 'failed' END, error_message = %s, "
                        "updated_at = now() WHERE doc_id = %s AND bytes_path IS NULL",
                        ("Could not store the uploaded file — upload it again.", doc_id))
            except Exception:
                logger.exception("Could not record failure state for %s", doc_id)
            raise
        return None if staged.file_type == "attachment" else "pipeline"
    state, extracted_by, bytes_path, conversion_state, _file_type = existing
    bytes_path = doc_storage.resolve_stored(bytes_path)
    was_download_only = bool(bytes_path) and Path(bytes_path).suffix == ".bin" and staged.file_type != "attachment"
    old_file_ok = bool(bytes_path) and (not was_download_only or extracted_by == "client") and (
        await asyncio.to_thread(doc_storage.sha256_file, Path(bytes_path))) == doc_id
    if not old_file_ok or extracted_by == "client" or was_download_only:
        if bytes_path and not Path(bytes_path).exists():
            logger.warning("Content %s had missing bytes; restored from this upload", doc_id)
        await _place(doc_id, staged)
        if was_download_only:  # the cleanup deletes only bytes_path, so the old name must not stay behind
            Path(bytes_path).unlink(missing_ok=True)
    if extracted_by == "client" and not old_file_ok and conversion_state is not None:
        # A legacy conversion made from missing or mismatched (unverified)
        # bytes: discard it now, as run_legacy_swap does, so nothing re-seeds
        # chunks from it and a later upload can't relabel it server-derived.
        await _discard_conversion(doc_id)
        conversion_state = None
    if extracted_by == "client":
        if state == "indexed":
            if conversion_state == "converted" and old_file_ok:
                # Its converted pages came from bytes that hash to the id: already
                # server-derived. Trust it without rework.
                async with get_pool().connection() as conn:
                    await conn.execute(
                        "UPDATE documents SET extracted_by = 'server', updated_at = now() "
                        "WHERE doc_id = %s", (doc_id,))
                return None
            return "legacy_swap"
        await _set_state(doc_id, "stored")
        return "pipeline"
    if state in ("stored", "failed", "registered"):
        await _set_state(doc_id, "stored")
        return "pipeline"
    if state == "extracted":
        return "pipeline"
    return None  # extracting / indexing / indexed: dedupe, nothing to redo


async def _discard_conversion(doc_id: str) -> None:
    async with get_pool().connection() as conn:
        async with conn.transaction():
            await conn.execute("DELETE FROM doc_pages WHERE doc_id = %s", (doc_id,))
            await conn.execute(
                "UPDATE documents SET conversion_state = NULL, conversion_options = NULL, "
                "conversion_error = NULL, converted_at = NULL, updated_at = now() "
                "WHERE doc_id = %s", (doc_id,))
    logger.warning("Legacy conversion of %s discarded: made from unverified bytes", doc_id)


async def _place(doc_id: str, staged) -> None:
    """Move the upload into the store and point the row at it. A document upload of the same bytes may have turned the
    row into a document since this one read it; a download-only file is then not wanted, and is removed at once,
    because cleanup deletes only the file the row names."""
    path = doc_storage.place(staged, doc_id)
    download_only = staged.file_type == "attachment"
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "UPDATE documents SET bytes_path = %s, "
            "error_message = CASE WHEN file_type = 'attachment' THEN NULL ELSE error_message END, "
            "updated_at = now() WHERE doc_id = %s" + (" AND file_type = 'attachment'" if download_only else ""),
            (str(path), doc_id))
    if download_only and not cur.rowcount:
        path.unlink(missing_ok=True)


async def _set_state(doc_id: str, state: str) -> None:
    async with get_pool().connection() as conn:
        await conn.execute(
            "UPDATE documents SET state = %s, error_message = NULL, updated_at = now() "
            "WHERE doc_id = %s", (state, doc_id))


@router.get("/{doc_id}")
async def get_document(
    doc_id: DocId, reader: Principal = Depends(_require_doc_reader)
) -> dict[str, Any]:
    _ensure_ready()
    pool = get_pool()
    async with pool.connection() as conn:
        status = await _fetch_doc_status(conn, doc_id, reader.user_id)
        if status:
            await index_queue.mark_queued(conn, [status])
    if not status:
        raise HTTPException(status_code=404, detail="Document not found")
    return status


class ReadingPositionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # A tab may still be open after a different account signs in.
    owner: str
    page: int = Field(strict=True, ge=1, le=2147483647)
    sentence_index: int = Field(strict=True, ge=-1, le=2147483647)
    revision: int = Field(strict=True, ge=0, lt=2**53)


@router.get("/{doc_id}/position")
async def reading_position(doc_id: DocId, response: Response,
                           reader: Principal = Depends(_require_doc_reader)):
    response.headers["Cache-Control"] = "private, no-store"
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "SELECT page, sentence_index, revision FROM reading_positions WHERE user_id=%s AND doc_id=%s",
            (reader.user_id, doc_id))
        page, index, revision = await cur.fetchone() or (1, -1, 0)
    return dict(owner=str(reader.user_id), page=page, sentence_index=index, revision=revision)


@router.put("/{doc_id}/position")
async def save_reading_position(doc_id: DocId, body: ReadingPositionIn,
                                reader: Principal = Depends(_require_doc_reader)):
    if body.owner != str(reader.user_id):
        raise refusal(409, "account_changed", "Reopen the document in your current account.")
    async with get_pool().connection() as conn:
        args = (body.page, body.sentence_index, reader.user_id, doc_id)
        if body.revision == 0:
            cur = await conn.execute(
                "INSERT INTO reading_positions (page, sentence_index, user_id, doc_id, revision) "
                "VALUES (%s,%s,%s,%s,1) ON CONFLICT DO NOTHING RETURNING revision", args)
        else:
            cur = await conn.execute(
                "UPDATE reading_positions SET page=%s, sentence_index=%s, revision=revision+1 "
                "WHERE user_id=%s AND doc_id=%s AND revision=%s RETURNING revision",
                (*args, body.revision))
        row = await cur.fetchone()
        if not row:
            raise refusal(409, "position_changed", "Reading position changed. Reopen to resume.")
    return {"revision": row[0]}


# What GET /{doc_id}/file serves each stored type as.
_FILE_MEDIA_TYPES = {
    "pdf": "application/pdf",
    "text": "text/plain; charset=utf-8",
    "markdown": "text/markdown; charset=utf-8",
}


@router.get("/{doc_id}/file")
async def get_document_file(
    doc_id: DocId, reader: Principal = Depends(_require_doc_reader)
) -> FileResponse:
    """The stored bytes, so anyone who can read the document — its holders,
    share recipients, project owners and members — can open it in the reader
    (404 to everyone else, like GET /{doc_id}). Named with the caller's own
    name for it: their entry's, or for a project row the name its filer gave
    (`_DISPLAY_NAME`), never a stranger's. No stored bytes (a pre-A1 row, or
    the file has gone from disk) is 409 bytes_missing. Never cached."""
    _ensure_ready()
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            f"SELECT d.file_type, d.bytes_path, {_DISPLAY_NAME} "
            f"FROM documents d {_ENTRY_JOIN} WHERE d.doc_id = %s",
            [*_display_name_params(reader.user_id), reader.user_id, doc_id])
        row = await cur.fetchone()
    if row is None:
        raise refusal(404, "not_found", "Document not found")
    file_type, bytes_path, file_name = row
    bytes_path = doc_storage.resolve_stored(bytes_path)
    if not bytes_path or not Path(bytes_path).is_file():
        raise refusal(409, "bytes_missing", "Upload the file again first.")
    return FileResponse(
        bytes_path, media_type=_FILE_MEDIA_TYPES.get(file_type, "application/octet-stream"),
        filename=file_name, content_disposition_type="attachment" if file_type == "attachment" else "inline",
        # A browser's cache is keyed by URL, not by who is signed in: kept
        # there, the bytes would reach the next user of a shared browser (or
        # a recipient after a revoke) without passing the read gate.
        headers={"Cache-Control": "private, no-store",
                 # Uploaded bytes, served inline on the API's origin: the
                 # browser must take the type we send, never sniff one.
                 "X-Content-Type-Options": "nosniff"})


@router.get("/{doc_id}/figures/{number}.png")
async def get_document_figure(
    doc_id: DocId, number: Annotated[int, PathParam(ge=1)],
    _reader: Principal = Depends(_require_doc_reader),
) -> FileResponse:
    """A picture a conversion kept, for anyone who can read the document (404 to
    everyone else, like GET /{doc_id}). Never cached, for the reason GET /file gives."""
    path = doc_storage.figure_path(doc_id, number)
    if not path.is_file():
        raise refusal(404, "not_found", "Picture not found")
    return FileResponse(path, media_type="image/png",
                        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.patch("/{doc_id}")
async def patch_document(
    doc_id: DocId, body: DocPatchIn,
    principal: Principal = Depends(require_capability("reader")),
) -> dict[str, Any]:
    """
    Rename or retag MY library entry. Other holders' names and tags, and the
    content itself, are untouched. `file_name` "" or null resets to the
    content's canonical name; `tags` null clears them. 404 unless I hold an
    entry (seeing a doc only through a project doesn't count) that lets me
    read the doc — the response is the doc's status, and an unverified pre-A1
    entry (migration 012) doesn't grant that. Such a holder can still DELETE
    their entry, or upload the file to verify it.

    Content has no owner, so the old owner-reassignment field (and the admin
    path behind it) is gone — sending it is a 422 (extra="forbid"), as is
    `project_id`: placements are managed by PUT/DELETE
    /v1/projects/{id}/docs/{doc_id}.
    """
    _ensure_ready()
    data = body.model_dump(exclude_unset=True)
    pool = get_pool()
    async with pool.connection() as conn:
        if not await doc_content.holds_entry(conn, principal.user_id, doc_id):
            raise refusal(404, "not_found", "Document not found")
        await assert_can_read_doc(conn, doc_id, principal.user_id)
        sets, params = [], []
        if "tags" in data:
            # `{"tags": null}` is schema-valid and means "clear all tags".
            sets.append("tags = %s"); params.append(sorted(set(data["tags"] or [])))
        if "file_name" in data:
            # "" or null resets to the content's canonical name
            sets.append("file_name = %s"); params.append((data["file_name"] or "").strip() or None)
        if sets:
            await conn.execute(
                f"UPDATE library_entries SET {', '.join(sets)} WHERE user_id = %s AND doc_id = %s",
                [*params, principal.user_id, doc_id])
        status = await _fetch_doc_status(conn, doc_id, principal.user_id)
    if not status:
        raise HTTPException(status_code=404, detail="Document not found")
    return status


@router.delete("/{doc_id}", status_code=204)
async def delete_document(
    doc_id: DocId, principal: Principal = Depends(require_capability("reader"))
):
    """Remove the document from MY library. Other people's entries and project
    placements are untouched; the content itself goes only when nobody holds
    it any more (spec §3 GC)."""
    _ensure_ready()
    async with get_pool().connection() as conn:
        if not await doc_content.remove_entry(conn, principal.user_id, doc_id):
            raise refusal(404, "not_found", "Document not found")
        audit("entry.removed", user=principal.user_id, doc=doc_id)
        if await doc_content.gc_content_if_orphaned(conn, doc_id, trigger="entry_removed"):
            doc_pipeline._doc_job_locks.pop(doc_id, None)
    return Response(status_code=204)


@router.get("/{doc_id}/shares")
async def list_shares(doc_id: DocId, principal: Principal = Depends(_require_upload_holder)):
    """The people I shared this document with (A0 §9.3), oldest share first.
    Only a holder of a verified upload entry can share, so only they can
    list; everyone else gets 404. Other sharers' shares are never listed."""
    _ensure_ready()
    show_email = people.load_directory_config().show_email
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            f"SELECT {people.person_cols('u')}, e.added_at FROM library_entries e "
            "JOIN users u ON u.id = e.user_id "
            "WHERE e.doc_id = %s AND e.shared_by = %s AND e.added_via = 'shared' "
            "ORDER BY e.added_at, u.id", (doc_id, principal.user_id))
        rows = await cur.fetchall()
    return [{"user_id": p["id"], "name": p["name"],
             "username": people.shown_username(r[4], show_email), "shared_at": r[6]}
            for r in rows if (p := people.person_from(r[:6], show_email))]


@router.put("/{doc_id}/shares/{user_id}", status_code=204)
async def add_share(doc_id: DocId, user_id: str,
                    principal: Principal = Depends(_require_upload_holder)):
    """Share with one user: creates their `shared` entry. Only a VERIFIED
    upload-entry holder may share (they proved possession), so the share is
    verified too; recipients can't re-share. A recipient who already holds
    the content keeps their entry unchanged (an unverified legacy share is
    replaced by this one — see doc_content.add_entry). The recipient's entry
    carries the name the sharer sees, so they never see a stranger's file
    name (the canonical name is the first uploader's)."""
    _ensure_ready()
    async with get_pool().connection() as conn:
        await people.assert_addable(conn, user_id)  # 404 for malformed, missing or disabled
        try:
            async with conn.transaction():  # savepoint: a caught FK error leaves conn usable
                cur = await conn.execute(
                    "SELECT COALESCE(e.file_name, d.file_name) FROM library_entries e "
                    "JOIN documents d ON d.doc_id = e.doc_id "
                    "WHERE e.user_id = %s AND e.doc_id = %s", (principal.user_id, doc_id))
                row = await cur.fetchone()
                outcome = await doc_content.add_entry(
                    conn, user_id, doc_id, via="shared", verified=True,
                    shared_by=principal.user_id, file_name=row[0] if row else None)
        except pg_errors.ForeignKeyViolation:
            raise refusal(404, "not_found", "User not found")
    if outcome in ("created", "replaced"):
        audit("share.created", by=principal.user_id, to=user_id, doc=doc_id)
    return Response(status_code=204)


@router.delete("/{doc_id}/shares/{user_id}", status_code=204)
async def remove_share(doc_id: DocId, user_id: str,
                       principal: Principal = Depends(require_capability("reader"))):
    """Revoke a share I created. Never removes someone's own upload or another
    sharer's share (404). Recipients remove their own copy via DELETE /{id}."""
    _ensure_ready()
    try:
        uuid.UUID(user_id)
    except ValueError:
        raise refusal(404, "not_found", "User not found")
    async with get_pool().connection() as conn:
        if not await doc_content.revoke_share(conn, principal.user_id, user_id, doc_id):
            raise refusal(404, "not_found", "Share not found")
        audit("share.revoked", by=principal.user_id, to=user_id, doc=doc_id)
        await doc_content.gc_content_if_orphaned(conn, doc_id, trigger="share_revoked")
    return Response(status_code=204)


# ---------- embeddings + retrieval ----------

_CONTENT_SHARED_MESSAGES = {
    "other_holders": "Other people also use this document, so it can't be changed here. Ask an admin.",
    "in_project": ("This document is in a project, so changing it would change it for the project "
                   "too. Remove it from the project first, or ask an admin."),
}


def _content_shared(reason: str, doc_id: str, user_id: str) -> HTTPException:
    logger.warning("content_shared refusal: user %s doc %s reason %s", user_id, doc_id, reason)
    return refusal(409, "content_shared", _CONTENT_SHARED_MESSAGES[reason], reason=reason)


@router.post("/{doc_id}/index", status_code=202)
async def start_index_job(doc_id: DocId,
                          principal: Principal = Depends(_require_doc_reader)) -> dict[str, Any]:
    """Resume or re-index (spec §4). On content that isn't `indexed`, any entry
    holder who can read it, a Contributor or above of a project holding it, or
    an admin may RESUME it (a crash, a failure). On `indexed` content this is a RE-INDEX from the stored bytes —
    a content-changing op, so only the sole holder or an admin (else 409
    content_shared), and only when there's something to rebuild from: no
    stored bytes and no conversion means re-indexing would destroy a working
    index, so that's refused too (409 bytes_missing), state untouched."""
    _ensure_ready()
    is_admin = principal.role == "admin"
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "SELECT state, bytes_path, conversion_state FROM documents WHERE doc_id = %s",
            (doc_id,))
        row = await cur.fetchone()
        if row is None:
            raise refusal(404, "not_found", "Document not found")
        state, bytes_path, conversion_state = row
        if state == "attachment":
            raise refusal(409, "attachment", "Download-only files cannot be indexed.")
        bytes_path = doc_storage.resolve_stored(bytes_path)
        if state == "indexed":
            reason = await doc_content.content_ops_refusal(
                conn, doc_id, principal.user_id, is_admin=is_admin)
            if reason:
                raise _content_shared(reason, doc_id, principal.user_id)
            has_bytes = bool(bytes_path) and Path(bytes_path).is_file()
            if not has_bytes and conversion_state != "converted":
                raise refusal(409, "bytes_missing", "Upload the file again first.")
        elif not is_admin and not (await doc_content.holds_entry(conn, principal.user_id, doc_id)
                                   or await doc_content.contributes_to_a_project_with(conn, principal.user_id, doc_id)):
            raise refusal(404, "not_found", "Document not found")
        if state in ("extracting", "indexing") or await index_queue.live_claim(conn, doc_id):
            # Being worked on. A job lost before the queue existed (a crash) is queued again; a live one is left.
            await index_queue.enqueue(conn, doc_id, requested_by=principal.user_id)
        else:
            if state in ("indexed", "failed", "registered"):
                await conn.execute(
                    "UPDATE documents SET state = 'stored', error_message = NULL, updated_at = now() "
                    "WHERE doc_id = %s", (doc_id,))
                state = "stored"
            await index_queue.enqueue(conn, doc_id, requested_by=principal.user_id)
    doc_pipeline.wake()
    return {"ok": True, "doc_id": doc_id, "state": state, "queued": True}


@router.post("/{doc_id}/describe", status_code=202)
async def describe_document(
    doc_id: DocId,
    principal: Principal = Depends(require_capability("reader")),
) -> dict[str, Any]:
    """Library Generate (helper spec §5.4): ask the helper for tags and a description of my entry for a document, when
    none were ever written for it (409 otherwise: the row offers no Generate then). Written for my entry alone."""
    _ensure_ready()
    async with get_pool().connection() as conn:
        if not await doc_content.holds_entry(conn, principal.user_id, doc_id):
            raise refusal(404, "not_found", "Document not found")
        cur = await conn.execute("SELECT d.state, e.gen_at FROM documents d JOIN library_entries e "
                                 "ON e.doc_id = d.doc_id AND e.user_id = %s WHERE d.doc_id = %s",
                                 (principal.user_id, doc_id))
        state, gen_at = await cur.fetchone()
        if state != "indexed":
            raise refusal(409, "not_indexed", "Tags can be written once the document is indexed.")
        if gen_at is not None:
            raise refusal(409, "already_described", "This document already has tags and a description.")
        if not (await helper.load_config(conn)).on:
            raise refusal(409, "helper_off", "No helper model is set up. An admin can choose one in Models.")
        if await helper.over_budget(conn, principal.user_id):
            raise refusal(429, "budget_exhausted", "Daily inference budget exhausted.")
        await describe_queue.enqueue(conn, doc_id, user_id=principal.user_id, requested_by=principal.user_id)
    doc_pipeline.wake()
    return {"doc_id": doc_id, "describing": True}


@router.post("/{doc_id}/search")
async def search_document(
    doc_id: DocId,
    req: SearchIn,
    _reader: Principal = Depends(_require_doc_reader),
) -> dict[str, Any]:
    """
    Semantic search over `doc_id`'s embedded chunks. Returns top-k chunks
    by cosine similarity (higher `score` = closer).
    """
    _ensure_ready()
    pool = get_pool()
    # Verify the doc exists first so we can give a clean 404 instead of an
    # empty result set the caller has to interpret.
    async with pool.connection() as conn, conn.cursor() as cur:
        await cur.execute(
            "SELECT state, embedding_profile, embedding_model FROM documents WHERE doc_id = %s",
            (doc_id,),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Document not found")
        # v2.3 Task E: first use under a new embedding profile starts a rebuild;
        # vectors from another model can't be compared with this query's. One
        # read of the embedder, on this connection, serves both.
        embedder = await embedding_state.current(conn)
        current = await doc_pipeline.ensure_current(conn, ReadableDoc(doc_id, "", row[0], None, row[1], row[2]),
                                                    embedder)
    if current.state == "reindexing":
        raise HTTPException(status_code=409, detail={
            "error": "reindexing",
            "message": "This document is being re-indexed for the current search model. Try again shortly."})

    try:
        qvec = await embed_query(req.query, embedder)
    except Exception as e:
        logger.exception("Embedding failed for search query")
        raise HTTPException(status_code=502, detail=f"Embedding service error: {e}") from e

    async with pool.connection() as conn:
        results = await search_chunks(conn, doc_id, qvec, req.k)
    return {"doc_id": doc_id, "results": results}


# ---------- Docling conversion (PDF → Markdown) ----------

@router.post("/{doc_id}/convert", status_code=202)
async def start_convert_job(
    doc_id: DocId,
    options: ConvertOptionsIn,
    principal: Principal = Depends(_require_content_op),
) -> dict[str, Any]:
    """
    Kick off a docling conversion in the background. Requires that the
    document's bytes are already stored (registration stores them). A
    content-changing op: only the sole holder or an admin (else 409
    content_shared, spec §5). The admin's Docling limits (who may convert,
    which options, how many pages) are checked before anything is marked as
    converting; a refusal is 403 convert_not_allowed naming the option. Returns 202; poll GET /v1/docs/{doc_id} to
    watch `conversion_state` and then `state`.
    """
    _ensure_ready()
    if not docling_convert.is_enabled():
        raise HTTPException(
            status_code=503,
            detail="Docling is disabled on this server (set DOCLING_ENABLED=true).",
        )

    pool = get_pool()
    async with pool.connection() as conn, conn.cursor() as cur:
        await cur.execute(
            "SELECT bytes_path, page_count FROM documents WHERE doc_id = %s AND file_type <> 'attachment'",
            (doc_id,),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Document not found")
        if not row[0]:
            raise refusal(409, "bytes_missing", "Upload the file again first.")
        limits = await docling_limits.load_limits(conn)
        pages = None
        if limits.max_pages > 0:
            total = row[1]
            if options.page_range is None and total is None:
                # Just uploaded and indexing hasn't recorded the pages yet: count them from the stored file. One
                # that can't be counted goes on as unknown, and Docling's own failure reports it.
                try:
                    total = await asyncio.to_thread(extract.pdf_page_count, doc_storage.resolve_stored(row[0]))
                except Exception:
                    logger.warning("Could not count the pages of %s for the page limit", doc_id, exc_info=True)
            pages = docling_limits.pages_requested(options.page_range, total)
        refused = docling_limits.check(limits, options.model_dump(), is_admin=principal.role == "admin",
                                       capabilities=principal.capabilities, pages=pages)
        if refused:
            raise refusal(403, "convert_not_allowed", refused.message, option=refused.option)
        # One job per document: a waiting indexing job becomes this conversion (it ends by indexing); a running one
        # can't be joined, so the conversion is refused before anything is marked as converting.
        if not await index_queue.enqueue_convert(conn, doc_id, requested_by=principal.user_id,
                                                 options=options.model_dump()):
            raise refusal(409, "busy_document", BUSY_DOCUMENT)
        await conn.execute(
            """
            UPDATE documents
            SET conversion_state = 'converting',
                conversion_options = %s,
                conversion_error = NULL,
                -- until docling's first report: the job waits in the queue
                conversion_progress = '{"phase": "queued"}',
                updated_at = now()
            WHERE doc_id = %s
            """,
            (Jsonb(options.model_dump()), doc_id),
        )

    doc_pipeline.wake()
    return {"ok": True, "doc_id": doc_id, "conversion_state": "converting", "queued": True}


@router.get("/{doc_id}/markdown")
async def get_document_markdown(
    doc_id: DocId,
    page: int | None = None,
    _reader: Principal = Depends(_require_doc_reader),
) -> Response:
    """
    Return the docling-converted Markdown for this document. Without `page`
    the whole document is returned (pages joined with form-feed markers); with
    `page=N` only that page's Markdown is returned.
    """
    _ensure_ready()
    pool = get_pool()
    async with pool.connection() as conn, conn.cursor() as cur:
        if page is not None:
            await cur.execute(
                "SELECT markdown FROM doc_pages WHERE doc_id = %s AND page = %s",
                (doc_id, page),
            )
            row = await cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Page not found")
            return Response(content=row[0] or "", media_type="text/markdown")

        await cur.execute(
            "SELECT page, markdown FROM doc_pages WHERE doc_id = %s ORDER BY page",
            (doc_id,),
        )
        rows = await cur.fetchall()
    if not rows:
        raise HTTPException(status_code=404, detail="No converted markdown for this document")
    # Join with a labelled separator so the MD reader can split client-side
    # without losing page boundaries. Single newlines around the marker keep
    # the result valid Markdown.
    body = "\n\n".join(f"<!-- page {p} -->\n\n{md}" for (p, md) in rows)
    return Response(content=body, media_type="text/markdown")


@router.delete("/{doc_id}/markdown")
async def delete_document_markdown(
    doc_id: DocId,
    principal: Principal = Depends(_require_content_op),
) -> dict[str, Any]:
    """
    Wipe a document's converted markdown and the chunks/embeddings derived
    from it. The document row itself stays (so re-conversion is a single
    click), as does the retained bytes — content ops never touch bytes_path.
    A content-changing op: only the sole holder or an admin (else 409
    content_shared, spec §5).

    Sets `conversion_state=NULL` so the toolbar shows the inviting "Convert"
    label again, and falls back to the server's native extraction from the
    stored bytes: `state` flips to `stored` and a queued job re-extracts
    and re-embeds, landing the doc at `indexed` (or `failed` if the stored
    bytes are missing or don't verify against this doc_id).
    """
    _ensure_ready()
    pool = get_pool()
    async with pool.connection() as conn, conn.cursor() as cur:
        await cur.execute("SELECT 1 FROM documents WHERE doc_id = %s AND file_type <> 'attachment'", (doc_id,))
        if not await cur.fetchone():
            raise HTTPException(status_code=404, detail="Document not found")
        if await index_queue.live_claim(conn, doc_id):   # a conversion or indexing would write its passages back
            raise refusal(409, "busy_document", BUSY_DOCUMENT)
        async with conn.transaction():
            await conn.execute("DELETE FROM doc_pages WHERE doc_id = %s", (doc_id,))
            # The chunks were seeded from doc_pages, so they're stale now.
            # Re-indexing without reconverting would just re-create them empty.
            await conn.execute("DELETE FROM doc_chunks WHERE doc_id = %s", (doc_id,))
            await conn.execute(
                """
                UPDATE documents
                SET conversion_state = NULL,
                    conversion_error = NULL,
                    converted_at = NULL,
                    state = 'stored',
                    embedding_model = NULL,
                    embedding_dim = NULL,
                    error_message = NULL,
                    updated_at = now()
                WHERE doc_id = %s
                """,
                (doc_id,),
            )
            await index_queue.enqueue(conn, doc_id, requested_by=principal.user_id)
    await asyncio.to_thread(doc_storage.remove_figures, doc_id)
    doc_pipeline.wake()
    return {"ok": True, "doc_id": doc_id, "state": "stored", "queued": True}
