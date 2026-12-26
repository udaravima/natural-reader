"""Content bytes on disk (A1 spec §4, §9).

An upload streams into a staging file while it is hashed; the server's
SHA-256 is the doc id. The staged file moves into place (`<dir>/<doc_id>.<ext>`)
only after the caller's INSERT has committed (spec §3, races), so a
concurrent GC can never delete a file a newer upload just wrote. The user's
file name is display-only and never part of a path.

A converted document's pictures are `<dir>/figures/<doc_id>/<n>.png`.
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path

from fastapi import UploadFile

from ..http_errors import refusal

MIB = 1024 * 1024
_EXT = {"attachment": "bin", "pdf": "pdf", "text": "txt", "markdown": "md"}


def storage_dir() -> Path:
    raw = os.environ.get("DOC_STORAGE_DIR") or os.environ.get("PDF_STORAGE_DIR") or "./data/pdfs"
    return Path(raw).resolve()


def figures_dir(doc_id: str) -> Path:
    return storage_dir() / "figures" / doc_id


def figure_path(doc_id: str, number: int) -> Path:
    return figures_dir(doc_id) / f"{number}.png"


def remove_figures(doc_id: str) -> None:
    shutil.rmtree(figures_dir(doc_id), ignore_errors=True)


def replace_figures(doc_id: str, pictures: list[bytes]) -> None:
    """A conversion's pictures replace the last one's. pictures[n - 1] is n.png. They
    are written beside the folder and moved into place, so a reader never sees half."""
    target = figures_dir(doc_id)
    if not pictures:
        remove_figures(doc_id)
        return
    staging = target.with_name(f"{doc_id}.{uuid.uuid4().hex}.tmp")
    staging.mkdir(parents=True)
    try:
        for number, png in enumerate(pictures, start=1):
            (staging / f"{number}.png").write_bytes(png)
        remove_figures(doc_id)
        staging.replace(target)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise


_STORED_NAME = re.compile(r"[0-9a-f]{64}\.(?:pdf|txt|md|bin)")


def resolve_stored(raw: str | os.PathLike | None) -> Path | None:
    """Where a document's bytes are now.

    documents.bytes_path holds the absolute path at upload time, and the
    bare-metal backend and the container (/app/data/pdfs) see the same files
    under different paths. Use the stored path while it exists; otherwise
    look for the same <doc_id>.<ext> file in the current storage folder.
    Only our own file names are re-homed, so a stored value can never point
    outside it.
    """
    if not raw:
        return None
    stored = Path(raw)
    if stored.exists() or not _STORED_NAME.fullmatch(stored.name):
        return stored
    return storage_dir() / stored.name


def cap_mb(file_type: str) -> int:
    """The size cap for a file type, in MB (PDF_UPLOAD_MAX_MB, TEXT_UPLOAD_MAX_MB)."""
    if file_type == "pdf":
        return int(os.environ.get("PDF_UPLOAD_MAX_MB", "50"))
    return int(os.environ.get("TEXT_UPLOAD_MAX_MB", "10"))


def type_from_name(name: str) -> str:
    """Same rule as the SPA's detectFileType: .md/.markdown, .txt, else PDF."""
    lower = (name or "").lower()
    if lower.endswith((".md", ".markdown")):
        return "markdown"
    if lower.endswith(".txt"):
        return "text"
    return "pdf"


SOURCE_EXTENSIONS = (".py", ".c", ".h", ".cpp", ".hpp", ".sh", ".json", ".yaml", ".yml", ".template",
                     ".js", ".jsx", ".ts", ".tsx", ".css", ".sql", ".rs", ".go", ".java", ".toml")
ATTACHMENTS = (".csv", ".bin", ".raw", ".jpg", ".jpeg", ".png", ".webp")


def project_type(name: str) -> str:
    lower = name.lower()
    if lower.endswith(SOURCE_EXTENSIONS) or lower in {"makefile", "pre-commit"}:
        return "text"
    if lower.endswith(ATTACHMENTS):
        return "attachment"
    return type_from_name(name)


@dataclass
class Staged:
    path: Path
    sha256: str
    size: int
    file_type: str


def _unsupported():
    return refusal(415, "unsupported_type", "Unsupported file type.")


def _check_type(path: Path, file_type: str, head: bytes) -> None:
    if file_type == "attachment":
        return
    if file_type == "pdf":
        if not head.startswith(b"%PDF-"):
            raise _unsupported()
        return
    try:
        text = path.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        raise _unsupported() from None
    if "\x00" in text:  # binary disguised as text; Postgres TEXT can't hold NUL
        raise _unsupported()


async def stage_upload(upload: UploadFile, file_name: str, *, project=False) -> Staged:
    file_type = project_type(file_name) if project else type_from_name(file_name)
    cap = cap_mb(file_type)
    staging = storage_dir() / ".staging"
    staging.mkdir(parents=True, exist_ok=True)
    tmp = staging / f"{uuid.uuid4().hex}.part"
    digest = hashlib.sha256()
    size = 0
    head = b""
    try:
        with open(tmp, "wb") as out:
            while chunk := await upload.read(MIB):
                size += len(chunk)
                if size > cap * MIB:
                    raise refusal(413, "too_large", f"File exceeds the {cap} MB limit.",
                                  limit_mb=cap)
                if len(head) < 5:
                    head += chunk[: 5 - len(head)]
                digest.update(chunk)
                out.write(chunk)
        if size == 0:
            raise refusal(422, "empty_file", "The file is empty.")
        _check_type(tmp, file_type, head)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    finally:
        await upload.close()
    return Staged(tmp, digest.hexdigest(), size, file_type)


def place(staged: Staged, doc_id: str) -> Path:
    base = storage_dir()
    final = (base / f"{doc_id}.{_EXT[staged.file_type]}").resolve()
    if not final.is_relative_to(base):  # defense in depth: doc_id is our own hex digest
        raise ValueError("storage path escaped DOC_STORAGE_DIR")
    os.replace(staged.path, final)  # atomic within one filesystem
    return final


def discard(staged: Staged) -> None:
    staged.path.unlink(missing_ok=True)


def sha256_file(path: Path) -> str | None:
    try:
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            while block := f.read(MIB):
                digest.update(block)
        return digest.hexdigest()
    except FileNotFoundError:
        return None
