"""/v1/projects/{project_id}/uploads — many files into a project (bulk upload spec, phase 2).

`plan` says what each file would become and stores nothing; the upload route stores and files one file. Both decide
through services/bulk_upload.decide, so the screen and a script follow the same rules. Both need a Contributor role
(admins only through a member role, as for filing), and accept a session or a token with the `documents` scope."""
from __future__ import annotations

import base64
import binascii
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from ..auth import deps
from ..auth.authz import require_project_role
from ..http_body import COUNTS_ITS_OWN, json_docs, read_capped_body, upload_docs, upload_form
from ..http_errors import refusal
from ..services import bulk_upload, doc_pipeline, doc_storage, doc_versions, people, project_paths
from . import docs as docs_router
from .project_documents import queue_helper

router = APIRouter(prefix="/v1/projects/{project_id}/uploads", tags=["projects"])
_reader = deps.require_capability("reader")


class PlanFileIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(max_length=4096)
    relative_path: str | None = Field(None, max_length=1024)
    size: int = Field(ge=0)
    sha256: str | None = Field(default=None, pattern="^[0-9a-fA-F]{64}$")
    head: str | None = Field(default=None, max_length=64)  # the first 5 bytes, base64

    @field_validator("head")
    @classmethod
    def _head_is_base64(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                base64.b64decode(value, validate=True)
            except (binascii.Error, ValueError):
                raise ValueError("head must be base64") from None
        return value


class PlanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    files: list[PlanFileIn] = Field(max_length=10_000)  # a body this big is a 422 before the limit's 413


PLAN_MAX_MB = 5   # 10,000 files at about 500 bytes each


class ProjectUploadIn(BaseModel):
    """The text fields beside an upload's `file`."""
    on_match: Literal["version", "separate", "skip"] = "version"
    on_older: Literal["leave", "restore"] = "leave"
    document_id: uuid.UUID | None = None
    note: str | None = None
    relative_path: str | None = None
    describe: bool = True


def _show_email() -> bool:
    return people.load_directory_config().show_email


@router.post("/plan", max_body_size=COUNTS_ITS_OWN, openapi_extra=json_docs(PlanIn))
async def plan(project_id: uuid.UUID, request: Request, principal: deps.Principal = Depends(_reader),
               open_conn=Depends(deps.auth_conn)):
    """What each file would become here, in the order given. The hash is a claim used only to plan: the upload
    hashes the bytes itself. A repeated name inside the list is the caller's to handle; each file is judged
    against the project only."""
    # On a connection of its own, given back before the body is read: a slow sender must not hold one.
    async with open_conn() as conn:
        await require_project_role(conn, principal, project_id, "contributor", admin_ok=False)
    raw = await read_capped_body(request, PLAN_MAX_MB, label="Upload plan")
    try:
        body = PlanIn.model_validate_json(raw)
    except ValidationError as e:
        raise refusal(422, "invalid_request", "The request is malformed.",
                      errors=e.errors(include_url=False, include_input=False, include_context=False)) from None
    async with open_conn() as conn:
        return await _plan(conn, project_id, body)


async def _plan(conn, project_id: uuid.UUID, body: PlanIn) -> dict:
    limit = bulk_upload.max_files()
    if len(body.files) > limit:
        raise refusal(413, "too_many_files",
                      f"At most {limit} files can be uploaded at once. Upload them in smaller groups.", limit=limit)
    show_email = _show_email()
    answers, needed = [], 0
    for f in body.files:
        name = bulk_upload.clean_name(f.name)
        if f.relative_path is not None:
            project_paths.validate(f.relative_path, name)
        head = base64.b64decode(f.head) if f.head is not None else None
        refused = bulk_upload.refusal_for(name, f.size, head)
        out: dict = {"name": name, "action": "refused", "document": None, "version": None, "candidates": [],
                     "code": None, "message": None}
        if refused:
            out.update(refused)
        else:
            d = await bulk_upload.decide(conn, project_id, name=name, relative_path=f.relative_path,
                                         sha256=f.sha256.lower() if f.sha256 else None, show_email=show_email)
            out.update(action=d.action, document=d.document, version=d.version, candidates=list(d.candidates))
            if d.action != "unchanged":
                needed += f.size
        answers.append(out)
    if needed:
        doc_storage.require_room(needed)
    return {"files": answers}


@router.post("", status_code=201, max_body_size=COUNTS_ITS_OWN, openapi_extra=upload_docs(ProjectUploadIn))
async def upload(project_id: uuid.UUID, request: Request, response: Response,
                 principal: deps.Principal = Depends(_reader)):
    """Store one file and file it here, in one step: the steps of Upload new version, deciding after the bytes are
    hashed and before content is written. `describe=false` files it without asking the helper for tags. 201 when
    something was filed (created, version, restored); 200 when nothing was (unchanged, skipped, left_older,
    ambiguous), and then nothing is stored. No library entry is added.
    New content is queued for indexing, and the uploader hears how it ended."""
    docs_router._ensure_ready()
    async with docs_router.get_pool().connection() as conn:
        await require_project_role(conn, principal, project_id, "contributor", admin_ok=False)
    async with upload_form(request, ProjectUploadIn, limit_mb=doc_storage.largest_cap_mb()) as (file, form):
        note = doc_versions.clean_note(form.note)
        name = bulk_upload.clean_name(file.filename)
        relative_path = form.relative_path
        if relative_path is not None:
            project_paths.validate(relative_path, name)
        staged = await doc_storage.stage_upload(file, name, project=True)
    allow_description = form.describe and staged.file_type != "attachment"
    decided: dict = {}

    async def decide_and_lock(conn):
        decided["outcome"] = o = await bulk_upload.decide_and_lock(
            conn, principal.user_id, project_id, name=name, sha256=staged.sha256, document_id=form.document_id,
            relative_path=relative_path, on_match=form.on_match, on_older=form.on_older, show_email=_show_email())
        return None if o.stores else docs_router.STORE_NOTHING

    async def hold(conn, _created):
        document = await bulk_upload.file_it(conn, principal.user_id, project_id, decided["outcome"],
                                             doc_id=staged.sha256, name=name, note=note, relative_path=relative_path)
        if allow_description:   # the panel's "Write tags and descriptions" tick (helper spec §5.3)
            decided["helper"] = await queue_helper(conn, document["id"], principal.user_id)
        return document

    try:
        created, existing, document = await docs_router._store_and_hold(staged, name, hold,
                                                                       prelock=decide_and_lock)
        job = None
        if document is not docs_router.STORE_NOTHING:
            job = await docs_router._after_upload(staged.sha256, staged, created, existing)
    finally:
        doc_storage.discard(staged)  # no-op once placed
    outcome: bulk_upload.Outcome = decided["outcome"]
    d = outcome.decision
    answer = {"result": outcome.result, "document": d.document, "doc_id": staged.sha256, "state": None,
              "queued": False, "candidates": list(d.candidates)}
    if outcome.stores:
        await docs_router._queue_after_upload(staged.sha256, job, principal.user_id)
        if decided.get("helper"):
            doc_pipeline.wake()
        answer["document"] = document
    else:
        response.status_code = 200
        if outcome.result == "left_older":
            answer["older_version"] = d.version
    if outcome.result in ("created", "version", "restored", "unchanged", "left_older"):
        answer["state"], answer["queued"] = await docs_router._state_and_queued(staged.sha256)
    return answer
