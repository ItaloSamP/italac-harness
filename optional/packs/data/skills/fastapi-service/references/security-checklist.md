# Bank-Grade Security Checklist (LGPD & LC 105/2001)

Apply every control below before exposing an internal or external FastAPI service handling personal (LGPD — Lei 13.709/2018) or bank-secrecy (LC 105/2001) data.

## Authentication: OAuth2/JWT (`PyJWT`) & API Keys

Require authentication on every route except `GET /health` and `GET /ready`. Pin allowed JWT algorithms, issuer, and audience explicitly; compare static service-to-service API keys in constant time with `secrets.compare_digest`.

```python
# app/core/security.py
from dataclasses import dataclass
import secrets
import jwt
from fastapi import Depends, HTTPException, Security, status
from fastapi.security import APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer
from app.core.config import Settings, get_settings

bearer_scheme = HTTPBearer(auto_error=False)
api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)

@dataclass(frozen=True, slots=True)
class Principal:
    sub: str
    scopes: tuple[str, ...] = ()

def get_current_principal(
    bearer: HTTPAuthorizationCredentials | None = Security(bearer_scheme),
    api_key: str | None = Security(api_key_header),
    settings: Settings = Depends(get_settings),
) -> Principal:
    if bearer and bearer.credentials:
        try:
            claims = jwt.decode(
                bearer.credentials,
                settings.jwt_public_key.get_secret_value(),
                algorithms=["RS256"],
                audience=settings.jwt_audience,
                issuer=settings.jwt_issuer,
                options={"require": ["exp", "iat", "iss", "aud", "sub"]},
            )
            scopes = tuple(str(claims.get("scope", "")).split())
            return Principal(sub=str(claims["sub"]), scopes=scopes)
        except jwt.PyJWTError as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token") from exc

    if api_key and secrets.compare_digest(api_key, settings.api_key.get_secret_value()):
        return Principal(sub="api-key-client")

    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing or invalid credentials")
```

## CORS, payload limits & security headers

- Restrict CORS to explicit origins from `Settings.cors_origins`; never combine `allow_origins=["*"]` with `allow_credentials=True`.
- Reject oversized payloads early (`413 Payload Too Large`) before JSON parsing, and set strict response headers. Disable `GET /docs`, `GET /redoc`, and `GET /openapi.json` in `prod` (`docs_url=None if settings.env == "prod" else "/docs"`).

```python
# app/core/hardening.py
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

MAX_BODY_BYTES = 256 * 1024  # 256 KiB ceiling; tighten per service

def register_hardening(app: FastAPI, cors_origins: list[str]) -> None:
    if cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=cors_origins,
            allow_credentials=False,
            allow_methods=["GET", "POST"],
            allow_headers=["Authorization", "Content-Type", "X-API-Key", "X-Request-ID"],
        )

    @app.middleware("http")
    async def body_limit_and_headers(request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length and int(content_length) > MAX_BODY_BYTES:
            return JSONResponse(status_code=413, content={"title": "Payload Too Large", "status": 413})
        body = await request.body()
        if len(body) > MAX_BODY_BYTES:
            return JSONResponse(status_code=413, content={"title": "Payload Too Large", "status": 413})
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
        return response
```

- Enforce per-IP and per-principal rate limits at the API gateway / ingress (`429 Too Many Requests` with `Retry-After`) and cap batch list sizes in Pydantic (`Field(max_length=500)`).

## PII & bank-secrecy protection (LGPD / LC 105/2001)

Follow the data-handling rules in `.claude/agents/data-scientist.md`:

- **Response allow-listing**: return explicit Pydantic response schemas; never return ORM rows, `dict`, or `DataFrame` records that could leak `cpf`, `cnpj`, `nome`, `agencia`, `conta`, `cartao`, or `saldo`.
- **Zero PII in 422/500 responses**: strip `"input"` and `"ctx"` values in a custom `RequestValidationError` handler so rejected customer fields are never echoed to callers or APM tools.
- **Zero PII in logs & OpenAPI**: never log `request.body()`, query strings with identifiers, `Authorization`, or `X-API-Key`. Populate `json_schema_extra` examples with synthetic placeholders only (`000.000.000-00`, `Cliente Exemplo`).

## Dependency audit & pre-release checklist

Run dependency vulnerability checks alongside tests in CI:

```powershell
uv lock --check
uv run pip-audit                      # or: uv pip audit (when available in your uv version)
```

Review gate before merge/deploy:
- [ ] Every non-health route injects `PrincipalDep` and enforces scope/tenant checks (`401`/`403` tested).
- [ ] Secrets use `SecretStr`; `git grep` shows zero keys, passwords, or `.env` files tracked.
- [ ] `RequestValidationError` and `Exception` handlers omit `"input"`, stack traces, SQL, and file paths.
- [ ] `MAX_BODY_BYTES`, `Field(max_length=...)`, and gateway rate limits are configured.
- [ ] Security headers (`no-store`, `nosniff`, `DENY`, `HSTS`) verified on live responses; interactive docs disabled in `prod`.
- [ ] `pip-audit` / `uv pip audit` reports zero unmitigated CVEs on locked runtime dependencies.
