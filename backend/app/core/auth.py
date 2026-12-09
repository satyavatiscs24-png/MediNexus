from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import urllib.parse
from typing import Any, Callable

import httpx
from fastapi import Depends, HTTPException, Request, WebSocket, status
from pydantic import BaseModel

from app.core.config import Settings, get_settings

_ROLE_PRIORITY: tuple[str, ...] = ("admin", "dispatcher", "hospital_staff", "driver", "citizen")
_auth_transport: httpx.BaseTransport | None = None


def set_auth_transport_for_tests(transport: httpx.BaseTransport | None) -> None:
    """Overrides the HTTP transport used for Supabase caller-scoped role resolution in tests."""
    global _auth_transport
    _auth_transport = transport


def _choose_primary_role(roles: list[str]) -> str:
    role_set = set(roles)
    for candidate in _ROLE_PRIORITY:
        if candidate in role_set:
            return candidate
    return roles[0] if roles else "citizen"


def _resolve_supabase_roles_and_staff(
    raw_token: str,
    user_id: str,
    settings: Settings,
) -> tuple[list[str], str | None, str | None]:
    """
    Resolves live database role assignments (`public.user_roles`) and active hospital staff
    membership (`public.hospital_staff`) using ONLY the caller's verified JWT (RLS-enforced).
    Fails closed if PostgREST cannot verify roles so stale JWTs or deleted roles never elevate access.
    """
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase configuration required to resolve database roles",
        )

    safe_uid = urllib.parse.quote(user_id, safe="")
    headers = {
        "apikey": settings.supabase_anon_key,
        "Authorization": f"Bearer {raw_token}",
        "Accept": "application/json",
    }

    try:
        with httpx.Client(timeout=5.0, transport=_auth_transport) as client:
            roles_resp = client.get(
                f"{settings.supabase_url}/rest/v1/user_roles?user_id=eq.{safe_uid}&select=role",
                headers=headers,
            )
            if roles_resp.status_code in {401, 403}:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid or expired Supabase session",
                )
            if roles_resp.status_code >= 400:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Unable to verify database role assignments",
                )
            role_rows = roles_resp.json() if roles_resp.content else []
            roles = list(
                dict.fromkeys(
                    str(row.get("role", "")).strip()
                    for row in (role_rows if isinstance(role_rows, list) else [])
                    if isinstance(row, dict) and str(row.get("role", "")).strip()
                )
            )
            if not roles:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Authenticated user has no active role assignments",
                )

            hospital_id: str | None = None
            staff_role: str | None = None
            if "hospital_staff" in roles:
                staff_resp = client.get(
                    f"{settings.supabase_url}/rest/v1/hospital_staff"
                    f"?user_id=eq.{safe_uid}&is_active=eq.true&select=hospital_id,staff_role&limit=1",
                    headers=headers,
                )
                if staff_resp.status_code in {401, 403}:
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Invalid or expired Supabase session",
                    )
                if staff_resp.status_code >= 400:
                    raise HTTPException(
                        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                        detail="Unable to verify hospital staff assignment",
                    )
                staff_rows = staff_resp.json() if staff_resp.content else []
                if isinstance(staff_rows, list) and staff_rows:
                    first = staff_rows[0]
                    hospital_id = str(first["hospital_id"]) if first.get("hospital_id") else None
                    staff_role = str(first["staff_role"]) if first.get("staff_role") else None

            return roles, hospital_id, staff_role
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to verify database role assignments",
        ) from exc


def _resolve_sqlite_test_roles_and_staff(user_id: str) -> tuple[list[str], str | None, str | None]:
    from app.services.store import get_store

    store = get_store()
    if hasattr(store, "resolve_actor_roles_and_staff"):
        return store.resolve_actor_roles_and_staff(user_id)
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Trusted role store unavailable",
    )


class Actor(BaseModel):
    user_id: str
    role: str
    roles: list[str]
    hospital_id: str | None = None
    staff_role: str | None = None
    full_name: str = "LifeSaver User"
    raw_token: str = ""


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def _verify_supabase_token_via_auth_api(
    raw_token: str,
    expected_sub: str,
    settings: Settings,
) -> dict[str, Any]:
    """
    Verifies asymmetric (ES256/RS256) or secret-less Supabase Auth JWTs directly against
    Supabase Auth `/auth/v1/user` using the project's anon/publishable key.
    Never extracts or trusts role claims from JWT metadata.
    """
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or unverifiable JWT",
        )
    try:
        with httpx.Client(timeout=5.0, transport=_auth_transport) as client:
            resp = client.get(
                f"{settings.supabase_url}/auth/v1/user",
                headers={
                    "apikey": settings.supabase_anon_key,
                    "Authorization": f"Bearer {raw_token}",
                    "Accept": "application/json",
                },
            )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to verify Supabase session",
        ) from exc

    if resp.status_code in {401, 403}:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Supabase session",
        )
    if resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to verify Supabase session",
        )

    user_obj = resp.json() if resp.content else {}
    verified_id = str(user_obj.get("id") or "").strip() if isinstance(user_obj, dict) else ""
    if not verified_id or verified_id != expected_sub:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Supabase session subject",
        )
    return user_obj if isinstance(user_obj, dict) else {}


def decode_bearer_token(token: str) -> Actor:
    """
    Validates a Bearer JWT locally via SUPABASE_JWT_SECRET (HS256) when matching, or via
    Supabase Auth `/auth/v1/user` for asymmetric ES256/RS256 project tokens.
    In isolated dev/test mode, accepts `dev:<uid>:<role>[:hospital_id][:staff_role]` tokens.
    """
    settings = get_settings()

    if token.startswith("dev:"):
        if not settings.allow_test_token_headers or settings.env == "production":
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Dev tokens disabled in this environment")
        parts = token.split(":")
        if len(parts) < 3:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Malformed dev token")
        user_id, role = parts[1].strip(), parts[2].strip()
        hospital_id = parts[3].strip() if len(parts) > 3 and parts[3].strip() else None
        staff_role = parts[4].strip() if len(parts) > 4 and parts[4].strip() else None
        if not user_id or not role:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid dev token claims")
        return Actor(
            user_id=user_id,
            role=role,
            roles=[r.strip() for r in role.split(",") if r.strip()],
            hospital_id=hospital_id,
            staff_role=staff_role,
            full_name=f"Dev {role}",
            raw_token=token,
        )

    parts = token.split(".")
    if len(parts) != 3:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or unverifiable JWT")

    try:
        header = json.loads(_b64url_decode(parts[0]).decode("utf-8"))
        payload = json.loads(_b64url_decode(parts[1]).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Malformed JWT payload") from exc

    alg = str(header.get("alg") or "").upper() if isinstance(header, dict) else ""
    if alg == "HS256" and settings.supabase_jwt_secret:
        signing_input = f"{parts[0]}.{parts[1]}".encode("utf-8")
        expected_sig = hmac.new(
            settings.supabase_jwt_secret.encode("utf-8"),
            signing_input,
            hashlib.sha256,
        ).digest()
        try:
            actual_sig = _b64url_decode(parts[2])
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Malformed JWT signature") from exc
        if not hmac.compare_digest(expected_sig, actual_sig):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token signature")
    elif settings.storage_backend == "supabase" and settings.supabase_url and settings.supabase_anon_key:
        sub_claim = str(payload.get("sub") or "").strip()
        if not sub_claim:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing subject claim")
        verified_user = _verify_supabase_token_via_auth_api(token, sub_claim, settings)
        if not payload.get("user_metadata") and verified_user.get("user_metadata"):
            payload["user_metadata"] = verified_user.get("user_metadata")
    else:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or unverifiable JWT")

    exp = payload.get("exp")
    if isinstance(exp, (int, float)) and time.time() > exp:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired")

    sub = str(payload.get("sub") or "").strip()
    if not sub:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing subject claim")

    # Security rule: NEVER trust role claims from JWT app_metadata / user_metadata or client headers.
    # Always resolve live database assignments (`public.user_roles` & `public.hospital_staff`).
    if settings.storage_backend == "supabase":
        roles, hospital_id, staff_role = _resolve_supabase_roles_and_staff(token, sub, settings)
    else:
        roles, hospital_id, staff_role = _resolve_sqlite_test_roles_and_staff(sub)

    primary_role = _choose_primary_role(roles)
    return Actor(
        user_id=sub,
        role=primary_role,
        roles=roles,
        hospital_id=hospital_id,
        staff_role=staff_role,
        full_name=str((payload.get("user_metadata") or {}).get("full_name") or "LifeSaver Member"),
        raw_token=token,
    )


def get_current_actor(request: Request) -> Actor:
    auth = request.headers.get("Authorization", "")
    if not auth.lower().startswith("bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing Bearer token")
    return decode_bearer_token(auth[7:].strip())


def authenticate_websocket(ws: WebSocket) -> Actor:
    token = ws.query_params.get("token")
    if not token:
        auth = ws.headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            token = auth[7:].strip()
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing WebSocket token")
    return decode_bearer_token(token)


def require_roles(*allowed: str) -> Callable[[Actor], Actor]:
    """
    Strict least-privilege guard: verifies the caller holds one of the explicitly listed roles.
    Dispatchers NEVER implicitly gain admin privileges.
    """
    allowed_set = set(allowed)

    def _checker(actor: Actor = Depends(get_current_actor)) -> Actor:
        if not (set(actor.roles) & allowed_set):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires one of roles: {sorted(allowed_set)}",
            )
        return actor

    return _checker
