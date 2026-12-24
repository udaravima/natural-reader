"""Project display paths are never host filenames or storage keys."""
from ..http_errors import refusal


def validate(path: str, name: str | None = None) -> str:
    parts = path.split("/")
    if (len(path.encode()) > 1024 or len(parts) > 64
            or any(not part or len(part) > 255 or part != part.strip()
                   or part.startswith(".") or part == "node_modules" for part in parts)
            or any(c in "\\:" or ord(c) < 32 or ord(c) == 127 for c in path)
            or (name is not None and (len(parts) < 2 or parts[-1] != name))):
        raise refusal(422, "bad_path", "Choose a relative path with valid folder and file names.")
    return path


async def relocate(conn, project_id, document_id, path):
    """Called under a project write lock, including during snapshot restore."""
    from psycopg.errors import UniqueViolation
    try:
        async with conn.transaction():
            await conn.execute(
                "UPDATE project_documents SET file_name=%s,relative_path=%s "
                "WHERE project_id=%s AND project_doc_id=%s AND is_current",
                (path.split("/")[-1], path if "/" in path else None, project_id, document_id))
    except UniqueViolation:
        raise refusal(409, "path_taken", "Another document already occupies this destination.") from None
