"""Who speaks the chat and Talk (spec 2026-11-03-google-speech): Kokoro, or Google Gemini-TTS. No request reaches
Google: the service takes an httpx transport and a token function."""
from __future__ import annotations

import base64
import io
import json
import logging
from contextlib import asynccontextmanager

import httpx
import numpy as np
import pytest
import soundfile as sf
from fastapi import FastAPI
from httpx import ASGITransport

from server import chat_voice, endpoints, google_cloud
from server.auth import deps
from server.auth.users import resolve_or_provision_user
from server.chat_voice import ChatVoice, GoogleVoiceError, current, google_speak, language_of
from server.routers import admin as admin_router
from server.routers import chat_voice as voice_router
from server.routers import speech as speech_router
from server.services import chat_options
from server.services.chat_options import ChatOptions, load_chat_options

TOKEN = "ya29.SECRET-token"
MODEL = "gemini-2.5-flash-tts"


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    for key in ("CHAT_VOICE", "GOOGLE_TTS_MODEL", "GOOGLE_TTS_VOICE", "GOOGLE_TTS_LANGUAGE", "GOOGLE_TIMEOUT_S",
                "GOOGLE_APPLICATION_CREDENTIALS"):
        monkeypatch.delenv(key, raising=False)


def _wav(seconds=0.5, rate=24000) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, np.zeros(int(seconds * rate), dtype=np.float32), rate, format="WAV", subtype="PCM_16")
    return buf.getvalue()


async def _token():
    return TOKEN, "proj-1"


def _speak(handler, text="Hello there.", voice="Kore", speed=1.0, env=None):
    return google_speak(text, voice, speed, env or {"GOOGLE_TTS_MODEL": MODEL},
                        transport=httpx.MockTransport(handler), token=_token)


def _audio(_request=None):
    return httpx.Response(200, json={"audioContent": base64.b64encode(_wav()).decode()})


def _options(chat_voice_value=None):
    return ChatOptions("ask", "default", True, "admin", chat_voice=chat_voice_value)


# ---------- the language of a sentence ----------

@pytest.mark.parametrize("text, code", [
    ("ශ්‍රී ලංකාව ලස්සන රටකි.", "si-LK"),
    ("இலங்கை ஒரு அழகான நாடு.", "ta-IN"),
    ("Sri Lanka is a beautiful country.", "en-US"),
    ("මම Python ඉගෙන ගන්නවා.", "si-LK"),   # mostly Sinhala, an English word inside
    ("42 — 7.", "en-US"),
])
def test_the_language_comes_from_the_script(text, code):
    assert language_of(text, {}) == code


def test_other_text_takes_the_configured_language():
    assert language_of("Colour.", {"GOOGLE_TTS_LANGUAGE": "en-GB"}) == "en-GB"


# ---------- which voice applies ----------

def test_kokoro_unless_someone_chooses_google():
    assert current(_options(), {}) == ChatVoice("kokoro", None, "default")


def test_google_from_the_environment_needs_its_model():
    assert current(_options(), {"CHAT_VOICE": "google"}).engine == "kokoro"
    got = current(_options(), {"CHAT_VOICE": "google", "GOOGLE_TTS_MODEL": MODEL})
    assert got == ChatVoice("google", "Kore", "env")
    got = current(_options(), {"CHAT_VOICE": "google", "GOOGLE_TTS_MODEL": MODEL, "GOOGLE_TTS_VOICE": "Puck"})
    assert got.voice == "Puck"
    got = current(_options(), {"CHAT_VOICE": "google", "GOOGLE_TTS_MODEL": MODEL, "GOOGLE_TTS_VOICE": "Nobody"})
    assert got.voice == "Kore"


def test_the_admins_choice_wins_while_it_can_run():
    env = {"GOOGLE_TTS_MODEL": MODEL}
    assert current(_options({"engine": "google", "voice": "Charon"}), env) == ChatVoice("google", "Charon", "admin")
    assert current(_options({"engine": "google", "voice": "Charon"}), {}).engine == "kokoro"
    assert current(_options({"engine": "kokoro"}), {**env, "CHAT_VOICE": "google"}) == ChatVoice(
        "kokoro", None, "admin")


# ---------- speaking through Google ----------

async def test_a_sentence_goes_to_gemini_tts_with_the_model_voice_and_language():
    seen = []

    def handler(request):
        seen.append(request)
        return _audio()
    wav, seconds = await _speak(handler, text="ශ්‍රී ලංකාව.")
    request = seen[0]
    assert str(request.url) == "https://texttospeech.googleapis.com/v1/text:synthesize"
    assert request.headers["authorization"] == f"Bearer {TOKEN}"
    assert request.headers["x-goog-user-project"] == "proj-1"
    body = json.loads(request.content)
    assert body["input"] == {"text": "ශ්‍රී ලංකාව."}
    assert body["voice"] == {"languageCode": "si-LK", "name": "Kore", "modelName": MODEL}
    assert body["audioConfig"] == {"audioEncoding": "LINEAR16"}
    assert sf.read(io.BytesIO(wav))[1] == 24000 and abs(seconds - 0.5) < 0.01


async def test_a_speed_other_than_one_is_sent_as_the_speaking_rate():
    bodies = []

    def handler(request):
        bodies.append(json.loads(request.content))
        return _audio()
    await _speak(handler, speed=1.25)
    assert bodies[0]["audioConfig"] == {"audioEncoding": "LINEAR16", "speakingRate": 1.25}


@pytest.mark.parametrize("code, status, person, admin", [
    (400, 422, "nope", "nope"),   # Google's own words for a bad request
    (401, 503, "Ask your admin", "refused this server's key"),
    (403, 503, "Ask your admin", "Vertex AI User"),
    (429, 503, "quota", "quota"),
    (500, 502, "didn't answer", "didn't answer"),
])
async def test_each_refusal_tells_the_person_and_the_admin_what_they_need(code, status, person, admin, caplog):
    caplog.set_level(logging.WARNING)
    with pytest.raises(GoogleVoiceError) as caught:
        await _speak(lambda r: httpx.Response(code, json={"error": {"message": "nope"}}))
    assert caught.value.status == status and person in str(caught.value)
    assert admin in caught.value.detail and admin in caplog.text   # the admin finds it in the log


async def test_a_403_for_an_api_thats_off_tells_the_admin_which_and_where(caplog):
    caplog.set_level(logging.WARNING)
    off = {"error": {"code": 403, "message": "Cloud Text-to-Speech API has not been used in project p-9 before.",
                     "details": [{"@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": "SERVICE_DISABLED",
                                  "metadata": {"serviceTitle": "Cloud Text-to-Speech API",
                                               "consumer": "projects/p-9"}}]}}
    with pytest.raises(GoogleVoiceError) as caught:
        await _speak(lambda r: httpx.Response(403, json=off))
    assert caught.value.status == 503 and "Ask your admin" in str(caught.value)
    assert "Cloud Text-to-Speech API is off in project p-9" in caught.value.detail
    assert "Vertex AI User" not in caught.value.detail and "off in project p-9" in caplog.text


async def test_a_hung_google_is_a_gateway_timeout():
    def handler(request):
        raise httpx.ReadTimeout("slow", request=request)
    with pytest.raises(GoogleVoiceError) as caught:
        await _speak(handler)
    assert caught.value.status == 504 and "didn't answer" in str(caught.value)


async def test_credentials_that_dont_work_say_so():
    async def broken():
        raise google_cloud.GoogleAuthError("The Google key file isn't a service-account key.")
    with pytest.raises(GoogleVoiceError) as caught:
        await google_speak("Hi.", "Kore", 1.0, {"GOOGLE_TTS_MODEL": MODEL}, transport=httpx.MockTransport(_audio),
                           token=broken)
    assert caught.value.status == 503 and "Ask your admin" in str(caught.value)
    assert "service-account key" in caught.value.detail


# ---------- Google Chirp 3 HD (spec 2026-11-18-chirp-voice) ----------

CREDS = {"GOOGLE_APPLICATION_CREDENTIALS": "/run/secrets/google.json"}
SINHALA, TAMIL, ENGLISH = "ශ්‍රී ලංකාව ලස්සන රටකි.", "இலங்கை ஒரு அழகான நாடு.", "Sri Lanka is a beautiful country."


def _chirp(handler, text=ENGLISH, voice="Kore", speed=1.0, env=None):
    return chat_voice.chirp_speak(text, voice, speed, CREDS if env is None else env,
                                  transport=httpx.MockTransport(handler), token=_token)


def _recording(seen, seconds=None):
    """A handler that keeps each request's body and answers with `seconds` (a list, taken in turn) of audio."""
    lengths = iter(seconds or [])

    def handler(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"audioContent": base64.b64encode(_wav(next(lengths, 0.5))).decode()})
    return handler


def test_chirp_can_be_chosen_once_google_is_set_up():
    assert chat_voice.needs("chirp", {}) == "GOOGLE_APPLICATION_CREDENTIALS"
    assert chat_voice.needs("chirp", CREDS) == ""
    assert chat_voice.needs("chirp", {"GOOGLE_TTS_MODEL": MODEL}) == ""   # Gemini set up says Google is
    engines = {e["id"]: e for e in chat_voice.engines(CREDS)}
    assert engines["chirp"] == {"id": "chirp", "label": "Google Chirp 3 HD", "available": True, "needs": ""}


def test_the_admins_chirp_choice_applies_while_it_can_run():
    assert current(_options({"engine": "chirp", "voice": "Charon"}), CREDS) == ChatVoice("chirp", "Charon", "admin")
    assert current(_options({"engine": "chirp", "voice": "Nobody"}), CREDS) == ChatVoice("chirp", "Kore", "admin")
    assert current(_options({"engine": "chirp", "voice": "Charon"}), {}).engine == "kokoro"
    assert current(_options(), {**CREDS, "CHAT_VOICE": "chirp", "GOOGLE_TTS_VOICE": "Puck"}) == ChatVoice(
        "chirp", "Puck", "env")


@pytest.mark.parametrize("text, language", [(ENGLISH, "en-US"), (TAMIL, "ta-IN")])
async def test_a_sentence_goes_to_chirp_with_its_language_and_voice_name(text, language):
    seen, requests = [], []

    def handler(request):
        requests.append(request)
        return _recording(seen)(request)
    wav, seconds = await _chirp(handler, text=text)
    assert str(requests[0].url) == "https://texttospeech.googleapis.com/v1/text:synthesize"
    assert requests[0].headers["authorization"] == f"Bearer {TOKEN}"
    assert seen == [{"input": {"text": text}, "voice": {"languageCode": language, "name": f"{language}-Chirp3-HD-Kore"},
                     "audioConfig": {"audioEncoding": "LINEAR16"}}]
    assert sf.read(io.BytesIO(wav))[1] == 24000 and abs(seconds - 0.5) < 0.01


async def test_a_sample_rate_is_sent_only_when_asked_for():
    seen = []
    await _chirp(_recording(seen))
    await chat_voice.chirp_speak(ENGLISH, "Kore", 1.0, CREDS, sample_rate_hz=8000,
                                 transport=httpx.MockTransport(_recording(seen)), token=_token)
    assert seen[0]["audioConfig"] == {"audioEncoding": "LINEAR16"}
    assert seen[1]["audioConfig"] == {"audioEncoding": "LINEAR16", "sampleRateHertz": 8000}


async def test_chirp_takes_the_speed_and_the_configured_english():
    seen = []
    await _chirp(_recording(seen), speed=1.25, env={**CREDS, "GOOGLE_TTS_LANGUAGE": "en-IN"})
    assert seen[0]["voice"]["name"] == "en-IN-Chirp3-HD-Kore"
    assert seen[0]["audioConfig"] == {"audioEncoding": "LINEAR16", "speakingRate": 1.25}


async def test_a_sinhala_sentence_goes_to_gemini_tts_when_it_is_set_up():
    seen = []
    await _chirp(_recording(seen), text=SINHALA, voice="Puck", env={**CREDS, "GOOGLE_TTS_MODEL": MODEL})
    assert seen[0]["voice"] == {"languageCode": "si-LK", "name": "Puck", "modelName": MODEL}


async def test_sinhala_without_gemini_tts_is_refused_before_sending(caplog):
    caplog.set_level(logging.WARNING)
    with pytest.raises(GoogleVoiceError) as caught:
        await _chirp(lambda r: pytest.fail("nothing is sent"), text=SINHALA)
    assert caught.value.status == 503
    assert "Sinhala" in str(caught.value) and "Ask your admin" in str(caught.value)
    assert "GOOGLE_TTS_MODEL" in caught.value.detail and "GOOGLE_TTS_MODEL" in caplog.text


def test_language_runs_split_mixed_text_into_one_language_each():
    text = f"{ENGLISH} It is warm. {SINHALA} {TAMIL}"
    assert chat_voice.language_runs(text, {}) == [
        ("en-US", f"{ENGLISH} It is warm."), ("si-LK", SINHALA), ("ta-IN", TAMIL)]


def test_language_runs_keep_a_sentence_without_letters_with_its_neighbour():
    assert chat_voice.language_runs(f"42. {TAMIL} 7!", {}) == [("ta-IN", f"42. {TAMIL} 7!")]
    assert chat_voice.language_runs("…", {}) == [("en-US", "…")]
    assert chat_voice.language_runs(ENGLISH, {}) == [("en-US", ENGLISH)]


async def test_mixed_languages_are_spoken_in_turn_and_joined():
    seen = []
    wav, seconds = await _chirp(_recording(seen, [0.5, 1.0, 0.25]), text=f"{ENGLISH} {SINHALA} {TAMIL}",
                                env={**CREDS, "GOOGLE_TTS_MODEL": MODEL})
    assert [(b["input"]["text"], b["voice"]["name"]) for b in seen] == [
        (ENGLISH, "en-US-Chirp3-HD-Kore"), (SINHALA, "Kore"), (TAMIL, "ta-IN-Chirp3-HD-Kore")]
    audio, rate = sf.read(io.BytesIO(wav))
    assert rate == 24000 and abs(len(audio) / rate - 1.75) < 0.01 and abs(seconds - 1.75) < 0.01


async def test_pieces_at_another_rate_are_joined_at_the_first_ones():
    lengths = iter([(0.5, 24000), (0.5, 16000)])

    def handler(request):
        seconds, rate = next(lengths)
        return httpx.Response(200, json={"audioContent": base64.b64encode(_wav(seconds, rate)).decode()})
    wav, seconds = await _chirp(handler, text=f"{ENGLISH} {TAMIL}")
    audio, rate = sf.read(io.BytesIO(wav))
    assert rate == 24000 and abs(seconds - 1.0) < 0.01 and abs(len(audio) / rate - 1.0) < 0.01


async def test_chirps_refusals_name_text_to_speech_not_vertex(caplog):
    caplog.set_level(logging.WARNING)
    with pytest.raises(GoogleVoiceError) as caught:
        await _chirp(lambda r: httpx.Response(403, json={"error": {"message": "nope"}}))
    assert caught.value.status == 503 and "Ask your admin" in str(caught.value)
    assert "Chirp" in caught.value.detail and "Vertex" not in caught.value.detail
    assert "Chirp 3 HD answered 403" in caplog.text
    for code, status in ((400, 422), (401, 503), (429, 503), (500, 502)):
        with pytest.raises(GoogleVoiceError) as caught:
            await _chirp(lambda r, c=code: httpx.Response(c, json={"error": {"message": "nope"}}))
        assert caught.value.status == status and TOKEN not in str(caught.value)
    assert TOKEN not in caplog.text


async def test_the_token_never_reaches_a_log_or_an_error(caplog):
    caplog.set_level(logging.DEBUG)
    for code in (400, 401, 403, 429, 500):
        with pytest.raises(GoogleVoiceError) as caught:
            await _speak(lambda r, c=code: httpx.Response(c, json={"error": {"message": "m"}}))
        assert TOKEN not in str(caught.value)
    assert TOKEN not in caplog.text


# ---------- the route ----------

class Pool:
    def __init__(self, db_conn):
        self.db_conn = db_conn

    @asynccontextmanager
    async def __call__(self):
        yield self.db_conn


def _principal(caps=frozenset({"chat", "reader"})):
    return deps.Principal(user_id="u1", email="e@x.io", role="member", capabilities=frozenset(caps))


@pytest.fixture
def who(monkeypatch):
    holder = {"p": _principal()}

    async def resolve(request, conn):
        return holder["p"]
    monkeypatch.setattr(deps, "resolve_principal", resolve)
    return holder


@pytest.fixture
async def voice_client(db_conn, who):
    await db_conn.execute("DELETE FROM app_settings WHERE key = 'chat_options'")
    app = FastAPI()
    app.dependency_overrides[speech_router.speech_conn] = lambda: Pool(db_conn)
    app.include_router(voice_router.router)
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        yield c


async def _choose(db_conn, value):
    user = await resolve_or_provision_user(db_conn, iss="i", sub="chooser", email="c@x.io")
    await chat_options.save_chat_voice(db_conn, value, updated_by=str(user["id"]))


async def test_with_kokoro_the_route_reads_with_the_persons_own_voice(voice_client, monkeypatch):
    spoken = []

    def speak(engine, text, voice, speed):
        spoken.append((text, voice, speed))
        return np.zeros(2400, dtype=np.float32), 24000
    monkeypatch.setattr(endpoints, "_speak", speak)
    r = await voice_client.post("/v1/chat/voice", json={"text": "Hello.", "voice": "bf_emma", "speed": 1.1})
    assert r.status_code == 200 and r.json()["audio_base64"]
    assert spoken == [("Hello.", "bf_emma", 1.1)]


async def test_with_google_the_route_reads_with_the_admins_voice(voice_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    await _choose(db_conn, {"engine": "google", "voice": "Charon"})
    calls = []

    async def speak(text, voice, speed, env, **_):
        calls.append((text, voice, speed))
        return _wav(), 0.5
    monkeypatch.setattr(chat_voice, "google_speak", speak)
    monkeypatch.setattr(endpoints, "_speak", lambda *a: pytest.fail("Kokoro must not speak"))
    r = await voice_client.post("/v1/chat/voice", json={"text": "Hello.", "voice": "bf_emma", "speed": 1.1})
    assert r.status_code == 200 and r.json()["duration_seconds"] == 0.5
    assert base64.b64decode(r.json()["audio_base64"]) == _wav()
    assert calls == [("Hello.", "Charon", 1.1)]


# Spec 2026-11-04-speech-choices, Part 3: with Google reading the replies, each person picks Google's voice.
async def _google_calls(db_conn, monkeypatch, admins="Charon"):
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    await _choose(db_conn, {"engine": "google", "voice": admins})
    calls = []

    async def speak(text, voice, speed, env, **_):
        calls.append(voice)
        return _wav(), 0.5
    monkeypatch.setattr(chat_voice, "google_speak", speak)
    return calls


async def test_a_persons_google_voice_reads_their_reply(voice_client, db_conn, monkeypatch):
    calls = await _google_calls(db_conn, monkeypatch)
    r = await voice_client.post("/v1/chat/voice", json={"text": "Hello.", "google_voice": "Puck"})
    assert r.status_code == 200 and calls == ["Puck"]


async def test_a_voice_that_isnt_googles_reads_with_the_admins(voice_client, db_conn, monkeypatch):
    calls = await _google_calls(db_conn, monkeypatch)
    for voice in ("bf_emma", "", "puck"):
        await voice_client.post("/v1/chat/voice", json={"text": "Hello.", "google_voice": voice})
    assert calls == ["Charon", "Charon", "Charon"]


async def test_kokoro_ignores_the_google_voice(voice_client, monkeypatch):
    spoken = []
    monkeypatch.setattr(endpoints, "_speak", lambda engine, text, voice, speed: spoken.append(voice) or (np.zeros(240, dtype=np.float32), 24000))
    r = await voice_client.post("/v1/chat/voice", json={"text": "Hi.", "voice": "bf_emma", "google_voice": "Puck"})
    assert r.status_code == 200 and spoken == ["bf_emma"]


async def test_googles_refusal_reaches_the_person_in_words(voice_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    await _choose(db_conn, {"engine": "google", "voice": "Kore"})

    async def speak(*a, **k):
        raise GoogleVoiceError(503, "Google's quota for voices is used up for now")
    monkeypatch.setattr(chat_voice, "google_speak", speak)
    r = await voice_client.post("/v1/chat/voice", json={"text": "Hello."})
    assert r.status_code == 503 and r.json()["detail"]["message"] == "Google's quota for voices is used up for now"


async def test_a_sentence_over_googles_limit_is_refused_before_sending(voice_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    await _choose(db_conn, {"engine": "google", "voice": "Kore"})
    monkeypatch.setattr(chat_voice, "google_speak", lambda *a, **k: pytest.fail("nothing sent"))
    r = await voice_client.post("/v1/chat/voice", json={"text": "ශ" * 1400})   # 3 bytes a letter: 4,200 bytes
    assert r.status_code == 413


@pytest.mark.parametrize("caps", [{"reader"}, {"chat"}])
async def test_it_needs_chat_and_read_aloud(voice_client, who, caps):
    who["p"] = _principal(caps)
    assert (await voice_client.post("/v1/chat/voice", json={"text": "Hi."})).status_code == 403


async def test_anyone_who_chats_can_ask_who_speaks(voice_client, db_conn, monkeypatch, who):
    who["p"] = _principal({"chat"})
    assert (await voice_client.get("/v1/chat/voice")).json() == {"engine": "kokoro", "voice": None,
                                                                 "where": "this server"}
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    await _choose(db_conn, {"engine": "google", "voice": "Puck"})
    assert (await voice_client.get("/v1/chat/voice")).json() == {"engine": "google", "voice": "Puck",
                                                                 "where": "Google Cloud",
                                                                 "voices": list(chat_voice.GOOGLE_VOICES),
                                                                 "accent": "en-US", "accents": ACCENTS}


# ---------- the admin's switch ----------

@pytest.fixture
async def admin_client(db_conn):
    await db_conn.execute("DELETE FROM app_settings WHERE key = 'chat_options'")
    user = await resolve_or_provision_user(db_conn, iss="i", sub="admin", email="a@x.io")
    app = FastAPI()

    async def _conn():
        yield db_conn
    app.dependency_overrides[deps.get_conn] = _conn
    app.dependency_overrides[deps.get_current_user] = lambda: deps.Principal(
        user_id=str(user["id"]), email=user["email"], role="admin")
    app.include_router(admin_router.router)
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        yield c


async def test_the_admin_sees_the_engines_and_googles_voices(admin_client):
    view = (await admin_client.get("/v1/admin/chat-voice")).json()
    assert (view["engine"], view["source"]) == ("kokoro", "default")
    engines = {e["id"]: e for e in view["engines"]}
    assert engines["kokoro"]["available"] is True
    assert engines["google"]["available"] is False and engines["google"]["needs"] == "GOOGLE_TTS_MODEL"
    assert len(view["voices"]) == 30 and "Kore" in view["voices"]


async def test_google_cant_be_chosen_until_it_is_set_up(admin_client, db_conn):
    r = await admin_client.put("/v1/admin/chat-voice", json={"engine": "google"})
    assert r.status_code == 422 and "GOOGLE_TTS_MODEL" in r.json()["detail"]["message"]
    assert (await load_chat_options(db_conn)).chat_voice is None


async def test_choosing_google_and_a_voice_then_going_back(admin_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    view = (await admin_client.put("/v1/admin/chat-voice", json={"engine": "google", "voice": "Puck"})).json()
    assert (view["engine"], view["voice"], view["source"], view["model"]) == ("google", "Puck", "admin", MODEL)
    assert (await load_chat_options(db_conn)).chat_voice == {"engine": "google", "voice": "Puck"}
    r = await admin_client.put("/v1/admin/chat-voice", json={"engine": "google", "voice": "Nobody"})
    assert r.status_code == 422
    view = (await admin_client.put("/v1/admin/chat-voice", json={"engine": None})).json()
    assert (view["engine"], view["source"]) == ("kokoro", "default")


async def test_the_voice_switch_leaves_the_other_settings_alone(admin_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    user = await resolve_or_provision_user(db_conn, iss="i", sub="admin", email="a@x.io")
    await chat_options.save_voice_input(db_conn, True, updated_by=str(user["id"]))
    await admin_client.put("/v1/admin/chat-voice", json={"engine": "google"})
    got = await load_chat_options(db_conn)
    assert (got.voice_input, got.chat_voice) == (True, {"engine": "google", "voice": "Kore"})


# ---- voice timings: each spoken sentence says who spoke it, where, and how long that took ----

async def test_kokoros_reply_says_who_spoke_where_and_for_how_long(voice_client, monkeypatch):
    from server.routers import chat_voice as route
    monkeypatch.setattr(endpoints, "_speak", lambda *a: (np.zeros(2400, dtype=np.float32), 24000))
    ticks = iter([10.0, 10.5])
    monkeypatch.setattr(route, "_clock", lambda: next(ticks))
    body = (await voice_client.post("/v1/chat/voice", json={"text": "Hello."})).json()
    assert (body["engine"], body["where"], body["engine_seconds"]) == ("kokoro", "this server", 0.5)
    assert body["audio_base64"]


async def test_googles_reply_says_who_spoke_where_and_for_how_long(voice_client, db_conn, monkeypatch):
    from server.routers import chat_voice as route
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    await _choose(db_conn, {"engine": "google", "voice": "Charon"})

    async def speak(text, voice, speed, env, **_):
        return _wav(), 0.5
    monkeypatch.setattr(chat_voice, "google_speak", speak)
    ticks = iter([10.0, 12.0])
    monkeypatch.setattr(route, "_clock", lambda: next(ticks))
    body = (await voice_client.post("/v1/chat/voice", json={"text": "Hello."})).json()
    assert (body["engine"], body["where"], body["engine_seconds"]) == ("google", "Google Cloud", 2.0)


# ---- Chirp 3 HD through the routes (spec 2026-11-18-chirp-voice) ----

async def test_with_chirp_the_route_reads_with_the_persons_voice_and_says_so(voice_client, db_conn, monkeypatch):
    from server.routers import chat_voice as route
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/run/secrets/google.json")
    await _choose(db_conn, {"engine": "chirp", "voice": "Charon"})
    calls = []

    async def speak(text, voice, speed, env, **_):
        calls.append((text, voice, speed))
        return _wav(), 0.5
    monkeypatch.setattr(chat_voice, "chirp_speak", speak)
    monkeypatch.setattr(chat_voice, "google_speak", lambda *a, **k: pytest.fail("Gemini-TTS must not speak"))
    monkeypatch.setattr(endpoints, "_speak", lambda *a: pytest.fail("Kokoro must not speak"))
    ticks = iter([10.0, 10.75, 20.0, 20.5])
    monkeypatch.setattr(route, "_clock", lambda: next(ticks))
    body = (await voice_client.post("/v1/chat/voice", json={"text": "Hello.", "speed": 1.1,
                                                            "google_voice": "Puck"})).json()
    assert calls == [("Hello.", "Puck", 1.1)]
    assert (body["engine"], body["where"], body["engine_seconds"]) == ("chirp", "Google Cloud", 0.75)
    assert base64.b64decode(body["audio_base64"]) == _wav() and body["duration_seconds"] == 0.5
    calls.clear()
    await voice_client.post("/v1/chat/voice", json={"text": "Hello.", "google_voice": "bf_emma"})
    assert calls[0][1] == "Charon"   # not one of Google's: the admin's


async def test_chirps_refusal_reaches_the_person_in_words(voice_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/run/secrets/google.json")
    await _choose(db_conn, {"engine": "chirp", "voice": "Kore"})

    async def speak(*a, **k):
        raise GoogleVoiceError(503, chat_voice._NO_SINHALA, chat_voice._NO_SINHALA_DETAIL)
    monkeypatch.setattr(chat_voice, "chirp_speak", speak)
    r = await voice_client.post("/v1/chat/voice", json={"text": "ශ්‍රී ලංකාව."})
    assert r.status_code == 503 and "Sinhala" in r.json()["detail"]["message"]
    assert "GOOGLE_TTS_MODEL" not in r.json()["detail"]["message"]   # the setting is the admin's, in the log


async def test_anyone_who_chats_sees_chirp_and_its_voices(voice_client, db_conn, monkeypatch, who):
    who["p"] = _principal({"chat"})
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/run/secrets/google.json")
    await _choose(db_conn, {"engine": "chirp", "voice": "Puck"})
    assert (await voice_client.get("/v1/chat/voice")).json() == {"engine": "chirp", "voice": "Puck",
                                                                 "where": "Google Cloud",
                                                                 "voices": list(chat_voice.GOOGLE_VOICES),
                                                                 "accent": "en-US", "accents": ACCENTS}


async def test_chirp_cant_be_chosen_until_google_is_set_up(admin_client, db_conn):
    view = (await admin_client.get("/v1/admin/chat-voice")).json()
    chirp = {e["id"]: e for e in view["engines"]}["chirp"]
    assert chirp == {"id": "chirp", "label": "Google Chirp 3 HD", "available": False,
                     "needs": "GOOGLE_APPLICATION_CREDENTIALS"}
    r = await admin_client.put("/v1/admin/chat-voice", json={"engine": "chirp"})
    assert r.status_code == 422 and "GOOGLE_APPLICATION_CREDENTIALS" in r.json()["detail"]["message"]
    assert (await load_chat_options(db_conn)).chat_voice is None


async def test_choosing_chirp_and_a_voice(admin_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/run/secrets/google.json")
    view = (await admin_client.put("/v1/admin/chat-voice", json={"engine": "chirp", "voice": "Puck"})).json()
    assert (view["engine"], view["voice"], view["source"]) == ("chirp", "Puck", "admin")
    assert (await load_chat_options(db_conn)).chat_voice == {"engine": "chirp", "voice": "Puck"}
    assert (await admin_client.put("/v1/admin/chat-voice", json={"engine": "chirp", "voice": "Nobody"})).status_code == 422
    view = (await admin_client.put("/v1/admin/chat-voice", json={"engine": "chirp"})).json()
    assert view["voice"] == "Kore"


async def test_the_runs_of_a_mixed_piece_are_asked_for_at_once_and_kept_in_order():
    """The Hear it sample: Gemini-TTS's Sinhala takes seconds; English and Tamil needn't wait for it."""
    import asyncio
    arrived, seen = asyncio.Event(), []

    async def handler(request):
        seen.append(json.loads(request.content)["voice"]["languageCode"])
        if len(seen) == 3:
            arrived.set()
        await asyncio.wait_for(arrived.wait(), 1.0)   # one after another, the first would wait here alone
        seconds = {"en-US": 0.5, "si-LK": 1.0, "ta-IN": 0.25}[json.loads(request.content)["voice"]["languageCode"]]
        return httpx.Response(200, json={"audioContent": base64.b64encode(_wav(seconds)).decode()})
    wav, seconds = await _chirp(handler, text=f"{ENGLISH} {SINHALA} {TAMIL}", env={**CREDS, "GOOGLE_TTS_MODEL": MODEL})
    assert sorted(seen) == ["en-US", "si-LK", "ta-IN"] and abs(seconds - 1.75) < 0.01


async def test_a_run_that_fails_cancels_the_others_and_says_why():
    import asyncio
    cancelled = asyncio.Event()

    async def handler(request):
        if json.loads(request.content)["voice"]["languageCode"] == "en-US":
            return httpx.Response(429, json={"error": {"message": "quota"}})
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            cancelled.set()
            raise
    with pytest.raises(GoogleVoiceError) as caught:
        await asyncio.wait_for(_chirp(handler, text=f"{ENGLISH} {TAMIL}"), 2.0)
    assert caught.value.status == 503 and "quota" in str(caught.value)
    await asyncio.wait_for(cancelled.wait(), 1.0)



# ---------- the English accent (Gemini-TTS and Chirp 3 HD both take en-US, en-GB, en-IN, en-AU: live 2026-11-18) ----------

ACCENTS = [{"code": "en-US", "label": "American English"}, {"code": "en-GB", "label": "British English"},
           {"code": "en-IN", "label": "Indian English"}, {"code": "en-AU", "label": "Australian English"}]


def test_the_english_accents_are_the_four_both_voices_take():
    assert chat_voice.accents() == ACCENTS


def test_the_accent_is_the_admins_then_the_setting_then_american():
    chosen = _options({"engine": "chirp", "voice": "Kore", "accent": "en-IN"})
    assert chat_voice.current_accent(chosen, {"GOOGLE_TTS_LANGUAGE": "en-GB"}) == "en-IN"
    assert chat_voice.current_accent(_options({"engine": "chirp", "voice": "Kore"}), {"GOOGLE_TTS_LANGUAGE": "en-GB"}) == "en-GB"
    assert chat_voice.current_accent(_options(), {}) == "en-US"
    assert chat_voice.current_accent(_options({"engine": "google", "accent": "fr-FR"}), {}) == "en-US"


def test_an_accent_is_for_english_and_leaves_sinhala_and_tamil_alone():
    assert language_of(ENGLISH, {"GOOGLE_TTS_LANGUAGE": "en-GB"}, "en-IN") == "en-IN"
    assert language_of(TAMIL, {}, "en-IN") == "ta-IN" and language_of(SINHALA, {}, "en-IN") == "si-LK"
    assert language_of(ENGLISH, {"GOOGLE_TTS_LANGUAGE": "en-GB"}) == "en-GB"


async def test_gemini_tts_reads_english_in_the_accent():
    seen = []
    await google_speak(ENGLISH, "Kore", 1.0, {"GOOGLE_TTS_MODEL": MODEL}, accent="en-AU",
                       transport=httpx.MockTransport(_recording(seen)), token=_token)
    assert seen[0]["voice"] == {"languageCode": "en-AU", "name": "Kore", "modelName": MODEL}


async def test_chirp_reads_english_in_the_accents_voice_and_tamil_in_tamils():
    seen = []
    await chat_voice.chirp_speak(f"{ENGLISH} {TAMIL}", "Kore", 1.0, CREDS, accent="en-IN",
                                 transport=httpx.MockTransport(_recording(seen)), token=_token)
    assert sorted(b["voice"]["name"] for b in seen) == ["en-IN-Chirp3-HD-Kore", "ta-IN-Chirp3-HD-Kore"]


async def _accent_calls(db_conn, monkeypatch, value):
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/run/secrets/google.json")
    await _choose(db_conn, value)
    calls = []

    async def speak(text, voice, speed, env, **kw):
        calls.append(kw.get("accent"))
        return _wav(), 0.5
    monkeypatch.setattr(chat_voice, "chirp_speak", speak)
    return calls


async def test_the_route_reads_in_the_persons_accent_else_the_admins(voice_client, db_conn, monkeypatch):
    calls = await _accent_calls(db_conn, monkeypatch, {"engine": "chirp", "voice": "Kore", "accent": "en-IN"})
    for accent in ("en-GB", None, "fr-FR", ""):
        r = await voice_client.post("/v1/chat/voice", json={"text": "Hello.", **({"google_accent": accent}
                                                                                  if accent is not None else {})})
        assert r.status_code == 200
    assert calls == ["en-GB", "en-IN", "en-IN", "en-IN"]
    view = (await voice_client.get("/v1/chat/voice")).json()
    assert (view["accent"], view["accents"]) == ("en-IN", ACCENTS)


async def test_the_admin_chooses_the_accent_and_it_stays_through_other_changes(admin_client, db_conn, monkeypatch):
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/run/secrets/google.json")
    monkeypatch.setenv("GOOGLE_TTS_MODEL", MODEL)
    view = (await admin_client.get("/v1/admin/chat-voice")).json()
    assert (view["accent"], view["accents"]) == ("en-US", ACCENTS)
    view = (await admin_client.put("/v1/admin/chat-voice",
                                   json={"engine": "chirp", "voice": "Puck", "accent": "en-IN"})).json()
    assert view["accent"] == "en-IN"
    assert (await load_chat_options(db_conn)).chat_voice == {"engine": "chirp", "voice": "Puck", "accent": "en-IN"}
    view = (await admin_client.put("/v1/admin/chat-voice", json={"engine": "chirp", "voice": "Kore"})).json()
    assert (view["voice"], view["accent"]) == ("Kore", "en-IN")   # a voice change leaves the accent
    view = (await admin_client.put("/v1/admin/chat-voice", json={"engine": "google"})).json()
    assert (view["engine"], view["accent"]) == ("google", "en-IN")
    r = await admin_client.put("/v1/admin/chat-voice", json={"engine": "google", "accent": "fr-FR"})
    assert r.status_code == 422 and "accent" in r.json()["detail"]["message"]
    view = (await admin_client.put("/v1/admin/chat-voice", json={"engine": "google", "accent": None})).json()
    assert view["accent"] == "en-US"   # back to GOOGLE_TTS_LANGUAGE, else American
