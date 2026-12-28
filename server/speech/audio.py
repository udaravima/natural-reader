"""Bounded audio decoding, shared by both engines and run before anything else (spec §4.2, §5.6).

faster-whisper's own decode_audio builds the whole recording before anyone can look at its length; low-bitrate
Opus packs hours into 10 MB, so one request could cost hundreds of MB of float32. This stops as soon as the
running sample count passes the cap, so peak memory is about `max_seconds` of audio."""
from __future__ import annotations

import io
import time

import av
import numpy as np

from .base import MAX_AUDIO_SECONDS, AudioTooLong, BadAudio

SAMPLE_RATE = 16000
# The files people record: WebM and Ogg (browsers), MP4 (Safari, phones), WAV, MP3, FLAC, AAC. ffmpeg reads hundreds of
# other formats, some of which name an address to listen on or fetch.
FORMATS = "matroska,webm,ogg,mov,mp4,m4a,wav,mp3,flac,aac"
DECODE_SECONDS = 20   # two minutes of speech takes well under one; every recording shares this machine's one slot


def decode_capped(audio: bytes, max_seconds: float = MAX_AUDIO_SECONDS) -> np.ndarray:
    """16 kHz mono float32 samples. Stops decoding as soon as it passes max_seconds."""
    deadline = time.monotonic() + DECODE_SECONDS
    limit = int(max_seconds * SAMPLE_RATE)
    chunks: list[np.ndarray] = []
    total = 0

    def take(frames) -> None:
        nonlocal total
        for frame in frames:
            arr = frame.to_ndarray().reshape(-1)
            total += arr.size
            if total > limit:
                raise AudioTooLong(f"A recording can be at most {int(max_seconds)} seconds")
            chunks.append(arr)

    try:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
        with av.open(io.BytesIO(audio), mode="r", options={"format_whitelist": FORMATS},
                     timeout=DECODE_SECONDS or None) as container:
            if not container.streams.audio:
                raise BadAudio("The recording has no audio")
            for packet in container.demux(audio=0):   # by packet: one that decodes to nothing still takes time
                if time.monotonic() > deadline:
                    raise BadAudio("The recording takes too long to read")
                for frame in packet.decode():
                    take(resampler.resample(frame))
            take(resampler.resample(None))
    except (AudioTooLong, BadAudio):
        raise
    except Exception as e:  # noqa: BLE001 - PyAV raises many types for undecodable input
        raise BadAudio("The recording could not be read") from e
    if not chunks:
        raise BadAudio("The recording has no audio")
    return np.concatenate(chunks).astype(np.float32) / 32768.0
