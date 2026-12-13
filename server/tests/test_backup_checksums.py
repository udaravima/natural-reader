import pytest

from scripts.backup_checksums import record, verify


@pytest.fixture
def backup(tmp_path):
    (tmp_path / "pdfs").mkdir()
    for name in ("pdfs/private.txt", "env", "natural_reader.dump", "profile"):
        (tmp_path / name).write_bytes(b"fixture")
    return tmp_path


@pytest.mark.parametrize("change", ["missing", "modified", "added", "symlink"])
def test_detect_backup_changes(backup, change):
    record(backup)
    verify(backup)
    doc = backup / "pdfs/private.txt"
    if change == "missing":
        doc.unlink()
    elif change == "modified":
        (backup / "natural_reader.dump").write_bytes(b"changed")
    elif change == "added":
        (backup / "unexpected").touch()
    else:
        doc.unlink()
        doc.symlink_to(backup / "profile")
    with pytest.raises(ValueError):
        verify(backup)


def test_no_overwrite_or_empty_dump(backup):
    record(backup)
    with pytest.raises(FileExistsError):
        record(backup)
    (backup / "natural_reader.dump").write_bytes(b"")
    with pytest.raises(ValueError):
        verify(backup)
