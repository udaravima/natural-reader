"""
Web search backend (C2.1 spec §5.4, §5.8): SearXNG results, and the text of one page.

web_search() only searches: it returns title, url, site and snippet, with no page fetch and no model call. The
chat model picks the results worth reading, and read_web_pages (chat/tools/read_web_pages.py) fetches those with
fetch_page_text(), cuts each page to its passages that matter (page_passages()) and reads them through the
reader sub-agent (chat/reader.py).

Mirrors services/embeddings.py: a module-level httpx.AsyncClient with start_client()/stop_client() wired into
the app lifecycle, a Semaphore bounding the parallel page fetches, and env-driven config.
"""
from __future__ import annotations

import asyncio
import codecs
import ipaddress
import logging
import os
import re
import socket
import zlib
from dataclasses import dataclass
from typing import Callable, Mapping
from urllib.parse import urlparse

import httpx

logger = logging.getLogger(__name__)

SEARXNG_URL = os.environ.get("SEARXNG_URL", "http://localhost:18043").rstrip("/")
RESULT_COUNT_CAP = 10


@dataclass(frozen=True)
class WebSearchSettings:
    result_count: int = 5                  # results one search lists
    max_concurrency: int = 4               # page fetches at once
    fetch_timeout_s: float = 8.0           # seconds: the SearXNG query, and each hop of a page fetch
    fetch_total_s: float = 15.0            # seconds: one page, redirects and body included
    max_response_bytes: int = 2_000_000    # largest page body read


def load_web_search_settings(env: Mapping[str, str]) -> WebSearchSettings:
    """The numeric WEB_SEARCH_* settings, each checked like the CHAT_* and READER_* ones (chat/config.py): unset
    or empty is the default, and a value that is not a number or is outside its range logs a WARNING and the
    default is used, so a typo can't stop the server from starting. The log names the variable and the value."""
    d = WebSearchSettings()

    def num(key: str, default, cast: Callable, lo, hi):
        raw = (env.get(key) or "").strip()
        if not raw:
            return default
        try:
            value = cast(raw)
        except ValueError:
            logger.warning("%s=%r is not a number; using %s", key, raw, default)
            return default
        if not lo <= value <= hi:    # also false for nan
            logger.warning("%s=%r is outside %s..%s; using %s", key, raw, lo, hi, default)
            return default
        return value

    return WebSearchSettings(
        result_count=num("WEB_SEARCH_RESULT_COUNT", d.result_count, int, 1, RESULT_COUNT_CAP),
        max_concurrency=num("WEB_SEARCH_MAX_CONCURRENCY", d.max_concurrency, int, 1, 32),
        fetch_timeout_s=num("WEB_SEARCH_FETCH_TIMEOUT_S", d.fetch_timeout_s, float, 1.0, 120.0),
        fetch_total_s=num("WEB_SEARCH_FETCH_TOTAL_S", d.fetch_total_s, float, 1.0, 300.0),
        max_response_bytes=num("WEB_SEARCH_MAX_RESPONSE_BYTES", d.max_response_bytes, int, 10_000, 50_000_000),
    )


_SETTINGS = load_web_search_settings(os.environ)
RESULT_COUNT = _SETTINGS.result_count
MAX_CONCURRENCY = _SETTINGS.max_concurrency
FETCH_TIMEOUT_S = _SETTINGS.fetch_timeout_s
MAX_RESPONSE_BYTES = _SETTINGS.max_response_bytes
FETCH_TOTAL_S = _SETTINGS.fetch_total_s

_UA = "Mozilla/5.0 (compatible; NaturalReaderBot/1.0)"


def _is_ip_public(ip_str: str) -> bool:
    """Whether an address is on the public internet. `is_global` is the test, not "not private": it also
    refuses the shared address space 100.64.0.0/10, which is where Tailscale hosts and carrier NAT live and
    which `is_private` calls public. An IPv4 address written as IPv6 (::ffff:127.0.0.1) is judged as IPv4."""
    ip = ipaddress.ip_address(ip_str)
    if ip.version == 6 and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


def public_addresses(url: str) -> list[str]:
    """The addresses an http(s) URL's host resolves to, when EVERY one of them is public; else []. One name
    with a public and a private address is refused whole. Blocking (getaddrinfo): call it off the event loop."""
    try:
        parsed = urlparse(url)
        host = parsed.hostname
    except ValueError:
        return []
    if parsed.scheme not in ("http", "https") or not host:
        return []
    try:
        infos = socket.getaddrinfo(host, None)
    except (socket.gaierror, UnicodeError):
        return []
    found: list[str] = []
    for info in infos:
        ip_str = str(info[4][0]).split("%", 1)[0]   # an IPv6 scope id is not part of the address
        try:
            if not _is_ip_public(ip_str):
                return []
        except ValueError:
            return []
        if ip_str not in found:
            found.append(ip_str)
    return found


def is_url_fetchable(url: str) -> bool:
    """SSRF guard: True only for http/https whose host resolves entirely to
    public IPs. Rejects loopback/private/link-local/shared/reserved/multicast and any
    non-http(s) scheme. DNS is resolved so a public hostname pointing at a
    private IP is still blocked. The fetch itself uses `public_addresses` and connects to what it
    returned, so the name is never looked up a second time."""
    return bool(public_addresses(url))


def _pinned(url: str, ip: str) -> tuple[httpx.URL, dict[str, str], dict[str, str]]:
    """The request for `url` sent to `ip`: (url with the address as host, headers, extensions). The site
    still gets its own name in Host, and over TLS the name is what is asked for (SNI) and what the
    certificate is checked against (checked live: a name the address has no certificate for is refused)."""
    target = httpx.URL(url)
    # Connection: close, because the client pools connections by ADDRESS now: a kept-alive connection
    # made (and verified) for one site would be reused for another site on the same address.
    headers = {"Host": target.netloc.decode("ascii"), "Connection": "close"}
    extensions = {"sni_hostname": target.host} if target.scheme == "https" else {}
    return target.copy_with(host=ip), headers, extensions


_client: httpx.AsyncClient | None = None
_semaphore = asyncio.Semaphore(MAX_CONCURRENCY)


async def start_client() -> None:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(headers={"User-Agent": _UA})


async def stop_client() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


def _get_client() -> httpx.AsyncClient:
    if _client is None:
        raise RuntimeError("Web-search HTTP client not started — call start_client() first")
    return _client


async def searxng_search(query: str, count: int, *, category: str = "") -> list[dict]:
    """Query SearXNG's JSON API and return up to `count` {title,url,snippet}."""
    client = _get_client()
    resp = await client.get(
        f"{SEARXNG_URL}/search",
        params={"q": query, "format": "json", **({"categories": category} if category else {})},
        timeout=FETCH_TIMEOUT_S,
    )
    resp.raise_for_status()
    data = resp.json()
    out: list[dict] = []
    for r in (data.get("results") or [])[:count]:
        url = (r.get("img_src") if category == "images" else None) or r.get("url") or ""
        if not url:
            continue
        out.append({
            "title": r.get("title") or url,
            "url": url,
            "snippet": r.get("content") or "",
        })
    return out


def _looks_like_text(content_type: str) -> bool:
    """True for text/* and application/xhtml+xml, or when Content-Type is
    absent (some servers omit it — we can't pre-filter, so let it through)."""
    if not content_type:
        return True
    media_type = content_type.split(";", 1)[0].strip().lower()
    return media_type.startswith("text/") or media_type == "application/xhtml+xml"


def _for_log(url: str, file_cap: int | None) -> str:
    """A page's URL, or only the host of a file's: a picture's address can name a person or carry a signature."""
    if file_cap is None:
        return url
    try:
        return urlparse(url).hostname or "?"
    except ValueError:
        return "?"


# The text encodings web pages use, by Python's names for them. Python knows others, which aren't made for whole pages.
_PAGE_ENCODING = re.compile(
    r"ascii|utf-(8|16|32)(-sig|-[lb]e)?|iso8859-\d+|cp\d+|koi8-[rut]|mac-\w+|tis-620|gbk?|gb2312|gb18030|hz|big5(hkscs)?"
    r"|euc_\w+|shift_jis\w*|iso2022_\w+|johab|kz1048|ptcp154")


def _page_text(raw: bytes, encoding: str | None) -> str:
    """The page's bytes as text, in the encoding it names when that is one pages use, else UTF-8."""
    try:
        name = codecs.lookup(encoding or "utf-8").name
    except (LookupError, ValueError):
        name = "utf-8"
    return raw.decode(name if _PAGE_ENCODING.fullmatch(name) else "utf-8", errors="ignore")


# A page is sent compressed at most once, in a way the standard library unpacks a little at a time.
_PACKED = {"", "identity", "gzip", "x-gzip", "deflate"}


async def _page_body(resp: httpx.Response) -> bytes:
    """The first MAX_RESPONSE_BYTES of a page, counted after unpacking. It is unpacked here, in steps, and no further
    than that: with `aiter_bytes` the HTTP library decides how much is unpacked."""
    packing = resp.headers.get("content-encoding", "").strip().lower()
    if packing not in _PACKED:
        raise httpx.DecodingError(f"compressed as {packing[:40]!r}")
    body = bytearray()
    unpacker = zlib.decompressobj(zlib.MAX_WBITS | 32) if packing not in ("", "identity") else None   # gzip or zlib
    async for chunk in resp.aiter_raw():
        if unpacker is None:
            body += chunk
        else:
            room = MAX_RESPONSE_BYTES - len(body)   # never 0 here, which would mean no limit
            try:
                body += unpacker.decompress(chunk, room)
            except zlib.error as e:
                if body or packing != "deflate":
                    raise httpx.DecodingError(str(e)) from e
                unpacker = zlib.decompressobj(-zlib.MAX_WBITS)   # "deflate" without its header, as some servers send it
                try:
                    body += unpacker.decompress(chunk, room)
                except zlib.error as again:
                    raise httpx.DecodingError(str(again)) from again
        if len(body) >= MAX_RESPONSE_BYTES or (unpacker is not None and unpacker.eof):
            break
    return bytes(body[:MAX_RESPONSE_BYTES])


async def _fetch_capped(url: str, file_cap: int | None = None) -> tuple[bytes, str] | None:
    """Walk redirects (SSRF-checked at every hop, and called at the address that was checked) and stream
    the final hop, stopping as soon as MAX_RESPONSE_BYTES is reached instead
    of buffering the whole body first. A non-text Content-Type on the final
    hop returns None before any of the body is read.

    With `file_cap` it fetches a file, not a page (`fetch_file`): https at every hop, any Content-Type, and None
    when the body is over `file_cap` bytes."""
    current = url
    for _ in range(4):  # cap redirect hops
        if file_cap is not None and not current.lower().startswith("https://"):
            logger.warning("Refused a file that isn't over https, from %s", _for_log(current, file_cap))
            return None
        # One lookup per hop, in a thread (it blocks), and the connection goes to its answer: looked up
        # again for the connect, a name could answer "public" for the check and "this machine" after it.
        addresses = await asyncio.to_thread(public_addresses, current)
        if not addresses:
            logger.warning("Blocked non-public URL: %s", _for_log(current, file_cap))
            return None
        outcome = await _hop(current, addresses, file_cap)
        if not isinstance(outcome, str):
            return outcome
        current = outcome   # a redirect: the next hop is checked again
    return None


async def _hop(current: str, addresses: list[str], file_cap: int | None = None) -> tuple[bytes, str] | str | None:
    """One request for `current`: the page (bytes, encoding), the URL a redirect points to, or None. Each
    checked address in turn until one connects, as the HTTP library itself does with a name (an IPv6 address
    on a machine with no IPv6 route, then the IPv4 one)."""
    client = _get_client()
    shown = _for_log(current, file_cap)
    for n, ip in enumerate(addresses, start=1):
        target, headers, extensions = _pinned(current, ip)
        headers["Accept-Encoding"] = "gzip, deflate" if file_cap is None else "identity"
        try:
            async with client.stream(
                "GET", target, headers=headers, extensions=extensions,
                timeout=FETCH_TIMEOUT_S, follow_redirects=False,
            ) as resp:
                if resp.is_redirect:
                    loc = resp.headers.get("location")
                    return str(httpx.URL(current).join(loc)) if loc else None
                if not resp.is_success:
                    logger.warning("Non-2xx for %s: %s", shown, resp.status_code)
                    return None
                if file_cap is None:
                    if not _looks_like_text(resp.headers.get("content-type", "")):
                        return None
                    return await _page_body(resp), resp.encoding
                # A picture gains nothing from compression, and `file_cap` counts what is sent.
                if resp.headers.get("content-encoding", "identity").strip().lower() != "identity":
                    logger.warning("Refused a compressed file from %s", shown)
                    return None
                length = resp.headers.get("content-length", "")
                if length.isdecimal() and int(length) > file_cap:
                    logger.warning("Refused a file over %d bytes from %s", file_cap, shown)
                    return None
                content = bytearray()
                async for chunk in resp.aiter_bytes():
                    content.extend(chunk)
                    if len(content) > file_cap:   # refused, not cut: half a picture is a broken one
                        logger.warning("Refused a file over %d bytes from %s", file_cap, shown)
                        return None
                return bytes(content), resp.encoding
        except (httpx.ConnectError, httpx.ConnectTimeout) as e:
            if n < len(addresses):
                continue
            logger.warning("Fetch failed for %s: %s", shown, e)
            return None
        except httpx.HTTPError as e:
            logger.warning("Fetch failed for %s: %s", shown, e)
            return None
    return None


async def _safe_get(url: str) -> tuple[bytes, str] | None:
    """`_fetch_capped`, wrapped in one deadline for the whole walk (redirects
    plus the final streamed body) — WEB_SEARCH_FETCH_TOTAL_S — so a body that
    trickles in slowly enough to dodge the per-request timeout still can't
    hold a fetch open indefinitely."""
    try:
        return await asyncio.wait_for(_fetch_capped(url), timeout=FETCH_TOTAL_S)
    except TimeoutError:
        logger.warning("Fetch exceeded %.0fs deadline for %s", FETCH_TOTAL_S, url)
        return None


async def fetch_file(url: str, *, cap: int, total_s: float = 10.0) -> bytes | None:
    """A small file at a public https address, whole, or None: refused, unreachable, over `cap` bytes, or not here
    within `total_s` seconds. The caller checks what the bytes are. Outside the page fetches' limit, so a chat
    reading pages never holds it up."""
    try:
        fetched = await asyncio.wait_for(_fetch_capped(url, cap), timeout=total_s)
    except TimeoutError:
        logger.warning("Fetch exceeded %.0fs deadline for %s", total_s, _for_log(url, cap))
        return None
    return fetched[0] if fetched else None


async def fetch_page_text(url: str) -> str | None:
    """A page's readable text, whole (no character cut), or None when it is blocked, can't be fetched or has no
    text. At most WEB_SEARCH_MAX_CONCURRENCY fetches run at once, whoever asks."""
    async with _semaphore:
        fetched = await _safe_get(url)
    if fetched is None:
        return None
    raw, encoding = fetched
    html = _page_text(raw, encoding)
    import trafilatura
    # favor_recall keeps short pages from being dropped by trafilatura's
    # precision heuristic — we'd rather read a thin page than lose it.
    # In a thread: on a page near the size cap this takes seconds, and on the event loop it stopped
    # read-aloud and every open chat stream on the worker for that long.
    text = await asyncio.to_thread(trafilatura.extract, html, favor_recall=True)
    return (text or "").strip() or None


# ---- the part of a page worth reading --------------------------------------------------------------------
#
# trafilatura.extract puts each paragraph, heading and list item on a line of its own, separated by a single
# "\n" and never a blank line, so a page is a run of lines: a 120-item list is 120 lines, not one paragraph.

PASSAGE_CHARS = 1000        # about: the size a page is cut into before the best are picked
PASSAGE_JOIN = "\n\n"       # what passages are joined with, and so what each join costs in a budget
# A zero-width cut after a sentence end that whitespace follows, or after a CJK full stop (no space is written).
_SENTENCE_ENDS = re.compile(r"(?<=[.!?])(?=\s)|(?<=[\u3002\uff01\uff1f])")
_WORDS = re.compile(r"\w+")


def _pieces(text: str, limit: int) -> list[str]:
    """`text` in pieces of at most `limit` characters, cut at a space in the window's second half when there is
    one, else anywhere."""
    out: list[str] = []
    while len(text) > limit:
        cut = next((i for i in range(limit, limit // 2, -1) if text[i].isspace()), limit)
        out.append(text[:cut].strip())
        text = text[cut:].lstrip()
    out.append(text)
    return [p for p in out if p]


def _cut_line(line: str, limit: int) -> list[str]:
    """A line over `limit` characters in passages of at most that: as many whole sentences as fit; a sentence
    over `limit` is cut by `_pieces`."""
    out: list[str] = []
    current = ""
    for sentence in _SENTENCE_ENDS.split(line):
        if len(sentence.strip()) > limit:
            if current.strip():
                out.append(current.strip())
            current = ""
            out.extend(_pieces(sentence.strip(), limit))
        elif len(current) + len(sentence) > limit:
            if current.strip():
                out.append(current.strip())
            current = sentence
        else:
            current += sentence
    if current.strip():
        out.append(current.strip())
    return out


def _split(text: str, limit: int) -> list[str]:
    """The text's lines (blank ones dropped) packed in order into passages of at most `limit` characters, joined
    by "\n". A line that fits is never cut, so a quote of one row of a list or table stays in one passage; only
    a line over `limit` is cut (`_cut_line`), and it stands alone."""
    out: list[str] = []
    current = ""
    for line in (ln.strip() for ln in text.split("\n")):
        if not line:
            continue
        if len(line) > limit:
            if current:
                out.append(current)
                current = ""
            out.extend(_cut_line(line, limit))
        elif current and len(current) + 1 + len(line) > limit:
            out.append(current)
            current = line
        else:
            current = f"{current}\n{line}" if current else line
    if current:
        out.append(current)
    return out


def page_passages(text: str, query: str, need: str, max_chars: int) -> list[str]:
    """The passages of a page that best serve `need` (and `query`, the search that found it), in page order, in
    at most `max_chars` characters counting the joins between them.

    The page is cut into passages of about PASSAGE_CHARS (whole lines, `_split`), each is scored by how many
    distinct words (`\\w+`, case-folded) it shares with need + query, and the best are kept while they fit, ties
    going to the earlier one (a smaller passage may fill what a bigger one left). A page that shares no word with
    them is read from the top, passage after passage, up to the first one that doesn't fit: no gaps."""
    passages = _split(text, max(1, min(PASSAGE_CHARS, max_chars)))
    wanted = set(_WORDS.findall(f"{need} {query}".casefold()))
    scores = [len(wanted & set(_WORDS.findall(p.casefold()))) for p in passages]
    from_the_top = not any(scores)
    chosen: list[int] = []
    used = 0
    for i in sorted(range(len(passages)), key=lambda i: (-scores[i], i)):
        cost = len(passages[i]) + (len(PASSAGE_JOIN) if chosen else 0)
        if used + cost <= max_chars:
            chosen.append(i)
            used += cost
        elif from_the_top:
            break
    return [passages[i] for i in sorted(chosen)]


def site_of(url: str) -> str:
    """The URL's hostname, lowercased, without a leading "www."; "" when it has none."""
    try:
        host = urlparse(url).hostname or ""
    except ValueError:
        return ""
    return host.removeprefix("www.")


async def web_search(query: str, count: int) -> dict:
    """Search and list what was found; nothing is fetched and no model is called. Values are SearXNG's own, not
    yet made safe to show a model (the chat tool does that)."""
    hits = await searxng_search(query, max(1, min(RESULT_COUNT_CAP, count)))
    return {"query": query, "results": [
        {"title": h["title"], "url": h["url"], "site": site_of(h["url"]), "snippet": h.get("snippet") or ""}
        for h in hits]}
