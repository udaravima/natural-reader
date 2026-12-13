"""Per-call voice menu. Recognition supplies text, never an authority to open a project."""
from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

PROMPT = "Which project? Say its name, or say list projects."
_NUMBERS = {"one": 0, "two": 1, "three": 2, "1": 0, "2": 1, "3": 2}


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).casefold()
    return " ".join("".join(c if c.isalnum() or unicodedata.category(c).startswith("M") else " "
                            for c in text).split())


def matches(text: str, projects: list[tuple[str, str]]) -> list[tuple[str, str]]:
    names = [(normalize(p[1]), p) for p in projects]
    query = normalize(text)
    if not query:
        return []
    exact = [p for name, p in names if name == query]
    if exact:
        return exact
    query = re.sub(r"^(?:open |choose |select |switch to )?(?:the )?(?:project )?", "", query)
    query = query.removesuffix(" project")
    if not query:
        return []
    partial = [p for name, p in names if query in name]
    if partial or len(query) < 4:
        return partial
    # A close transcription may be suggested, never selected without confirmation.
    scores = [(SequenceMatcher(None, query[:120], name[:120]).ratio(), p) for name, p in names]
    return [p for score, p in sorted(scores, reverse=True) if score >= 0.78]


class ProjectMenu:
    """Remember the prompts the caller actually heard. Recheck identities against fresh memberships."""

    def __init__(self):
        self.pending = None
        self.options = []
        self.page = 0

    def respond(self, text: str, projects: list[tuple[str, str]]) -> tuple[str | None, str]:
        command = normalize(text)
        pending, self.pending = self.pending, None
        if pending and command in {"yes", "yes please", "correct", "confirm", "that s right"}:
            if pending in projects:
                return pending[0], "How can I help?"
            return None, "That project is no longer available. " + PROMPT
        if command in {"no", "no thanks", "start over"}:
            self.options = []
            return None, PROMPT
        if command in {"list", "list projects", "my projects", "list my projects"}:
            choices = projects
        elif command in {"next", "more"} and self.options:
            self.page = self.page + 3 if self.page + 3 < len(self.options) else 0
            return None, self._read_page(projects)
        elif command in _NUMBERS and self.options:
            index = self.page + _NUMBERS[command]
            choices = self.options[index:index + 1]
            if not choices or choices[0] not in projects:
                return None, "That choice is unavailable. " + PROMPT
        else:
            choices = matches(text, projects)
        self.options = []
        if not choices:
            return None, "I couldn't match that. " + PROMPT
        if len(choices) == 1:
            self.pending = choices[0]
            return None, f"Did you mean {choices[0][1]}? Say yes or no."
        self.options = choices
        self.page = 0
        return None, self._read_page(projects)

    def _read_page(self, projects):
        page = self.options[self.page:self.page + 3]
        if any(p not in projects for p in page):
            self.options = []
            return "Your projects changed. " + PROMPT
        names = " ".join(f"{i}. {name}." for i, (_, name) in enumerate(page, 1))
        return names + (" Say a number, or next." if len(self.options) > 3 else " Say a number.")
