---
name: fastapi-service
description: Build, harden and serve Python HTTP APIs with FastAPI - Pydantic v2 schemas, pydantic-settings, Depends, lifespan-loaded ML models, SQLAlchemy 2.x sessions, auth, PII-safe logs, tests, Docker. Use when creating or changing a FastAPI app, an ML inference endpoint or a data API: "criar API", "servir modelo", "endpoint FastAPI", "colocar modelo em produção".
---

# FastAPI service

Professional defaults for FastAPI services in a bank (personal and financial data, LGPD, bank secrecy - LC 105/2001). Apply every rule by default; deviate only with a written reason in the handoff.

Before writing code, read the project's pinned versions (`pyproject.toml`, `uv.lock`, `requirements*.txt`) and adapt the advice below to them. If nothing is pinned, start from the versions in the last line.

Details live in:
- [references/project-layout.md](references/project-layout.md) - layout, config, DI, DB sessions, errors, logging, tests, Docker.
- [references/ml-serving.md](references/ml-serving.md) - model loading, input contract, version endpoint, batching, sync vs async.
- [references/security-checklist.md](references/security-checklist.md) - auth, CORS, PII, headers, limits, review checklist.

## Hard rules

1. **Every request body and every response has a Pydantic v2 model.** Declare the return type (or `response_model`) on every path operation; never return raw `dict`s, ORM objects or DataFrames. Response models expose only allowed fields - this is the PII filter.
2. **Input models are strict.** `model_config = ConfigDict(extra="forbid")`, `Field(...)` constraints (`ge`, `le`, `min_length`, `max_length`, `pattern`), `Literal`/`Enum` for categories. Use `strict=True` where coercion would hide bugs (IDs, flags).
3. **Config comes from the environment via pydantic-settings.** No secrets, URLs with passwords, tokens or keys in code, tests, notebooks, Dockerfiles or `.env` files committed to git. Secrets are `SecretStr`. Ship a `.env.example` with placeholder values only.
4. **Heavy resources load once in `lifespan`** (model, DB engine, HTTP clients) and are closed after `yield`. Never load a model or create an engine per request. `@app.on_event` is deprecated - do not use it.
5. **Never block the event loop.** Blocking work (pandas, scikit-learn, joblib, sync DB drivers, `requests`, file I/O) goes in a plain `def` endpoint/dependency or via `run_in_threadpool`. `async def` only when everything awaited inside is truly async.
6. **One DB session per request** via a `yield` dependency; commit/rollback explicitly; never share a session across requests or threads. Parameterised queries only - never f-string SQL.
7. **Dependencies are injected with `Annotated[T, Depends(...)]`**, so tests replace them with `app.dependency_overrides`. No module-level singletons reached from inside endpoints.
8. **Errors are deliberate.** Expected failures raise `HTTPException` (or domain exceptions mapped by handlers) with a stable, non-sensitive message. Unhandled exceptions return a generic 500 with a request id - never a stack trace, SQL, file path or input echo.
9. **Inference endpoints validate against the training contract**: same feature names, types, order and plausible ranges; reject (422) instead of silently imputing. Expose `GET /model/version` with model version and training-data hash.
10. **Auth on every non-health endpoint.** OAuth2/JWT (PyJWT) or API key in a header, keys from env, compared with `secrets.compare_digest`. CORS is an explicit allow-list - never `allow_origins=["*"]` with credentials.
11. **No PII or secrets in logs, traces, errors, OpenAPI examples or test fixtures.** No CPF, nome, conta, agência, saldo, tokens, `Authorization` headers or raw bodies. Log request id, route, status, latency, model version, counts. Follow the data-handling rules in `.claude/agents/data-scientist.md`.
12. **`/health` (liveness) and `/ready` (readiness)** exist, need no auth, and leak nothing beyond status. `/ready` fails until the model and DB are actually usable.
13. **Writes to real systems** (production DBs, shared buckets, deploys, real endpoints with side effects) need the user's explicit approval. Development uses local/test databases and read-only credentials.
14. **Tooling:** uv for env and deps, `pyproject.toml`, ruff for lint and format, type hints everywhere checked by mypy or pyright, pytest. No `pip install` into the global interpreter.

## Workflow

1. **Frame.** Write down: consumers, endpoints (method, path, request, response, status codes), auth mode, data sources, latency/throughput target, which data is personal. If any of this is unknown, ask before coding.
2. **Check the stack.** Read pinned versions; run `uv sync`. New project: `uv init --app`, then `uv add "fastapi[standard]" pydantic-settings` (+ `sqlalchemy`, a driver, `pyjwt` as needed) and `uv add --dev pytest ruff mypy httpx`.
3. **Lay out the project** as in [references/project-layout.md](references/project-layout.md): `app/main.py`, `app/core/config.py`, `app/api/routers/`, `app/schemas/`, `app/services/`, `app/db/`, `tests/`.
4. **Settings first.** `app/core/config.py` with a `BaseSettings` class and a cached `get_settings()`; fill `.env.example`; confirm `.env` is in `.gitignore`.
5. **Schemas next.** Request/response models with constraints and examples using fake data only (CPF `000.000.000-00`, names like `Cliente Exemplo`).
6. **Lifespan.** Load model artifacts, create engine/pools and HTTP clients; store on `app.state`; close after `yield`.
7. **Dependencies.** `get_settings`, `get_session`, `get_model`, `get_current_principal` - each typed with `Annotated`.
8. **Services.** Business and inference logic in plain functions/classes under `app/services/`, no FastAPI imports, unit-testable.
9. **Routers.** Thin: validate (via schemas), call a service, return a response model. Choose `def` vs `async def` per rule 5. Set `status_code`, `responses`, `tags`, `summary`.
10. **Errors and observability.** Exception handlers (problem-details style JSON), request-id middleware, structured logging with a PII-free field set, `/health`, `/ready`.
11. **Security pass.** Walk [references/security-checklist.md](references/security-checklist.md) item by item.
12. **Tests.** Unit tests for services; API tests with `TestClient` (or `httpx.AsyncClient` + `ASGITransport` for async tests) and `dependency_overrides` for DB/model/auth; validation tests (422 cases, extra fields, out-of-range); an OpenAPI contract test; a test that fails if a forbidden field appears in a response.
13. **Run it for real** and capture the evidence listed in Proof.
14. **Container (if requested).** Slim base, uv, non-root user, `HEALTHCHECK`, no secrets in layers - see [references/project-layout.md](references/project-layout.md).
15. **Hand off** with the Proof outputs, the pinned versions used, and open risks.

### Minimal skeleton

```python
# app/main.py
from contextlib import asynccontextmanager
from typing import Annotated
from fastapi import Depends, FastAPI, Request
from app.core.config import Settings, get_settings
from app.services.model import load_model, ModelBundle

@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    app.state.model = load_model(settings.model_path)  # once per worker
    yield
    app.state.model = None

app = FastAPI(title="scoring-api", version="1.0.0", lifespan=lifespan)

def get_model(request: Request) -> ModelBundle:
    return request.app.state.model

ModelDep = Annotated[ModelBundle, Depends(get_model)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
```

```python
# app/schemas/scoring.py
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

class ScoreRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    renda_mensal: float = Field(ge=0, le=1_000_000)
    idade: int = Field(ge=18, le=120, strict=True)
    tipo_conta: Literal["corrente", "poupanca", "salario"]

class ScoreResponse(BaseModel):
    score: float = Field(ge=0, le=1)
    model_version: str
```

```python
# app/api/routers/scoring.py  - sync def: sklearn predict is blocking
@router.post("/score", response_model=ScoreResponse)
def score(body: ScoreRequest, model: ModelDep, _: PrincipalDep) -> ScoreResponse:
    return predict_one(model, body)
```

## Proof

Run from the project root (PowerShell shown; bash equivalents are the same commands). Paste the real output - summaries, not data rows.

```powershell
uv sync --locked                      # env matches the lockfile
uv run ruff format --check .
uv run ruff check .
uv run mypy app                       # or: uv run pyright
uv run pytest -q                      # all green; with --cov=app if coverage is required
```

Then the live check:

```powershell
# terminal 1
uv run fastapi run app/main.py --port 8000      # or: uv run uvicorn app.main:app --port 8000
# terminal 2
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:8000/ready
$h = @{ "X-API-Key" = $env:API_KEY }
Invoke-RestMethod http://127.0.0.1:8000/model/version -Headers $h
Invoke-RestMethod http://127.0.0.1:8000/score -Method Post -Headers $h -ContentType "application/json" `
  -Body '{"renda_mensal": 5000, "idade": 35, "tipo_conta": "corrente"}'
# negative cases: expect 401 without key, 422 with an extra field or out-of-range value
curl.exe -s -o NUL -w "%{http_code}`n" -X POST http://127.0.0.1:8000/score -H "Content-Type: application/json" -d '{}'
(Invoke-WebRequest http://127.0.0.1:8000/openapi.json).StatusCode   # 200; /docs renders
```

Evidence checklist:
- [ ] ruff format, ruff check, mypy/pyright: zero findings (or each one justified).
- [ ] pytest: pass count shown, no skipped tests hiding failures.
- [ ] Live call output for `/health`, `/ready`, `/model/version` and one real request with synthetic input.
- [ ] Negative cases: 401/403 without credentials, 422 on bad input.
- [ ] `/openapi.json` returns 200 and every operation has typed request/response schemas.
- [ ] Logs from the live run shown and free of PII, tokens and bodies.
- [ ] Same input twice gives the same prediction (deterministic model, fixed seeds in training/tests).
- [ ] For DB endpoints: the query plan (`EXPLAIN`) for the hot query, and row counts - not rows.

## Anti-patterns

- `async def` endpoint calling `model.predict`, `pd.read_sql`, `requests.get` or a sync DB driver - freezes every request on the worker.
- Loading `joblib.load(...)` or `create_engine(...)` inside the endpoint or at import time of a router.
- Returning ORM objects, DataFrames or `dict` without a response model - leaks columns such as CPF or saldo.
- `extra="allow"` (or default ignore) on inference inputs; silent `fillna` for missing features.
- `allow_origins=["*"]` together with `allow_credentials=True`; auth "to be added later".
- Logging `request.body()`, headers, query strings with identifiers, or full exception reprs with input values.
- Secrets in `config.py` defaults, `docker-compose.yml`, Dockerfile `ENV`, or committed `.env`.
- `@app.on_event("startup")`, global mutable model variables, Pydantic v1 APIs (`.dict()`, `class Config`, `orm_mode`, `validator`).
- One global `Session` shared across requests; string-formatted SQL.
- Tests that hit the real database or real model service instead of `dependency_overrides`; fixtures with real customer rows.
- `--reload` or `fastapi dev` in production; running the container as root.
- Catch-all `except Exception: return {"error": str(e)}` - leaks internals and returns 200.

Checked against: FastAPI 0.165, Pydantic 2.14, pydantic-settings 2.16, SQLAlchemy 2.1 (2.0 patterns still valid), Uvicorn 0.55, PyJWT 2.x, Python 3.11-3.14 (checked 2026-12-01). Always prefer the project's pinned versions.
