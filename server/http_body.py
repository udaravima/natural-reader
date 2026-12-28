"""How much of a request the server reads.

FastAPI parses a typed body, a `File` or a `Form` BEFORE it runs the route's dependencies, sign-in included: whatever
it may read, it reads for anyone. So there are two rules, and tests/test_body_limits.py holds every route to them:

- The app reads at most DEFAULT_MAX_BODY of any request (create_app). A route whose legal JSON can be longer states
  its own `max_body_size`.
- A route that takes more than that declares no body. It signs the caller in (its dependencies), checks what they may
  do, and only then reads, counting as it goes: `read_capped_body` for JSON, `upload_form` for a file. It is marked
  `max_body_size=COUNTS_ITS_OWN`, so its own cap and its own words apply.
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, TypeVar, get_origin

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ValidationError
from python_multipart.exceptions import FormParserError
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser
from starlette.requests import ClientDisconnect

from .http_errors import refusal
from .services import doc_storage

logger = logging.getLogger(__name__)

MIB = 1024 * 1024
DEFAULT_MAX_BODY = MIB
COUNTS_ITS_OWN = 1 << 40      # bytes; for a route that signs the caller in first and counts what it reads itself
FORM_FIELD_MAX = 64 * 1024    # bytes in one text field of an upload form
_FORM_ROOM = MIB              # an upload form's framing and text fields, on top of the file
_ROOM_EVERY = 8 * MIB         # how much of an upload arrives between two looks at the free space

Fields = TypeVar("Fields", bound=BaseModel)


async def capped_stream(request: Request, limit: int, too_large: HTTPException) -> AsyncIterator[bytes]:
    """The body's chunks, raising `too_large` the moment the declared Content-Length or the bytes actually read pass
    `limit` (the length can be absent or false)."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        raise too_large
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > limit:
            raise too_large
        yield chunk


async def read_capped_body(request: Request, limit_mb: int, *, label: str = "Attachments") -> bytes:
    """`request`'s body, or 413 `too_large` past `limit_mb`. `label` only changes the human message (e.g.
    "Attachments", "Import"); the refusal's `error` code and `limit_mb` field are always the same."""
    too_large = refusal(413, "too_large", f"{label} too large (limit {limit_mb} MB).", limit_mb=limit_mb)
    buf = bytearray()
    async for chunk in capped_stream(request, limit_mb * MIB, too_large):
        buf += chunk
    return bytes(buf)


@asynccontextmanager
async def upload_form(request: Request, fields: type[Fields], *,
                      limit_mb: int) -> AsyncIterator[tuple[UploadFile, Fields]]:
    """The upload's one `file` part and its text fields, checked by `fields`. Call it after every check that can
    refuse the caller. The file is on disk past 1 MB (Starlette's spool) and is closed on the way out."""
    form = await _parse(request, limit_mb)
    try:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            raise RequestValidationError([{"type": "missing", "loc": ("body", "file"), "msg": "Field required",
                                           "input": None}])
        yield file, _checked(form, fields)
    finally:
        await form.close()


async def _parse(request: Request, limit_mb: int) -> FormData:
    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
        return FormData()   # nothing in it can be the file: the 422 above says what is missing
    too_large = refusal(413, "too_large", f"File exceeds the {limit_mb} MB limit.", limit_mb=limit_mb)
    stream = _while_there_is_room(request, capped_stream(request, limit_mb * MIB + _FORM_ROOM, too_large))
    bad_form = refusal(400, "bad_form", "The upload couldn't be read.")
    try:
        return await MultiPartParser(request.headers, stream, max_files=1, max_part_size=FORM_FIELD_MAX).parse()
    except (MultiPartException, FormParserError):
        raise bad_form from None
    except ClientDisconnect:   # a closed tab mid-upload is a normal event; nobody sees this answer
        logger.debug("The client disconnected during an upload")
        raise bad_form from None


async def _while_there_is_room(request: Request, stream: AsyncIterator[bytes]) -> AsyncIterator[bytes]:
    """The upload's chunks, raising 507 when what is still to come wouldn't fit: at the start, then again and again,
    since many may be arriving at once."""
    declared = request.headers.get("content-length", "")
    total = int(declared) if declared.isdigit() else 0
    got = look_at = 0
    async for chunk in stream:
        if got >= look_at:
            doc_storage.require_spool_room(max(total - got, 0))
            look_at = got + _ROOM_EVERY
        got += len(chunk)
        yield chunk


def _checked(form: FormData, fields: type[Fields]) -> Fields:
    """The form's text fields as `fields`. As FastAPI reads a form: a list field takes every value of its name, and
    an empty value counts as left out."""
    given: dict[str, Any] = {}
    for name, info in fields.model_fields.items():
        if get_origin(info.annotation) is list:
            given[name] = form.getlist(name)
        elif form.get(name) not in (None, ""):
            given[name] = form[name]
    try:
        return fields.model_validate(given)
    except ValidationError as e:
        raise RequestValidationError([{**err, "loc": ("body", *err["loc"])} for err in
                                      e.errors(include_url=False, include_input=False, include_context=False)]) from None


def json_docs(model: type[BaseModel]) -> dict:
    """`openapi_extra` for a route that reads its JSON itself, so /docs still says what it takes."""
    return _docs("application/json", model.model_json_schema())


def upload_docs(fields: type[BaseModel]) -> dict:
    """`openapi_extra` for a route that reads an upload form itself."""
    schema = fields.model_json_schema()
    schema["properties"] = {"file": {"type": "string", "format": "binary"}, **schema.get("properties", {})}
    schema["required"] = ["file", *schema.get("required", [])]
    return _docs("multipart/form-data", schema)


def _docs(media: str, schema: dict) -> dict:
    return {"requestBody": {"required": True, "content": {media: {"schema": schema}}}}
