from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _parse_dotenv_into_env(dotenv_path: Path) -> None:
    """Populate unset os.environ keys from a local .env file without overriding shell exports."""
    if not dotenv_path.is_file():
        return
    try:
        raw_lines = dotenv_path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for raw_line in raw_lines:
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        key, value = line.split("=", 1)
        key = key.strip()
        if not key or key in os.environ:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        os.environ[key] = value


def _load_backend_dotenv() -> None:
    # Skip auto-loading live workspace .env during pytest runs so isolated SQLite/monkeypatch tests
    # never accidentally leak or mutate live Supabase credentials.
    if os.getenv("PYTEST_CURRENT_TEST") or os.getenv("LIFESAVER_IGNORE_DOTENV", "").strip().lower() == "true":
        return
    backend_root = Path(__file__).resolve().parents[2]
    repo_root = backend_root.parent
    _parse_dotenv_into_env(backend_root / ".env")
    _parse_dotenv_into_env(repo_root / ".env")


@dataclass(frozen=True)
class Settings:
    env: str
    storage_backend: str  # 'supabase' | 'sqlite_test'
    local_db_path: str
    supabase_url: str
    supabase_anon_key: str
    supabase_service_role_key: str
    supabase_jwt_secret: str
    allow_test_token_headers: bool
    nearby_radius_km: float
    stale_capacity_minutes: int


def get_settings() -> Settings:
    _load_backend_dotenv()
    backend_root = Path(__file__).resolve().parents[2]
    default_db = str(backend_root / ".lifesaver_test.db")
    env = os.getenv("LIFESAVER_ENV", "development").lower()
    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_anon_key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    supabase_service_role_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    jwt_secret = os.getenv("SUPABASE_JWT_SECRET", "").strip()

    explicit_storage = os.getenv("LIFESAVER_STORAGE", "").strip().lower()
    if explicit_storage:
        storage_backend = explicit_storage
    elif env in {"production", "staging"} or (supabase_url and supabase_anon_key):
        storage_backend = "supabase"
    else:
        storage_backend = "sqlite_test"

    if env == "production":
        if storage_backend != "supabase":
            raise RuntimeError("Production environment requires LIFESAVER_STORAGE=supabase; SQLite is forbidden in production.")
        if not supabase_url or not supabase_anon_key or not supabase_service_role_key:
            raise RuntimeError("Production environment requires SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY.")

    allow_test = os.getenv("LIFESAVER_ALLOW_DEV_TOKENS", "true" if env in {"development", "test"} else "false").lower() == "true"
    return Settings(
        env=env,
        storage_backend=storage_backend,
        local_db_path=os.getenv("LIFESAVER_LOCAL_DB_PATH", default_db),
        supabase_url=supabase_url,
        supabase_anon_key=supabase_anon_key,
        supabase_service_role_key=supabase_service_role_key,
        supabase_jwt_secret=jwt_secret,
        allow_test_token_headers=allow_test,
        nearby_radius_km=float(os.getenv("LIFESAVER_RADIUS_KM", "15.0")),
        stale_capacity_minutes=int(os.getenv("LIFESAVER_STALE_MINUTES", "120")),
    )
