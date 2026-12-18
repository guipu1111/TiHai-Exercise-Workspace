# Android server bridge for TiHai Exercise Workspace.
# Loads the real FastAPI app (same code as the desktop/web version), points its
# database and static files at writable Android locations, and runs uvicorn on
# 127.0.0.1:8766 inside Chaquopy.
from __future__ import annotations

import json
import os
import platform
import sys
import tempfile
import threading
import traceback
from pathlib import Path

_HOME = Path(os.environ.get("HOME") or tempfile.gettempdir())
os.environ.setdefault("TIHAI_DATA_DIR", str(_HOME / "tihai-data"))
os.environ.setdefault("TIHAI_STATIC_DIR", str(Path(__file__).resolve().parent / "static"))
os.environ.setdefault("QUIZ_DB_PATH", str(Path(os.environ["TIHAI_DATA_DIR"]) / "quiz.db"))

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from app import app as application

_server = None
_start_error = ""


def _version(name: str) -> str:
    try:
        return getattr(__import__(name), "__version__", "unknown")
    except Exception:
        return "missing"


@application.get("/health")
def health():
    return {
        "ok": True,
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "fastapi": _version("fastapi"),
        "pydantic": _version("pydantic"),
        "uvicorn": _version("uvicorn"),
        "home": os.environ.get("HOME", ""),
        "data_dir": os.environ.get("TIHAI_DATA_DIR", ""),
    }


@application.get("/spike")
def spike():
    """Diagnostics endpoint used by the Android feasibility spike."""
    result = {"files": {}, "errors": []}
    try:
        from parser import parse_upload
    except Exception:
        result["errors"].append("parser import failed:\n" + traceback.format_exc())
        return JSONResponse(result)

    testdata = Path(__file__).resolve().parent / "testdata"
    for name in ("sample.docx", "sample.pdf"):
        path = testdata / name
        raw_lines = None
        try:
            if not path.exists():
                result["files"][name] = {"ok": False, "error": "missing in APK"}
                continue
            data = path.read_bytes()
            if name.endswith(".pdf"):
                try:
                    from parser import _pdf_lines
                    raw_lines = _pdf_lines(data)
                except Exception:
                    result["files"][name] = {"ok": False, "raw_error": traceback.format_exc()}
                    continue
            records, warnings, stem = parse_upload(data, name)
            result["files"][name] = {
                "ok": True,
                "bytes": len(data),
                "records": len(records),
                "warnings": warnings,
                "stem": stem,
                "first": {
                    "stem": records[0].get("stem", "")[:90] if records else "",
                    "options": len(records[0].get("options", [])) if records else 0,
                    "answer": records[0].get("answer", "") if records else "",
                },
            }
            if raw_lines is not None:
                result["files"][name]["raw_line_count"] = len(raw_lines)
                result["files"][name]["raw_lines"] = raw_lines[:40]
        except Exception:
            result["files"][name] = {"ok": False, "error": traceback.format_exc()}
            if raw_lines is not None:
                result["files"][name]["raw_line_count"] = len(raw_lines)
                result["files"][name]["raw_lines"] = raw_lines[:40]
    return JSONResponse(result)


def start():
    """Start uvicorn in a daemon thread. Called from MainActivity."""
    global _server, _start_error
    if _server is not None:
        return "already-running"
    try:
        import uvicorn
        config = uvicorn.Config(
            application,
            host="127.0.0.1",
            port=8766,
            log_level="info",
            access_log=False,
            loop="asyncio",
            http="h11",
            lifespan="off",
        )
        _server = uvicorn.Server(config)
        thread = threading.Thread(target=_server.run, name="tihai-uvicorn", daemon=True)
        thread.start()
        return "started"
    except Exception:
        _start_error = traceback.format_exc()
        raise
