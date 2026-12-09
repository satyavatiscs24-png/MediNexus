from __future__ import annotations

import sys
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Ensure repo root is importable so `ai_engine` resolves when uvicorn runs inside `backend/`.
REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from app.api.routes import router  # noqa: E402
from app.api.v1_routes import v1_router, ws_router  # noqa: E402

app = FastAPI(
    title="LifeSaver Backend API",
    version="1.1.0",
    description="Shared LifeSaver FastAPI service: 4-app coordination, atomic dispatch, AI demand & verification, OSRM proxy & WebSockets.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, object]:
    return {
        "status": "ok",
        "service": "lifesaver-fastapi",
        "version": "1.1.0",
        "simulation_enabled": True,
    }


app.include_router(router)
app.include_router(v1_router)
app.include_router(ws_router)
