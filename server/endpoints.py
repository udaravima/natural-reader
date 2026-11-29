"""
TTS API endpoints with thread-safe inference via asyncio.Lock.

Bug fixes applied:
- Removed unreliable is_disconnected() checks that caused false
  "Client disconnected" spam (Starlette issue #1540)
- Added asyncio.Lock to serialize Kokoro inference (not thread-safe)
- Proper HTTPException re-raising so 400s don't become 500s
"""
import asyncio
import contextlib
import logging
import base64
import io

import numpy as np
import soundfile as sf
from fastapi import APIRouter, Depends, HTTPException, Request

from . import db
from .auth.deps import Principal, require_read_aloud
from .health import health_payload
from .model import kokoro
from .schemas import TTSRequest, BatchTTSRequest
from .tts_language import phonemes

router = APIRouter()
logger = logging.getLogger(__name__)

# Kokoro is not thread-safe — concurrent calls corrupt voice files and phonemizer.
# This lock serializes all inference calls.
inference_lock = asyncio.Lock()

# 499: the client closed the request (nginx's code); nobody reads this reply.
CLIENT_GONE = 499


def _speak(text: str, voice: str, speed: float):
    """(audio, sample rate) for this text, read in the voice's own language. Blocks: run it in the executor."""
    return kokoro.create(phonemes(kokoro.tokenizer, text, voice), voice=voice, speed=speed, is_phonemes=True)


@contextlib.asynccontextmanager
async def _holding_kokoro():
    """Hold `inference_lock`, and yield `run(fn, *args)`, which runs a blocking Kokoro job in the executor under it.

    A thread can't be stopped. A plain `async with inference_lock: await run_in_executor(...)` releases the lock
    when its await is cancelled (a phone barge-in, a request that goes away) while the thread is still inside
    Kokoro, so the next waiter's job ran beside it. Here the job is shielded, and if the holder leaves while a job
    runs, the lock is released by that job's done-callback, when the thread really ends. A cancellation while
    waiting for the lock holds nothing."""
    lock = inference_lock
    await lock.acquire()
    job = None

    async def run(fn, *args):
        nonlocal job
        job = asyncio.get_running_loop().run_in_executor(None, fn, *args)
        return await asyncio.shield(job)

    try:
        yield run
    finally:
        if job is None or job.done():
            lock.release()
        else:
            job.add_done_callback(lambda f: (f.cancelled() or f.exception(), lock.release()))


async def kokoro_pcm(text: str, voice: str, speed: float):
    """(audio, sample rate) from Kokoro for a caller outside the HTTP routes (the phone lines). It holds the same
    lock as `synthesize`, because Kokoro isn't thread-safe, and runs the blocking `_speak` in the executor."""
    async with _holding_kokoro() as run:
        return await run(_speak, text, voice, speed)


async def _client_gone(http_request: Request) -> bool:
    """A browser that aborts (the audiobook's Cancel, a closed tab) doesn't stop
    a running handler: without these checks the server synthesized every
    cancelled page, and other reads queued behind the lock (measured: a
    one-word read waited 76.8 s after Cancel). Checked once a request's turn at
    the lock comes (for a batch, at each sentence's turn); a sentence already in
    Kokoro still finishes."""
    return await http_request.is_disconnected()


@router.get("/v1/health")
async def health_check():
    """
    Lightweight health check — verifies the model is loaded without running
    inference or holding the inference lock. Safe to call during playback.
    """
    return health_payload(model_loaded=kokoro is not None, db_ready=db.is_ready())


@router.post("/v1/synthesize")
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


@router.post("/v1/batch_synthesize")
async def batch_synthesize(
    request: BatchTTSRequest, http_request: Request, _: Principal = Depends(require_read_aloud)
):
    """
    Accepts a list of sentences, returns a single merged WAV audio as Base64.
    Takes Kokoro one sentence at a time: the lock is FIFO, so a reader sentence or a phone answer that arrives
    mid-batch waits one sentence for each request already waiting, not for whole batches (the extension's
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
