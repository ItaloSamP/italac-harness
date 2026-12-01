# Brazilian Banking & Public Data in pandas

Always read Brazilian identifiers as `"string"` — never integer or float (leading zeros vanish; 14-digit IDs lose float precision or contain letters).

## 1. CSV Encoding & Delimiter Detection

Inspect raw header bytes only (never print data rows). Prefer `cp1252` over `latin-1` on Brazilian Windows/bank exports so `R$`, en-dashes, and accented characters in `0x80..0x9F` decode properly:

```python
from pathlib import Path

def sniff_csv_dialect(path: str | Path) -> tuple[str, str]:
    raw = Path(path).open("rb").readline()[:4096]
    if raw.startswith(b"\xef\xbb\xbf"):
        enc = "utf-8-sig"
    else:
        try:
            raw.decode("utf-8")
            enc = "utf-8"
        except UnicodeDecodeError:
            enc = "cp1252"  # superset of latin-1 printable characters on Windows exports
    sep = ";" if raw.count(b";") >= raw.count(b",") else ","
    return enc, sep
```

## 2. CPF & CNPJ Storage and Normalization (Alphanumeric CNPJ Ready)

Starting **July 2026** (IN RFB 2.229/2024), newly issued CNPJs use `[0-9A-Z]` in the first 12 positions and `[0-9]` in the 2 check digits (`XX.XXX.XXX/XXXX-DD`). Legacy numeric CNPJs remain valid. Do **not** strip `[A-Z]` with `\D` on CNPJ columns:

```python
def clean_cpf(s: pd.Series) -> pd.Series:
    return s.astype("string").str.replace(r"\D", "", regex=True).str.zfill(11)

def clean_cnpj(s: pd.Series) -> pd.Series:
    return s.astype("string").str.upper().str.replace(r"[^0-9A-Z]", "", regex=True).str.zfill(14)
```

## 3. Vectorized Check-Digit Validation (CPF & Numeric/Alphanumeric CNPJ)

RFB computes CNPJ check digits via `ord(ch) - 48` across `[0-9A-Z]` (`'0'->0`, `'A'->17`, `'Z'->42`) with Modulo 11 weights — one vectorized routine validates both legacy numeric and July 2026 alphanumeric CNPJs:

```python
import numpy as np

def is_valid_cpf(s: pd.Series) -> pd.Series:
    norm = s.astype("string")
    ok = norm.str.fullmatch(r"\d{11}") & ~norm.str.fullmatch(r"(\d)\1{10}")
    out = pd.Series(False, index=s.index, dtype="boolean")
    out[s.isna()] = pd.NA
    idx = ok.fillna(False)
    if not idx.any():
        return out
    d = np.frombuffer("".join(norm[idx]).encode("ascii"), dtype=np.uint8).reshape(-1, 11).astype(np.int32) - 48
    r1 = (d[:, :9] @ np.arange(10, 1, -1)) % 11
    dv1 = np.where(r1 < 2, 0, 11 - r1)
    r2 = (d[:, :10] @ np.arange(11, 1, -1)) % 11
    dv2 = np.where(r2 < 2, 0, 11 - r2)
    out.loc[idx] = (d[:, 9] == dv1) & (d[:, 10] == dv2)
    return out

def is_valid_cnpj(s: pd.Series) -> pd.Series:
    norm = s.astype("string").str.upper()
    ok = norm.str.fullmatch(r"[0-9A-Z]{12}\d{2}") & ~norm.str.fullmatch(r"(.)\1{13}")
    out = pd.Series(False, index=s.index, dtype="boolean")
    out[s.isna()] = pd.NA
    idx = ok.fillna(False)
    if not idx.any():
        return out
    v = np.frombuffer("".join(norm[idx]).encode("ascii"), dtype=np.uint8).reshape(-1, 14).astype(np.int32) - 48
    w1 = np.array([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], dtype=np.int32)
    w2 = np.array([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], dtype=np.int32)
    r1 = (v[:, :12] @ w1) % 11
    dv1 = np.where(r1 < 2, 0, 11 - r1)
    r2 = (v[:, :13] @ w2) % 11
    dv2 = np.where(r2 < 2, 0, 11 - r2)
    out.loc[idx] = (v[:, 12] == dv1) & (v[:, 13] == dv2)
    return out
```

## 4. LGPD Masking & HMAC-SHA256 Pseudonymization

Never use plain unsalted SHA-256 on CPFs (`10^11` values are brute-forced in minutes). Use display masking (`***.456.789-**`) for redacted documentation examples and keyed HMAC-SHA256 from an environment secret for joinable pseudonyms:

```python
import hashlib, hmac, os

def mask_cpf(s: pd.Series) -> pd.Series:
    c = clean_cpf(s)
    return "***." + c.str[3:6] + "." + c.str[6:9] + "-**"

def mask_cnpj(s: pd.Series) -> pd.Series:
    c = clean_cnpj(s)
    return "**." + c.str[2:5] + "." + c.str[5:8] + "/" + c.str[8:12] + "-**"

def pseudonymize_id(s: pd.Series, env_var: str = "PII_HMAC_KEY") -> pd.Series:
    key = os.environ[env_var].encode("utf-8")
    uniq = s.dropna().astype("string").unique()
    lut = {val: hmac.digest(key, val.encode("utf-8"), hashlib.sha256).hex() for val in uniq}
    return s.astype("string").map(lut).astype("string")
```

## 5. BRL Currency Strings (`R$ 1.234,56`)

Strip currency symbols, non-breaking spaces, and thousands dots; convert accounting parentheses `(1.234,56)` to negatives; and always report coerced `NaN` counts:

```python
def parse_brl(s: pd.Series) -> pd.Series:
    was_na = s.isna()
    norm = (
        s.astype("string")
        .str.strip()
        .str.replace(r"^\((.*)\)$", r"-\1", regex=True)
        .str.replace(r"[R$\s\u00a0.]", "", regex=True)
        .str.replace(",", ".", regex=False)
    )
    out = pd.to_numeric(norm, errors="coerce").astype("Float64")
    coerced = int((out.isna() & ~was_na).sum())
    if coerced:
        raise ValueError(f"parse_brl coerced {coerced} non-null values to <NA>")
    return out
```

For exact cent-level ledger reconciliation, multiply by 100 via `Decimal` or parse integer centavos directly into `"Int64"`.

## 6. `dd/mm/yyyy` Dates & `America/Sao_Paulo` Historical DST

Always supply `format=` and count coerced `NaT`s. Brazil observed DST (*horário de verão*) until February 2019 — naive local midnight/1am timestamps around Oct/Nov spring-forward are **nonexistent**, and around Feb fall-back are **ambiguous**:

```python
def parse_br_datetime(s: pd.Series, fmt: str = "%d/%m/%Y %H:%M:%S") -> pd.Series:
    was_na = s.isna()
    dt = pd.to_datetime(s, format=fmt, errors="coerce")
    bad = int((dt.isna() & ~was_na).sum())
    assert bad == 0, f"unparseable datetimes: {bad}"
    return dt.dt.tz_localize("America/Sao_Paulo", ambiguous="NaT", nonexistent="shift_forward")
```

For date-only columns (`%d/%m/%Y`), keep midnight naive or Arrow `date32[day]` rather than localizing midnight into nonexistent DST transitions. For UTC inputs, call `.dt.tz_convert("America/Sao_Paulo")`, never `tz_localize`.

## 7. CEP & IBGE 7-Digit Municipality Codes

Keep both as zero-padded strings — casting CEP to integer corrupts every Greater São Paulo address (`01000-000` to `09999-999`):

```python
df = df.assign(
    cep=lambda d: d["cep"].astype("string").str.replace(r"\D", "", regex=True).str.zfill(8),
    cod_ibge=lambda d: d["cod_ibge"].astype("string").str.strip().str.zfill(7),
    cod_uf=lambda d: d["cod_ibge"].astype("string").str.strip().str.zfill(7).str[:2],
)
assert df["cep"].dropna().str.fullmatch(r"\d{8}").all(), "invalid CEP"
assert df["cod_ibge"].dropna().str.fullmatch(r"\d{7}").all(), "invalid 7-digit IBGE code"
```

When joining legacy 6-digit public datasets (e.g., DATASUS omits the 7th check digit), match on `df["cod_ibge"].str[:6]` explicitly.
