import asyncio
import gzip
import logging
import os
import socket
import subprocess
import sys
import time
import zlib
from pathlib import Path

import httpx
import pytest
import respx
from server.services import web_search as ws


@pytest.fixture
def resolve_pub_test(monkeypatch):
    """Make the mock host `pub.test` resolve to a public IP so the SSRF guard
    lets respx-served requests through. Real IP literals (e.g. 169.254.169.254)
    still pass to the real resolver, so the guard is genuinely exercised."""
    real = socket.getaddrinfo

    def fake(host, *args, **kwargs):
        if host == "pub.test":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        return real(host, *args, **kwargs)

    monkeypatch.setattr(ws.socket, "getaddrinfo", fake)


@pytest.mark.parametrize("url", [
    "http://127.0.0.1/x",
    "http://10.0.0.5/x",
    "http://172.16.0.1/x",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data",  # cloud metadata endpoint
    "http://[::1]/x",
    "ftp://example.com/x",                        # bad scheme
    "notaurl",
])
def test_ssrf_guard_blocks_private_loopback_and_bad_scheme(url):
    assert ws.is_url_fetchable(url) is False


@pytest.mark.parametrize("url", [
    "http://93.184.216.34/",
    "https://93.184.216.34/some/path",
])
def test_ssrf_guard_allows_public_ip(url):
    assert ws.is_url_fetchable(url) is True


@respx.mock
async def test_searxng_search_parses_and_caps(monkeypatch):
    monkeypatch.setattr(ws, "SEARXNG_URL", "http://searx.test")
    route = respx.get("http://searx.test/search").mock(
        return_value=httpx.Response(200, json={"results": [
            {"title": "A", "url": "http://a.test", "content": "sa"},
            {"title": "B", "url": "http://b.test", "content": "sb"},
            {"title": "C", "url": "http://c.test", "content": "sc"},
        ]})
    )
    await ws.start_client()
    try:
        out = await ws.searxng_search("q", 2)
    finally:
        await ws.stop_client()
    assert route.called
    assert [r["url"] for r in out] == ["http://a.test", "http://b.test"]
    assert out[0] == {"title": "A", "url": "http://a.test", "snippet": "sa"}


@respx.mock
async def test_fetch_page_text_returns_clean_text(resolve_pub_test):
    html = (
        "<html><head><title>T</title></head><body><nav>home about</nav>"
        "<article><h1>Findings</h1>"
        "<p>The core measured value in this study is 42 across all trials. "
        "The experiment was repeated ten times with consistent results. "
        "Researchers concluded the effect is stable and reproducible.</p>"
        "</article></body></html>"
    )
    respx.get("http://93.184.216.34/a").mock(return_value=httpx.Response(200, html=html))
    await ws.start_client()
    try:
        text = await ws.fetch_page_text("http://pub.test/a")
    finally:
        await ws.stop_client()
    assert text is not None
    assert "42" in text
    assert "home about" not in text  # nav/boilerplate stripped


@respx.mock
async def test_fetch_page_text_returns_the_whole_page_with_no_character_cut(resolve_pub_test):
    # 40 paragraphs, 7,000+ characters: the old fetch cut at 6,000 (WEB_SEARCH_MAX_PAGE_CHARS).
    paras = "".join(f"<p>Paragraph number {i} gives ample readable content for extraction here.</p>"
                    for i in range(40))
    tail = "<p>The very last paragraph says the answer is forty-two.</p>"
    html = f"<html><body><article><h1>Doc</h1>{paras * 3}{tail}</article></body></html>"
    respx.get("http://93.184.216.34/big").mock(return_value=httpx.Response(200, html=html))
    await ws.start_client()
    try:
        text = await ws.fetch_page_text("http://pub.test/big")
    finally:
        await ws.stop_client()
    assert text is not None
    assert len(text) > 6000
    assert "the answer is forty-two" in text
    assert not hasattr(ws, "MAX_PAGE_CHARS")


@respx.mock
async def test_fetch_page_text_blocks_redirect_to_private(resolve_pub_test):
    respx.get("http://93.184.216.34/redir").mock(
        return_value=httpx.Response(302, headers={"location": "http://169.254.169.254/"})
    )
    await ws.start_client()
    try:
        text = await ws.fetch_page_text("http://pub.test/redir")
    finally:
        await ws.stop_client()
    assert text is None


async def test_fetch_page_text_blocks_private_url_without_request():
    # No respx route registered — if it tried to fetch, respx would raise.
    await ws.start_client()
    try:
        text = await ws.fetch_page_text("http://127.0.0.1/secret")
    finally:
        await ws.stop_client()
    assert text is None


def _mock_transport_client(handler) -> httpx.AsyncClient:
    """An AsyncClient wired straight to a MockTransport handler, for tests that
    need to control the response body's timing/shape (endless/slow streams)
    beyond what respx's canned responses can do. A body given as bytes arrives as one piece, still to be read, as
    from a real site: httpx counts it as read already."""
    async def streamed(request):
        response = handler(request)
        if asyncio.iscoroutine(response):
            response = await response
        if response.is_stream_consumed:
            response = httpx.Response(response.status_code, headers=response.headers, stream=httpx.ByteStream(response.content))
        return response

    return httpx.AsyncClient(transport=httpx.MockTransport(streamed))


async def test_fetch_page_text_streams_and_stops_at_the_cap(monkeypatch, resolve_pub_test):
    """An endless body must not be buffered in full — the fix streams the
    final hop and stops once MAX_RESPONSE_BYTES is reached. Pre-fix, this
    calls resp.content on a fully-buffered response, which never returns for
    a body that never ends: bounded by wait_for so the test fails fast
    instead of hanging."""
    monkeypatch.setattr(ws, "MAX_RESPONSE_BYTES", 2000)
    chunks_yielded = 0

    async def endless_body():
        nonlocal chunks_yielded
        chunk = b"<p>" + b"filler content " * 20 + b"</p>"
        while True:
            chunks_yielded += 1
            await asyncio.sleep(0)  # real checkpoint: lets wait_for's cancel land
            yield chunk

    async def handler(request):
        return httpx.Response(200, headers={"content-type": "text/html"}, content=endless_body())

    client = _mock_transport_client(handler)
    monkeypatch.setattr(ws, "_client", client)
    try:
        text = await asyncio.wait_for(ws.fetch_page_text("http://pub.test/endless"), timeout=2)
    finally:
        await client.aclose()
    assert text is not None
    assert "filler content" in text
    # ~2000 bytes / ~324-byte chunk: capped reading takes single-digit chunks,
    # not the thousands an uncapped read of an endless body would rack up.
    assert chunks_yielded < 20


async def test_fetch_page_text_body_trickling_past_deadline_returns_none(monkeypatch, resolve_pub_test):
    """A body that trickles in slowly — each chunk arriving well inside the
    per-request timeout — must still be cut off by the total fetch deadline
    (WEB_SEARCH_FETCH_TOTAL_S), not allowed to run indefinitely."""
    monkeypatch.setattr(ws, "FETCH_TOTAL_S", 0.3)

    async def trickle_body():
        for _ in range(50):  # 50 * 0.05s = 2.5s total if never cut off
            await asyncio.sleep(0.05)
            yield b"data chunk "

    async def handler(request):
        return httpx.Response(200, headers={"content-type": "text/plain"}, content=trickle_body())

    client = _mock_transport_client(handler)
    monkeypatch.setattr(ws, "_client", client)
    try:
        start = time.monotonic()
        text = await asyncio.wait_for(ws.fetch_page_text("http://pub.test/trickle"), timeout=2)
        elapsed = time.monotonic() - start
    finally:
        await client.aclose()
    assert text is None
    assert elapsed < 1.0  # deadline (0.3s) plus a generous margin


async def test_fetch_page_text_skips_non_text_content_type_without_reading_body(monkeypatch, resolve_pub_test):
    """A non-text Content-Type (e.g. application/pdf) must short-circuit
    before the body is read at all — not just before it's decoded."""
    body_was_read = False

    async def pdf_body():
        nonlocal body_was_read
        body_was_read = True
        yield b"%PDF-1.4 ...binary..."

    async def handler(request):
        return httpx.Response(200, headers={"content-type": "application/pdf"}, content=pdf_body())

    client = _mock_transport_client(handler)
    monkeypatch.setattr(ws, "_client", client)
    try:
        text = await ws.fetch_page_text("http://pub.test/doc.pdf")
    finally:
        await client.aclose()
    assert text is None
    assert body_was_read is False


PAGE = ("<html><body><article><h1>Findings</h1><p>The core measured value in this study is 42 caf\u00e9s across all "
        "trials. The experiment was repeated ten times with consistent results.</p></article></body></html>")


async def _fetched(monkeypatch, headers: dict, pieces) -> tuple[str | None, httpx.Request]:
    """What a page sent as these raw pieces becomes, and the request that asked for it."""
    seen = []

    async def body():
        for piece in pieces:
            yield piece

    def handler(request):
        seen.append(request)
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8", **headers}, content=body())

    async with _mock_transport_client(handler) as client:
        monkeypatch.setattr(ws, "_client", client)
        return await ws.fetch_page_text("http://pub.test/page"), seen[0]


def _raw_deflate(data: bytes) -> bytes:
    packer = zlib.compressobj(wbits=-zlib.MAX_WBITS)
    return packer.compress(data) + packer.flush()


@pytest.mark.parametrize("packing,pack", [
    ("gzip", gzip.compress), ("GZIP", gzip.compress), ("x-gzip", gzip.compress), ("deflate", zlib.compress),
    ("deflate", _raw_deflate), ("identity", bytes), ("", bytes)])
@pytest.mark.parametrize("size", [1, 7, 65536])
async def test_an_ordinary_compressed_page_is_read(monkeypatch, resolve_pub_test, packing, pack, size):
    packed = pack(PAGE.encode())
    if pack is _raw_deflate and size == 1:
        size = 2   # the first two bytes say that it has no header
    text, request = await _fetched(monkeypatch, {"content-encoding": packing},
                                   [packed[i:i + size] for i in range(0, len(packed), size)])
    assert "42 caf\u00e9s" in text
    assert request.headers["accept-encoding"] == "gzip, deflate"


async def test_a_page_is_never_unpacked_past_the_cap(monkeypatch, resolve_pub_test):
    """50 MB of nothing in 50 KB, in one piece."""
    asked = []
    real = zlib.decompressobj

    class Counted:
        def __init__(self, *args):
            self.inner = real(*args)
            self.eof = False

        def decompress(self, data, limit=0):
            out = self.inner.decompress(data, limit)
            asked.append((limit, len(out)))
            self.eof = self.inner.eof
            return out

    monkeypatch.setattr(ws.zlib, "decompressobj", Counted)
    monkeypatch.setattr(ws, "MAX_RESPONSE_BYTES", 20_000)
    packed = gzip.compress(PAGE.encode() + b" " * 50_000_000)
    assert len(packed) < 60_000
    text, _ = await _fetched(monkeypatch, {"content-encoding": "gzip"}, [packed])
    assert "42 caf\u00e9s" in text
    assert asked == [(20_000, 20_000)]


@pytest.mark.parametrize("packing", ["gzip, gzip", "gzip,deflate", "gzip, identity, gzip", "br", "zstd"])
async def test_a_page_compressed_twice_or_in_an_unknown_way_is_refused_unread(monkeypatch, resolve_pub_test, packing):
    read = []

    def pieces():
        read.append(1)
        yield gzip.compress(gzip.compress(PAGE.encode()))

    text, _ = await _fetched(monkeypatch, {"content-encoding": packing}, pieces())
    assert text is None and read == []


async def test_a_page_with_broken_compression_is_refused(monkeypatch, resolve_pub_test):
    for packing in ("gzip", "deflate"):
        assert (await _fetched(monkeypatch, {"content-encoding": packing}, [b"\xff\xffnot compressed"]))[0] is None


async def test_what_follows_the_compressed_page_is_not_collected(monkeypatch, resolve_pub_test):
    sent = []

    def pieces():
        yield gzip.compress(PAGE.encode())
        for _ in range(1000):
            sent.append(1)
            yield b"x" * 1000

    text, _ = await _fetched(monkeypatch, {"content-encoding": "gzip"}, pieces())
    assert "42 caf\u00e9s" in text and len(sent) <= 1


@pytest.mark.parametrize("named,python", [
    ("utf-8", "utf-8"), ("UTF8", "utf-8"), ("iso-8859-1", "latin-1"), ("windows-1252", "cp1252"), ("latin1", "latin-1"),
    ("us-ascii", "ascii"), ("utf-16", "utf-16"), ("shift_jis", "shift_jis"), ("euc-jp", "euc_jp"), ("gbk", "gbk"),
    ("gb2312", "gb2312"), ("gb18030", "gb18030"), ("big5", "big5"), ("euc-kr", "euc_kr"), ("koi8-r", "koi8_r"),
    ("iso-2022-jp", "iso2022_jp"), ("macintosh", "mac_roman"), ("tis-620", "tis_620")])
def test_a_page_is_read_in_the_encoding_it_names(named, python):
    words = {"shift_jis": "\u65e5\u672c", "euc_jp": "\u65e5\u672c", "iso2022_jp": "\u65e5\u672c", "gbk": "\u4e2d\u6587",
             "gb2312": "\u4e2d\u6587", "gb18030": "\u4e2d\u6587", "big5": "\u4e2d\u6587", "euc_kr": "\ud55c\uad6d",
             "koi8_r": "\u041c\u0438\u0440", "tis_620": "\u0e44\u0e17\u0e22",
             "ascii": "plain"}.get(python, "caf\u00e9")
    assert ws._page_text(words.encode(python), named) == words


@pytest.mark.parametrize("named", ["punycode", "idna", "unicode_escape", "raw_unicode_escape", "utf-7", "hex", "zlib", "rot13",
                                   "undefined", "no-such", "", None, "utf-8\x00"])
def test_an_encoding_no_page_uses_is_read_as_utf_8(named):
    """Python has decoders for more than web pages use."""
    assert ws._page_text("caf\u00e9 \\x41".encode(), named) == "caf\u00e9 \\x41"


async def test_fetch_page_text_still_extracts_normal_html_via_mock_transport(monkeypatch, resolve_pub_test):
    """Sanity check that the streamed final hop still produces normal output
    for an ordinary, fully-buffered HTML page."""
    html = (
        "<html><head><title>T</title></head><body><nav>home about</nav>"
        "<article><h1>Findings</h1>"
        "<p>The core measured value in this study is 42 across all trials. "
        "The experiment was repeated ten times with consistent results. "
        "Researchers concluded the effect is stable and reproducible.</p>"
        "</article></body></html>"
    )

    async def handler(request):
        return httpx.Response(
            200, headers={"content-type": "text/html; charset=utf-8"}, content=html.encode(),
        )

    client = _mock_transport_client(handler)
    monkeypatch.setattr(ws, "_client", client)
    try:
        text = await ws.fetch_page_text("http://pub.test/normal")
    finally:
        await client.aclose()
    assert text is not None
    assert "42" in text
    assert "home about" not in text


async def test_page_fetches_share_the_services_concurrency_bound(monkeypatch):
    """fetch_page_text is what read_web_pages fans out over, so the bound lives in it, not in its callers."""
    monkeypatch.setattr(ws, "_semaphore", asyncio.Semaphore(2))
    running, peak = 0, 0

    async def slow_get(url):
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        await asyncio.sleep(0.02)
        running -= 1
        return None

    monkeypatch.setattr(ws, "_safe_get", slow_get)
    results = await asyncio.gather(*(ws.fetch_page_text(f"http://pub.test/{i}") for i in range(6)))
    assert results == [None] * 6 and peak == 2


def test_the_summary_machinery_is_gone():
    for name in ("summarize_one", "_SUMMARY_PROMPT", "MAX_PAGE_CHARS", "SUMMARY_TIMEOUT_S", "fetch_and_extract"):
        assert not hasattr(ws, name), name


def _no_fetch_no_model(monkeypatch):
    """Anything that fetches a page or calls a model fails the test. Patched where a call would land, whichever
    way the service reaches it: the HTTP client every page fetch uses; the router, both as a module attribute
    (an import made at call time) and as a name the service imported at the top (the old summary code did, so
    it is patched here if it is there again); and the router's two ways to a model."""
    from server.llm import router as llm_router

    async def no_fetch(*a, **k):
        raise AssertionError("web_search must not fetch a page")

    def no_client():
        raise AssertionError("web_search must not use the HTTP client for a page")

    def no_model(*a, **k):
        raise AssertionError("web_search must not call a model")

    monkeypatch.setattr(ws, "fetch_page_text", no_fetch)
    monkeypatch.setattr(ws, "_safe_get", no_fetch)
    monkeypatch.setattr(ws, "_fetch_capped", no_fetch)
    monkeypatch.setattr(ws, "_get_client", no_client)
    monkeypatch.setattr(llm_router, "get_router", no_model)
    monkeypatch.setattr(ws, "get_router", no_model, raising=False)
    monkeypatch.setattr(llm_router.Router, "complete", no_model)
    monkeypatch.setattr(llm_router.Router, "stream_chat", no_model)


async def test_web_search_makes_no_page_fetch_and_no_model_call(monkeypatch):
    async def fake_search(query, count):
        return [
            {"title": "T1", "url": "http://one.test/a", "snippet": "snip1"},
            {"title": "T2", "url": "https://WWW.Two.Test/b", "snippet": "snip2"},
        ]

    monkeypatch.setattr(ws, "searxng_search", fake_search)
    _no_fetch_no_model(monkeypatch)

    out = await ws.web_search("q", 5)
    assert out == {"query": "q", "results": [
        {"title": "T1", "url": "http://one.test/a", "site": "one.test", "snippet": "snip1"},
        {"title": "T2", "url": "https://WWW.Two.Test/b", "site": "two.test", "snippet": "snip2"},
    ]}


@pytest.mark.parametrize("url,site", [
    ("https://www.example.com/a/b?x=1", "example.com"),
    ("https://WWW.Example.COM/", "example.com"),
    ("http://sub.example.org:8080/x", "sub.example.org"),
    ("https://wwwx.example.net/", "wwwx.example.net"),    # only a leading "www." goes
    ("https://docs.www.example.net/", "docs.www.example.net"),
    ("notaurl", ""),
    ("", ""),
])
def test_site_is_the_lowercased_hostname_without_a_leading_www(url, site):
    assert ws.site_of(url) == site


async def test_web_search_clamps_the_count(monkeypatch):
    asked = []

    async def fake_search(query, count):
        asked.append(count)
        return []

    monkeypatch.setattr(ws, "searxng_search", fake_search)
    assert await ws.web_search("q", 99) == {"query": "q", "results": []}
    await ws.web_search("q", 0)
    assert asked == [10, 1]


# ---- page_passages: the part of a page worth reading ----
#
# trafilatura.extract puts one paragraph, heading or list item per line, separated by a single "\n" and never a
# blank line, so these pages do too.

def _line(head: str, size: int = 600) -> str:
    """One line of exactly `size` characters that starts with `head`. Two never fit one passage (the packing
    limit is 1,000), so each is a passage of its own."""
    return (head + " " + "filler " * 200)[:size - 1] + "."


def _para(i: int) -> str:
    return f"Section {i} of the manual. " + "Plain filler sentence about nothing in particular. " * 12


def test_page_passages_find_text_past_six_thousand_characters():
    """The old fetch kept the first 6,000 characters, so an answer on page two of a long article was never
    seen. The passages are chosen from the whole page."""
    answer = "To change the listening port, edit server.toml and set port = 8080 under [network]."
    page = "\n".join([_para(i) for i in range(30)] + [answer] + [_para(i) for i in range(30, 40)])
    assert page.index(answer) > 6000
    picked = ws.page_passages(page, "change listening port", "the config setting for the port", 3000)
    assert sum(answer in p for p in picked) == 1             # whole, in one passage
    assert sum(len(p) for p in picked) + 2 * (len(picked) - 1) <= 3000


def test_page_passages_come_back_in_page_order():
    lines = [_line("intro words"), _line("alpha beta gamma"), _line("nothing here"), _line("beta gamma delta epsilon")]
    page = "\n".join(lines)
    need = "alpha beta gamma delta epsilon"
    assert ws.page_passages(page, "", need, 10_000) == lines
    assert ws.page_passages(page, "", need, 1300) == [lines[1], lines[3]]      # the best two, in page order


def test_page_passages_score_distinct_casefolded_words_of_need_and_query():
    lines = [_line("Port PORT port"), _line("install the Port"), _line("unrelated")]
    # Room for one. "port" three times counts once (1 point); "install" + "port" count twice, and the query's
    # words are added to the need's.
    assert ws.page_passages("\n".join(lines), "install", "port", 650) == [lines[1]]


def test_page_passages_break_ties_by_earlier_position():
    lines = [_line("one needle here"), _line("two needle here"), _line("six needle here")]
    page = "\n".join(lines)
    assert ws.page_passages(page, "needle", "", 600) == [lines[0]]
    assert ws.page_passages(page, "needle", "", 1202) == lines[:2]
    assert ws.page_passages(page, "needle", "", 1804) == lines


def test_page_passages_take_the_top_of_the_page_when_nothing_matches():
    lines = [_line("first block"), _line("second block"), _line("third block"), _line("fourth block")]
    page = "\n".join(lines)
    assert ws.page_passages(page, "zzz", "yyy", 1300) == lines[:2]
    assert ws.page_passages(page, "", "", 10_000) == lines


def test_the_top_of_the_page_fallback_stops_at_the_first_passage_that_does_not_fit():
    """No gaps: a short passage further down must not jump the one that didn't fit. (When passages do match,
    a smaller one may fill the room a bigger one left: that is ranking, not reading from the top.)"""
    big, wide, short = _line("first", 600), _line("second", 900), _line("third", 100)
    page = "\n".join([big, wide, short])
    assert ws.page_passages(page, "zzz", "yyy", 1300) == [big]
    a, b, c = _line("alpha beta", 600), _line("alpha", 900), _line("beta", 100)
    assert ws.page_passages("\n".join([a, b, c]), "", "alpha beta", 1300) == [a, c]


def test_page_passages_count_the_joins_in_the_budget():
    page = "\n".join([_line("aaaa needle"), _line("bbbb needle")])    # 600 + 2 + 600
    assert len(ws.page_passages(page, "needle", "", 1202)) == 2
    assert len(ws.page_passages(page, "needle", "", 1201)) == 1


def test_page_passages_pack_adjacent_lines_up_to_about_a_thousand_characters():
    lines = [f"{i:02d} " + "x" * 96 for i in range(30)]               # 99 characters each
    page = "\n".join(lines)
    picked = ws.page_passages(page, "", "", 100_000)
    assert [p.count("\n") + 1 for p in picked] == [10, 10, 10]         # 10 * 99 + 9 = 999
    assert all(len(p) <= 1000 for p in picked)
    assert "\n".join(picked) == page                                   # nothing lost, nothing repeated, in order


def test_page_passages_ignore_blank_lines_and_surrounding_space():
    assert ws.page_passages("  one \n\n   \n two\r\n\n three  ", "", "", 1000) == ["one\ntwo\nthree"]


def test_a_passage_never_starts_or_ends_mid_line_unless_the_line_is_over_a_thousand():
    short = [f"Row {i}: " + "data " * (i % 40) + "end" for i in range(90)]      # 8 to 203 characters
    long_line = "A long statement about the row. " * 80                       # 2,560 characters, in sentences
    lines = short[:45] + [long_line.strip()] + short[45:]
    picked = ws.page_passages("\n".join(lines), "", "", 1_000_000)
    seen = [part for p in picked for part in p.split("\n")]
    cut = [part for part in seen if part not in short]
    assert set(short) <= set(seen)                                           # every short line, whole
    assert cut and all(part in long_line and len(part) <= 1000 for part in cut)
    assert " ".join(cut) == long_line.strip()                                # the long line, cut at sentence ends


def test_page_passages_split_a_long_line_at_sentence_ends():
    sentences = [f"Sentence number {i:02d} says something of about this length. " for i in range(40)]
    page = "".join(sentences).strip()
    assert len(page) > 2000 and "\n" not in page
    picked = ws.page_passages(page, "", "Sentence", 100_000)
    assert len(picked) >= 2
    assert all(len(p) <= 1000 for p in picked)
    assert all(p.endswith(".") for p in picked)                       # cut at sentence ends
    assert " ".join(picked) == page                                    # nothing lost, nothing repeated


def test_page_passages_split_a_long_line_with_no_sentence_end_at_spaces_then_anywhere():
    page = "word " * 600                                              # 3,000 characters, no sentence end
    picked = ws.page_passages(page, "", "word", 100_000)
    assert len(picked) >= 3 and all(0 < len(p) <= 1000 for p in picked)
    assert "".join(p.replace(" ", "") for p in picked) == "word" * 600
    unbroken = ws.page_passages("x" * 2500, "", "x", 100_000)
    assert [len(p) for p in unbroken] == [1000, 1000, 500]


def test_page_passages_never_return_a_passage_longer_than_the_budget():
    picked = ws.page_passages("y" * 900, "", "y", 500)
    assert picked and all(len(p) <= 500 for p in picked)


def test_page_passages_of_no_text_are_none():
    assert ws.page_passages("", "q", "n", 1000) == []
    assert ws.page_passages(" \n\n \n ", "q", "n", 1000) == []


async def test_a_list_page_as_trafilatura_gives_it_keeps_the_answers_row_whole(monkeypatch, resolve_pub_test):
    """The page shape that matters: trafilatura output has no blank lines, and a 120-row list is one run of
    lines. The row with the answer (97) must come back whole, inside one passage, so a quote of it verifies."""
    rows = "".join(f"<li>Item {i}: key{i} is set to value{i} (default: unset)</li>" for i in range(120))
    html = ("<html><head><title>Guide</title></head><body><nav>home about</nav><article>"
            "<h1>Configuration guide</h1>"
            "<p>This guide explains every setting of the product in detail. Read it before changing anything.</p>"
            f"<h2>Settings</h2><ul>{rows}</ul>"
            "<p>That is all there is to know about the settings, thank you for reading.</p></article></body></html>")

    async def handler(request):
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, content=html.encode())

    client = _mock_transport_client(handler)
    monkeypatch.setattr(ws, "_client", client)
    try:
        text = await ws.fetch_page_text("http://pub.test/guide")
    finally:
        await client.aclose()
    assert text is not None and "\n\n" not in text and text.count("\n") > 100     # the real shape
    lines = text.split("\n")
    row = next(line for line in lines if "key97 " in line)
    assert len(text) > 6000 and text.index(row) > 4000

    picked = ws.page_passages(text, "config", "the value that key97 is set to", 3000)
    holding = [p for p in picked if row in p]
    assert len(holding) == 1                                   # the row, whole, in one passage
    assert all(part in lines for p in picked for part in p.split("\n"))       # no row cut anywhere
    assert sum(len(p) for p in picked) + 2 * (len(picked) - 1) <= 3000
    assert picked == sorted(picked, key=text.index)             # page order


# ---- Task 22 (g): the numeric WEB_SEARCH_* settings warn and default ----

DEFAULTS = ws.WebSearchSettings(result_count=5, max_concurrency=4, fetch_timeout_s=8.0, fetch_total_s=15.0,
                                max_response_bytes=2_000_000)


def test_the_defaults_when_nothing_is_set():
    assert ws.load_web_search_settings({}) == DEFAULTS


def test_valid_values_are_used():
    env = {"WEB_SEARCH_RESULT_COUNT": "7", "WEB_SEARCH_MAX_CONCURRENCY": "8", "WEB_SEARCH_FETCH_TIMEOUT_S": "2.5",
           "WEB_SEARCH_FETCH_TOTAL_S": "30", "WEB_SEARCH_MAX_RESPONSE_BYTES": "500000"}
    assert ws.load_web_search_settings(env) == ws.WebSearchSettings(7, 8, 2.5, 30.0, 500_000)


@pytest.mark.parametrize("key,field", [
    ("WEB_SEARCH_RESULT_COUNT", "result_count"), ("WEB_SEARCH_MAX_CONCURRENCY", "max_concurrency"),
    ("WEB_SEARCH_FETCH_TIMEOUT_S", "fetch_timeout_s"), ("WEB_SEARCH_FETCH_TOTAL_S", "fetch_total_s"),
    ("WEB_SEARCH_MAX_RESPONSE_BYTES", "max_response_bytes")])
@pytest.mark.parametrize("raw", ["abc", "5 results", "nan", "inf", "0x10"])
def test_a_value_that_is_not_a_number_warns_and_uses_the_default(key, field, raw, caplog):
    with caplog.at_level(logging.WARNING, logger=ws.logger.name):
        got = ws.load_web_search_settings({key: raw})
    assert got == DEFAULTS
    assert [r.getMessage() for r in caplog.records if key in r.getMessage()], caplog.text


@pytest.mark.parametrize("key", ["WEB_SEARCH_RESULT_COUNT", "WEB_SEARCH_MAX_CONCURRENCY", "WEB_SEARCH_MAX_RESPONSE_BYTES"])
def test_a_fraction_for_a_whole_number_setting_is_not_a_number_to_it(key, caplog):
    """"5.5" is a number, but not one of these settings can take: it is the not-a-number path (the same message as
    chat/config.py), and the default is used."""
    with caplog.at_level(logging.WARNING, logger=ws.logger.name):
        assert ws.load_web_search_settings({key: "5.5"}) == DEFAULTS
    messages = [r.getMessage() for r in caplog.records]
    assert len(messages) == 1 and messages[0].startswith(f"{key}='5.5' is not a number; using ")


@pytest.mark.parametrize("key,field,bad", [
    ("WEB_SEARCH_RESULT_COUNT", "result_count", ["0", "11", "-3"]),
    ("WEB_SEARCH_MAX_CONCURRENCY", "max_concurrency", ["0", "33", "-1"]),
    ("WEB_SEARCH_FETCH_TIMEOUT_S", "fetch_timeout_s", ["0", "0.5", "121", "-8"]),
    ("WEB_SEARCH_FETCH_TOTAL_S", "fetch_total_s", ["0", "0.9", "301", "-15"]),
    ("WEB_SEARCH_MAX_RESPONSE_BYTES", "max_response_bytes", ["0", "9999", "50000001", "-1"])])
def test_a_value_out_of_range_warns_and_uses_the_default(key, field, bad, caplog):
    for raw in bad:
        caplog.clear()
        with caplog.at_level(logging.WARNING, logger=ws.logger.name):
            got = ws.load_web_search_settings({key: raw})
        assert got == DEFAULTS, (key, raw)
        assert any(key in r.getMessage() for r in caplog.records), (key, raw)


@pytest.mark.parametrize("key,low,high,field", [
    ("WEB_SEARCH_RESULT_COUNT", "1", "10", "result_count"),
    ("WEB_SEARCH_MAX_CONCURRENCY", "1", "32", "max_concurrency"),
    ("WEB_SEARCH_FETCH_TIMEOUT_S", "1", "120", "fetch_timeout_s"),
    ("WEB_SEARCH_FETCH_TOTAL_S", "1", "300", "fetch_total_s"),
    ("WEB_SEARCH_MAX_RESPONSE_BYTES", "10000", "50000000", "max_response_bytes")])
def test_the_ends_of_each_range_are_allowed(key, low, high, field, caplog):
    cast = float if key.endswith("_S") else int
    with caplog.at_level(logging.WARNING, logger=ws.logger.name):
        for raw in (low, high):
            assert getattr(ws.load_web_search_settings({key: raw}), field) == cast(raw)
    assert not caplog.records


@pytest.mark.parametrize("raw", ["", "   "])
def test_an_empty_value_is_the_default_and_says_nothing(raw, caplog):
    env = {k: raw for k in ("WEB_SEARCH_RESULT_COUNT", "WEB_SEARCH_MAX_CONCURRENCY", "WEB_SEARCH_FETCH_TIMEOUT_S",
                            "WEB_SEARCH_FETCH_TOTAL_S", "WEB_SEARCH_MAX_RESPONSE_BYTES")}
    with caplog.at_level(logging.WARNING, logger=ws.logger.name):
        assert ws.load_web_search_settings(env) == DEFAULTS
    assert not caplog.records


def test_one_bad_value_does_not_spoil_the_others(caplog):
    env = {"WEB_SEARCH_RESULT_COUNT": "many", "WEB_SEARCH_MAX_CONCURRENCY": "2", "WEB_SEARCH_FETCH_TOTAL_S": "20"}
    with caplog.at_level(logging.WARNING, logger=ws.logger.name):
        got = ws.load_web_search_settings(env)
    assert (got.result_count, got.max_concurrency, got.fetch_total_s) == (5, 2, 20.0)


def test_the_server_still_starts_with_a_typo_in_a_web_search_setting():
    """Import-time reads were bare int()/float(): a typo stopped the server. A fresh interpreter, so the module's
    own import is what runs."""
    env = {**os.environ, "WEB_SEARCH_RESULT_COUNT": "ten", "WEB_SEARCH_FETCH_TIMEOUT_S": "fast",
           "WEB_SEARCH_MAX_RESPONSE_BYTES": "1e99"}
    out = subprocess.run(
        [sys.executable, "-c", "import server.services.web_search as w; "
         "print(w.RESULT_COUNT, w.FETCH_TIMEOUT_S, w.MAX_RESPONSE_BYTES, w.MAX_CONCURRENCY, w.FETCH_TOTAL_S)"],
        env=env, capture_output=True, text=True, cwd=str(Path(__file__).resolve().parents[2]))
    assert out.returncode == 0, out.stderr
    assert out.stdout.split() == ["5", "8.0", "2000000", "4", "15.0"]
    assert "WEB_SEARCH_RESULT_COUNT" in out.stderr and "WEB_SEARCH_FETCH_TIMEOUT_S" in out.stderr


# ---- the address that was checked is the address that is called -------------------------------------------

@pytest.mark.parametrize("url", [
    "http://100.64.0.1/x",            # shared address space (CGNAT): where Tailscale hosts live
    "http://100.100.100.100/",        # Tailscale's own resolver
    "http://[::ffff:127.0.0.1]/x",    # loopback written as an IPv4-mapped IPv6 address
    "http://[::ffff:10.0.0.5]/x",
    "http://0.0.0.0/x",
])
def test_ssrf_guard_blocks_shared_and_mapped_addresses(url):
    assert ws.is_url_fetchable(url) is False


async def test_the_request_goes_to_the_checked_address_under_the_sites_own_name(monkeypatch, resolve_pub_test):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, html="<html><body><article><p>" + "Readable words. " * 30 + "</p></article></body></html>")

    monkeypatch.setattr(ws, "_client", _mock_transport_client(handler))
    assert await ws.fetch_page_text("https://pub.test:8443/a?b=1")
    (request,) = seen
    assert request.url.host == "93.184.216.34" and request.url.port == 8443
    assert request.url.raw_path == b"/a?b=1"
    assert request.headers["host"] == "pub.test:8443"            # the site still sees its own name
    assert request.headers["connection"] == "close"              # never pooled for another site on this address
    assert request.extensions["sni_hostname"] == "pub.test"      # and its certificate is checked against it


async def test_a_name_that_changes_its_answer_is_still_called_where_it_was_checked(monkeypatch):
    """DNS rebinding: the first lookup says a public address, the next says this machine. One lookup per hop,
    and the connection goes to its answer, so the second answer is never asked for."""
    answers = iter(["93.184.216.34", "127.0.0.1", "127.0.0.1"])
    lookups = []

    def fake(host, *args, **kwargs):
        lookups.append(host)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (next(answers), 0))]

    monkeypatch.setattr(ws.socket, "getaddrinfo", fake)
    seen = []

    def handler(request):
        seen.append(request.url.host)
        return httpx.Response(200, html="<html><body><p>" + "Some text here. " * 30 + "</p></body></html>")

    monkeypatch.setattr(ws, "_client", _mock_transport_client(handler))
    await ws.fetch_page_text("http://rebind.test/x")
    assert lookups == ["rebind.test"]
    assert seen == ["93.184.216.34"]


async def test_a_name_with_one_private_address_among_public_ones_is_refused(monkeypatch):
    def fake(host, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 0)) for ip in ("93.184.216.34", "10.0.0.5")]

    monkeypatch.setattr(ws.socket, "getaddrinfo", fake)

    def handler(request):
        raise AssertionError("no request may be made")

    monkeypatch.setattr(ws, "_client", _mock_transport_client(handler))
    assert await ws.fetch_page_text("http://mixed.test/x") is None


async def test_the_lookup_and_the_page_parsing_run_off_the_event_loop(monkeypatch):
    """Both block: a slow resolver, or trafilatura on 2 MB of HTML, froze read-aloud and every open chat
    stream on the worker for seconds."""
    import threading

    import trafilatura
    loop_thread = threading.current_thread()
    ran_on = {}

    def fake(host, *args, **kwargs):
        ran_on["lookup"] = threading.current_thread()
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]

    real_extract = trafilatura.extract

    def extract(*args, **kwargs):
        ran_on["parse"] = threading.current_thread()
        return real_extract(*args, **kwargs)

    monkeypatch.setattr(ws.socket, "getaddrinfo", fake)
    monkeypatch.setattr(trafilatura, "extract", extract)
    monkeypatch.setattr(ws, "_client", _mock_transport_client(
        lambda request: httpx.Response(200, html="<html><body><p>" + "Words to read. " * 30 + "</p></body></html>")))
    assert await ws.fetch_page_text("http://pub.test/x")
    assert ran_on["lookup"] is not loop_thread and ran_on["parse"] is not loop_thread


async def test_an_address_that_refuses_the_connection_falls_back_to_the_next_checked_one(monkeypatch):
    """A name with an IPv6 and an IPv4 address on a machine with no IPv6 route: the library used to try each
    in turn, and pinning to the first alone would lose that."""
    def fake(host, *args, **kwargs):
        return [(socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2606:2800:220:1::1", 0, 0, 0)),
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]

    monkeypatch.setattr(ws.socket, "getaddrinfo", fake)
    tried = []

    def handler(request):
        tried.append(request.url.host)
        if ":" in request.url.host:
            raise httpx.ConnectError("Network is unreachable", request=request)
        return httpx.Response(200, html="<html><body><p>" + "Plenty of text. " * 30 + "</p></body></html>")

    monkeypatch.setattr(ws, "_client", _mock_transport_client(handler))
    assert await ws.fetch_page_text("http://dual.test/x")
    assert tried == ["2606:2800:220:1::1", "93.184.216.34"]
