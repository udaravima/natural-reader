"""Shared `EvidencePool` & `EvidencePacket` for single-agent turns today and
parallel 4-mode multi-agent execution tomorrow.

Why this exists:
- Deduplicates retrieved chunk IDs (`shown`), page reads (`page_cache`), and
  copy-guard text (`seen_text`) across tool steps and parallel mode workers.
- Stores quote-verified `EvidencePacket`s (`{role, ref, page, quote, claim}`)
  so specialist workers (`librarian`, `analyst`, `open`, `guide`) can exchange
  ~300-token verified findings instead of 12,000-character raw page dumps.
"""
from __future__ import annotations

import asyncio
import dataclasses
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class EvidencePacket:
    """One verified finding from a document or web source."""
    role: str
    claim: str
    quote: str
    doc_ref: int | None = None
    doc_id: str | None = None
    page: int | None = None
    url: str | None = None


@dataclass
class EvidencePool:
    """Concurrency-safe shared retrieval state for a turn or multi-agent goal."""
    shown: set[int] = field(default_factory=set)
    seen_text: list[str] = field(default_factory=list)
    evidence: list[tuple[str, int | None, str]] = field(default_factory=list)
    web_results: dict[int, dict[str, Any]] = field(default_factory=dict)
    page_cache: dict[tuple[str, int], tuple[str, list[int]]] = field(default_factory=dict)
    packets: list[EvidencePacket] = field(default_factory=list)
    _lock: asyncio.Lock = field(default_factory=asyncio.Lock, repr=False, compare=False)

    async def record_packets(self, new_packets: list[EvidencePacket]) -> None:
        async with self._lock:
            existing = {(p.doc_ref, p.page, p.url, p.claim) for p in self.packets}
            for pkt in new_packets:
                key = (pkt.doc_ref, pkt.page, pkt.url, pkt.claim)
                if key not in existing:
                    existing.add(key)
                    self.packets.append(pkt)

    def fork_tool_context(self, base_ctx: Any, *, mode: str, tool_policy: dict[str, Any] | None = None) -> Any:
        """Create a specialist worker's `ToolContext` sharing this pool's
        `shown`, `seen_text`, `evidence`, `web_results`, and `PrivacyEnvelope`."""
        from .strategies import SPECS, pages_per_call_for
        spec = SPECS.get(mode)
        policy = tool_policy
        if policy is None and spec is not None:
            policy = {"sources": sorted(spec.default_sources)}
        return dataclasses.replace(
            base_ctx,
            mode=mode,
            pages_per_call=pages_per_call_for(mode, base_ctx.pages_per_call),
            tool_policy=policy,
            pool=self,
            shown=self.shown,
            seen_text=self.seen_text,
            evidence=self.evidence,
            web_results=self.web_results,
        )
