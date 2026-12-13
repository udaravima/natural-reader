"""Source-independent regression checks for the release archive format."""
import hashlib
from zipfile import ZipFile

import pytest

from scripts.release_assets import build, checksums, verify


def test_build_is_repeatable_and_refuses_overwrite(tmp_path):
    files = {"sample.zip": {"folder/a": b"one", "b": b"two"}}
    a, b = tmp_path / "a", tmp_path / "b"
    build(a, files)
    build(b, files)
    contents = (a / "sample.zip").read_bytes()
    assert contents == (b / "sample.zip").read_bytes()
    assert (a / "SHA256SUMS").read_text() == hashlib.sha256(contents).hexdigest() + "  sample.zip\n"
    with pytest.raises(FileExistsError):
        build(a, files)


def test_bad_digest_and_rehashed_tampering(tmp_path):
    files = {"sample.zip": {"a": b"one"}}
    dest = tmp_path / "out"
    build(dest, files)
    with ZipFile(dest / "sample.zip", "w") as z:
        z.writestr("a", b"two")
    with pytest.raises(ValueError, match="SHA256SUMS"):
        verify(dest, files)
    (dest / "SHA256SUMS").write_bytes(checksums(dest, files).encode())
    with pytest.raises(ValueError, match="Mismatch"):
        verify(dest, files)


def test_extra_paths_rejected_before_extraction(tmp_path):
    files = {"sample.zip": {"a": b"one"}}
    dest = tmp_path / "out"
    build(dest, files)
    with ZipFile(dest / "sample.zip", "a") as z:
        z.writestr("../other", b"extra")
    (dest / "SHA256SUMS").write_bytes(checksums(dest, files).encode())
    with pytest.raises(ValueError, match="Unexpected"):
        verify(dest, files)
