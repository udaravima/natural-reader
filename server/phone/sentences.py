"""Talk's sentence cuts, in Python (src/lib/speech/sentences.js), so a phone call voices a reply at the same points
Talk does. A piece ends at a full stop, question or exclamation mark followed by white space, or at a blank line;
while nothing has been said yet, past `first_clause_chars` characters (0: never) the opening is cut at a comma,
semicolon or colon instead, because the time to the first sound grows with the first sentence. Markdown is dropped
by `plain()`, which is Talk's `markdownToSpeech` (src/utils/markdownToSpeech.js) rule for rule (R4.2), applied per
piece as Talk applies it, and a piece with no letter or digit is not spoken. The two change together: a rule added
to one is added to the other, with a case in server/tests/fixtures/speech/sentences_cases.json, which both test
suites run.

`Piece.end` is where the piece ends in the reply as written (markdown counted), so a reply can be cut at what the
caller actually heard."""
from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

_BOUNDARY = re.compile(r"(?<=[.!?])\s+|\n\s*\n")
_CLAUSE = re.compile(r"[,;:]\s+")
_SAYS_SOMETHING = re.compile(r"[^\W_]")
_FULL_STOP = re.compile(r"[.!?]$")
_DOT = r"[^\n\r\u2028\u2029]"  # JavaScript's `.`: Python's also matches a carriage return


@dataclass(frozen=True)
class Piece:
    text: str  # what to say, with the markdown gone
    end: int  # where it ends in the raw reply


# Extensions spoken with "dot" whatever their case (R15.1), after a stem of two characters or more (R15.5), so the
# degrees B.Com and M.Com keep their full stop while ASP.NET is "ASP dot NET". Any other 2-5 character extension
# counts only in lowercase, after any stem, so a missing space before a capital ("hours.The") stays a full stop.
_KNOWN_EXTENSIONS = frozenset({
    "md", "pdf", "txt", "doc", "docx", "csv", "json", "html", "htm", "xml", "xls", "xlsx", "ppt", "pptx", "png",
    "jpg", "jpeg", "gif", "svg", "zip", "py", "js", "jsx", "ts", "tsx", "yml", "yaml", "toml", "log", "wav", "mp3",
    "mp4", "com", "org", "net", "io", "dev",
})
_LOWERCASE_EXTENSION = re.compile(r"[a-z][a-z0-9]{1,4}")
# Words joined by single dots with no space. A match may only start where a run of letters and digits starts:
# unanchored, it is retried from every letter of a long run, which is quadratic (R15.5).
_DOTTED = re.compile(r"(?<![^\W_])[^\W_]+(?:\.[^\W_]+)+")


@dataclass(frozen=True)
class _Emphasis:
    """One level of emphasis, as markdownToSpeech's BOLD and ITALIC. A star pairs with the next star on its line. An
    underscore opens only where no letter or digit comes before it and closes only where none comes after it
    (CommonMark's intraword rule), so the underscores in room_number or my_file_name are never taken as emphasis."""
    size: int
    mark: re.Pattern[str]
    star: re.Pattern[str]
    opens: re.Pattern[str]
    closes: re.Pattern[str]


_LINE_END = re.compile(r"[\n\r\u2028\u2029]")  # emphasis never spans one: what `_DOT` leaves out
_BOLD = _Emphasis(2, re.compile(r"\*\*|__"), re.compile(r"\*\*"),
                  re.compile(r"(?<![^\W_])__"), re.compile(r"__(?![^\W_])"))
_ITALIC = _Emphasis(1, re.compile(r"[*_]"), re.compile(r"\*"),
                    re.compile(r"(?<![^\W_])_"), re.compile(r"_(?![^\W_])"))


@dataclass(frozen=True)
class _LinkLike:
    """markdownToSpeech's IMAGE and LINK: the opener, and the least text between the brackets."""
    opener: re.Pattern[str]
    size: int
    min_text: int


_IMAGE = _LinkLike(re.compile(r"!\["), 2, 0)
_LINK = _LinkLike(re.compile(r"\["), 1, 1)
_CLOSE_BRACKET = re.compile(r"\]")
_CLOSE_PAREN = re.compile(r"\)")

_FENCE = re.compile(r"```[\s\S]*?```")

# src/utils/codeHider.js: what may stand before a block of code on its line, what opens one, what may still open one
# once more arrives, and what ends it.
_LEAD = r"(?:[ \t>]|(?:[-*+•]|[0-9]{1,9}[.)])[ \t])*"
_OPENS = re.compile(rf"({_LEAD})(?:(`{{3,}})[^`\n]*\n|<svg\s[^<>=]*=)", re.IGNORECASE | re.ASCII)
_MAY_OPEN = re.compile(rf"{_LEAD}(?:[-*+•]|[0-9]{{1,9}}[.)]?|`{{1,2}}|`{{3,}}[^`\n]*|<(?:s(?:v(?:g(?:\s[^<>=]*)?)?)?)?)?\Z",
                       re.IGNORECASE | re.ASCII)
_FENCE_END = re.compile(r"[ \t>]*(`{3,})[ \t\r]*(?=\n|\Z)")
_MAY_END = re.compile(r"[ \t>]*`*[ \t\r]*\Z")
_SVG_END = re.compile(r"</svg>", re.IGNORECASE | re.ASCII)
_CODE = re.compile(r"`([^`]+)`")
_INNER_UNDERSCORES = re.compile(r"(?<=[^\W_])_+(?=[^\W_])")
_STRIKE = re.compile(rf"~~({_DOT}*?)~~")
_HEADING = re.compile(rf"(?m)^\s{{0,3}}(#{{1,6}})\s+({_DOT}+)$")
# Case-insensitive in ASCII only, spelled out: `(?i)` is Unicode-aware in Python (it would match [!TİP]), JS /i is not.
_CALLOUT = re.compile(r"(?m)^(\s{0,3}>\s?)\[!([Nn][Oo][Tt][Ee]|[Tt][Ii][Pp]|[Ii][Mm][Pp][Oo][Rr][Tt][Aa][Nn][Tt]|[Ww][Aa][Rr][Nn][Ii][Nn][Gg]|[Cc][Aa][Uu][Tt][Ii][Oo][Nn])\][ \t]*(\r?\n|$)")
_CALLOUT_TITLES = {"note": "Note", "tip": "Tip", "important": "Important", "warning": "Warning", "caution": "Caution"}
_CALLOUT_LEAD = re.compile(r"\s{0,3}>?\s?")


def _speak_callout_marker(m: re.Match) -> str:
    """The marker line says its title, unless the line after it already opens with that title and a colon
    ("Warning: ...", "**Note:** ..." once emphasis is gone): then the marker line is dropped. Case-insensitive;
    "Tips are good." is not "Tip:". Twin of speakCalloutMarker in src/utils/markdownToSpeech.js."""
    title = _CALLOUT_TITLES[m.group(2).lower()]
    nxt = m.string[m.end():m.end() + 40]  # a short look-ahead, never the rest of the text
    nxt = nxt[_CALLOUT_LEAD.match(nxt).end():]
    if m.group(3) and nxt[:len(title) + 1].lower() == title.lower() + ":":
        return ""
    return m.group(1) + title + ":" + m.group(3)


_QUOTE = re.compile(r"(?m)^\s{0,3}>\s?")
# Line-start rules (markdownToSpeech's BULLET, NUMBERED, RULE): the tail is optional, so a match takes a whole run of
# white space and gives it back when no tail follows (_drop_at_line_start). Written `^\s*tail`, they retried every
# line start inside the run, which is quadratic on a run of newlines, and each met the same tail (R15.5).
_BULLET = re.compile(r"(?m)^(\s*)([-*+]\s+)?")
_NUMBERED = re.compile(r"(?m)^(\s*)(\d+\.\s+)?")
_RULE = re.compile(r"(?m)^(\s*)(([-*_])\3{2,}\s*$)?")
_STRAY = re.compile(r"(^|\s)([*_~`#]{1,3})(\s|$)")
_SPACE_BEFORE_NEWLINE = re.compile(r"(?<![ \t])[ \t]+\n")  # from a space run's start only: from each space was quadratic
_BLANK_LINES = re.compile(r"\n{3,}")


def _is_extension(word: str, stem: str) -> bool:
    return bool(_LOWERCASE_EXTENSION.fullmatch(word)) or (len(stem) >= 2 and word.lower() in _KNOWN_EXTENSIONS)


def _forward_search(pattern: re.Pattern[str], s: str) -> Callable[[int], int]:
    """markdownToSpeech's forwardSearch: where `pattern` next matches in `s`, at or after `start` (`len(s)`: nowhere).
    Asked with `start` never going back, so an answer still ahead is reused and each search starts past the last."""
    found = -1

    def search(start: int) -> int:
        nonlocal found
        if found < start:
            match = pattern.search(s, start)
            found = match.start() if match else len(s)
        return found

    return search


def _pair_emphasis(s: str, level: _Emphasis) -> str:
    r"""markdownToSpeech's pairEmphasis: keeps the text between paired marks exactly as the regex
    `\*\*(.*?)\*\*|(?<![^\W_])__(.*?)__(?![^\W_])` replaced by `\1\2` would (and the same with single marks), but in
    linear time. That regex retries every unclosed `_word` up to the end of its line, which is quadratic on a long
    line, and plain() runs on the event loop every call shares (R15.5)."""
    next_mark = _forward_search(level.mark, s)
    next_star = _forward_search(level.star, s)
    next_close = _forward_search(level.closes, s)
    next_line_end = _forward_search(_LINE_END, s)
    out: list[str] = []
    copied = 0
    at = next_mark(0)
    while at < len(s):
        body = at + level.size
        close = len(s)
        if s[at] == "*":
            close = next_star(body)
        elif level.opens.match(s, at):
            close = next_close(body)
        if close < next_line_end(body):
            out += (s[copied:at], s[body:close])
            copied = close + level.size
            at = next_mark(copied)
        else:
            at = next_mark(at + 1)
    out.append(s[copied:])
    return "".join(out)


def _keep_link_text(s: str, kind: _LinkLike) -> str:
    r"""markdownToSpeech's keepLinkText: keeps the text of each image or link, exactly as `!\[([^\]]*)\]\([^)]*\)` and
    `\[([^\]]+)\]\([^)]*\)` replaced by `\1` would, but in linear time. The text runs to the first `]`, a `(` must
    follow it at once, and the address runs to the first `)`. Those regexes send every unclosed `[` on to the end of
    the text looking for them (R15.5)."""
    next_opener = _forward_search(kind.opener, s)
    next_bracket = _forward_search(_CLOSE_BRACKET, s)
    next_paren = _forward_search(_CLOSE_PAREN, s)
    out: list[str] = []
    copied = 0
    at = next_opener(0)
    while at < len(s):
        text = at + kind.size
        close = next_bracket(text)
        end = next_paren(close + 2) if s[close + 1:close + 2] == "(" else len(s)
        if close - text >= kind.min_text and end < len(s):
            out += (s[copied:at], s[text:close])
            copied = end + 1
            at = next_opener(copied)
        else:
            at = next_opener(at + 1)
    out.append(s[copied:])
    return "".join(out)


def _drop_at_line_start(s: str, rule: re.Pattern[str]) -> str:
    """markdownToSpeech's dropAtLineStart: the white space and its tail go; white space with no tail stays."""
    return rule.sub(lambda m: m.group(1) if m.group(2) is None else "", s)


# Citations a voice leaves out: the twin of src/utils/spokenCitations.js, which says what counts and why.
_CITATION_MAX = 300  # characters inside the brackets; it bounds every scan below
_PAGES = r"(?:pages?[ \t]+|pp?\.[ \t]*)[0-9]{1,6}(?:[ \t]*(?:[-–—,&]|,?[ \t]*and\b)[ \t]*[0-9]{1,6})*"
_PAGE_PART = re.compile(rf"(?:{_DOT}{{1,250}},[ \t]*)?{_PAGES}", re.I)
_PAGES_SO_FAR = re.compile(r"(?:p|pa|pag|pages?|pp?\.?|(?:pages?[ \t]|pp?\.)[-–—,&and0-9 \t]*)?", re.I)
_SITE = re.compile(r"(?:https?://)?(?:[a-z0-9-]{1,63}\.){1,5}([a-z]{2,24})(?:/[^\s]*)?")
# Endings that look like a site's and are a file's ("README.md").
_FILE_ENDINGS = _KNOWN_EXTENSIONS - {"com", "org", "net", "io", "dev", "mp3", "mp4"}


def _is_site(text: str) -> bool:
    m = _SITE.fullmatch(text.strip())
    return bool(m) and m.group(1) not in _FILE_ENDINGS


def _is_citation(inner: str) -> bool:
    return len(inner) <= _CITATION_MAX and "\n" not in inner and all(
        _PAGE_PART.fullmatch(part.strip()) or all(_is_site(s) for s in part.split(",")) for part in inner.split(";"))


def _close_of(text: str, opened: int) -> int:
    """Where the bracket opened at `opened` closes, or -1."""
    depth = 0
    for i in range(opened, min(len(text), opened + _CITATION_MAX + 2)):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                return i
    return -1


_BRACKET = re.compile(r"[()]")
_SPACE_AT_END = re.compile(r"(?<![ \t])[ \t]+\Z")


def _drop_citations(text: str) -> str:
    """`text` without its citations, or the space before each. One pass pairs the brackets, so it stays linear."""
    opened: list[int] = []
    pairs: list[tuple[int, int]] = []
    for m in _BRACKET.finditer(text):
        if m.group() == "(":
            opened.append(m.start())
        elif opened:
            pairs.append((opened.pop(), m.start()))
    out: list[str] = []
    copied = 0
    for start, close in sorted(pairs):
        if start >= copied and close - start <= _CITATION_MAX + 1 and _is_citation(text[start + 1:close]):
            out.append(_SPACE_AT_END.sub("", text[copied:start]))
            copied = close + 1
    return "".join(out) + text[copied:]


def _citation_around(text: str, at: int) -> int:
    """Whether a cut at `at` would fall inside a citation, for a reply still arriving: 0 when it wouldn't, where the
    citation ends when it would, and -1 when the text so far can't tell yet."""
    depth = 0
    opened = -1
    for i in range(at - 1, max(-1, at - _CITATION_MAX - 1), -1):
        if text[i] == ")":
            depth += 1
        elif text[i] == "(":
            if depth == 0:
                opened = i
                break
            depth -= 1
    if opened < 0:
        return 0
    close = _close_of(text, opened)
    if close >= 0:
        return close + 1 if _is_citation(text[opened + 1:close]) else 0
    so_far = text[opened + 1:]
    if len(so_far) > _CITATION_MAX or "\n" in so_far:
        return 0
    *parts, last = re.split(r"[;,]", so_far)
    waiting = (_PAGES_SO_FAR.fullmatch(last.strip()) or any(_PAGE_PART.fullmatch(p.strip()) for p in parts)
               or (parts and all(_is_site(p) for p in parts)))
    return -1 if waiting else 0


def _speak_dots(run: re.Match[str]) -> str:
    """markdownToSpeech's speakDots. A voice reads Architecture.md as a sentence ending before "MD", so the dots of a
    file name or a web address are spoken "dot". A dot is spoken when the word after it is an extension, or when
    that word starts with a letter and its own dot was spoken: "example" is too long for an extension, but
    www.example.co.uk is one address. The walk goes from the right so a spoken dot carries left, never right
    ("example.com.Then" keeps its full stop). Abbreviations (e.g.), decimals (3.5), versions (v2.3.0) and a missing
    space before a capital keep their dots."""
    words = run.group().split(".")
    parts = [words[-1]]  # right to left
    spoken = False
    for i in range(len(words) - 1, 0, -1):
        spoken = _is_extension(words[i], words[i - 1]) or (spoken and words[i][0].isalpha())
        parts += (" dot " if spoken else ".", words[i - 1])
    return "".join(reversed(parts))


class CodeHider:
    """createCodeHider in src/utils/codeHider.js, step for step: finds the code in a reply that may still be arriving,
    a fenced block or an SVG written without a fence, so that no caller hears it. `feed` gives back what is certain so
    far, with each block replaced by an empty line and spaces of the same length: a sentence ends before it, and every
    position in the reply stays true. `flush` gives the rest. Only the start of a line opens a block. It keeps its
    place instead of reading the reply again for each piece that arrives."""

    def __init__(self) -> None:
        self._held = ""
        self._fresh = True  # `_held` starts a line
        self._marks: int | None = None  # in code: the fence's length, 0 for an SVG
        self._shown = 0

    def _blank(self, length: int) -> str:
        lead = "\n\n"[min(2, self._shown):min(2, self._shown + length)]
        self._shown += length
        return lead + " " * (length - len(lead))

    def _run(self, last: bool) -> str:
        held, out, pos = self._held, [], 0
        while pos < len(held):
            if self._marks == 0:
                if end := _SVG_END.search(held, pos):
                    out.append(self._blank(end.end() - pos))
                    pos, self._marks, self._fresh = end.end(), None, False
                    continue
                sure = len(held) if last else max(pos, len(held) - len("</svg>") + 1)
                out.append(self._blank(sure - pos))
                pos = sure
                break
            if self._marks:
                end = _FENCE_END.match(held, pos) if self._fresh else None
                if end and (last or end.end() < len(held)) and len(end.group(1)) >= self._marks:
                    out.append(self._blank(end.end() - pos))
                    pos, self._marks, self._fresh = end.end(), None, False
                    continue
                if self._fresh and not last and _MAY_END.match(held, pos):
                    break
            elif self._fresh and (opens := _OPENS.match(held, pos)):
                out.append(opens.group(1))
                self._marks, self._shown = len(opens.group(2) or ""), 0
                out.append(self._blank(opens.end() - opens.end(1)))
                pos = opens.end()
                continue
            elif self._fresh and not last and _MAY_OPEN.match(held, pos):
                break
            line = held.find("\n", pos)
            end_of_line = len(held) if line < 0 else line + 1
            out.append(held[pos:end_of_line] if self._marks is None else self._blank(end_of_line - pos))
            self._fresh = held[end_of_line - 1] == "\n"
            pos = end_of_line
        self._held = held[pos:]
        return "".join(out)

    def feed(self, delta: str) -> str:
        self._held += delta
        return self._run(last=False)

    def flush(self) -> str:
        out = self._run(last=True)
        self._marks, self._fresh = None, True
        return out


def _hide_code(text: str) -> str:
    hider = CodeHider()
    return hider.feed(text) + hider.flush()


def plain(raw: str) -> str:
    """Talk's markdownToSpeech (src/utils/markdownToSpeech.js), rule for rule and in the same order, so a caller
    hears what Talk would say: code is dropped (CodeHider), a file name or web address is read with "dot"
    (Architecture.md is "Architecture dot md"), emphasis loses its marks, each underscore inside a word is spoken
    ("room underscore number"), headings get a pause mark, a citation ("(page 7)") is left out. Change it only together with markdownToSpeech, and add
    the shared case."""
    s = _FENCE.sub(" ", _hide_code(raw.replace("\r\n", "\n")))  # as markdownToSpeech does, first
    s = _CODE.sub(r"\1", s)
    s = _keep_link_text(s, _IMAGE)
    s = _keep_link_text(s, _LINK)
    s = _pair_emphasis(s, _BOLD)
    s = _pair_emphasis(s, _ITALIC)
    s = _drop_citations(s)  # after links, so ([example.com](...)) is one; before file names are respelled
    s = _INNER_UNDERSCORES.sub(lambda run: " underscore" * len(run.group()) + " ", s)
    s = _DOTTED.sub(_speak_dots, s)  # after emphasis, so __init__.py is "init dot py"
    s = _STRIKE.sub(r"\1", s)
    s = _HEADING.sub(r"\2:", s)
    s = _CALLOUT.sub(_speak_callout_marker, s)
    s = _QUOTE.sub("", s)
    s = _drop_at_line_start(s, _BULLET)
    s = _drop_at_line_start(s, _NUMBERED)
    s = _drop_at_line_start(s, _RULE)
    s = _STRAY.sub(r"\1\3", s)
    s = _SPACE_BEFORE_NEWLINE.sub("\n", s)
    return _BLANK_LINES.sub("\n\n", s).strip()


class SentenceSplitter:
    def __init__(self, first_clause_chars: int = 30) -> None:
        self._hider = CodeHider()
        self._buffer = ""
        self._consumed = 0  # characters of the reply before `_buffer`
        self._joins: list[int] = []  # reply offsets where end_step left an unfinished clause: a step boundary
        self._first_clause = first_clause_chars
        self._opening = first_clause_chars > 0

    def _emit(self, raw: str, out: list[Piece]) -> None:
        text = plain(self._with_joins(raw))
        if _SAYS_SOMETHING.search(text):
            self._opening = False
            out.append(Piece(text, self._consumed + len(raw)))

    def _with_joins(self, raw: str) -> str:
        """`raw` as it is spoken: a step boundary with no white space on either side gets one, so the last word before
        a tool and the first after it don't fuse. Only the spoken copy changes; `Piece.end` counts the reply as written."""
        for at in reversed([j - self._consumed for j in self._joins]):
            if 0 < at < len(raw) and not raw[at - 1].isspace() and not raw[at].isspace():
                raw = raw[:at] + " " + raw[at:]
        return raw

    def _advance(self, count: int) -> None:
        self._consumed += count
        self._joins = [j for j in self._joins if j > self._consumed]

    def _take(self, text: str) -> None:
        """A piece never starts with white space, and what a long block of code leaves behind must not pile up."""
        self._buffer += text
        lead = len(self._buffer) - len(self._buffer.lstrip())
        if lead:
            self._advance(lead)
            self._buffer = self._buffer[lead:]

    def _next_cut(self) -> tuple[int, int] | None:
        """Where the next piece ends, and where the one after it starts. Never inside a citation: `plain` can only
        drop a whole one."""
        start = 0
        while cut := self._cut_from(start):
            inside = _citation_around(self._buffer, cut[0])
            if inside == 0:
                return cut
            if inside < 0:
                return None
            start = inside
        return None

    def _cut_from(self, start: int) -> tuple[int, int] | None:
        sentence = _BOUNDARY.search(self._buffer, start)
        end = (sentence.start(), sentence.end()) if sentence else None
        if not self._opening:
            return end
        clause = _CLAUSE.search(self._buffer, max(start, self._first_clause))
        if not clause or (end and end[0] <= clause.start()):
            return end
        return clause.start() + 1, clause.end()

    def feed(self, delta: str) -> list[Piece]:
        """The pieces this delta completed, in order."""
        self._take(self._hider.feed(delta))
        out: list[Piece] = []
        cut = self._next_cut()
        while cut:
            self._emit(self._buffer[: cut[0]], out)
            self._advance(cut[1])
            self._buffer = self._buffer[cut[1]:]
            cut = self._next_cut()
        return out

    def end_step(self) -> list[Piece]:
        """The model finished a stretch of text (before a tool call): speak what is pending now, but only if it ends
        a sentence. Talk would hold those words until the answer; a caller is better off hearing them at once. A
        clause still unfinished stays, since the text that follows the tool may well continue it."""
        self._take(self._hider.flush())
        raw = self._buffer.rstrip()
        out: list[Piece] = []
        if not _FULL_STOP.search(raw):
            if raw.strip():
                self._joins.append(self._consumed + len(self._buffer))
            return out
        self._emit(raw, out)
        self._advance(len(self._buffer))
        self._buffer = ""
        return out

    def flush(self) -> list[Piece]:
        """What is left when the turn is over."""
        out: list[Piece] = []
        self._take(self._hider.flush())
        raw = self._buffer.rstrip()
        if raw:
            self._emit(raw, out)
        self._advance(len(self._buffer))
        self._buffer = ""
        return out
