"""Turn-level Cloud Privacy Envelope (`PrivacyEnvelope`).

Enforces local-vs-cloud and secret-attachment boundaries consistently across:
- main chat turns & web search consent (`clamp_web_mode`)
- reader sub-agent calls (`clamp_reader_model` when `real_values` secrets exist)
- background adaptive user memory consolidation (`select_side_model`)
- parallel multi-agent specialist workers (`allow_worker_model`)
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..llm.router import UnknownModel
from ..services import model_settings
from .context import history_real_values


def is_model_local(router: Any, models_cfg: model_settings.ModelsSettings, model_id: str | None) -> bool:
    """Whether `model_id` runs on deployer-controlled local hardware. Unknown
    or empty models err on the safe side as False when checking a target
    provider, while a chat's own unknown model errs safe as local_only=True."""
    if not model_id:
        return False
    try:
        provider, name = router.resolve(model_id)
    except Exception:  # noqa: BLE001
        return False
    return model_settings.is_local(provider.config, name, models_cfg.provider_locality)


@dataclass(frozen=True)
class PrivacyEnvelope:
    chat_model_id: str
    chat_model_key: str
    chat_is_local: bool
    has_real_values: bool
    spoken: bool = False
    channel: str = "chat"

    @property
    def local_only(self) -> bool:
        """True whenever conversation text must never be sent to a cloud model
        by background jobs (memory consolidation, titles) or parallel workers."""
        return self.chat_is_local or self.has_real_values

    @property
    def allows_user_memory(self) -> bool:
        """Unverified/shared phone turns and turns exposing real secret values
        never read or write cross-conversation user memory."""
        return self.channel != "phone" and not self.has_real_values

    @classmethod
    def for_turn(
        cls,
        *,
        router: Any,
        models_cfg: model_settings.ModelsSettings,
        chat_model_id: str,
        provider: Any,
        model_name: str,
        real_values: bool,
        history: list,
        spoken: bool = False,
        channel: str = "chat",
    ) -> PrivacyEnvelope:
        key = f"{provider.config.name}:{model_name}"
        local = model_settings.is_local(provider.config, model_name, models_cfg.provider_locality)
        has_secrets = bool(real_values or history_real_values(history, chat_model_id))
        return cls(
            chat_model_id=chat_model_id,
            chat_model_key=key,
            chat_is_local=local,
            has_real_values=has_secrets,
            spoken=spoken,
            channel=channel,
        )

    def clamp_web_mode(self, deployment_web: str, profile_web: str | None = None) -> str:
        """Resolve effective web mode:
        - Deployment `'off'` is a hard kill-switch that no profile can override.
        - Otherwise `profile_web` (`'auto' | 'ask' | 'off'`) overrides deployment `'ask'`/`'auto'`.
        - `has_real_values` always downgrades `'auto'` to `'ask'` so secret text never leaves unapproved.
        - `spoken` downgrades `'ask'` to `'off'`; `phone` is always `'off'`."""
        if self.channel == "phone" or deployment_web == "off":
            return "off"
        mode = profile_web if profile_web in ("auto", "ask", "off") else deployment_web
        if mode == "auto" and self.has_real_values:
            mode = "ask"
        if mode == "ask" and self.spoken:
            mode = "off"
        return mode

    def clamp_reader_model(self, configured_reader: str) -> str:
        """When the person agreed to send real secret values ONLY to
        `chat_model_id`, prevent `extract_from_documents` / `read_web_pages`
        from forwarding the turn's question to a different `READER_MODEL`."""
        if self.has_real_values and configured_reader != "chat":
            return self.chat_model_id
        return configured_reader

    def select_side_model(
        self,
        router: Any,
        models_cfg: model_settings.ModelsSettings,
        candidate_model: str | None,
    ) -> str | None:
        """Choose a safe model for background jobs (`user_memory`) or parallel
        sub-agent workers:
        - If `local_only` is True and `candidate_model` is cloud (or unset),
          fall back to `chat_model_key` when `chat_is_local`, else None (skip).
        - If `local_only` is False, use `candidate_model` if resolvable, else `chat_model_key`."""
        if self.has_real_values:
            return None
        if candidate_model:
            try:
                router.resolve(candidate_model)
                cand_ok = True
            except UnknownModel:
                cand_ok = False
            if cand_ok and (not self.local_only or is_model_local(router, models_cfg, candidate_model)):
                return candidate_model
        if not self.local_only or self.chat_is_local:
            return self.chat_model_key
        return None
