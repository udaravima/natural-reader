"""A fake PBX: calls a phone line over AudioSocket the way Asterisk would, so the phone service can be tried without
a PBX or a phone (docs/PHONE_LINES.md, docs/TESTING.md).

It connects, sends the line's UUID (frame 0x01), and then does what Asterisk does for the whole call: sends one 20 ms
audio frame (320 bytes of s16le, 8 kHz) every 20 ms, in real time, and never stops. While no WAV is playing the
frames are silence, because the app's voice-activity detector needs that silence to know a question is over. It waits
for the greeting to end (what it receives goes quiet after sound), then plays each WAV in turn: the time from the end
of the question to the first sound that comes back is what a caller waits, and it is printed per question. When the
last answer has ended it hangs up (0x00). Everything received is written to `phone-call-<time>.wav` (8 kHz, mono).

    python scripts/phone_fake_pbx.py <line id> question1.wav question2.wav [--address 192.0.2.10:9092] [--out DIR]

For a members-only line it can also press keys first (--keys, --keys-as, --keys-at): the phone id, `#`, the PIN, `#`.
The questions then start once the received audio (the "thank you" clip) has gone quiet after the keys.

The line id is the one the console shows in its Asterisk snippet. Exit code: 0 when every question was answered,
1 when one was not (or the app hung up first), 2 when the call could not be made. Needs numpy, scipy and
soundfile (they are in requirements.txt); it imports nothing from the app."""
from __future__ import annotations

import argparse
import asyncio
import sys
import time
import uuid
import wave
from math import gcd
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

RATE = 8000
FRAME_S = 0.02
FRAME_BYTES = 320                     # 20 ms of s16le mono at 8 kHz
KIND_HANGUP, KIND_UUID, KIND_DTMF, KIND_AUDIO, KIND_ERROR = 0x00, 0x01, 0x03, 0x10, 0xFF
KEY_CHARS = "0123456789*#"
KEY_STEP_MS = 300                     # one key every 0.3 s
TONE_MS = 80                          # how long a key's tones sound when keys go in as audio
PAUSE_MS = {",": 1000, ".": 300}      # extra wait before the next key
DEFAULT_ADDRESS = "127.0.0.1:9092"


def frame(kind: int, payload: bytes = b"") -> bytes:
    return bytes([kind]) + len(payload).to_bytes(2, "big") + payload


def key_times(keys: str) -> list[tuple[str, float]]:
    """(key, seconds from the start of the keys) for each key. One key every 0.3 s; `,` adds a 1 s wait before the
    next key and `.` a 0.3 s one. The app drops keys typed while it checks a PIN (0.5 s or more), so a retry
    needs a pause: "111111#2222#,,111111#2222#"."""
    out: list[tuple[str, float]] = []
    t = 0
    for ch in keys:
        if ch in PAUSE_MS:
            t += PAUSE_MS[ch]
        elif ch in KEY_CHARS:
            out.append((ch, t / 1000))
            t += KEY_STEP_MS
        else:
            raise ValueError(f"not a key or a pause (0-9 * # , .): {ch!r}")
    return out


def keys_frames(keys: str) -> list[bytes]:
    """The AudioSocket key-press frames (0x03, one ASCII key each) for `keys`; pauses make no frame."""
    return [frame(KIND_DTMF, k.encode()) for k, _ in key_times(keys)]


# The two tones of each key (ITU Q.23). The reference is `tone_pcm` in server/phone/dtmf.py, which the tests check
# this copy against; this script imports nothing from the app so that it runs against any backend.
_ROWS = (697, 770, 852, 941)
_COLS = (1209, 1336, 1477)
_KEYPAD = ("123", "456", "789", "*0#")


def tone_pcm(keys: str) -> bytes:
    """`keys` as sound: each key is 80 ms of its two tones at -10 dBFS each, at the times `key_times` gives, with
    silence between; whole 20 ms frames long (s16le mono, 8 kHz)."""
    times = key_times(keys)
    end_ms = 0
    for ch in keys:
        end_ms += PAUSE_MS.get(ch, KEY_STEP_MS if ch in KEY_CHARS else 0)
    pcm = np.zeros(RATE * end_ms // 1000, dtype=np.float64)
    amp = 32767.0 * 10 ** (-10.0 / 20)
    t = np.arange(RATE * TONE_MS // 1000) / RATE
    for key, at in times:
        r = next(i for i, row in enumerate(_KEYPAD) if key in row)
        low, high = _ROWS[r], _COLS[_KEYPAD[r].index(key)]
        start = round(at * RATE)
        pcm[start:start + t.size] = amp * np.sin(2 * np.pi * low * t) + amp * np.sin(2 * np.pi * high * t)
    raw = np.clip(np.round(pcm), -32768, 32767).astype("<i2").tobytes()
    return raw + bytes(-len(raw) % FRAME_BYTES)


def load_8k(path: Path) -> bytes:
    """A WAV as s16le mono 8 kHz, padded with silence to whole 20 ms frames."""
    audio, rate = sf.read(str(path), dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if rate != RATE:
        g = gcd(RATE, rate)
        audio = resample_poly(audio, RATE // g, rate // g)
    pcm = (np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()
    return pcm + bytes(-len(pcm) % FRAME_BYTES)


def rms(pcm: bytes) -> float:
    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float64)
    return float(np.sqrt(np.mean(samples ** 2))) if samples.size else 0.0


class Call:
    """The PBX's end of one call."""

    def __init__(self, args: argparse.Namespace, questions: list[tuple[str, bytes]]) -> None:
        self.args = args
        self.questions = questions
        self.received = bytearray()           # everything the app sent, silence included
        self.sound_at: list[float] = []       # receive time of every frame that carried sound
        self.last_sound = 0.0                 # receive time of the latest sound (0 = none yet)
        self.ended = ""                       # why the call is over from the app's side: "hung up" or "error"
        self.results: list[float | None] = []

    async def read_loop(self, reader: asyncio.StreamReader) -> None:
        loop = asyncio.get_running_loop()
        try:
            while True:
                head = await reader.readexactly(3)
                payload = await reader.readexactly(int.from_bytes(head[1:], "big"))
                if head[0] == KIND_AUDIO:
                    now = loop.time()
                    self.received += payload
                    if rms(payload) >= self.args.sound_rms:
                        self.last_sound = now
                        self.sound_at.append(now)
                elif head[0] == KIND_HANGUP:
                    self.ended = "hung up"
                    return
                elif head[0] == KIND_ERROR:
                    self.ended = "error"
                    return
        except (asyncio.IncompleteReadError, ConnectionError, OSError):
            self.ended = self.ended or "hung up"

    def quiet_for(self, now: float, since: float, seconds: float) -> bool:
        """Sound was heard after `since`, and nothing loud has arrived for `seconds`."""
        return self.last_sound > since and now - self.last_sound >= seconds

    async def run(self, writer: asyncio.StreamWriter) -> int:
        loop = asyncio.get_running_loop()
        args = self.args
        silence = bytes(FRAME_BYTES)
        playing = b""                    # what is left of the WAV being played
        queue = list(self.questions)
        # greeting -> [keys -> after_keys] -> (playing -> waiting -> listening) per question
        state = "greeting"
        tones = tone_pcm(args.keys) if args.keys and args.keys_as == "tone" else b""
        events = [(t, f) for (_, t), f in zip(key_times(args.keys), keys_frames(args.keys))]
        keys_start = 0.0
        tone_pos = 0
        pending_frames: list[bytes] = []
        started = loop.time()
        mark = started                   # when the current state began
        question_end = 0.0
        next_tick = started
        while not self.ended:
            now = loop.time()
            if state == "greeting":
                if args.keys and args.keys_at is not None:
                    if now - started >= args.keys_at:     # fixed time: keys go without waiting for the audio
                        state, keys_start = "keys", now
                elif self.quiet_for(now, 0.0, args.quiet_s):
                    state, mark = ("keys" if args.keys else "next"), now
                    keys_start = now
                elif now - started > args.greeting_timeout:
                    print(f"No greeting came within {args.greeting_timeout:g} s.")
                    return 1
                if state == "keys":
                    print(f"Keys: pressing {len(events)} as {args.keys_as}")
            if state == "after_keys":
                if self.quiet_for(now, keys_start, args.quiet_s):
                    state, mark = "next", now
                elif now - keys_start > args.greeting_timeout:
                    print(f"No sound came back within {args.greeting_timeout:g} s of the keys.")
                    return 1
            if state == "next":
                if not queue:
                    break
                name, playing = queue.pop(0)
                print(f"Question {len(self.results) + 1} ({name}): speaking")
                state = "playing"
            chunk = silence
            if state == "keys":
                if args.keys_as == "event":
                    sent = now - keys_start
                    while events and events[0][0] <= sent:
                        pending_frames.append(events.pop(0)[1])
                    if not events:
                        state = "after_keys"
                else:
                    chunk = tones[tone_pos:tone_pos + FRAME_BYTES]
                    tone_pos += FRAME_BYTES
                    if tone_pos >= len(tones):
                        state = "after_keys"
            if state == "playing":
                chunk, playing = playing[:FRAME_BYTES], playing[FRAME_BYTES:]
                if not playing:
                    state, question_end = "waiting", now + FRAME_S
            elif state == "waiting":
                first = next((t for t in self.sound_at if t > question_end), None)
                if first is not None:
                    self.results.append(first - question_end)
                    print(f"Question {len(self.results)}: first sound {first - question_end:.2f} s after it ended")
                    state, mark = "listening", now
                elif now - question_end > args.answer_timeout:
                    self.results.append(None)
                    print(f"Question {len(self.results)}: no answer within {args.answer_timeout:g} s")
                    return self._finish(1)
            elif state == "listening" and self.quiet_for(now, question_end, args.quiet_s):
                sound = sum(1 for t in self.sound_at if t > question_end) * FRAME_S
                print(f"Question {len(self.results)}: the answer held {sound:.1f} s of sound")
                state = "next"
            try:
                for f in pending_frames:
                    writer.write(f)
                pending_frames.clear()
                writer.write(frame(KIND_AUDIO, chunk))
                await writer.drain()
            except (ConnectionError, OSError):
                self.ended = self.ended or "hung up"
                break
            next_tick += FRAME_S
            await asyncio.sleep(max(0.0, next_tick - loop.time()))
        return self._finish(0)

    def _finish(self, code: int) -> int:
        if self.ended:
            print(f"The app ended the call ({self.ended}).")
            code = max(code, 1) if len(self.results) < len(self.questions) else code
        return code


def save(received: bytes, out: Path) -> Path:
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"phone-call-{time.strftime('%Y%m%d-%H%M%S')}.wav"
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(bytes(received))
    return path


async def main(args: argparse.Namespace) -> int:
    host, _, port = args.address.rpartition(":")
    host = host.removeprefix("[").removesuffix("]")
    try:
        line = uuid.UUID(args.line_id)
        key_times(args.keys)                      # refuses a bad key before any call is made
        questions = [(Path(p).name, load_8k(Path(p))) for p in args.wavs]
        reader, writer = await asyncio.open_connection(host, int(port))
    except (ValueError, OSError) as exc:
        print(f"Can't make the call: {exc}", file=sys.stderr)
        return 2
    call = Call(args, questions)
    writer.write(frame(KIND_UUID, line.bytes))
    reading = asyncio.ensure_future(call.read_loop(reader))
    try:
        code = await call.run(writer)
    finally:
        if not call.ended:
            try:
                writer.write(frame(KIND_HANGUP))      # the caller hangs up, as Asterisk tells the app
                await writer.drain()
            except (ConnectionError, OSError):
                pass
        await asyncio.sleep(0.1)                      # let the hang-up leave before the socket closes
        reading.cancel()
        writer.close()
        await asyncio.gather(reading, return_exceptions=True)
    path = save(bytes(call.received), Path(args.out))
    print(f"Recorded {len(call.received) / 2 / RATE:.1f} s of what came back: {path}")
    return code


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Call a phone line over AudioSocket as Asterisk would.")
    p.add_argument("line_id", help="the line's id (a UUID), as the console's Asterisk snippet shows it")
    p.add_argument("wavs", nargs="+", metavar="question.wav", help="the questions to ask, in order (any WAV)")
    p.add_argument("--address", default=DEFAULT_ADDRESS, metavar="HOST:PORT",
                   help=f"the app's AudioSocket listener (default {DEFAULT_ADDRESS})")
    p.add_argument("--out", default=".", metavar="DIR", help="where phone-call-<time>.wav goes (default: here)")
    p.add_argument("--sound-rms", type=float, default=100.0,
                   help="a received frame is sound when its RMS (of 32768) is at least this (default 100)")
    p.add_argument("--quiet-s", type=float, default=1.5,
                   help="seconds of quiet after sound that end the greeting or an answer (default 1.5; a slow "
                        "voice pauses between sentences, so raise it on a slow machine)")
    p.add_argument("--greeting-timeout", type=float, default=30.0, help="seconds to wait for the greeting")
    p.add_argument("--answer-timeout", type=float, default=120.0,
                   help="seconds to wait for the first sound of an answer (default 120)")
    p.add_argument("--keys", default="", metavar="KEYS",
                   help="key presses to make before the questions, for a members-only line: digits, * and #, "
                        "one every 0.3 s, for example 123456#1357#. ',' waits 1 s and '.' waits 0.3 s before the "
                        "next key. The app drops keys typed while it checks a PIN (0.5 s or more), so spread "
                        "retries out: 111111#2222#,,111111#2222#")
    p.add_argument("--keys-as", choices=("event", "tone"), default="event",
                   help="event: AudioSocket key frames (0x03), as a softphone through Asterisk sends them; "
                        "tone: the key's two tones inside the audio, as an analog handset's keys arrive "
                        "(default event)")
    p.add_argument("--keys-at", type=float, default=None, metavar="SECONDS",
                   help="start the keys this many seconds after the call begins. Without it they start once the "
                        "received audio (greeting, then the keypad prompt) has been quiet for --quiet-s")
    return p


if __name__ == "__main__":
    sys.exit(asyncio.run(main(parser().parse_args())))
