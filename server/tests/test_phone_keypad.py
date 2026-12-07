"""The keypad phase of a members-only call (server/phone/keypad.py; spec 5.2 steps 2-4, 5.3) and the shared media
it reads through (server/phone/media.py `SharedMedia`).

The phase runs on the virtual clock of test_phone_call.py (`run_virtual`): an event loop whose time jumps to its next
timer, so a minute of keypad takes milliseconds and every timer fires exactly when due. Not test_phone_verify.py's
`FakeClock`: its `sleep` never yields and every sleep in any task adds to one shared offset, so a pacer, a reader and
two timers running at once can't share it. The caller is `FakeLine` (scripted `Digit`, `Audio` and `HungUp` events at
set times; every frame sent is recorded with its time) behind a `SharedMedia`, as the service will hand it over. Each
clip is a constant tone, so the frames tell which clip the caller heard, and when. Tone keys are `dtmf_pcm` cut into
20 ms `Audio` frames, with quiet after each press so two presses of one key stay two."""
import asyncio
import logging
from dataclasses import dataclass, field

import numpy as np
import pytest

from server.phone.audiosocket import encode
from server.phone.keypad import (CHECK_GRACE_S, KEY_WAIT_S, KEYPAD_MAX_S, MAX_ENTRY, TRIES, KeypadPhase,
                                 KeypadResult)
from server.phone.media import Audio, Digit, HungUp, SharedMedia
from server.phone.pacer import FRAME
from server.phone.verify import Check
from server.tests.phone_tones import dtmf_pcm
from server.tests.test_phone_audiosocket import UID, Rig
from server.tests.test_phone_call import CLIPS as CALL_CLIPS, LINE, FakeLine, run_virtual, tone
from server.tests.test_phone_service import FakeMedia

VERIFIED = Check("verified", "5b0a8c1e-0000-4000-8000-00000000c0de")
MISMATCH = Check("mismatch")

# Each clip is one constant sample value; every length is a whole number of 20 ms frames, so no frame mixes two.
TONES = {1: "greeting", 2: "busy", 4: "goodbye", 21: "ask_id", 22: "ask_pin", 23: "not_matched", 24: "verified"}
CLIPS = {"greeting": CALL_CLIPS["greeting"], "busy": CALL_CLIPS["busy"], "goodbye": CALL_CLIPS["goodbye"],
         "ask_id": [tone(21, 0.6)], "ask_pin": [tone(22, 0.6)], "not_matched": [tone(23, 0.6)],
         "verified": [tone(24, 0.6)]}
# greeting 0.4 s, ask_id / ask_pin / not_matched 0.6 s, goodbye 1.0 s, busy 0.4 s.

ATTEMPTS = (1.2, 6.7, 12.2)     # an attempt (`attempt`) takes 5 s with a 0.5 s check and the retry prompts after it


def test_the_values_fixed_by_the_spec():
    assert (KEY_WAIT_S, KEYPAD_MAX_S, MAX_ENTRY, TRIES, CHECK_GRACE_S) == (10.0, 60.0, 12, 3, 5.0)


# --- the caller's keys ---

def digits(start: float, text: str, every: float = 0.25) -> list:
    """Key events (AudioSocket 0x03), one every `every` seconds from `start`."""
    return [(round(start + i * every, 3), Digit(k)) for i, k in enumerate(text)]


def tones(start: float, text: str, every: float = 0.25, ms: int = 80) -> list:
    """The same keys as sound only: `ms` of a key's two tones, then 60 ms of quiet, in 20 ms Audio frames."""
    out = []
    for i, key in enumerate(text):
        pcm = dtmf_pcm(key, ms) + bytes(3 * FRAME)
        at = start + i * every
        out += [(round(at + j * 0.02, 3), Audio(pcm[j * FRAME:(j + 1) * FRAME])) for j in range(len(pcm) // FRAME)]
    return out


def attempt(start: float, phone_id: str = "123456", pin: str = "1357", keys=digits) -> list:
    """One try: the id and `#` from `start` (`#` lands 1.5 s later, as ask_pin starts), then the PIN and `#` once
    ask_pin is over (its `#` lands at start + 3.3 s, when the check starts)."""
    return keys(start, phone_id + "#") + keys(start + 2.3, pin + "#")


# --- the check ---

class FakeCheck:
    """`check(phone_id, pin)`. It takes `seconds`, or with `hold` until `release` is set, then gives its next answer
    (the last one repeats; an exception is raised). `finished` is when each got to its end: where check_caller writes
    its counts, so a check that finished is a failure counted."""

    def __init__(self, *answers, seconds: float = 0.5, hold: bool = False) -> None:
        self.answers = list(answers) or [VERIFIED]
        self.seconds = seconds
        self.release = asyncio.Event() if hold else None
        self.calls: list[tuple[str, str]] = []
        self.started: list[float] = []
        self.finished: list[float] = []
        self.cancelled = False

    async def __call__(self, phone_id: str, pin: str) -> Check:
        loop = asyncio.get_running_loop()
        self.calls.append((phone_id, pin))
        self.started.append(loop.time())
        try:
            if self.release is not None:
                await self.release.wait()
            else:
                await asyncio.sleep(self.seconds)
        except asyncio.CancelledError:
            self.cancelled = True
            raise
        self.finished.append(loop.time())
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return answer


# --- running a phase ---

def runs(frames: list[tuple[float, bytes]]) -> list[tuple[str, float, float, int]]:
    """(clip, first frame time, last frame time, frames) for each unbroken stretch of one clip."""
    out: list[list] = []
    last = None
    for at, frame in frames:
        value = int(np.frombuffer(frame, dtype="<i2")[0])
        name = TONES[value] if value else None
        if name is not None:
            if name == last:
                out[-1][2] = at
                out[-1][3] += 1
            else:
                out.append([name, at, at, 1])
        last = name
    return [tuple(r) for r in out]


@dataclass
class Keypad:
    result: KeypadResult | None       # None: run() was cancelled from outside
    line: FakeLine
    check: FakeCheck
    returned_at: float
    notes: dict = field(default_factory=dict)

    def runs(self) -> list[tuple[str, float, float, int]]:
        return runs(self.line.frames)

    def played(self) -> list[str]:
        return [r[0] for r in self.runs()]

    def run_of(self, name: str, n: int = 0) -> tuple[str, float, float, int]:
        return [r for r in self.runs() if r[0] == name][n]


def keypad(script=(), check: FakeCheck | None = None, *, started_at: float = 0.0, max_call_s: int = 600,
           line: FakeLine | None = None, after=None, cancel_at: tuple[float, ...] = ()) -> Keypad:
    """Run one keypad phase from virtual time 0 to its end; then `after(phase, out)`, then stop everything (the
    pacer, the call, the shared media's pump, a held check) so the loop closes clean. `cancel_at`: times at which
    something outside (a shutdown, a task group) cancels `run()`; `returned_at` is then when it raised."""
    check = check or FakeCheck(VERIFIED)

    async def main() -> Keypad:
        loop = asyncio.get_running_loop()
        fake = line or FakeLine(list(script))
        media = SharedMedia(fake)
        phase = KeypadPhase(media, CLIPS, check, clock=loop.time, sleep=asyncio.sleep, started_at=started_at,
                            max_call_s=max_call_s)
        running = asyncio.ensure_future(phase.run())
        for at in cancel_at:
            loop.call_at(at, running.cancel)
        try:
            result = await running
        except asyncio.CancelledError:
            if not running.cancelled():
                raise
            result = None
        out = Keypad(result, fake, check, loop.time())
        if after is not None:
            await after(phase, out)
        await phase.quiet()
        await fake.hang_up()
        async for _ in media.events():     # the pump reads the call to its end
            pass
        if check.release is not None:
            check.release.set()
            await asyncio.sleep(0.01)
        return out

    return run_virtual(main())


def near(a: float, b: float, tol: float = 0.021) -> bool:
    return abs(a - b) <= tol


# --- an id, a PIN, a check ---

def test_id_then_pin_is_checked_once():
    async def after(phase, out):
        n = len(out.line.frames)
        await asyncio.sleep(0.2)
        out.notes["sent_after_return"] = len(out.line.frames) - n
        await phase.quiet()
        n = len(out.line.frames)
        await asyncio.sleep(0.2)
        out.notes["sent_after_quiet"] = len(out.line.frames) - n

    out = keypad(attempt(1.2), FakeCheck(VERIFIED), after=after)
    assert out.result == KeypadResult("verified", VERIFIED.user_id)
    assert out.check.calls == [("123456", "1357")]
    assert out.played() == ["greeting", "ask_id", "ask_pin"]
    assert near(out.check.started[0], 4.5, 0.001) and near(out.returned_at, 5.0, 0.001)
    # verified returns with the pacer still sending (silence) until the service calls quiet()
    assert out.notes["sent_after_return"] >= 9
    assert out.notes["sent_after_quiet"] == 0


def test_star_clears_and_empty_hash_is_ignored():
    # "#" on an empty entry, "12" cleared by "*", "#" again on the empty entry, then the id; the PIN has "99*" first
    script = digits(1.2, "#12*#123456#") + digits(5.0, "99*1357#")
    out = keypad(script)
    assert out.check.calls == [("123456", "1357")]
    assert out.played() == ["greeting", "ask_id", "ask_pin"]       # neither ignored "#" moved on to the PIN
    assert near(out.run_of("ask_pin")[1], 1.2 + 11 * 0.25, 0.021)   # ask_pin follows the id's own "#"
    assert out.result.outcome == "verified"


def test_an_entry_stops_at_12_keys():
    # the id runs to 16 digits: the 13th on are dropped until "#"; the PIN runs past 12, then "*" starts it again
    script = digits(1.2, "1234567890123456#") + digits(6.0, "13572468135799*2957#")
    out = keypad(script)
    assert out.check.calls == [("123456789012", "2957")]
    assert len(out.check.calls[0][0]) == MAX_ENTRY


def test_three_mismatches_refuse():
    script = [item for start in ATTEMPTS for item in attempt(start, pin="2468")]
    script += digits(16.3, "12")                                     # keys during the goodbye never cut it
    out = keypad(script, FakeCheck(MISMATCH))
    assert out.result == KeypadResult("refused")
    assert out.check.calls == [("123456", "2468")] * TRIES
    assert out.played() == ["greeting", "ask_id", "ask_pin", "not_matched", "ask_id", "ask_pin",
                            "not_matched", "ask_id", "ask_pin", "goodbye"]
    goodbye = out.run_of("goodbye")
    assert near(goodbye[1], 16.0) and goodbye[3] == 50              # all of its 1.0 s, cut by nothing
    assert near(out.returned_at, 17.0)


def test_a_right_pin_refusal_is_a_try_like_any_mismatch():
    # the right id and PIN, refused three times (inactive, no chat, not a member, over budget: check_caller's
    # business, and Task 7's tests): the caller hears what a wrong PIN hears, and it uses up the tries the same way
    script = [item for start in ATTEMPTS for item in attempt(start)]
    out = keypad(script, FakeCheck(MISMATCH))
    assert out.result == KeypadResult("refused")
    assert out.check.calls == [("123456", "1357")] * 3
    assert out.played() == ["greeting", "ask_id", "ask_pin", "not_matched", "ask_id", "ask_pin",
                            "not_matched", "ask_id", "ask_pin", "goodbye"]
    assert set(out.played()) <= {"greeting", "ask_id", "ask_pin", "not_matched", "goodbye"}


def test_keys_during_the_check_are_ignored():
    script = attempt(1.2) + digits(4.7, "99#") + attempt(7.0)        # the first check runs from 4.5 to 5.5
    out = keypad(script, FakeCheck(MISMATCH, VERIFIED, seconds=1.0))
    assert out.check.calls == [("123456", "1357"), ("123456", "1357")]
    assert out.result.outcome == "verified"


# --- the timers ---

def test_silence_repeats_the_prompt_once_then_ends():
    async def after(phase, out):
        n = len(out.line.frames)
        await asyncio.sleep(0.2)
        out.notes["sent_after_return"] = len(out.line.frames) - n

    out = keypad([], after=after)
    assert out.result == KeypadResult("idle")
    assert out.played() == ["greeting", "ask_id", "ask_id", "goodbye"]
    first, again = out.run_of("ask_id", 0), out.run_of("ask_id", 1)
    goodbye = out.run_of("goodbye")
    assert near(again[1] - (first[2] + 0.02), KEY_WAIT_S)           # 10 s from the end of the prompt
    assert near(goodbye[1] - (again[2] + 0.02), KEY_WAIT_S)         # and 10 s from the end of its replay
    assert goodbye[3] == 50 and out.returned_at >= goodbye[2]      # it played out before the phase returned
    assert out.notes["sent_after_return"] == 0                      # the pacer stopped once goodbye had played
    assert out.check.calls == []


@pytest.mark.parametrize("stage, script, answers, heard", [
    ("the PIN", digits(1.2, "123456#"), (VERIFIED,),
     ["greeting", "ask_id", "ask_pin", "ask_pin", "goodbye"]),
    ("after a mismatch", attempt(1.2), (MISMATCH,),
     ["greeting", "ask_id", "ask_pin", "not_matched", "ask_id", "ask_id", "goodbye"]),
])
def test_a_wait_replays_the_prompt_the_caller_is_on(stage, script, answers, heard):
    out = keypad(script, FakeCheck(*answers))
    assert out.result == KeypadResult("idle")
    assert out.played() == heard
    prompt = heard[-2]
    first, again = out.run_of(prompt, heard.count(prompt) - 2), out.run_of(prompt, heard.count(prompt) - 1)
    assert near(again[1] - (first[2] + 0.02), KEY_WAIT_S)
    assert near(out.run_of("goodbye")[1] - (again[2] + 0.02), KEY_WAIT_S)


@pytest.mark.parametrize("stage, script, heard", [
    ("the id", digits(1.2, "123") + attempt(13.0), ["greeting", "ask_id", "ask_id", "ask_pin"]),
    ("the PIN", digits(1.2, "123456#") + digits(3.5, "13") + digits(14.6, "1357#"),
     ["greeting", "ask_id", "ask_pin", "ask_pin"]),
])
def test_a_replayed_prompt_starts_its_entry_over(stage, script, heard):
    """R49: the caller keys part of an entry and stops; the wait plays the prompt again, so what they key next is the
    whole entry, not the rest of the old one."""
    out = keypad(script)
    assert out.played() == heard
    assert out.check.calls == [("123456", "1357")]
    assert out.result.outcome == "verified"


def test_a_hangup_during_an_ending_keeps_its_outcome():
    script = [item for start in ATTEMPTS for item in attempt(start, pin="2468")] + [(16.3, HungUp("caller"))]
    out = keypad(script, FakeCheck(MISMATCH))
    assert out.result == KeypadResult("refused")                     # goodbye began at 16.0: the caller left during it
    assert near(out.returned_at, 16.3, 0.001)


def test_a_key_starts_the_wait_again():
    # the first wait replays ask_id at 11 s; a key at 15 s means the next wait isn't "in a row": it replays again
    out = keypad(digits(15.0, "1"))
    assert out.result == KeypadResult("idle")
    assert out.played() == ["greeting", "ask_id", "ask_id", "ask_id", "goodbye"]
    assert near(out.run_of("ask_id", 2)[1], 15.0 + KEY_WAIT_S)      # 10 s from the key
    assert near(out.run_of("goodbye")[1], 15.0 + KEY_WAIT_S + 0.6 + KEY_WAIT_S)


def test_the_phase_ends_at_60_s():
    script = [(1.2 + 5 * k, Digit("7")) for k in range(13)]          # a key every 5 s, never "#"
    out = keypad(script)
    assert out.result == KeypadResult("limit")
    assert out.played() == ["greeting", "ask_id", "goodbye"]
    assert KEYPAD_MAX_S <= out.run_of("goodbye")[1] <= KEYPAD_MAX_S + 0.021
    assert near(out.returned_at, KEYPAD_MAX_S + 1.0)
    assert out.check.calls == []


def test_the_phase_counts_toward_the_longest_call():
    script = [(1.2 + 5 * k, Digit("7")) for k in range(13)]
    out = keypad(script, started_at=-30.0, max_call_s=60)          # the call began 30 s before the keypad
    assert out.result == KeypadResult("limit")
    assert 30.0 <= out.run_of("goodbye")[1] <= 30.021


def test_a_key_cuts_the_prompt():
    # type-ahead: the first key lands during the greeting, the PIN's first during ask_pin
    out = keypad(digits(0.2, "123456#") + digits(1.9, "1357#"))
    greeting, ask_pin = out.run_of("greeting"), out.run_of("ask_pin")
    assert greeting[2] <= 0.2 and greeting[3] < 20                  # cut at the key, short of its 20 frames
    assert "ask_id" not in out.played()                             # what was queued behind it went too
    assert 1.7 <= ask_pin[1] <= 1.721 and ask_pin[2] <= 1.9 and ask_pin[3] < 30
    assert out.played() == ["greeting", "ask_pin"]
    assert out.check.calls == [("123456", "1357")]


# --- where keys come from ---

def test_tones_in_the_audio_are_keys():
    out = keypad(attempt(1.2, keys=tones))
    assert out.check.calls == [("123456", "1357")]
    assert out.result.outcome == "verified"


@pytest.mark.parametrize("event_after", [-0.02, 0.02, 0.10, 0.30])
def test_one_press_from_both_sources_is_one_digit(event_after):
    """Review Focus 1: every press comes as tones and as a 0x03 event, the event 20 ms before the tones, 20 ms into
    them (before the detector can have heard them), 20 ms after them (after it has), or 300 ms after they began (once
    the next press's tones have been heard too)."""
    events = [(round(at + event_after, 3), event) for at, event in attempt(1.2)]
    out = keypad(attempt(1.2, keys=tones) + events)
    assert out.check.calls == [("123456", "1357")]
    assert out.result.outcome == "verified"


def test_a_false_tone_before_the_callers_key_events_does_not_deafen_them():
    """R40: a tone (a TV, a voice) heard before any key event is a key, so it lands in the entry. The key events
    that follow all count, and from the first of them on the detector is off: a second tone changes nothing."""
    script = (tones(0.5, "9")                         # during the greeting: before any key event, so a key
              + digits(2.0, "123456#")
              + tones(4.0, "9")                       # during ask_pin, after the key events began: ignored
              + digits(4.5, "1357#")
              + attempt(7.5))
    out = keypad(script, FakeCheck(MISMATCH, VERIFIED))
    assert out.check.calls == [("9123456", "1357"), ("123456", "1357")]
    assert out.result.outcome == "verified"


def test_a_key_event_that_is_no_key_leaves_the_tones_on():
    """R40b: only a 0x03 carrying a real key (0-9, *, #) shows the PBX sends keys as events. An empty or garbled
    payload, or A-D, is dropped and leaves the detector on, so the keys that come as tones still count."""
    script = [(0.5, Digit("")), (0.6, Digit("A")), (0.7, Digit("\ufffd"))] + attempt(1.2, keys=tones)
    out = keypad(script)
    assert out.check.calls == [("123456", "1357")]
    assert out.result.outcome == "verified"


@pytest.mark.parametrize("hold", [0.6, 0.8])
def test_a_long_first_press_from_both_sources_is_one_digit(hold):
    """R40b: Asterisk sends a key's 0x03 when the key is let go, so a long press's event comes long after its tones
    began. The same-press window runs from the tones' end: a 600 ms or 800 ms hold, its event 20 ms after release,
    is one digit. The rest of the keys come as events only."""
    script = (tones(1.2, "1", ms=round(hold * 1000)) + [(round(1.2 + hold + 0.02, 3), Digit("1"))]
              + digits(2.5, "23456#") + digits(4.6, "1357#"))
    out = keypad(script)
    assert out.check.calls == [("123456", "1357")]


@pytest.mark.parametrize("after_end, phone_id", [(0.4, "123456"), (0.7, "1123456")])
def test_the_same_press_window_is_half_a_second_from_the_tones_end(after_end, phone_id):
    """The window's edge, from both sides: an event 0.4 s after its key's tones ended is that press; one 0.7 s after
    is another press."""
    script = (tones(1.2, "1") + [(round(1.28 + after_end, 3), Digit("1"))]
              + digits(2.5, "23456#") + digits(4.6, "1357#"))
    out = keypad(script)
    assert out.check.calls == [(phone_id, "1357")]


def test_the_same_key_twice_from_the_tones_alone_is_two_digits():
    # two quick presses of one key (0.15 s apart) are two presses, however close: the window only matches an event
    out = keypad(tones(1.2, "551155#", every=0.15) + tones(3.5, "1357#"))
    assert out.check.calls == [("551155", "1357")]


# --- outgoing audio never stalls ---

def test_never_a_gap_over_40_ms():
    """The 40 ms contract on the virtual clock: a frame on every 20 ms deadline from the first to the phase's end,
    none skipped, through cut prompts, tone keys and key events, two checks and the retry prompts."""
    script = attempt(0.3, keys=tones) + attempt(4.5)
    out = keypad(script, FakeCheck(MISMATCH, VERIFIED, seconds=0.5))
    assert out.result.outcome == "verified" and len(out.check.calls) == 2
    times = [at for at, _ in out.line.frames if at <= out.returned_at]
    assert times[0] == 0.0 and near(times[-1], out.returned_at, 0.0201)
    assert all(abs(at - i * 0.02) < 1e-6 for i, at in enumerate(times))
    gaps = [b - a for a, b in zip(times, times[1:])]
    assert max(gaps) <= 0.040
    for began, ended in zip(out.check.started, out.check.finished):  # and each check ran inside that stretch
        assert sum(began <= at <= ended for at in times) >= 25


async def test_no_gap_over_80_ms_on_the_real_clock():
    """The same on the real clock, with a 0.5 s check and the detector on every frame of tone keys: <= 80 ms
    (a stall is still caught; R37), from the first frame to the phase's end."""
    loop = asyncio.get_running_loop()
    line = FakeMedia(LINE.id, say=tones(0.1, "123456#1357#", every=0.14))
    media = SharedMedia(line)
    check = FakeCheck(VERIFIED, seconds=0.5)
    phase = KeypadPhase(media, CLIPS, check, clock=loop.time, sleep=asyncio.sleep, started_at=loop.time(),
                        max_call_s=600)
    result = await asyncio.wait_for(phase.run(), 10)
    ended = loop.time()
    await phase.quiet()
    line.caller_hangs_up()
    await rest_of(media.events())
    assert result.outcome == "verified" and check.calls == [("123456", "1357")]
    sent = [at for at in line.sent_at if at <= ended]
    gaps = [b - a for a, b in zip(sent, sent[1:])]
    assert len(sent) > 80 and max(gaps) <= 0.080


# --- hang-ups and failures ---

class LineDrops(FakeLine):
    """The caller's line goes dead at `at`: sends fail, as the adapter's do once the socket has gone, before any
    hang-up event has come through."""

    def __init__(self, script: list, at: float) -> None:
        super().__init__(script)
        self.drop_at = at

    async def send(self, frame: bytes) -> None:
        if asyncio.get_running_loop().time() >= self.drop_at:
            raise ConnectionError("the call has ended")
        await super().send(frame)


def test_caller_hangs_up_mid_entry():
    out = keypad(digits(1.2, "123") + [(2.0, HungUp("caller"))])
    assert out.result == KeypadResult("caller")
    assert near(out.returned_at, 2.0, 0.001)                        # at once
    assert out.check.calls == []
    assert out.played() == ["greeting", "ask_id"]


@pytest.mark.parametrize("how", ["hang-up event", "line drops"])
def test_a_hangup_during_the_check_still_counts_the_failure(how):
    """R34: the caller keys "#" and hangs up while the check runs (4.5 s to 5.0 s). The check runs to its end, so the
    failure is counted (spec 5.4), and only then does the phase end."""
    if how == "hang-up event":
        out = keypad(attempt(1.2, pin="2468") + [(4.6, HungUp("caller"))], FakeCheck(MISMATCH))
    else:
        out = keypad(check=FakeCheck(MISMATCH), line=LineDrops(attempt(1.2, pin="2468"), at=4.6))
    assert out.result == KeypadResult("caller")
    assert out.check.calls == [("123456", "2468")]
    assert not out.check.cancelled
    assert out.check.finished == [pytest.approx(5.0)]
    assert near(out.returned_at, 5.0, 0.001)                        # it waited for the check, and no longer
    assert "not_matched" not in out.played()


def test_the_limit_during_the_check_still_counts_it():
    """R34: the time limit lands at 4.7 s, inside the check (4.5 s to 5.0 s). Goodbye starts at once; the check runs
    to its end; its mismatch is not answered (the ending can't be interrupted)."""
    out = keypad(attempt(1.2, pin="2468"), FakeCheck(MISMATCH), started_at=-55.3, max_call_s=60)
    assert out.result == KeypadResult("limit")
    assert not out.check.cancelled and out.check.finished == [pytest.approx(5.0)]
    assert near(out.run_of("goodbye")[1], 4.7)
    assert out.played() == ["greeting", "ask_id", "ask_pin", "goodbye"]
    assert near(out.returned_at, 5.7)


def test_a_check_that_never_ends_is_waited_for_5_s_at_most(caplog):
    async def after(phase, out):
        out.notes["finished_at_return"] = list(out.check.finished)

    caplog.set_level(logging.WARNING, logger="server.phone.keypad")
    out = keypad(attempt(1.2) + [(4.6, HungUp("caller"))], FakeCheck(MISMATCH, hold=True), after=after)
    assert out.result == KeypadResult("caller")
    assert near(out.returned_at, 4.6 + CHECK_GRACE_S, 0.001)
    assert out.notes["finished_at_return"] == []                     # still running when the phase returned
    assert not out.check.cancelled                                   # and never cancelled
    assert out.check.finished == [pytest.approx(9.65)]               # it ends when the test lets it, alone
    assert any("carries on alone" in r.getMessage() for r in caplog.records)


@pytest.mark.parametrize("cancels", [(4.61,), (4.61, 5.11)])
def test_a_phase_cancelled_from_outside_leaves_no_pacer_sending(cancels):
    """Cancelled once or twice (a shutdown on top of a line switched off) while a 3 s check runs (4.5 s to 7.5 s):
    run() raises, its pacer has stopped (never two pacers: R35), and the check is never cancelled and still
    finishes (R34). Once, the phase waits for the check before it raises; a second cancel cuts that wait short."""
    async def after(phase, out):
        await asyncio.sleep(8.0 - out.returned_at)                  # past the check's end
        out.notes["sent_after_raise"] = sum(at > out.returned_at for at, _ in out.line.frames)

    out = keypad(attempt(1.2, pin="2468"), FakeCheck(MISMATCH, seconds=3.0), cancel_at=cancels, after=after)
    assert out.result is None                                        # run() raised CancelledError
    assert near(out.returned_at, 7.5 if len(cancels) == 1 else 5.11, 0.001)
    assert out.notes["sent_after_raise"] == 0
    assert not out.check.cancelled and out.check.finished == [pytest.approx(7.5)]


def test_a_failing_check_says_busy():
    out = keypad(attempt(1.2), FakeCheck(RuntimeError("the database is down")))
    assert out.result == KeypadResult("error")
    assert out.played() == ["greeting", "ask_id", "ask_pin", "busy"]
    busy = out.run_of("busy")
    assert near(busy[1], 5.0) and busy[3] == 20
    assert near(out.returned_at, 5.4)


# --- keys are never recorded ---

CANARY_ID, CANARY_PIN = "804613", "29571"
CONTROL = "keypad-capture-control-31337"


def test_keys_are_never_logged(caplog):
    caplog.set_level(logging.DEBUG)                                  # the root logger, so every logger is heard
    logging.getLogger("server.phone.keypad").debug("a deliberate control line %s", CONTROL)
    assert CONTROL in caplog.text                                    # the capture works, down to DEBUG
    caplog.clear()
    results = [
        # keyed as tones, refused, then keyed as events and let in
        keypad(attempt(1.2, CANARY_ID, CANARY_PIN, keys=tones) + attempt(6.7, CANARY_ID, CANARY_PIN),
               FakeCheck(MISMATCH, VERIFIED)).result,
        # three refusals
        keypad([i for s in ATTEMPTS for i in attempt(s, CANARY_ID, CANARY_PIN)], FakeCheck(MISMATCH)).result,
        # a check that fails with the keys in its message; a "*" on the way
        keypad(attempt(1.2, CANARY_ID, "7*" + CANARY_PIN),
               FakeCheck(RuntimeError(f"bad row {CANARY_ID} {CANARY_PIN}"))).result,
    ]
    assert [r.outcome for r in results] == ["verified", "refused", "error"]
    assert "outcome=verified" in caplog.text and "RuntimeError" in caplog.text   # the phase did log, and was heard
    for canary in (CANARY_ID, CANARY_PIN):
        assert canary not in caplog.text
        assert all(canary not in repr(r) for r in results)
    # One key at a time would never spell a canary, and a lone digit can't be told from a count. But every entry
    # ends in "#", which nothing else writes, and no log argument is ever made of keypad characters alone. (If a
    # future log line legitimately says "#", say "line #2", this check is why it fails: find another mark of a key
    # rather than dropping it.)
    assert "#" not in caplog.text and "*" not in caplog.text
    keyish = [r.getMessage() for r in caplog.records
              if any(isinstance(a, str) and a and set(a) <= set("0123456789*#") for a in (r.args or ()))]
    assert keyish == []


# --- the shared media ---

READ_S = 2.0      # a read that takes longer has hung: the test fails instead of hanging the suite


async def next_of(reader):
    return await asyncio.wait_for(reader.__anext__(), READ_S)


async def rest_of(reader) -> list:
    async def collect():
        return [event async for event in reader]
    return await asyncio.wait_for(collect(), READ_S)

class Scripted:
    """A call's media whose events the test hands out with `give`. It records how often its events were opened, and
    whether their generator was closed before it gave its `HungUp` (a reader's cancel ending the call)."""
    sample_rate = 8000
    line_id = LINE.id

    def __init__(self, fail: Exception | None = None) -> None:
        self.queue: asyncio.Queue = asyncio.Queue()
        self.fail = fail
        self.opened = 0
        self.closed_early = False
        self.sent: list[bytes] = []
        self.hang_ups = 0

    def give(self, *events) -> None:
        for event in events:
            self.queue.put_nowait(event)

    async def events(self):
        self.opened += 1
        over = False
        try:
            while True:
                event = await self.queue.get()
                if event is None:
                    if self.fail is not None:
                        raise self.fail
                    over = True
                    return                       # the events just stop, with no HungUp
                over = isinstance(event, HungUp)
                yield event
                if over:
                    return
        finally:
            if not over and self.fail is None:
                self.closed_early = True

    async def send(self, pcm: bytes) -> None:
        self.sent.append(pcm)

    async def hang_up(self) -> None:
        self.hang_ups += 1


async def test_shared_media_reads_on_where_the_last_reader_stopped():
    real = Scripted()
    shared = SharedMedia(real)
    real.give(Audio(b"a"), Digit("1"), Audio(b"b"), Digit("2"), HungUp("caller"))
    reader = shared.events()
    first = [await next_of(reader), await next_of(reader)]   # then the keypad phase stops reading
    second = await rest_of(shared.events())
    late = await rest_of(shared.events())
    assert first == [Audio(b"a"), Digit("1")]
    assert second == [Audio(b"b"), Digit("2"), HungUp("caller")]
    assert late == [HungUp("caller")]               # the end stays for a reader who comes after it
    assert real.opened == 1 and not real.closed_early


async def test_a_reader_cancelled_while_it_waits_never_ends_the_call():
    """R39: a reader cancelled mid-wait cancels only its own wait. The call's own events go on, and the same reader,
    or a new one, reads on from the next event."""
    real = Scripted()
    shared = SharedMedia(real)
    reader = shared.events()
    real.give(Audio(b"a"))
    assert await next_of(reader) == Audio(b"a")
    waiting = asyncio.ensure_future(reader.__anext__())
    await asyncio.sleep(0.01)
    assert not waiting.done()
    waiting.cancel()
    with pytest.raises(asyncio.CancelledError):
        await waiting
    await asyncio.sleep(0.01)
    assert real.opened == 1 and not real.closed_early
    real.give(Audio(b"b"), Digit("3"))
    assert await next_of(reader) == Audio(b"b")
    after = shared.events()
    assert await next_of(after) == Digit("3")
    real.give(HungUp("caller"))
    assert await rest_of(after) == [HungUp("caller")]
    assert real.opened == 1 and not real.closed_early


async def test_a_cancelled_reader_never_splits_an_audiosocket_frame(caplog):
    """R39 on the real adapter: the reader is cancelled while the next frame is half read (its header in, its payload
    not). The frame still arrives whole for the next reader, and the call's end-of-call line isn't written until the
    call really ends."""
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    first_pcm, second_pcm = bytes(range(256)) + bytes(64), bytes(range(255, -1, -1)) + bytes(64)
    got: list = []
    stats_at_cancel: list[bool] = []
    waiting, half_sent, cancelled = asyncio.Event(), asyncio.Event(), asyncio.Event()

    async def behaviour(call):
        shared = SharedMedia(call)
        reader = shared.events()
        got.append(await next_of(reader))
        pending = asyncio.ensure_future(reader.__anext__())
        waiting.set()
        await half_sent.wait()
        await asyncio.sleep(0.05)                   # the adapter has read the header and waits for the payload
        pending.cancel()
        with pytest.raises(asyncio.CancelledError):
            await pending
        stats_at_cancel.append(any("inbound frames" in r.getMessage() for r in caplog.records))
        cancelled.set()
        got.extend(await rest_of(shared.events()))

    async with Rig(behaviour=behaviour) as rig:
        _, writer = await rig.connect()
        writer.write(encode(0x01, UID.bytes) + encode(0x10, first_pcm))
        await asyncio.wait_for(waiting.wait(), 2)
        frame = encode(0x10, second_pcm)
        writer.write(frame[:3])
        await writer.drain()
        half_sent.set()
        await asyncio.wait_for(cancelled.wait(), 2)
        writer.write(frame[3:] + encode(0x00))
        await writer.drain()
        await asyncio.wait_for(rig.finished.wait(), 5)
        writer.close()
    assert got == [Audio(first_pcm), Audio(second_pcm), HungUp("caller")]
    assert stats_at_cancel == [False]
    assert len([r for r in caplog.records if "inbound frames" in r.getMessage()]) == 1


async def test_events_that_just_stop_end_in_a_hang_up_and_an_error_reaches_every_reader():
    stops = Scripted()
    shared = SharedMedia(stops)
    stops.give(Audio(b"a"), None)
    assert await rest_of(shared.events()) == [Audio(b"a"), HungUp("caller")]

    broken = Scripted(fail=RuntimeError("the stream broke"))
    shared = SharedMedia(broken)
    broken.give(Audio(b"a"), None)
    reader = shared.events()
    assert await next_of(reader) == Audio(b"a")
    with pytest.raises(RuntimeError):
        await next_of(reader)
    with pytest.raises(RuntimeError):               # as the media itself would: its error, for whoever reads next
        await next_of(shared.events())


async def test_shared_media_passes_send_and_hang_up_through():
    real = Scripted()
    shared = SharedMedia(real)
    assert (shared.sample_rate, shared.line_id) == (8000, LINE.id)
    await shared.send(b"\1" * FRAME)
    await shared.hang_up()
    assert real.sent == [b"\1" * FRAME] and real.hang_ups == 1
