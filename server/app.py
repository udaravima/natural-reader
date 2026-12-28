"""
FastAPI application factory with CORS and router setup.
"""
import asyncio
import logging
import os
import secrets

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware

from .appconfig import cors_allow_credentials, parse_cors_origins
from .auth.config import load_auth_config, startup_guard, warn_published_secrets
from .db import close_db, get_pool, init_db, init_db_until_ready, is_ready as db_is_ready
from .http_body import DEFAULT_MAX_BODY
from .http_errors import install_handlers
from .logging_config import configure_logging
from .chat import orchestrator as chat_orchestrator
from .chat import store as chat_store
from .endpoints import router as tts_router
from . import google_cloud
from .speech import openai_engine as openai_speech
from .llm.router import start_router as start_llm_router, stop_router as stop_llm_router
from .phone import service as phone_service
from .routers.admin import router as admin_router
from .routers.auth import router as auth_router
from .routers.chat_sessions import router as chat_sessions_router
from .routers.chat_turns import router as chat_turns_router, stop_background_replies
from .routers.chat_voice import router as chat_voice_router
from .routers.docs import router as docs_router
from .routers.inference import router as inference_router
from .routers.notifications import router as notifications_router
from .routers.app_info import router as app_info_router
from .routers.media import router as media_router
from .services import chat_media
from .routers.chat_profiles import router as chat_profiles_router
from .routers.project_documents import router as project_documents_router
from .routers.project_history import router as project_history_router
from .routers.project_uploads import router as project_uploads_router
from .routers.projects import router as projects_router
from .routers.people import router as people_router
from .routers.phone import router as phone_router
from .routers.phone_admin import router as phone_admin_router
from .routers.phone_me import router as phone_me_router
from .routers.settings import router as settings_router
from .routers.speech import router as speech_router
from .routers.profile import router as profile_router
from .routers.tools import router as tools_router
from .routers.user_memory import router as user_memory_router
from .services import (chat_options, doc_pipeline, doc_storage, docling_convert, embedding_migration,
                       embedding_state, notifications, project_events, rebuild_queue)
from .speech import catalogue as speech_catalogue, service as speech_service
from .services.embeddings import start_client as start_embeddings, stop_client as stop_embeddings
from .services.web_search import start_client as start_web_search, stop_client as stop_web_search

logger = logging.getLogger(__name__)


def create_app() -> FastAPI:
    # Idempotent — also covers uvicorn worker subprocesses, which re-import the
    # app module rather than going through run.py's __main__.
    configure_logging()
    # What any request may send unless its route says otherwise. A body is read before sign-in (http_body.py).
    app = FastAPI(max_body_size=DEFAULT_MAX_BODY)
    _background: list[asyncio.Task] = []   # loops started with the app, cancelled at shutdown
    install_handlers(app)

    # CORS origins come from FRONTEND_ORIGIN (comma-separated); unset allows no
    # cross-origin caller. Credentials are enabled only for pinned origins,
    # avoiding the SEC-3 wildcard footgun.
    cors_origins = parse_cors_origins(os.environ.get("FRONTEND_ORIGIN"))
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=cors_allow_credentials(cors_origins),
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Total-Count", "X-Chat-Turn"],
    )

    # Signed cookie holding the transient OIDC flow state (Authlib uses
    # request.session for state/nonce/PKCE). Separate from the app session.
    _auth_cfg = load_auth_config(os.environ)
    session_secret = _auth_cfg.session_secret
    if not session_secret:
        # No configured secret: use a per-process random value rather than a
        # known constant, so cookies can never be forged with a shared key. This
        # is a loopback-dev convenience only — startup_guard() refuses to boot a
        # non-loopback bind without a real SESSION_SECRET. The ephemeral secret
        # won't survive a restart and won't validate across multiple workers.
        session_secret = secrets.token_urlsafe(48)
        logger.warning(
            "SESSION_SECRET is not set — using an ephemeral per-process secret. "
            "Set SESSION_SECRET for any real deployment (and whenever WORKERS>1)."
        )
    app.add_middleware(
        SessionMiddleware,
        secret_key=session_secret,
        same_site="lax",
        https_only=_auth_cfg.cookie_secure,
    )

    app.include_router(tts_router)
    app.include_router(chat_sessions_router)
    app.include_router(chat_turns_router)
    app.include_router(chat_voice_router)
    app.include_router(docs_router)
    app.include_router(tools_router)
    app.include_router(auth_router)
    app.include_router(admin_router)
    app.include_router(phone_admin_router)
    app.include_router(phone_router)
    app.include_router(phone_me_router)
    app.include_router(projects_router)
    app.include_router(project_documents_router)
    app.include_router(project_history_router)
    app.include_router(project_uploads_router)
    app.include_router(people_router)
    app.include_router(settings_router)
    app.include_router(profile_router)
    app.include_router(user_memory_router)
    app.include_router(inference_router)
    app.include_router(speech_router)
    app.include_router(notifications_router)
    app.include_router(app_info_router)
    app.include_router(chat_profiles_router)
    app.include_router(media_router)

    @app.on_event("startup")
    async def _startup() -> None:
        # Fail fast if the auth bypass is on with a non-loopback bind.
        startup_guard(
            auth_enabled=_auth_cfg.enabled,
            bind_host=os.environ.get("HOST", "127.0.0.1"),
            session_secret=_auth_cfg.session_secret,
        )
        warn_published_secrets(_auth_cfg)
        docling_convert.check_available()
        router_up = False   # set once start_llm_router() has run; _db_ready reads it when it runs
        async def _db_ready() -> None:
            """The start-up steps that need the database. They run at start, or later, when a database that
            wasn't reachable at start comes up."""
            # A crashed worker leaves its turn 'streaming'. Only claims whose
            # heartbeat stopped are touched, so other live workers are safe.
            try:
                await chat_store.recover_stale()
            except Exception:
                logger.warning("Stale chat-turn recovery failed", exc_info=True)
            _background.append(asyncio.create_task(chat_media.worker()))
            project_events.start_retention()
            notifications.start_retention()
            # What the stored vectors were made with is a database fact (embedding_state): the first start
            # records the environment's model as current. Later starts leave it alone.
            try:
                async with get_pool().connection() as conn:
                    await embedding_state.init(conn)
            except Exception:
                logger.warning("Embedding state not recorded; queries use the environment's model", exc_info=True)
            # Two runners per worker process, draining the database's queues: one for rebuilds and indexing
            # (doc_rebuilds, doc_index_jobs), one document at a time; one for Docling conversions.
            _background.append(asyncio.get_running_loop().create_task(doc_pipeline.run_queue_forever()))
            _background.append(asyncio.get_running_loop().create_task(doc_pipeline.run_convert_forever()))
            # And the helper's lane (tags and descriptions), which works only while the other two are idle.
            _background.append(asyncio.get_running_loop().create_task(doc_pipeline.run_describe_forever()))
            # And one migration loop: it re-embeds the library when the embedding model changes, then switches.
            _background.append(asyncio.get_running_loop().create_task(
                embedding_migration.run_forever(rebuild_queue.WORKER_ID)))
            # Voice input is off by default; when it's on, start loading the speech model now so the first
            # recording doesn't wait for it. A database read that fails here just skips the warm-up: the status
            # route warms a worker's engine on first use.
            try:
                async with get_pool().connection() as conn:
                    options = await chat_options.load_chat_options(conn)
                if options.voice_input:
                    speech_service.get_transcriber(wanted=speech_catalogue.wanted(options)).warm()
            except Exception:
                logger.warning("Voice input warm-up skipped", exc_info=True)
            # The phone lines' AudioSocket listener (off unless PHONE_AUDIOSOCKET_LISTEN is set). Every call needs the
            # database, and its gate asks the model router at connect (R10.10), so it listens only once both are up:
            # here on the late-database path (the router started long ago), after start_llm_router() below on a
            # normal boot. start() is idempotent, so the two can't open two listeners. Never raises.
            if router_up:
                await phone_service.start()

        # One attempt, which never raises: the app comes up even when Postgres is down (within one connect
        # timeout), and keeps trying in the background, so a Postgres that boots after the app is picked up
        # without a restart. Until then the routes that need it answer 503.
        if await init_db(attempts=1):
            await _db_ready()
        else:
            logger.warning("Postgres is offline; still trying in the background")
            _background.append(asyncio.get_running_loop().create_task(init_db_until_ready(_db_ready)))
        await start_embeddings()
        await start_web_search()
        await start_llm_router()
        router_up = True
        # A normal boot's phone listener, now that the database and the router are both up (see _db_ready). A call
        # that arrived before the router would have been turned away as "can't be checked".
        if db_is_ready():
            await phone_service.start()
        # Make sure the document storage directory exists before the first
        # upload hits — stage_upload's mkdir is a fallback, not the owner.
        storage = doc_storage.storage_dir()
        try:
            storage.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            logger.warning("Could not create document storage dir %s: %s", storage, e)

    @app.on_event("shutdown")
    async def _shutdown() -> None:
        # Phone calls first: each is hung up and recorded `shutdown`, while the model router, the voices' clients
        # and the pool are still there for its last turn to close. That turn's final write joins the background
        # saves that drain_background waits for below.
        await phone_service.stop()
        await stop_background_replies()
        stopping = list(_background)
        for task in stopping:
            task.cancel()
        _background.clear()
        if stopping:
            # A runner hands its claimed job back to the queue as it stops: let it, before the pool closes.
            await asyncio.wait(stopping, timeout=5)
        await project_events.stop_retention()
        await notifications.stop_retention()
        await stop_llm_router()
        await google_cloud.close_http()
        await openai_speech.close_http()
        await stop_embeddings()
        await stop_web_search()
        # Controller ruling: a turn's final 'aborted'/'complete' write runs as
        # a shielded background task (server/chat/orchestrator.py _BACKGROUND)
        # so a cancelled request still saves it. Give those a bounded window to
        # finish before the pool goes away, or a turn mid-shutdown loses its
        # last write and comes back 'streaming' with no worker left to recover
        # it until the next startup's recover_stale() sweep.
        # Writes that start during the wait are waited for too.
        still_pending = await chat_orchestrator.drain_background(timeout=5)
        if still_pending:
            logger.warning("%d chat turn write(s) still pending at shutdown", still_pending)
        await close_db()

    return app


app = create_app()
