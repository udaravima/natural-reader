"""
TTS API endpoints. Kokoro renders through lanes (server/tts_lanes.py): one engine per lane, one render per engine
at a time; TTS_LANES (default 1) sets how many render at once.

Bug fixes applied:
- Removed unreliable is_disconnected() checks that caused false
  "Client disconnected" spam (Starlette issue #1540)
- Serialized Kokoro inference (an engine is not thread-safe): now per lane
- Proper HTTPException re-raising so 400s don't become 500s
"""
import logging
import base64
import io
import threading

import numpy as np
import soundfile as sf
from fastapi import APIRouter, Depends, HTTPException, Request

from . import db
from .auth.deps import Principal, require_read_aloud
from .health import health_payload
from .http_body import DEFAULT_MAX_BODY
from .model import engines, kokoro
from .schemas import MAX_BATCH_CHARS, MAX_SENTENCES, MAX_TEXT_CHARS, BatchTTSRequest, TTSRequest
from .tts_language import phonemes
from .tts_lanes import KokoroLanes

router = APIRouter()
logger = logging.getLogger(__name__)

# One render per engine at a time; with TTS_LANES=1 (the default), one render at a time, as before.
lanes = KokoroLanes(engines)

# espeak-ng, which makes the phonemes, keeps global C state shared by every engine (phonemizer caches one backend
# per language for the whole process): one phonemization at a time, whatever the lanes. Unlocked, 12 threads on 3
# engines mixed words between sentences and crashed (2026-11-29). kokoro-onnx 0.6.1 also locks it internally; this
# lock covers older versions requirements.txt allows. It takes milliseconds; the ONNX render runs in parallel.
_phonemizer = threading.Lock()

# The longest JSON the caps in schemas.py allow, in bytes: 6 for a character written as an escape (backslash-u and
# four digits), 4 for a sentence's quotes and comma, and the other fields. They follow the caps' own settings.
TEXT_MAX_BODY = 6 * MAX_TEXT_CHARS + 1024
BATCH_MAX_BODY = 6 * MAX_BATCH_CHARS + 4 * MAX_SENTENCES + 1024

# 499: the client closed the request (nginx's code); nobody reads this reply.
CLIENT_GONE = 499


def _speak(engine, text: str, voice: str, speed: float):
    """(audio, sample rate) for this text, read in the voice's own language, on this lane's engine. Blocks: run it
    in the executor (through `_holding_kokoro`, which supplies the engine)."""
    with _phonemizer:
        ph = phonemes(engine.tokenizer, text, voice)
    return engine.create(ph, voice=voice, speed=speed, is_phonemes=True)


def _holding_kokoro():
    """Hold a Kokoro lane, and yield `run(fn, *args)`, which runs the blocking `fn(engine, *args)` in the executor
    on that lane's engine. A thread can't be stopped: if the holder leaves while a job runs (a phone barge-in, a
    request that goes away), the lane stays busy until that job's thread really ends, so no second render ever
    runs on the same engine. A cancellation while waiting for a lane holds nothing."""
    return lanes.holding()


async def kokoro_pcm(text: str, voice: str, speed: float):
    """(audio, sample rate) from Kokoro for a caller outside the HTTP routes (the phone lines). It takes a lane like
    `synthesize`, and runs the blocking `_speak` in the executor."""
    async with _holding_kokoro() as run:
        return await run(_speak, text, voice, speed)


async def _client_gone(http_request: Request) -> bool:
    """A browser that aborts (the audiobook's Cancel, a closed tab) doesn't stop
    a running handler: without these checks the server synthesized every
    cancelled page, and other reads queued behind it (measured: a one-word
    read waited 76.8 s after Cancel). Checked once a request gets its Kokoro
    lane (for a batch, at each sentence's turn); a sentence already in Kokoro
    still finishes."""
    return await http_request.is_disconnected()


@router.get("/v1/health")
async def health_check():
    """
    Lightweight health check — verifies the model is loaded without running
    inference or taking a Kokoro lane. Safe to call during playback.
    """
    return health_payload(model_loaded=kokoro is not None, db_ready=db.is_ready())


@router.post("/v1/synthesize", max_body_size=max(DEFAULT_MAX_BODY, TEXT_MAX_BODY))
async def synthesize(request: TTSRequest, http_request: Request,
                     _: Principal = Depends(require_read_aloud)):
    """
    Accepts text, returns Base64 encoded WAV audio.
    """
    # print(f"[TTS] Synthesize request: voice={request.voice}, speed={request.speed}")
    # print(f"[TTS] Text: \"{request.text[:200]}{'...' if len(request.text) > 200 else ''}\"")
    try:
        async with _holding_kokoro() as run:
            if await _client_gone(http_request):
                logger.info("tts: client left before synthesis; skipped")
                raise HTTPException(status_code=CLIENT_GONE, detail="Client closed the request")
            audio, sample_rate = await run(_speak, request.text, request.voice, request.speed)

        if len(audio) == 0:
            raise HTTPException(status_code=400, detail="No audio generated")

        # Convert to standard WAV bytes
        buffer = io.BytesIO()
        sf.write(buffer, audio, sample_rate, format='WAV')
        buffer.seek(0)

        # Encode to base64 for easy transport to JSON
        b64_audio = base64.b64encode(buffer.read()).decode('utf-8')
        duration = len(audio) / sample_rate
        # print(f"[TTS] ✓ Synthesized {duration:.1f}s audio")

        return {
            "audio_base64": b64_audio,
            "duration_seconds": duration
        }

    except HTTPException:
        raise
    except Exception as e:
        print(f"[TTS] ✗ Error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/v1/batch_synthesize", max_body_size=max(DEFAULT_MAX_BODY, BATCH_MAX_BODY))
async def batch_synthesize(
    request: BatchTTSRequest, http_request: Request, _: Principal = Depends(require_read_aloud)
):
    """
    Accepts a list of sentences, returns a single merged WAV audio as Base64.
    Takes a Kokoro lane one sentence at a time: lanes are handed out first come, first served, so a reader sentence
    or a phone answer that arrives mid-batch waits one sentence for each request already waiting, not for whole
    batches (the extension's
    30-sentence pages and the audiobook export's pages used to hold it for a minute or more on CPU, past the
    reader's 15 s timeout). A single very long sentence still holds Kokoro for as long as it takes to render.
    """
    # print(f"[TTS] Batch request: {len(request.sentences)} sentences, voice={request.voice}, speed={request.speed}")
    try:
        if not request.sentences:
            raise HTTPException(status_code=400, detail="No sentences provided")

        all_audio = []
        sample_rate = None

        for i, sentence in enumerate(request.sentences):
            if not sentence.strip():
                continue
            async with _holding_kokoro() as run:
                # Checked once it is this batch's turn, so a client that left while others had Kokoro costs nothing.
                if await _client_gone(http_request):
                    logger.info("tts: client left after %d of %d sentences; stopped", i, len(request.sentences))
                    raise HTTPException(status_code=CLIENT_GONE, detail="Client closed the request")
                audio, sr = await run(_speak, sentence, request.voice, request.speed)

            if sample_rate is None:
                sample_rate = sr

            if len(audio) > 0:
                all_audio.append(audio)
                # Add a short silence (0.3 seconds) between sentences
                silence = np.zeros(int(sample_rate * 0.3), dtype=audio.dtype)
                all_audio.append(silence)

        if not all_audio:
            raise HTTPException(status_code=400, detail="No audio generated from sentences")

        # Concatenate all audio segments
        merged_audio = np.concatenate(all_audio)

        # Convert to WAV bytes
        buffer = io.BytesIO()
        sf.write(buffer, merged_audio, sample_rate, format='WAV')
        buffer.seek(0)

        b64_audio = base64.b64encode(buffer.read()).decode('utf-8')

        return {
            "audio_base64": b64_audio,
            "duration_seconds": len(merged_audio) / sample_rate,
            "sentence_count": len(request.sentences)
        }

    except HTTPException:
        raise
    except Exception as e:
        print(f"Batch synthesis error: {e}")
        raise HTTPException(status_code=500, detail=str(e))
