"""Deployer-owned render targets. No model or chat input ever chooses a URL or a credential."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import logging
import os
import re
import secrets
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger(__name__)
MAX_BYTES = 64 * 1024 * 1024
KINDS = {"images": "image", "speech": "audio", "kokoro": "audio", "unsloth_video": "video",
         "audio": "audio", "video": "video"}


class Provider(BaseModel):
    model_config = ConfigDict(extra="forbid")
    adapter: Literal["images", "speech", "unsloth_video", "audio", "video", "kokoro"]
    url: str = ""
    model: str = ""
    local: bool = False
    options: dict = Field(default_factory=dict)
    timeout: int = Field(default=7200, ge=30, le=21600)

    @property
    def kind(self):
        return KINDS[self.adapter]

    @property
    def fingerprint(self):
        return hashlib.sha256(self.model_dump_json().encode()).hexdigest()


def catalogue():
    providers = {"kokoro": Provider(adapter="kokoro", local=True, model="af_heart")}
    try:
        raw = json.loads(os.getenv("CHAT_MEDIA_PROVIDERS") or "{}")
        for name, config in raw.items():
            if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,47}", name) or name == "kokoro":
                raise ValueError()
            p = Provider.model_validate(config)
            url = httpx.URL(p.url)
            if (not url.host or url.scheme not in ("http", "https") or url.userinfo or url.query
                    or url.fragment or (url.scheme == "http" and not p.local) or p.adapter == "kokoro"):
                raise ValueError()
            providers[name] = p
    except (ValueError, TypeError, AttributeError, httpx.InvalidURL):
        logger.warning("Invalid CHAT_MEDIA_PROVIDERS. Only built-in speech is available.")
        return {"kokoro": providers["kokoro"]}
    return providers


class RenderError(Exception):
    """Only static, user-safe explanations may be returned to the chat."""


def checked(kind, data):
    if not data or len(data) > MAX_BYTES:
        raise RenderError("The file is empty or exceeds 64 MiB.")
    if kind == "image":
        if data.startswith(b"\x89PNG\r\n\x1a\n"):
            return "image/png", data
        if data.startswith(b"\xff\xd8\xff"):
            return "image/jpeg", data
        if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
            return "image/webp", data
    if kind == "audio":
        if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
            return "audio/wav", data
        if data.startswith((b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xf2")):
            return "audio/mpeg", data
        if data.startswith(b"OggS"):
            return "audio/ogg", data
    if kind == "video":
        if data[4:8] == b"ftyp":
            return "video/mp4", data
        if data.startswith(b"\x1aE\xdf\xa3"):
            return "video/webm", data
    raise RenderError("The provider returned an unsupported file format.")


async def _read(client, method, path, limit=MAX_BYTES, **kwargs):
    async with client.stream(method, path, **kwargs) as response:
        response.raise_for_status()
        data = bytearray()
        async for chunk in response.aiter_bytes():
            if len(data) + len(chunk) > limit:
                raise RenderError("The provider response exceeded the file limit.")
            data.extend(chunk)
        return bytes(data)


async def _video(client, body, progress):
    # Studio exposes account-wide progress. Use a dedicated account, only one clip at a time.
    root = "/api/inference/video"
    body["seed"] = secrets.randbelow(2**31)
    ack = json.loads(await _read(client, "POST", root + "/generate", 65536, json=body))
    if ack.get("status") != "started":
        raise RenderError("Studio did not start the clip.")
    while True:
        await asyncio.sleep(4)
        item = json.loads(await _read(client, "GET", root + "/generate-progress", 4 * 1024 * 1024))
        if item.get("phase") == "completed":
            clip = item["video"]
            if (clip.get("prompt") != body["prompt"] or clip.get("seed") != body["seed"]
                    or not re.fullmatch(r"[A-Za-z0-9_-]+", clip["id"])):
                raise RenderError("Studio returned a different clip.")
            return await _read(client, "GET", f"{root}/gallery/{clip['id']}/file")
        if item.get("phase") in ("failed", "cancelled") or not item.get("active"):
            raise RenderError("Studio stopped before the video was ready.")
        if item.get("total"):
            progress(min(99, max(0, int(100 * item["step"] / item["total"]))))


async def render(name, provider, prompt, progress):
    if provider.adapter == "kokoro":
        import soundfile as sf
        from ..endpoints import kokoro_pcm
        samples, rate = await kokoro_pcm(prompt, provider.model, 1.0)
        buf = io.BytesIO()
        sf.write(buf, samples, rate, format="WAV")
        return checked("audio", buf.getvalue())
    key = os.getenv("CHAT_MEDIA_KEY_" + name)
    headers = {"Authorization": "Bearer " + key} if key else {}
    body = dict(provider.options)
    if provider.model:
        body["model"] = provider.model
    async with httpx.AsyncClient(base_url=provider.url, headers=headers, trust_env=False,
                                 timeout=httpx.Timeout(provider.timeout, connect=15)) as client:
        if provider.adapter == "images":
            body.update(prompt=prompt, n=1, response_format="b64_json")
            raw = await _read(client, "POST", "/v1/images/generations", 90 * 1024 * 1024, json=body)
            data = base64.b64decode(json.loads(raw)["data"][0]["b64_json"], validate=True)
        elif provider.adapter == "speech":
            body.update(input=prompt, response_format="wav")
            data = await _read(client, "POST", "/v1/audio/speech", json=body)
        elif provider.adapter == "unsloth_video":
            data = await _video(client, dict(body, prompt=prompt), progress)
        else:
            data = await _read(client, "POST", provider.url, json=dict(body, prompt=prompt))
    return checked(provider.kind, data)
