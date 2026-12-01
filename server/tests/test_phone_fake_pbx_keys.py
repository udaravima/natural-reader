"""The fake PBX's key presses (scripts/phone_fake_pbx.py): as 0x03 events, as tones in the audio, and the pause
tokens. The script imports nothing from the app, so it is loaded by path; its tones are checked by the app's real
detector."""
import importlib.util
from pathlib import Path

import pytest

from server.phone.dtmf import DtmfDetector, tone_pcm as app_tone_pcm

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "phone_fake_pbx.py"
spec = importlib.util.spec_from_file_location("phone_fake_pbx", SCRIPT)
pbx = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pbx)

KEYS = "0123456789*#"


def test_event_keys_are_digit_frames():
    assert pbx.keys_frames("12#") == [pbx.frame(0x03, b"1"), pbx.frame(0x03, b"2"), pbx.frame(0x03, b"#")]


def test_tone_keys_are_heard_by_the_app():
    det = DtmfDetector()
    assert det.push(pbx.tone_pcm("12#")) == ["1", "2", "#"]


def test_every_key_and_a_repeated_key_are_heard():
    assert DtmfDetector().push(pbx.tone_pcm(KEYS + "11")) == list(KEYS + "11")


def test_the_scripts_tone_matches_the_apps_reference_tone():
    # One key alone is the 80 ms tone of the app's reference synthesis, followed by silence.
    one = pbx.tone_pcm("5")
    assert one[:len(app_tone_pcm("5"))] == app_tone_pcm("5")
    assert not any(one[len(app_tone_pcm("5")):])


def test_pause_tokens_make_no_frames_but_move_the_timing():
    assert pbx.keys_frames("1,2.#") == [pbx.frame(0x03, b"1"), pbx.frame(0x03, b"2"), pbx.frame(0x03, b"#")]
    # one key every 0.3 s; "," adds 1 s and "." adds 0.3 s before the next key
    assert pbx.key_times("12#") == [("1", 0.0), ("2", 0.3), ("#", 0.6)]
    assert pbx.key_times("1,2.#") == [("1", 0.0), ("2", 1.3), ("#", 1.9)]
    assert pbx.key_times("") == []


def test_tones_follow_the_same_timing_and_end_on_a_whole_frame():
    pcm = pbx.tone_pcm("1,2")
    assert len(pcm) % pbx.FRAME_BYTES == 0
    # the second key starts at 1.3 s: 8000 Hz * 2 bytes * 1.3 s
    start = int(1.3 * 16000)
    assert not any(pcm[int(0.1 * 16000):start - 2])        # silence between the keys
    assert pcm[start:start + 1280] == app_tone_pcm("2")[:1280]
    assert DtmfDetector().push(pcm) == ["1", "2"]


def test_a_bad_key_is_refused():
    with pytest.raises(ValueError):
        pbx.keys_frames("12x")
    with pytest.raises(ValueError):
        pbx.tone_pcm("1a")
