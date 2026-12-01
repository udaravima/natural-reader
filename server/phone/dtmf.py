"""Keypad tones: finding a caller's key presses in the 8 kHz audio.

Some PBXs pass an analog handset's keys on as sound only (the router in front of the app turns them into beeps and
never into key events), so the app has to listen for them. A key is two sine tones at once, one from a "row" group
and one from a "column" group (ITU Q.23). Every guard below exists to keep speech, music and line noise from being
heard as a key, because a wrong key is worse than a missed one: the caller just presses it again.

How: audio is cut into blocks of 205 samples (25.6 ms; the classic length where the eight keypad frequencies each fall
close to a bin of a 205-point transform). For each block the level of the eight frequencies is measured (the Goertzel
measure, done for a whole block at once with one matrix product, so `push` costs a few microseconds a frame and never
loops over samples in Python). A block "has a key" when all the guards below pass. A key is reported once it has been
heard in `ON_BLOCKS` blocks in a row, and not again until a block without it has passed.

Levels are peak dBFS of a single sine (full scale = 0), the same unit `tone_pcm` takes. A, B, C and D (the 1633 Hz
column) are never reported: no phone this app serves has those keys, and a 1633 Hz tone is more likely not a key."""
from __future__ import annotations

import numpy as np

ROWS = (697, 770, 852, 941)         # Hz
COLS = (1209, 1336, 1477, 1633)     # Hz
KEYPAD = (("1", "2", "3", "A"),
          ("4", "5", "6", "B"),
          ("7", "8", "9", "C"),
          ("*", "0", "#", "D"))

BLOCK = 205                         # samples per measurement (25.6 ms at 8 kHz)
MIN_TONE_DBFS = -32.0               # each of the two tones must be at least this loud (peak dBFS)
FORWARD_TWIST_DB = 4.0              # the column tone may be at most this much louder than the row tone
REVERSE_TWIST_DB = 8.0              # the row tone may be at most this much louder than the column tone
PEER_MARGIN_DB = 8.0                # the strongest row (and column) must beat the next in its group by this much
TONE_SHARE = 0.4                    # the two tones must hold at least this share of the block's power
HALF_BALANCE = 0.25                 # power of the quieter half block over the louder half: tone must fill the block
ON_BLOCKS = 2                       # blocks in a row with the same key before it counts (at least 51 ms)
OFF_BLOCKS = 1                      # blocks without that key before the same key can count again
RATE = 8000


def tone_pcm(key: str, ms: int = 80, dbfs: float = -10.0, *, twist_db: float = 0.0,
             drift: tuple[float, float] = (0.0, 0.0), rate: int = RATE) -> bytes:
    """The sound of one key press: s16le mono, `ms` long.

    `dbfs` is the peak level of the row tone; the column tone is `twist_db` quieter (negative = louder), so a
    positive twist is a row-heavy press.
    `drift` is (row, column) frequency error in percent, as a worn handset has (Q.24 allows 1.5). A-D are accepted so a test can build them. Tests build their
    keys with this, so the detector is only ever tried against one definition of a key. The fake PBX script imports
    nothing from the app and keeps its own copy, which a test checks against this one."""
    for r, row in enumerate(KEYPAD):
        if key in row:
            low, high = ROWS[r], COLS[row.index(key)]
            break
    else:
        raise ValueError(f"not a keypad key: {key!r}")
    t = np.arange(round(rate * ms / 1000)) / rate
    amp = 32767.0
    x = (amp * 10 ** (dbfs / 20) * np.sin(2 * np.pi * low * (1 + drift[0] / 100) * t)
         + amp * 10 ** ((dbfs - twist_db) / 20) * np.sin(2 * np.pi * high * (1 + drift[1] / 100) * t))
    return np.clip(np.round(x), -32768, 32767).astype("<i2").tobytes()


def _basis(rate: int) -> np.ndarray:
    """(BLOCK, 8) complex matrix: column f is exp(-j 2 pi f n / rate), for the 4 rows then the 4 columns."""
    n = np.arange(BLOCK)[:, None]
    f = np.array(ROWS + COLS, dtype=np.float64)[None, :]
    return np.exp(-2j * np.pi * f * n / rate)


class DtmfDetector:
    """Feed it the call's audio in any chunk size; it returns the keys completed so far."""

    def __init__(self, rate: int = RATE) -> None:
        self._basis = _basis(rate)
        self._tail = b""            # bytes not yet a whole block of whole samples
        self.reset()

    def reset(self) -> None:
        self._tail = b""
        self._candidate: str | None = None   # the key seen in the latest blocks
        self._run = 0                        # how many blocks in a row it was seen
        self._reported = False               # whether this press already gave its digit

    @property
    def sounding(self) -> str | None:
        """The key already given whose press is still heard (not yet let go), or None. A PBX that sends key events
        too sends one when the key is released, so this is what tells that event's press from a new one."""
        return self._candidate if self._reported else None

    def push(self, pcm: bytes) -> list[str]:
        data = self._tail + pcm
        usable = len(data) // (2 * BLOCK) * (2 * BLOCK)
        self._tail = data[usable:]
        if not usable:
            return []
        blocks = np.frombuffer(data[:usable], dtype="<i2").reshape(-1, BLOCK).astype(np.float64) / 32768.0
        # Peak amplitude of a sine at each frequency: 2|X|/N.
        amp = 2.0 * np.abs(blocks @ self._basis) / BLOCK
        power = np.mean(blocks * blocks, axis=1)
        half = BLOCK // 2
        first = np.mean(blocks[:, :half] ** 2, axis=1)
        second = np.mean(blocks[:, BLOCK - half:] ** 2, axis=1)
        out: list[str] = []
        for a, p, p1, p2 in zip(amp, power, first, second):
            key = self._key(a, p, p1, p2)
            if key is None or key != self._candidate:
                self._candidate, self._run, self._reported = key, int(key is not None), False
            else:
                self._run += 1
            if self._candidate is not None and self._run >= ON_BLOCKS and not self._reported:
                self._reported = True
                out.append(self._candidate)
        return out

    @staticmethod
    def _key(amp: np.ndarray, power: float, p_first: float, p_second: float) -> str | None:
        """The key this one block holds, or None when any guard fails."""
        if power <= 0.0:
            return None
        rows, cols = amp[:4], amp[4:]
        r, c = int(np.argmax(rows)), int(np.argmax(cols))
        if c == 3:
            return None                                        # A-D are never keys
        row, col = float(rows[r]), float(cols[c])
        if min(row, col) <= 0.0:
            return None
        if 20 * np.log10(min(row, col)) < MIN_TONE_DBFS:
            return None
        twist = 20 * np.log10(row / col)                       # positive: the row is louder
        if twist < -FORWARD_TWIST_DB or twist > REVERSE_TWIST_DB:
            return None
        for group, best in ((rows, row), (cols, col)):
            others = np.delete(group, int(np.argmax(group)))
            if best < float(others.max()) * 10 ** (PEER_MARGIN_DB / 20):
                return None
        if (row * row + col * col) / 2.0 < TONE_SHARE * power:
            return None
        if min(p_first, p_second) < HALF_BALANCE * max(p_first, p_second):
            return None
        return KEYPAD[r][c]
