"""Read-only Linux startup diagnostics. Never source .env or echo probe output."""
import argparse
import http.client
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess


def probe(command):
    # Only fixed startup functions are passed here. Suppress all provider output.
    try:
        return subprocess.run(["bash", "-c", "source ./startup.sh; " + command],
                              capture_output=True, timeout=10, check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def settings():
    values = dict(os.environ)
    if Path(".env").exists():
        for line in Path(".env").read_text().splitlines():
            key, sep, value = line.partition("=")
            if sep and key.isidentifier():
                values[key] = value.strip().strip("\"'")
    return values


def listening(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1):
            return True
    except OSError:
        return False


def health(port):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        conn.request("GET", "/v1/health")
        response = conn.getresponse()
        data = json.loads(response.read(8192))
        if response.status == 200 and isinstance(data, dict):
            return data
    except (OSError, ValueError, http.client.HTTPException, RecursionError):
        pass
    finally:
        conn.close()
    return {}


def diagnose(running):
    failures = []

    def report(level, message):
        print(f"[{level}] {message}")
        if level == "FAIL":
            failures.append(message)

    def check(ok, good, bad):
        report("OK" if ok else "FAIL", good if ok else bad)

    try:
        env = settings()
    except (OSError, UnicodeError):
        report("FAIL", "Cannot read .env. Check permissions and UTF-8 encoding.")
        env = {}
    engine = probe("resolve_engine")
    if engine in (b"docker", b"podman"):
        name = engine.decode()
        check(probe(f"engine_run {name} info >/dev/null") is not None,
              f"{name} responds", f"Check {name} service and user access.")
        check(probe(f"compose {name} config >/dev/null") is not None,
              "Compose configuration readable", "Check Compose installation and configuration.")
    else:
        report("FAIL", "Check Docker or Podman installation and CONTAINER_ENGINE.")
    if not running:
        check(probe("check_node_version") is not None, "Node and npm available",
              "Install Node 22.13–22.x or 24+ and npm for quickstart.")
    check(shutil.which("curl") or shutil.which("wget"), "HTTP client available",
          "Install curl or wget.")

    if not Path(".env").exists():
        report("WARN" if running else "INFO", "No .env here. Quickstart creates one.")
    elif env.get("AUTH_ENABLED", "true").lower() in ("1", "true", "yes", "on"):
        missing = [key for key in ("OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET",
                                   "OIDC_REDIRECT_URL") if not env.get(key)]
        if missing:
            report("WARN", "Check sign-in settings for live mode: " + ", ".join(missing))
        if len(env.get("SESSION_SECRET", "")) < 32:
            report("WARN", "Check SESSION_SECRET length before enabling sign-in.")
    else:
        report("INFO", "Sign-in disabled. Use only on loopback.")
    for key in ("CHAT_ASSISTANT_PROFILE_FILE", "SPEECH_MODELS_FILE", "GOOGLE_APPLICATION_CREDENTIALS"):
        value = env.get(key)
        if value:
            if value.startswith("~/"):
                value = os.path.expanduser(value)
            check(Path(value).is_file() and os.access(value, os.R_OK), f"{key} readable",
                  f"Check the file and permissions for {key}.")
        else:
            report("INFO", f"{key} not configured (optional).")

    storage = Path(env.get("DOC_STORAGE_DIR") or env.get("PDF_STORAGE_DIR") or "data/pdfs")
    if str(storage).startswith("~/"):
        storage = storage.expanduser()
    while not storage.exists() and storage != storage.parent:
        storage = storage.parent
    check(storage.is_dir() and os.access(storage, os.W_OK | os.X_OK),
          "Document storage or parent writable", "Check document storage directory permissions.")
    free = shutil.disk_usage(storage).free
    report("INFO" if free else "FAIL", f"Document filesystem free {free / 2**30:.2f} GiB")
    mem = Path("/proc/meminfo")
    if mem.is_file():
        for line in mem.read_text().splitlines():
            if line.startswith("MemAvailable:"):
                report("INFO", f"Host RAM available {int(line.split()[1]) / 2**20:.2f} GiB")
    if env.get("BACKEND_RUNTIME") == "venv":
        check(probe("check_python_version") is not None, "Backend Python available",
              "Install Python 3.12 or 3.13 for the venv backend.")
        check(os.access(".venv/bin/python", os.X_OK), "Virtual environment available",
              "Run ./startup.sh init to create the backend virtual environment.")
        for model in (env.get("KOKORO_MODEL_PATH") or "kokoro-v1.0.onnx", "voices-v1.0.bin"):
            check(Path(model).is_file() and Path(model).stat().st_size,
                  "Local speech asset present", "Check local Kokoro assets or run ./startup.sh init.")

    raw = env.get("PORT") or "8000"
    if not raw.isascii() or not raw.isdecimal() or len(raw) > 5 or not 1 <= int(raw) <= 65535:
        report("FAIL", "Set PORT to an integer from 1 to 65535.")
    else:
        port = int(raw)
        if running or listening(port):
            report("INFO", f"Checking the loopback listener on port {port} (may be another checkout).")
            data = health(port)
            if not data or "model_loaded" not in data or "database" not in data:
                report("FAIL", "No Natural Reader health response. Check PORT and ./startup.sh logs.")
            else:
                check(data["database"] == "ok", "Backend database ready",
                      "Database unavailable. Check PostgreSQL and migration logs.")
                check(data["model_loaded"] is True, "Kokoro loaded",
                      "Kokoro not loaded. Check model files and backend logs.")
        else:
            report("INFO", "Backend port idle. Use doctor --running after startup.")
        if not running:
            ports = {5433: "PostgreSQL", 18043: "SearXNG", 5173: "Vite"}
            local = env.get("LOCAL_KEYCLOAK") or "auto"
            issuer = env.get("OIDC_ISSUER", "")
            if local == "true" or (local == "auto" and (
                    env.get("KC_HOSTNAME") or issuer.startswith(("http://localhost:18080/",
                    "http://127.0.0.1:18080/")) or not Path(".env").exists())):
                ports[18080] = "Keycloak"
            check(port not in ports, "Backend port distinct", "PORT overlaps a local service.")
            for number, service in ports.items():
                if listening(number):
                    report("WARN", f"{service} port {number} in use. Expected if already running.")
    print(f"{len(failures)} failed checks")
    return int(bool(failures))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--running", action="store_true", help="Require healthy backend services")
    try:
        raise SystemExit(diagnose(parser.parse_args().running))
    except (OSError, ValueError):
        raise SystemExit("Diagnostic failed. Check file paths, permissions and configuration.")
