# Safe Handoff Recipes ("Como me fornecer com seguranca")

Use these copy-paste local recipes whenever an AI agent lacks access to a bank database, file, credential or error log, or **must not** see real customer data under **LC 105/2001**, **LGPD (Lei 13.709/2018)**, **CMN 4.893/2021** and **PCI-DSS v4.0.1**.

## 1. Agent Response Template ("Como me fornecer com seguranca")

When raw data, credentials or unredacted logs are requested or needed, stop and reply with:

> **Como me fornecer com seguranca**
>
> Por sigilo bancario (LC 105/2001), LGPD e CMN 4.893/2021, **nao cole** linhas reais de clientes, CPF/CNPJ, conta/agencia, chaves Pix, dados de cartao, credenciais ou stacktraces sem mascarar neste chat.
>
> Para que eu escreva o codigo/SQL/modelo com precisao, rode localmente uma das opcoes abaixo e me envie apenas a saida segura:
> 1. **Metadados da tabela (SQL):** rode a consulta de `INFORMATION_SCHEMA` / `ALL_TAB_COLUMNS` / `sys.columns` e cole o resultado (apenas nomes e tipos de colunas).
> 2. **Perfil seguro + base sintetica (Python local):** rode `profile_and_synth.py` offline e me envie o JSON de metadados (sem nenhum valor real) ou a amostra sintetica gerada.
> 3. **Credenciais:** configure em `.env` (no `.gitignore`) ou `$env:VAR` no PowerShell; apenas me informe o **nome** da variavel de ambiente.
> 4. **Erro / stacktrace:** passe o log pelo redator local antes de colar aqui.

---

## 2. Schema-Only SQL Queries (Zero Data Rows)

### PostgreSQL / Snowflake / BigQuery / ANSI (`INFORMATION_SCHEMA.COLUMNS`)

```sql
SELECT
    table_schema,
    table_name,
    ordinal_position,
    column_name,
    data_type,
    is_nullable,
    character_maximum_length,
    numeric_precision,
    numeric_scale
FROM information_schema.columns
WHERE table_schema = 'analytics'          -- replace with your schema
  AND table_name IN ('fct_transacoes_pix', 'dim_cliente')
ORDER BY table_name, ordinal_position;
```

### Oracle (`ALL_TAB_COLUMNS` + `ALL_COL_COMMENTS`)

```sql
SELECT
    c.owner            AS table_schema,
    c.table_name,
    c.column_id        AS ordinal_position,
    c.column_name,
    c.data_type,
    c.nullable         AS is_nullable,
    c.data_length,
    c.data_precision,
    c.data_scale,
    m.comments
FROM all_tab_columns c
LEFT JOIN all_col_comments m
  ON m.owner = c.owner
 AND m.table_name = c.table_name
 AND m.column_name = c.column_name
WHERE c.owner = 'DW_BRB_FLA'              -- uppercase Oracle owner
  AND c.table_name IN ('FCT_PIX', 'DIM_CONTA')
ORDER BY c.table_name, c.column_id;
```

### SQL Server (`sys.columns` + `sys.types`)

```sql
SELECT
    s.name             AS table_schema,
    t.name             AS table_name,
    c.column_id        AS ordinal_position,
    c.name             AS column_name,
    ty.name            AS data_type,
    c.is_nullable,
    c.max_length,
    c.precision,
    c.scale
FROM sys.columns c
JOIN sys.tables  t  ON t.object_id = c.object_id
JOIN sys.schemas s  ON s.schema_id = t.schema_id
JOIN sys.types   ty ON ty.user_type_id = c.user_type_id
WHERE s.name = 'dbo'                      -- replace with your schema
  AND t.name IN ('fct_cartao', 'dim_cliente')
ORDER BY t.name, c.column_id;
```

---

## 3. Local Offline Python Schema + Synthetic-Fixture Generator

Run this script **locally inside the bank workstation**. It inspects a CSV or Parquet file without emitting any real cell values, exact min/max VIP outliers, or category labels that could leak customer identities.

- Emits `safe_profile.json`: column names, dtypes, null %, **order-of-magnitude bounds** (`10^k` for numerics), **cardinality buckets** (`constant`, `low_<20`, `medium_20_1k`, `high_>1k`), and month-level date span (`YYYY-MM`).
- Emits `synthetic_fixture.parquet` (200 seeded fake rows) so the AI agent can build and test transformations safely.

```python
"""Offline safe profiler + synthetic fixture generator (zero real values emitted)."""
from __future__ import annotations

import json
import math
import pathlib
import sys
import numpy as np
import pandas as pd

SEED = 42
SENSITIVE_NAME_HINTS = (
    "cpf", "cnpj", "nome", "name", "email", "mail", "tel", "fone", "cel",
    "conta", "agencia", "pix", "pan", "cartao", "card", "cvv", "endereco",
    "logradouro", "cep", "rg", "pass", "token", "secret",
)


def _oom_bucket(val: float) -> str:
    if pd.isna(val) or not math.isfinite(val):
        return "na"
    if val == 0:
        return "0"
    sign = "-" if val < 0 else "+"
    exp = int(math.floor(math.log10(abs(val))))
    return f"{sign}1e{exp}"


def _cardinality_bucket(nunique: int) -> str:
    if nunique <= 1:
        return "constant"
    if nunique < 20:
        return "low (<20)"
    if nunique <= 1_000:
        return "medium (20-1k)"
    return "high (>1k)"


def build_safe_profile(df: pd.DataFrame) -> dict:
    cols = []
    for col in df.columns:
        s = df[col]
        info: dict[str, object] = {
            "column": str(col),
            "dtype": str(s.dtype),
            "null_pct": round(float(s.isna().mean() * 100), 2),
            "cardinality_bucket": _cardinality_bucket(int(s.nunique(dropna=True))),
            "likely_pii": any(h in str(col).lower() for h in SENSITIVE_NAME_HINTS),
        }
        if pd.api.types.is_numeric_dtype(s) and not pd.api.types.is_bool_dtype(s):
            non_null = s.dropna()
            if len(non_null) >= 20:
                q05, q50, q95 = non_null.quantile([0.05, 0.50, 0.95])
                info["oom_p05_p50_p95"] = [_oom_bucket(q05), _oom_bucket(q50), _oom_bucket(q95)]
        elif pd.api.types.is_datetime64_any_dtype(s):
            non_null = s.dropna()
            if len(non_null) >= 20:
                info["month_span"] = [
                    non_null.min().strftime("%Y-%m"),
                    non_null.max().strftime("%Y-%m"),
                ]
        cols.append(info)
    return {
        "row_count_oom": _oom_bucket(float(len(df))),
        "row_count_exact": int(len(df)),
        "column_count": int(df.shape[1]),
        "columns": cols,
    }


def build_synthetic_fixture(profile: dict, n_rows: int = 200) -> pd.DataFrame:
    rng = np.random.default_rng(SEED)
    data: dict[str, object] = {}
    for meta in profile["columns"]:
        col = str(meta["column"])
        dtype = str(meta["dtype"]).lower()
        null_p = float(meta["null_pct"]) / 100.0
        if meta["likely_pii"]:
            vals = pd.Series([f"SYNTH_{col.upper()}_{i:05d}" for i in range(n_rows)], dtype="string")
        elif "int" in dtype:
            vals = pd.Series(rng.integers(0, 1_000, size=n_rows), dtype="Int64")
        elif "float" in dtype:
            vals = pd.Series(np.round(rng.lognormal(mean=4.0, sigma=1.0, size=n_rows), 2), dtype="Float64")
        elif "bool" in dtype:
            vals = pd.Series(rng.choice([True, False], size=n_rows), dtype="boolean")
        elif "datetime" in dtype:
            days = rng.integers(0, 365, size=n_rows)
            vals = pd.to_datetime("2025-01-01") + pd.to_timedelta(days, unit="D")
        else:
            k = 5 if meta["cardinality_bucket"] == "low (<20)" else 25
            vals = pd.Series([f"CAT_{i}" for i in rng.integers(0, k, size=n_rows)], dtype="string")
        if null_p > 0:
            mask = rng.random(n_rows) < min(null_p, 0.95)
            vals = vals.mask(mask)
        data[col] = vals
    return pd.DataFrame(data)


if __name__ == "__main__":
    src = pathlib.Path(sys.argv[1])
    df = pd.read_parquet(src) if src.suffix.lower() == ".parquet" else pd.read_csv(src, sep=";", decimal=",", low_memory=False)
    profile = build_safe_profile(df)
    pathlib.Path("safe_profile.json").write_text(json.dumps(profile, indent=2), encoding="utf-8")
    build_synthetic_fixture(profile).to_parquet("synthetic_fixture.parquet", index=False)
    print("Wrote safe_profile.json and synthetic_fixture.parquet (zero real values).")
```

---

## 4. Safe Credential Injection (`.env` / PowerShell)

Never paste passwords, tokens, DSNs or salts into chat, notebooks or git.

### Local `.env` (must be in `.gitignore`)

```dotenv
# .env — NEVER COMMIT; restrict NTFS ACL to current user only
DB_READONLY_URI=postgresql+psycopg://ds_readonly:REPLACE_ME@db-ro.internal:5432/brb_fla?sslmode=require
PSEUDO_SALT=REPLACE_WITH_64_HEX_CHARS_FROM_SECRETS_TOKEN_HEX_32
```

Generate a 256-bit salt locally (never paste the output into chat):

```powershell
uv run python -c "import secrets; print(secrets.token_hex(32))"
```

Load safely in Python with `python-dotenv` (and never log the value):

```python
import os
from dotenv import load_dotenv

load_dotenv(override=False)
db_uri = os.environ["DB_READONLY_URI"]  # KeyError if unset; never print(db_uri)
```

### PowerShell session-only environment variables (Windows)

```powershell
# Prompt without echoing to terminal history or screen:
$sec = Read-Host "DB_READONLY_URI (read-only role)" -AsSecureString
$env:DB_READONLY_URI = [System.Net.NetworkCredential]::new("", $sec).Password
Remove-Variable sec

# Verify variable is set WITHOUT printing its value:
Test-Path Env:DB_READONLY_URI
```

---

## 5. Log & Stacktrace Redactor (Run Before Pasting Errors)

### Python clipboard/stdin redactor (`redact_log.py`)

```python
"""Redact Brazilian PII, card numbers, secrets and internal IPs before sharing logs."""
from __future__ import annotations

import re
import sys

PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("DSN_CRED", re.compile(r"(://[^:\s/@]+:)([^@\s]+)(@)")),
    ("BEARER_JWT", re.compile(r"\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b")),
    ("CNPJ", re.compile(r"\b\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}\b")),
    ("CPF", re.compile(r"\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b")),
    ("PAN_CARD", re.compile(r"\b(?:\d[ -]*?){13,19}\b")),
    ("EMAIL_PIX", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
    ("PHONE_BR", re.compile(r"\b(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?9?\d{4}-?\d{4}\b")),
    ("INTERNAL_IP", re.compile(r"\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\b")),
    ("UUID_PIX", re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")),
]


def redact(text: str) -> str:
    out = text
    for label, pat in PATTERNS:
        if label == "DSN_CRED":
            out = pat.sub(r"\1<REDACTED_PWD>\3", out)
        else:
            out = pat.sub(f"<REDACTED_{label}>", out)
    return out


if __name__ == "__main__":
    sys.stdout.write(redact(sys.stdin.read()))
```

Usage in PowerShell (reads clipboard, writes redacted text back to clipboard):

```powershell
Get-Clipboard | uv run python scripts/redact_log.py | Set-Clipboard
```

### Pure PowerShell one-liner (when Python is unavailable)

```powershell
$t = Get-Clipboard -Raw
$t = $t -replace '(://[^:\s/@]+:)([^@\s]+)(@)', '$1<REDACTED_PWD>$3'
$t = $t -replace '\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b', '<REDACTED_JWT>'
$t = $t -replace '\b\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}\b', '<REDACTED_CNPJ>'
$t = $t -replace '\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b', '<REDACTED_CPF>'
$t = $t -replace '\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b', '<REDACTED_EMAIL>'
$t = $t -replace '\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\b', '<REDACTED_IP>'
$t | Set-Clipboard
```
