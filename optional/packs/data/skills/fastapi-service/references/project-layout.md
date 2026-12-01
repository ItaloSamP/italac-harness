# Project Layout, DI, Observability, Tests & Docker

## Canonical `app/` layout

Separate transport (`api/`), validation (`schemas/`), domain logic (`services/`), and persistence (`db/`) so services stay unit-testable without FastAPI imports.

```text
service-name/
├── app/
│   ├── main.py            # lifespan, middleware, exception handlers, router mounts
│   ├── api/               # deps.py (Annotated aliases) + routers/ (health.py, scoring.py)
│   ├── core/              # config.py, errors.py, logging.py, security.py
│   ├── db/                # models.py (DeclarativeBase), session.py (Engine + Session)
│   ├── schemas/           # strict Pydantic v2 request/response models
│   └── services/          # pure Python business & ML logic
├── tests/                 # conftest.py, test_openapi.py, test_scoring.py
├── .env.example           # synthetic placeholders only (commit this, never .env)
├── Dockerfile
└── pyproject.toml
```

## Configuration (`pydantic-settings`)
Load environment variables through a typed `Settings` object; wrap secrets and DSNs with passwords in `SecretStr`.
```python
# app/core/config.py
from functools import lru_cache
from typing import Literal
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")
    env: Literal["local", "test", "staging", "prod"] = "local"
    database_url: SecretStr
    api_key: SecretStr
    model_path: str = "artifacts"
    model_sha256: str = Field(min_length=64, max_length=64)
    cors_origins: list[str] = []

@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
```
```ini
# .env.example — synthetic placeholders only
DATABASE_URL=postgresql+psycopg://app_ro:CHANGE_ME@localhost:5432/scoring_dev
API_KEY=replace-with-32-byte-random-token
MODEL_SHA256=0000000000000000000000000000000000000000000000000000000000000000
```

## SQLAlchemy 2.x session & `Annotated` dependencies

Build the engine once in `lifespan` (`app.state.engine = build_engine(...)`, `engine.dispose()` after `yield`). Yield one `Session` per request, use parameterised `select(...)` queries, and expose `Annotated` aliases for `dependency_overrides`.

```python
# app/db/session.py
from collections.abc import Generator
from fastapi import Request
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

def build_engine(dsn: str) -> Engine:
    return create_engine(dsn, pool_pre_ping=True, pool_size=5, max_overflow=5)

def get_session(request: Request) -> Generator[Session, None, None]:
    with Session(request.app.state.engine) as session:
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise

# app/api/deps.py
from typing import Annotated
from fastapi import Depends
from app.core.config import Settings, get_settings
from app.core.security import Principal, get_current_principal
from app.services.model import ModelBundle

def get_model(request: Request) -> ModelBundle:
    return request.app.state.model

SettingsDep = Annotated[Settings, Depends(get_settings)]
SessionDep = Annotated[Session, Depends(get_session)]
ModelDep = Annotated[ModelBundle, Depends(get_model)]
PrincipalDep = Annotated[Principal, Depends(get_current_principal)]
```

## Problem-details errors, request ID & PII-safe logging

Propagate `X-Request-ID` via `contextvars`, emit structured JSON logs with an explicit field allow-list, and return RFC 9457 `application/problem+json` without stack traces or echoed inputs.

```python
# app/core/errors.py
from contextvars import ContextVar
import json
import logging
import time
import uuid
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

request_id_ctx: ContextVar[str] = ContextVar("request_id", default="-")
access_log = logging.getLogger("app.access")

def _problem(status: int, title: str, **extra: object) -> JSONResponse:
    body = {"type": "about:blank", "title": title, "status": status, "request_id": request_id_ctx.get(), **extra}
    return JSONResponse(status_code=status, media_type="application/problem+json", content=body)

def register_observability(app: FastAPI) -> None:
    @app.middleware("http")
    async def access_middleware(request: Request, call_next):
        req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        tok, t0 = request_id_ctx.set(req_id), time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            request_id_ctx.reset(tok)
        route = getattr(request.scope.get("route"), "path", request.url.path)
        access_log.info(json.dumps({"request_id": req_id, "method": request.method, "route": route,
                                    "status": response.status_code, "latency_ms": round((time.perf_counter() - t0) * 1000, 2)}))
        response.headers["X-Request-ID"] = req_id
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [{"loc": e["loc"], "msg": e["msg"], "type": e["type"]} for e in exc.errors()]  # strips "input" PII
        return _problem(422, "Validation Error", errors=errors)
    @app.exception_handler(HTTPException)
    async def http_handler(_: Request, exc: HTTPException) -> JSONResponse:
        return _problem(exc.status_code, "Request Error", detail=exc.detail)
    @app.exception_handler(Exception)
    async def unhandled_handler(_: Request, exc: Exception) -> JSONResponse:
        logging.getLogger("app.error").error("unhandled request_id=%s err=%s", request_id_ctx.get(), type(exc).__name__)
        return _problem(500, "Internal Server Error")
```

## Tests (`TestClient`, `dependency_overrides`, OpenAPI contract)
```python
# tests/test_openapi.py
from fastapi.testclient import TestClient
from app.api.deps import get_current_principal, get_model
from app.core.security import Principal
from app.main import app

FORBIDDEN_FIELDS = {"cpf", "cnpj", "nome_completo", "numero_conta", "saldo", "senha"}

def test_openapi_contract_and_no_pii_schemas(fake_model) -> None:
    app.dependency_overrides[get_model] = lambda: fake_model
    app.dependency_overrides[get_current_principal] = lambda: Principal(sub="svc-test")
    try:
        with TestClient(app) as client:
            res = client.get("/openapi.json")
        assert res.status_code == 200 and res.json()["paths"]
        for schema in res.json().get("components", {}).get("schemas", {}).values():
            leaked = set(schema.get("properties", {})) & FORBIDDEN_FIELDS
            assert not leaked, f"Forbidden PII exposed: {leaked}"
    finally:
        app.dependency_overrides.clear()
```

## Production `Dockerfile`
```dockerfile
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.6 /uv /usr/local/bin/uv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1
WORKDIR /srv/app
RUN groupadd --system app && useradd --system --gid app --home /srv/app app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY --chown=app:app app ./app
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"
CMD ["/srv/app/.venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
```
