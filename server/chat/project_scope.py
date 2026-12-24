"""A chat's project scope (C2.1 spec §5.1): the project's current documents,
as the document tools see them this turn.

Access is the route's job (require_project_role, re-checked every turn);
the documents come only from doc_versions.list_project_documents (current
versions), so "a project chat sees only current versions" has the one
definition V1 gave it. Each document gets a short `ref` (its position in
that list, from 1) and a name unique within the scope, so a tool call or a
citation can name it without ambiguity.
"""
from __future__ import annotations

from dataclasses import dataclass

from ..auth.authz import (listed_docs_params, listed_docs_where, visible_projects_params,
                          visible_projects_where)
from ..services import doc_pipeline, doc_versions, embedding_state
from ..services.doc_search import ReadableDoc
from .prompt import NAME_CAP, display_name


@dataclass(frozen=True)
class ScopeDoc:
    ref: int              # the document's number in this scope, from 1
    doc: ReadableDoc      # its state is the one after doc_pipeline.ensure_current
    name: str             # display_name, unique within the scope: final, shown and saved exactly as it is
    open_in_reader: bool  # the reader has this very document open
    description: str = ""  # what the project shows for it (helper spec §5.7): its own words, else the helper's

    def __post_init__(self) -> None:
        # The name goes to the model as it is (the map, the first line, tool results) and into the scope note that
        # citations are matched against, so it must already be one inert line within the cap. A name
        # load_project_scope made already is (display_name leaves it alone); any other is made so here, once.
        object.__setattr__(self, "name", display_name(self.name))


@dataclass(frozen=True)
class ProjectScope:
    project_id: str | None  # None for a library-wide turn, never a synthetic project id
    name: str             # the project's own name, as stored (make it inert before showing it)
    docs: tuple[ScopeDoc, ...]
    selected: bool = False

    @property
    def searchable(self) -> tuple[ScopeDoc, ...]:
        return tuple(d for d in self.docs if d.doc.state == "indexed")


def _numbered(name: str, n: int) -> str:
    """`name` with " (n)", within NAME_CAP: a name too long to take the number is cut first and ends in "…", so the
    number is part of the final name and display_name never cuts it off again (final review M1: two long names
    that differ only past the cap were both shown, and so cited, as the first)."""
    suffix = f" ({n})"
    if len(name) + len(suffix) <= NAME_CAP:
        return name + suffix
    return name[:NAME_CAP - len(suffix) - 1].rstrip() + "…" + suffix


def unique_names(names: list[str]) -> list[str]:
    """Each name (already through display_name), made unique (case-insensitively, as names are looked up):
    a repeat gets " (2)", " (3)" in order, skipping any number another
    document already has as its real name."""
    taken = {n.casefold() for n in names}
    next_number: dict[str, int] = {}
    out = []
    for name in names:
        key = name.casefold()
        # Numbers already used never become free during this pass. Resume
        # at the next candidate instead of rescanning every previous suffix.
        n = next_number.get(key)
        if n is None:
            next_number[key] = 2
        else:
            while _numbered(name, n).casefold() in taken:
                n += 1
            next_number[key] = n + 1
            name = _numbered(name, n)
            taken.add(name.casefold())
        out.append(name)
    return out


async def load_project_scope(conn, user_id: str, project_id: str, *,
                             open_doc_id: str | None) -> ProjectScope:
    """The project's current documents, in list_project_documents order.
    Raises LookupError unless `user_id` is a member: the route checked, and
    this keeps a scope from ever being built for someone who isn't."""
    cur = await conn.execute(
        f"SELECT p.name FROM projects p WHERE p.id = %s AND {visible_projects_where('p')}",
        [project_id, *visible_projects_params(user_id)])
    row = await cur.fetchone()
    if row is None:
        raise LookupError("project not visible")
    listed = await doc_versions.list_project_documents(conn, project_id, show_email=False)
    cur = await conn.execute(
        "SELECT doc_id, state, page_count, embedding_profile, embedding_model FROM documents "
        "WHERE doc_id = ANY(%s)", ([d["doc_id"] for d in listed],))
    content = {r[0]: r for r in await cur.fetchall()}
    return await _build_scope(conn, str(project_id), row[0], listed, content, open_doc_id)


async def load_library_scope(conn, user_id: str, *, open_doc_id: str | None) -> ProjectScope:
    """Use Library → Documents visibility and naming on every turn. A project
    membership grants only its current versions here. A verified personal
    copy still counts even when the same bytes are historical in a project.
    The open file can mark a matching row but cannot add one.
    """
    cur = await conn.execute(
        "SELECT d.doc_id, d.state, d.page_count, d.embedding_profile, d.embedding_model, "
        f"{doc_versions.display_name_sql('d', '_mine')} "
        "FROM documents d LEFT JOIN library_entries _mine ON _mine.doc_id = d.doc_id "
        "AND _mine.user_id = %s AND _mine.verified "
        f"WHERE {listed_docs_where('d')} ORDER BY d.doc_id",
        [*doc_versions.display_name_params(user_id), user_id, *listed_docs_params(user_id)])
    rows = await cur.fetchall()
    listed = [{"doc_id": r[0], "name": r[5]} for r in rows]
    return await _build_scope(conn, None, "My library", listed, {r[0]: r[:5] for r in rows}, open_doc_id)


async def _build_scope(conn, project_id, scope_name, listed, content, open_doc_id) -> ProjectScope:
    # Multiple paths may point at identical bytes. Search the content once.
    distinct = {}
    for item in listed:
        if content[item["doc_id"]][1] != "attachment":
            distinct.setdefault(item["doc_id"], item)
    listed = list(distinct.values())
    names = unique_names([display_name(d["name"]) for d in listed])
    embedder = await embedding_state.current(conn)   # once for the scope, not per document
    docs = []
    for ref, (d, name) in enumerate(zip(listed, names), start=1):
        _, state, page_count, profile, model = content[d["doc_id"]]
        # First use under a new embedding profile queues a background rebuild,
        # as for the open document (orchestrator._open_doc).
        doc = await doc_pipeline.ensure_current(
            conn, ReadableDoc(d["doc_id"], d["name"], state, page_count, profile, model), embedder)
        docs.append(ScopeDoc(ref, doc, name, d["doc_id"] == open_doc_id, d.get("description") or ""))
    return ProjectScope(project_id, scope_name, tuple(docs))


async def load_selected_scope(conn, user_id: str, project_ids: tuple[str, ...],
                              project_files: dict[str, frozenset[str]] | None = None) -> ProjectScope:
    """Check every membership and read current files in the same snapshot, including empty projects."""
    cur = await conn.execute(
        "SELECT m.project_id, d.doc_id, d.state, d.page_count, d.embedding_profile, d.embedding_model, "
        "COALESCE(v.relative_path,v.file_name), v.project_doc_id, p.name "
        "FROM project_members m JOIN projects p ON p.id=m.project_id LEFT JOIN project_documents v ON v.project_id=m.project_id "  # CURRENT
        "AND v.is_current AND v.verified LEFT JOIN documents d ON d.doc_id=v.doc_id "
        "WHERE m.user_id=%s AND m.project_id=ANY(%s::uuid[]) ORDER BY lower(v.file_name), m.project_id, v.project_doc_id",
        (user_id, list(project_ids)))
    rows = await cur.fetchall()
    if not project_ids or {str(r[0]) for r in rows} != set(project_ids):
        raise LookupError("project not visible")
    content = {}
    listed = []
    for pid, doc_id, state, count, profile, model, name, document_id, project_name in rows:
        if project_files and str(pid) in project_files and str(document_id) not in project_files[str(pid)]:
            continue
        if name and "/" in name and len(project_ids) > 1:
            name = f"{project_name}/{name}"
        if doc_id and doc_id not in content:
            content[doc_id] = (doc_id, state, count, profile, model)
            listed.append({"doc_id": doc_id, "name": name})
    scope = await _build_scope(conn, None, "Selected projects", listed, content, None)
    return ProjectScope(None, scope.name, scope.docs, selected=True)
