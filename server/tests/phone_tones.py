"""Test helper for keypad tones: `server/phone/dtmf.py` `tone_pcm` is the one synthesis source; this adds noise."""
from __future__ import annotations

import numpy as np

from server.phone.dtmf import tone_pcm


def dtmf_pcm(key: str, ms: int = 80, dbfs: float = -10.0, *, twist_db: float = 0.0,
             drift: tuple[float, float] = (0.0, 0.0), noise_dbfs: float | None = None) -> bytes:
    """A key's two tones as s16le at 8 kHz, optionally with white noise of `noise_dbfs` (RMS) mixed in."""
    pcm = tone_pcm(key, ms, dbfs, twist_db=twist_db, drift=drift)
    if noise_dbfs is None:
        return pcm
    x = np.frombuffer(pcm, "<i2").astype(np.float64)
    noise = np.random.default_rng(7).normal(0.0, 32767 * 10 ** (noise_dbfs / 20), x.size)
    return np.clip(x + noise, -32768, 32767).astype("<i2").tobytes()
