"""Chat orchestrator knobs (spec §9). Every value is an env var with a safe
default; a bad value logs a WARNING and falls back to the default."""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Callable, Mapping

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ChatConfig:
    max_tool_rounds: int = 3               # tool rounds before the final tools-off step (RAG spec §9)
    project_max_tool_rounds: int = 5       # the same, for a chat scoped to a project (C2.1 spec §5.11)
    tool_result_budget_chars: int = 24000  # tool results one answer may add to the prompt
    prefetch: str = "auto"                 # search the open document before the model runs: "auto" only for
                                            # a model offered no document tools (its only way to see the
                                            # document), "on" always (as a search_documents result when it has
                                            # tools), "off" never. Measured 2026-10-05 on gemma4:e4b (local
                                            # CPU): on 5/9, off 9/9 and no slower — handed passages, it
                                            # answered from them instead of searching. A phone turn takes
                                            # "auto" as "on" (context.prefetch_mode, R18.1).
    prefetch_min_score: float = 0.6        # cosine similarity; >= 1 also disables prefetch. Measured
                                            # 2026-10-05 (nomic-embed-text, v2.3 prefixes; CHAT_WITH_PDF
                                            # §6.5): a short user guide's answering passages scored
                                            # 0.72-0.83 and unrelated messages ("thanks!") 0.47-0.60; on a
                                            # 600-passage book 0.66-0.78 against 0.51-0.65, so there some
                                            # small talk still passes. No value separates both.
    prefetch_k: int = 4                    # passages at most
    read_pages_max_chars: int = 12000      # read_document_pages: characters per call
    search_min_score: float = 0.45         # search_documents drops passages below this: plain
                                            # noise only. Every message measured 2026-10-05 had a
                                            # passage above 0.47, so it rarely drops anything.
    project_fusion_depth: int = 50         # candidates from each list (meaning, words) before they are
                                            # fused, in a project search (C2.1 spec 5.5); a document uses 20
    search_per_doc: int = 2                # passages one document gives a project search before
                                            # others get a turn (spec 5.5); short lists fill from the rest
    project_map_chars: int = 6000          # characters the project map may take in the system message (C2.1
                                            # spec 5.2; about 1,500 tokens). Over it, the outlines are
                                            # shortened in steps and document_outline is offered.
    extract_max_pages: int = 12            # pages one extract_from_documents call hands to the reader (C2.1 spec 5.4.1;
                                            # about three or four reader batches). Over it, the pages closest to the
                                            # need are read and the rest are listed as not read.
    extract_output_chars: int = 4000       # characters one extract_from_documents result may take; over it, the last
                                            # facts are dropped and "more" says how many
    reply_reserve_tokens: int = 2048       # kept free for the reply when trimming history
    attachment_token_estimate: int = 1500  # tokens counted per image/audio when trimming (a guess)
    max_request_mb: int = 25               # turn request body cap, in MB
    max_active_turns: int = 3              # replies one person may have being written at once, over all their
                                            # chats; 0 = no limit. The daily token budget is checked before each
                                            # model step and charged after it, so this is also how many steps can
                                            # run past it.
    history_tool_turns: int = 2            # recent tool-bearing turns replayed verbatim (hot tier, KV-cache friendly)
    auto_compact_percent: int = 80        # soft input target on large windows, 100 disables early trimming
    history_hot_chars: int = 8000          # max characters of hot tool output persisted per turn


def load_chat_config(env: Mapping[str, str]) -> ChatConfig:
    d = ChatConfig()

    def num(key: str, default, cast: Callable, lo, hi):
        raw = (env.get(key) or "").strip()
        if not raw:
            return default
        try:
            value = cast(raw)
        except ValueError:
            logger.warning("%s=%r is not a number; using %s", key, raw, default)
            return default
        if not lo <= value <= hi:
            logger.warning("%s=%r is outside %s..%s; using %s", key, raw, lo, hi, default)
            return default
        return value

    def choice(key: str, default: str, allowed: tuple[str, ...]) -> str:
        raw = (env.get(key) or "").strip().lower()
        if not raw:
            return default
        if raw in allowed:
            return raw
        logger.warning("%s=%r is not one of %s; using %s", key, raw, "|".join(allowed), default)
        return default

    return ChatConfig(
        prefetch=choice("CHAT_PREFETCH", d.prefetch, ("auto", "on", "off")),
        max_tool_rounds=num("CHAT_MAX_TOOL_ROUNDS", d.max_tool_rounds, int, 0, 20),
        project_max_tool_rounds=num("CHAT_PROJECT_MAX_TOOL_ROUNDS", d.project_max_tool_rounds, int, 0, 20),
        tool_result_budget_chars=num("CHAT_TOOL_RESULT_BUDGET_CHARS", d.tool_result_budget_chars,
                                     int, 1000, 1_000_000),
        prefetch_min_score=num("CHAT_PREFETCH_MIN_SCORE", d.prefetch_min_score, float, 0.0, 1.0),
        prefetch_k=num("CHAT_PREFETCH_K", d.prefetch_k, int, 1, 20),
        read_pages_max_chars=num("CHAT_READ_PAGES_MAX_CHARS", d.read_pages_max_chars, int, 1000, 200_000),
        search_min_score=num("CHAT_SEARCH_MIN_SCORE", d.search_min_score, float, 0.0, 1.0),
        project_fusion_depth=num("CHAT_PROJECT_FUSION_DEPTH", d.project_fusion_depth, int, 1, 500),
        search_per_doc=num("CHAT_SEARCH_PER_DOC", d.search_per_doc, int, 1, 10),
        project_map_chars=num("CHAT_PROJECT_MAP_CHARS", d.project_map_chars, int, 500, 100_000),
        extract_max_pages=num("CHAT_EXTRACT_MAX_PAGES", d.extract_max_pages, int, 1, 200),
        extract_output_chars=num("CHAT_EXTRACT_OUTPUT_CHARS", d.extract_output_chars, int, 500, 50_000),
        auto_compact_percent=num("CHAT_AUTO_COMPACT_PERCENT", d.auto_compact_percent, int, 50, 100),
        reply_reserve_tokens=num("CHAT_REPLY_RESERVE_TOKENS", d.reply_reserve_tokens, int, 0, 1_000_000),
        attachment_token_estimate=num("CHAT_ATTACHMENT_TOKEN_ESTIMATE", d.attachment_token_estimate,
                                      int, 0, 100_000),
        max_request_mb=num("CHAT_MAX_REQUEST_MB", d.max_request_mb, int, 1, 1024),
        max_active_turns=num("CHAT_MAX_ACTIVE_TURNS", d.max_active_turns, int, 0, 1000),
        history_tool_turns=num("CHAT_HISTORY_TOOL_TURNS", d.history_tool_turns, int, 0, 10),
        history_hot_chars=num("CHAT_HISTORY_HOT_CHARS", d.history_hot_chars, int, 500, 100_000),
    )


def get_chat_config() -> ChatConfig:
    return load_chat_config(os.environ)
