"""The tone detector: keys that reach the app only as beeps in the 8 kHz audio."""
from __future__ import annotations

import wave
from pathlib import Path

import numpy as np
import pytest
from scipy.signal import resample_poly

from server.phone.dtmf import COLS, ROWS, DtmfDetector, tone_pcm
from phone_tones import dtmf_pcm

FRAME = 320
FIXTURES = Path(__file__).parent / "fixtures" / "phone"
KEYS = "0123456789*#"
SILENCE_MS = 200


def silence(ms: int) -> bytes:
    return b"\0" * (ms * 16)


def feed(det: DtmfDetector, pcm: bytes) -> list[str]:
    """Push as a call does: 320-byte frames, the last one padded with silence."""
    pcm += b"\0" * (-len(pcm) % FRAME)
    out: list[str] = []
    for i in range(0, len(pcm), FRAME):
        out += det.push(pcm[i:i + FRAME])
    return out


def mix(*tones: tuple[float, float], ms: int = 80) -> bytes:
    """Sum of sine tones given as (hz, peak dBFS)."""
    t = np.arange(ms * 8) / 8000
    x = sum(32767 * 10 ** (db / 20) * np.sin(2 * np.pi * hz * t) for hz, db in tones)
    return np.clip(np.round(x), -32768, 32767).astype("<i2").tobytes()


def test_tone_pcm_is_s16le_at_8khz_and_the_right_length():
    pcm = tone_pcm("5", 80)
    assert len(pcm) == 80 * 8 * 2
    x = np.frombuffer(pcm, "<i2").astype(float)
    spectrum = np.abs(np.fft.rfft(x))
    freqs = np.fft.rfftfreq(x.size, 1 / 8000)
    peaks = sorted(float(f) for f in freqs[np.argsort(spectrum)[-2:]])
    assert abs(peaks[0] - 770) < 13 and abs(peaks[1] - 1336) < 13  # FFT bins here are 12.5 Hz wide
    assert np.abs(x).max() <= 32767 * 10 ** (-10 / 20) * 2 + 1


@pytest.mark.parametrize("key", list(KEYS))
def test_every_key_once(key):
    assert feed(DtmfDetector(), silence(SILENCE_MS) + dtmf_pcm(key) + silence(SILENCE_MS)) == [key]


@pytest.mark.parametrize("offset", range(0, 410, 17))
def test_a_press_is_one_key_at_any_alignment(offset):
    # The press starts anywhere relative to the 205-sample blocks.
    pcm = b"\0" * (offset * 2) + dtmf_pcm("7") + silence(SILENCE_MS)
    assert feed(DtmfDetector(), pcm) == ["7"]


def test_a_press_split_across_frames_is_one_key():
    det = DtmfDetector()
    pcm = silence(100) + dtmf_pcm("9") + silence(SILENCE_MS)
    # Odd-sized pushes put frame edges mid-sample-pair and mid-block.
    out: list[str] = []
    for i in range(0, len(pcm), 101):
        out += det.push(pcm[i:i + 101])
    assert out == ["9"]
    assert feed(DtmfDetector(), pcm) == ["9"]


@pytest.mark.parametrize("offset", range(0, 410, 23))
def test_too_short_is_nothing(offset):
    pcm = b"\0" * (offset * 2) + dtmf_pcm("5", ms=30) + silence(SILENCE_MS)
    assert feed(DtmfDetector(), pcm) == []


def test_one_tone_alone_is_nothing():
    for hz in (*ROWS, *COLS):
        assert feed(DtmfDetector(), mix((hz, -10.0), ms=200) + silence(SILENCE_MS)) == []


def test_twist_limits():
    assert feed(DtmfDetector(), dtmf_pcm("5", twist_db=12.0) + silence(SILENCE_MS)) == []
    assert feed(DtmfDetector(), dtmf_pcm("5", twist_db=6.0) + silence(SILENCE_MS)) == ["5"]
    assert feed(DtmfDetector(), dtmf_pcm("5", twist_db=-6.0) + silence(SILENCE_MS)) == []
    assert feed(DtmfDetector(), dtmf_pcm("5", twist_db=-3.0) + silence(SILENCE_MS)) == ["5"]


def test_quiet_tones_are_nothing():
    assert feed(DtmfDetector(), dtmf_pcm("5", dbfs=-45.0) + silence(SILENCE_MS)) == []
    assert feed(DtmfDetector(), dtmf_pcm("5", dbfs=-25.0) + silence(SILENCE_MS)) == ["5"]


def test_a_held_key_is_one_digit_a_second_press_two():
    assert feed(DtmfDetector(), dtmf_pcm("5", ms=400) + silence(SILENCE_MS)) == ["5"]
    pcm = dtmf_pcm("5") + silence(60) + dtmf_pcm("5") + silence(SILENCE_MS)
    assert feed(DtmfDetector(), pcm) == ["5", "5"]


DRIFTS = [(r, c) for r in (-1.5, 1.5) for c in (-1.5, 1.5)]


@pytest.mark.parametrize("drift", DRIFTS)
@pytest.mark.parametrize("offset", [0, 70, 150])
def test_tones_off_by_1_5_percent_are_heard(drift, offset):
    # ITU-T Q.24: an analog handset's tones may be 1.5% off their nominal frequency.
    for key in KEYS:
        pcm = b"\0" * (offset * 2) + dtmf_pcm(key, ms=100, drift=drift) + silence(SILENCE_MS)
        assert feed(DtmfDetector(), pcm) == [key], (key, drift)


@pytest.mark.parametrize("drift", [(3.5, 3.5), (-3.5, -3.5), (3.5, -3.5), (-3.5, 3.5)])
def test_tones_off_by_3_5_percent_are_not_keys(drift):
    for key in KEYS:
        assert feed(DtmfDetector(), dtmf_pcm(key, ms=100, drift=drift) + silence(SILENCE_MS)) == [], (key, drift)


def test_a_pin_keyed_at_a_human_pace():
    pcm = silence(300)
    for k in "4821#":
        pcm += dtmf_pcm(k, ms=100) + silence(100)
    assert feed(DtmfDetector(), pcm) == list("4821#")


def test_heard_through_noise():
    # White noise 15 dB under the two tones' combined level.
    for key in KEYS:
        pcm = silence(SILENCE_MS) + dtmf_pcm(key, ms=100, noise_dbfs=-25.0) + silence(SILENCE_MS)
        assert feed(DtmfDetector(), pcm) == [key]


def test_noise_alone_is_nothing():
    rng = np.random.default_rng(3)
    noise = (rng.normal(0, 3000, 8000 * 5)).astype("<i2").tobytes()
    assert feed(DtmfDetector(), noise) == []


@pytest.mark.parametrize("n", [1, 2, 3])
def test_speech_is_never_a_key(n):
    with wave.open(str(FIXTURES / f"question{n}.wav")) as w:
        rate = w.getframerate()
        audio = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float64) / 32768
    assert rate == 16000
    pcm = (np.clip(resample_poly(audio, 1, 2), -1.0, 1.0) * 32767).astype("<i2").tobytes()
    assert len(pcm) > 8000 * 2 * 1  # a real clip, not a stub
    assert feed(DtmfDetector(), pcm) == []


def test_a_three_note_chord_is_not_a_key():
    # Two rows and one column at equal level: the strongest row has no clear lead.
    assert feed(DtmfDetector(), mix((697, -10.0), (770, -10.0), (1336, -10.0)) + silence(SILENCE_MS)) == []
    # And the mirror: one row, two columns.
    assert feed(DtmfDetector(), mix((770, -10.0), (1209, -10.0), (1336, -10.0)) + silence(SILENCE_MS)) == []


def test_the_fourth_column_is_never_a_key():
    for row in ROWS:
        assert feed(DtmfDetector(), mix((row, -10.0), (1633, -10.0)) + silence(SILENCE_MS)) == []


def test_reset_forgets_a_half_heard_press_and_a_held_key():
    det = DtmfDetector()
    pcm = dtmf_pcm("3", ms=400)
    assert det.push(pcm[:410]) == []        # one block: not yet a key
    det.reset()
    assert det.push(pcm[410:820]) == []     # the press restarts: one block again, so still nothing
    assert det.push(pcm[820:1230]) == ["3"]
    assert det.push(pcm[1230:1640]) == []   # held: no second digit...
    det.reset()
    assert det.push(pcm[1640:2460]) == ["3"]  # ...until a reset, which forgets the key was already given


def test_sounding_is_the_key_given_until_its_tones_stop():
    """`sounding` tells a caller when a press ends (Asterisk sends its 0x03 then), not only when it was heard."""
    det = DtmfDetector()
    assert det.sounding is None
    assert det.push(bytes(2 * 205)) == [] and det.sounding is None   # one quiet block, so blocks stay aligned
    pcm = dtmf_pcm("6", ms=600)
    assert det.push(pcm[:410]) == [] and det.sounding is None    # one block: heard, not yet given
    assert det.push(pcm[410:820]) == ["6"] and det.sounding == "6"
    assert det.push(pcm[820:]) == [] and det.sounding == "6"     # held: still sounding, no second digit
    det.push(silence(60))
    assert det.sounding is None                                  # let go
    det.push(dtmf_pcm("6", ms=40) + silence(60))                 # too short to be a key: never sounding
    assert det.sounding is None


def test_push_is_cheap_enough_for_every_frame_of_a_call():
    import time
    det = DtmfDetector()
    frame = dtmf_pcm("1", ms=20)
    start = time.perf_counter()
    for _ in range(500):  # 10 s of call
        det.push(frame)
    assert (time.perf_counter() - start) / 500 < 0.002  # well under the 20 ms a frame lasts
