"""Pictures a conversion keeps (images=embed|describe): the crops become files
beside the document and the Markdown refers to them, so the page text, the chunks
and the chat never carry image data. Uses Docling's real document type and export;
no model runs."""
from __future__ import annotations

import time

import pytest

from server.services import docling_convert

pytest.importorskip("docling_core")
from docling_core.types.doc.base import BoundingBox, CoordOrigin, ImageRefMode, Size  # noqa: E402
from docling_core.types.doc.document import DoclingDocument, ImageRef, ProvenanceItem  # noqa: E402
from docling_core.types.doc.labels import DocItemLabel  # noqa: E402
from PIL import Image  # noqa: E402


def _doc() -> DoclingDocument:
    doc = DoclingDocument(name="t")
    doc.add_page(page_no=1, size=Size(width=600, height=800))
    box = BoundingBox(l=1, t=1, r=50, b=20, coord_origin=CoordOrigin.TOPLEFT)
    doc.add_text(label=DocItemLabel.TEXT, text="Hello",
                 prov=ProvenanceItem(page_no=1, bbox=box, charspan=(0, 5)))
    return doc


def _picture(doc, width, height, color="red"):
    box = BoundingBox(l=10, t=100, r=10 + width, b=100 + height, coord_origin=CoordOrigin.TOPLEFT)
    return doc.add_picture(image=ImageRef.from_pil(Image.new("RGB", (width, height), color), dpi=72),
                           prov=ProvenanceItem(page_no=1, bbox=box, charspan=(0, 0)))


def _markdown(doc):
    return doc.export_to_markdown(page_no=1, image_mode=ImageRefMode.REFERENCED)


def test_a_kept_picture_is_a_file_and_a_reference():
    doc = _doc()
    _picture(doc, 200, 100)
    pictures = docling_convert.collect_pictures(doc)
    assert len(pictures) == 1 and pictures[0].startswith(b"\x89PNG")
    assert "![Image](figures/1.png)" in _markdown(doc)
    assert "base64" not in _markdown(doc)


def test_a_tiny_picture_stays_a_placeholder():
    doc = _doc()
    _picture(doc, 91, 16)   # a footer logo, measured on a real PDF
    assert docling_convert.collect_pictures(doc) == []
    assert "<!-- image -->" in _markdown(doc)


def test_the_same_picture_on_every_page_is_one_file():
    doc = _doc()
    _picture(doc, 200, 100)
    _picture(doc, 200, 100)
    _picture(doc, 200, 100, color="blue")
    pictures = docling_convert.collect_pictures(doc)
    assert len(pictures) == 2
    assert _markdown(doc).count("figures/1.png") == 2 and _markdown(doc).count("figures/2.png") == 1


def test_past_the_cap_a_picture_stays_a_placeholder(monkeypatch):
    monkeypatch.setenv("DOCLING_MAX_PICTURES", "1")
    doc = _doc()
    _picture(doc, 200, 100)
    _picture(doc, 200, 100, color="blue")
    assert len(docling_convert.collect_pictures(doc)) == 1
    assert "figures/1.png" in _markdown(doc) and "<!-- image -->" in _markdown(doc)


@pytest.mark.parametrize("raw", ["nope", "-1"])
def test_a_bad_cap_is_the_default(monkeypatch, raw):
    monkeypatch.setenv("DOCLING_MAX_PICTURES", raw)
    assert docling_convert.max_pictures() == docling_convert.DEFAULT_MAX_PICTURES


def test_figure_references_are_not_text():
    md = "Before\n\n![Image](figures/12.png)\n\nAfter ![Image](figures/3.png)."
    assert docling_convert.strip_figure_refs(md) == "Before\n\nAfter ."
    assert docling_convert.figure_refs(md) == [
        docling_convert.FigureRef(12, "Before", "After"), docling_convert.FigureRef(3, "After", ".")]
    # Somebody else's image syntax is the document's own text.
    assert docling_convert.strip_figure_refs("![x](https://example.com/a.png)") == "![x](https://example.com/a.png)"


@pytest.mark.parametrize("images, kept", [("drop", False), ("embed", True), ("describe", True)])
def test_the_converter_crops_pictures_only_when_it_keeps_them(images, kept):
    pytest.importorskip("docling")
    from docling.datamodel.base_models import InputFormat
    converter = docling_convert._build_converter("standard", False, False, images)
    options = converter.format_to_options[InputFormat.PDF].pipeline_options
    assert options.generate_picture_images is kept
    assert options.images_scale == (2.0 if kept else 1.0)


def test_a_figure_reference_carries_the_line_on_each_side():
    grid = "Figure 1: Two views.\n\n![Image](figures/1.png)\n\n<!-- image -->\n\n![Image](figures/2.png)\n\n" + "y" * 400
    first, second = docling_convert.figure_refs(grid)
    assert (first.number, first.before) == (1, "Figure 1: Two views.") and second.before == "Figure 1: Two views."
    assert first.after == second.after == "y" * (docling_convert.BESIDE_MAX_CHARS - 1) + "…"
    assert docling_convert.figure_refs("No picture here.") == []


# What Docling 2.142 wrote for a page of figures with captions below them (real output, 2026-12-28; the body text is cut).
# It linked the first page's captions, so they are above; it took the second page's two figures for one picture.
LINKED = ("## School survey\n\nThe survey covered forty schools.\n\nFigure 1: Accuracy by year.\n\n![Image](figures/1.png)\n\n"
          "The survey covered forty schools.\n\nFigure 2: Cost per school.\n\n![Image](figures/2.png)\n\nAs Figure 1 shows, "
          "accuracy rose.")
UNLINKED = "## Weather\n\n![Image](figures/3.png)\n\nFigure 4: Rain on the coast."


def _run(*items):
    """A page from "p1" (picture 1), "p-" (one that wasn't kept), "c3" (Figure 3's caption) and "text"."""
    return "\n\n".join("<!-- image -->" if i == "p-" else f"![Image](figures/{i[1:]}.png)" if i[0] == "p"
                       else f"Figure {i[1:]}: A title." if i[0] == "c" else "Some text." for i in items)


@pytest.mark.parametrize("markdown,name,want", [
    (LINKED, "Figure 1", [(1, True)]), (LINKED, "Fig. 2", [(2, True)]), (UNLINKED, "Figure 4", [(3, True)]),
    (UNLINKED, "Figure 3", []),
    (_run("c1", "p1", "c2", "p2"), "Figure 2", [(2, True)]),                      # captions above
    (_run("p1", "c1", "p2", "c2"), "Figure 1", [(1, True)]),                      # captions below
    (_run("p1", "c1", "text", "p2", "c2"), "Figure 1", [(1, True)]),
    (_run("c1", "text", "p1", "c2", "text", "p2"), "Figure 2", [(2, True)]),      # above, with Docling's descriptions
    (_run("text", "p1", "c1", "text", "p2", "c2"), "Figure 1", [(1, True)]),      # below, with descriptions
    (_run("p9", "text", "c1", "p1"), "Figure 1", [(1, True)]),                    # a logo first
    (_run("p1", "c1", "p2"), "Figure 1", [(1, False), (2, False)]),               # the run doesn't say
    (_run("c1", "p1", "c2"), "Figure 2", [(1, False)]),                           # its picture may be on the next page
    (_run("c1", "p-", "c2", "p1"), "Figure 1", [(None, True)]),                   # not kept: not the next one along
    (_run("c1", "text", "text", "p1"), "Figure 1", []),
])
def test_a_figures_name_finds_its_picture(markdown, name, want):
    assert [(n.number, n.certain) for n in docling_convert.named_figures(markdown, name)] == want


def test_a_sentence_that_starts_with_the_name_is_not_its_title():
    page = "Figure 3 shows the costs.\n\n![Image](figures/1.png)\n\nMore text.\n\nFigure 3: Costs.\n\n![Image](figures/2.png)"
    assert [(n.number, n.titled) for n in docling_convert.named_figures(page, "Figure 3")] == [(1, False), (2, True)]


def test_finding_a_figure_is_linear_in_the_page():
    page = _run(*["p1", "c1"] * 20000) + "Figure 1: " * 20000   # one run, and every caption has the name
    started = time.perf_counter()
    assert len(docling_convert.named_figures(page, "Figure 1")) >= 20000
    assert time.perf_counter() - started < 2
