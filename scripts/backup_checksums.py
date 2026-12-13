"""Inventory a trusted Natural Reader backup. No database or service access."""
import argparse
import hashlib
import json
from pathlib import Path


def inventory(root):
    for name in ("env", "natural_reader.dump"):
        file = root / name
        if not file.is_file() or not file.stat().st_size:
            raise ValueError(f"Missing or empty {name}")
    if not (root / "pdfs").is_dir():
        raise ValueError("Missing pdfs directory")
    result = {}
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError("Back up regular files, not symlinks")
        if path == root / "checksums.json" or path.is_dir():
            continue
        if not path.is_file():
            raise ValueError("Unexpected special file")
        with path.open("rb") as stream:
            result[str(path.relative_to(root))] = hashlib.file_digest(stream, "sha256").hexdigest()
    return result


def record(root):
    hashes = inventory(root)
    with (root / "checksums.json").open("x") as stream:
        json.dump(hashes, stream, sort_keys=True)


def verify(root):
    actual = inventory(root)
    if actual != json.loads((root / "checksums.json").read_text()):
        raise ValueError("Backup contents differ from the recorded checksums")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["record", "verify"])
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    (record if args.action == "record" else verify)(args.folder)
    print("Backup checksum", args.action, "OK")
