"""Build release ZIPs exclusively from a local Git tag. Never publish."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


def git(*args):
    return subprocess.check_output(["git", *args])


def require(condition, message):
    if not condition:
        raise ValueError(message)


def files(commit, prefix):
    entries = git("ls-tree", "-rz", commit, "--", prefix).decode().split("\0")
    result = {}
    for entry in filter(None, entries):
        meta, path = entry.split("\t", 1)
        mode, kind, oid = meta.split()
        require(kind == "blob" and mode in ("100644", "100755"), f"Unexpected mode for {path}")
        name = path.removeprefix(prefix)
        require(not PurePosixPath(name).is_absolute() and "\\" not in name and
                not any(part.startswith(".") for part in name.split("/")), f"Unsafe path {path}")
        if not name.endswith(".test.js"):
            result[name] = git("cat-file", "blob", oid)
    return result


def assets(tag, commit):
    def read(path):
        return git("show", f"{commit}:{path}")

    package = json.loads(read("package.json"))
    lock = json.loads(read("package-lock.json"))
    require(package["version"] == lock["version"] == lock["packages"][""]["version"] == tag[1:],
            "Tag, package and lockfile versions must match")
    notes = read(f"docs/Release_notes/RELEASE_NOTES_{tag}.md").decode().lower()
    require("migration" in notes and re.search(r"roll[ -]?back", notes),
            "Document migrations and rollback in the release notes")

    extension = files(commit, "extension/")
    manifest = json.loads(extension["manifest.json"])
    version = manifest["version"]
    require(re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,3}", version), "Invalid extension version")
    required = {manifest["background"]["service_worker"], manifest["action"]["default_popup"],
                manifest["options_page"], *manifest["icons"].values()}
    for group in manifest["web_accessible_resources"]:
        required.update(group["resources"])
    require(required <= extension.keys(), f"Missing extension files: {required - extension.keys()}")
    theme = files(commit, "deploy/themes/natural-reader/")
    for area in ("account", "login"):
        for path in ("theme.properties", "resources/css/reader.css"):
            require(theme.get(f"{area}/{path}"), f"Missing {area}/{path}")
    return {f"natural-reader-extension-{version}.zip": extension,
            f"natural-reader-theme-{tag}.zip": {"natural-reader/" + k: v for k, v in theme.items()}}


def checksums(directory, packages):
    return "".join(f"{hashlib.sha256((directory / name).read_bytes()).hexdigest()}  {name}\n"
                   for name in sorted(packages))


def verify(directory, packages):
    require((directory / "SHA256SUMS").read_bytes() == checksums(directory, packages).encode(),
            "SHA256SUMS does not match the archives")
    for name, expected in packages.items():
        with ZipFile(directory / name) as archive, TemporaryDirectory() as tmp:
            names = archive.namelist()
            require(len(names) == len(set(names)), "Duplicate ZIP entries")
            for path in names:
                if path.endswith("/"):
                    require(any(k.startswith(path) for k in expected), "Unexpected ZIP directory")
                else:
                    require(path in expected, f"Unexpected ZIP entry {path}")
                    require(archive.getinfo(path).file_size == len(expected[path]), "Size mismatch")
            for path, data in expected.items():
                require(Path(archive.extract(path, tmp)).read_bytes() == data, f"Mismatch in {path}")


def build(directory, packages):
    directory.mkdir(parents=True, exist_ok=False)
    for name, contents in packages.items():
        with ZipFile(directory / name, "x") as archive:
            for path, data in sorted(contents.items()):
                info = ZipInfo(path)  # Fixed timestamp, permissions and order across builds.
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data, compress_type=ZIP_DEFLATED)
    (directory / "SHA256SUMS").write_bytes(checksums(directory, packages).encode())
    verify(directory, packages)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("directory", type=Path)
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--commit", help="Require this exact peeled tag commit")
    args = parser.parse_args()
    require(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", args.tag), "Expected vMAJOR.MINOR.PATCH")
    commit = git("rev-parse", "--verify", "refs/tags/" + args.tag + "^{commit}").decode().strip()
    require(not args.commit or args.commit == commit, "Unexpected tag commit")
    packages = assets(args.tag, commit)
    (verify if args.verify_only else build)(args.directory, packages)
    print(f"Verified {args.tag} at {commit}")
    print(checksums(args.directory, packages), end="")


if __name__ == "__main__":
    main()
