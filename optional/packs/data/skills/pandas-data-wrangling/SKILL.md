---
name: pandas-data-wrangling
description: Load, clean, transform, profile and explore tabular data with pandas 3.x - explicit dtypes, Brazilian CSVs, Copy-on-Write-safe chains, validated merges, data-quality checks as code and a written EDA finding. Use when reading CSV/Excel/Parquet/SQL into DataFrames, "limpar base", "tratar dados", "análise exploratória", "EDA", merges/groupby, or pandas memory/performance problems.
---

# pandas data wrangling

Turn raw tables into trustworthy, typed, reproducible DataFrames, and prove it with counts, not vibes.
Data here is bank data (personal and financial, LGPD, bank secrecy - LC 105/2001): follow the data-handling rules in .claude/agents/data-scientist.md at every step.

Deep material:
- [references/eda-checklist.md](references/eda-checklist.md) - the EDA protocol, code and the finding template.
- [references/brazilian-data.md](references/brazilian-data.md) - CPF/CNPJ, masking, BRL currency, dd/mm/yyyy, IBGE codes, encodings.
- [references/scale-and-memory.md](references/scale-and-memory.md) - dtypes for memory, chunks, Parquet, when to switch to polars or DuckDB.

## Hard rules

1. **Check the pinned versions first** (`pyproject.toml`, `uv.lock`, `requirements*.txt`) and write code for *that* pandas. The advice below targets pandas 3.x; on 2.x enable `pd.options.mode.copy_on_write = True` and the same code stays correct.
2. **Never print real rows of personal data.** No `df.head()`, `print(df)`, `df.sample()` or `display()` on tables with CPF, nome, conta, agência, saldo, endereço, telefone, e-mail. Evidence = shapes, counts, null rates, hashes, aggregates, and redacted examples (see references/brazilian-data.md). Notebook outputs count as printing.
3. **Credentials come from environment variables, read-only.** Never hard-code connection strings. Any write to a real system (DB table, shared drive, bucket) needs the user's explicit approval first.
4. **Explicit dtypes on every read.** Pass `dtype=`, `usecols=`, date parsing and locale options. Identifiers (CPF, CNPJ, conta, agência, CEP, IBGE code) are always strings - never int, never float.
5. **No chained assignment.** `df["a"][mask] = x` silently does nothing under Copy-on-Write. Use `df.loc[mask, "a"] = x` or, better, `.assign()` in a chain.
6. **Every merge declares `validate=`** (`"one_to_one"`, `"many_to_one"`, ...) and every non-trivial join checks `indicator=True` counts before the indicator column is dropped.
7. **Row counts are logged before and after every step** that can add or drop rows (filter, merge, dedup, dropna, explode). Unexplained deltas stop the work.
8. **Vectorize.** No `iterrows`/`itertuples` loops and no row-wise `apply(axis=1)` for logic expressible in column operations, `np.where`/`np.select`, `.map`, `.str`/`.dt` accessors or a merge.
9. **Missing values are a decision, not a default.** Never blanket `fillna(0)` / `dropna()`; each column gets a null budget and a documented treatment.
10. **Datetimes are typed and zoned.** Parse with an explicit `format=`; localize naive timestamps to `America/Sao_Paulo` deliberately (`ambiguous=`/`nonexistent=` set, Brazil had DST until 2019); compare zoned to zoned.
11. **Reproducible or it did not happen.** Fixed seeds for any sampling, notebooks pass restart-and-run-all, reusable logic lives in importable modules with tests.
12. **No silent type coercion.** `pd.to_numeric(..., errors="coerce")` / `pd.to_datetime(..., errors="coerce")` must be followed by a count of the values that became NaN/NaT, and that count is reported.

## Workflow

1. **Environment.** Use the project env (`uv sync`); if none, `uv init` + `uv add pandas pyarrow` (+ `uv add --dev pytest ruff pyright`). Run code with `uv run`. Confirm `uv run python -c "import pandas as pd; print(pd.__version__)"`.
2. **Inspect the file before loading it.** Size on disk, encoding and separator from the first bytes - without echoing data rows: `uv run python -c "print(open(r'data\x.csv','rb').read(200).count(b';'))"`. Brazilian exports are usually `sep=";"`, `decimal=","`, `thousands="."`, encoding `utf-8-sig` or `cp1252`/`latin-1`.
3. **Load with an explicit schema.**
   ```python
   df = pd.read_csv(
       path, sep=";", decimal=",", thousands=".", encoding="cp1252",
       usecols=COLS,
       dtype={"cpf": "string", "agencia": "string", "conta": "string",
              "cod_ibge": "string", "segmento": "category", "qtd_produtos": "Int16"},
       parse_dates=["dt_abertura"], date_format="%d/%m/%Y",
   )
   ```
   SQL: `pd.read_sql(query, engine, params=..., dtype=...)` with parametrized queries only, selecting the columns you need. Prefer Parquet for anything you will reread.
4. **Profile the raw frame** (shape, dtypes, nulls, key uniqueness) as aggregates only. Record the baseline row count.
5. **Clean and transform as a chain of small named functions**, each one testable:
   ```python
   clean = (
       raw
       .pipe(log_shape, "raw")
       .rename(columns=str.lower)
       .assign(
           cpf=lambda d: d["cpf"].str.replace(r"\D", "", regex=True).str.zfill(11),
           dt_abertura=lambda d: d["dt_abertura"].dt.tz_localize(
               "America/Sao_Paulo", ambiguous="NaT", nonexistent="shift_forward"),
       )
       .pipe(drop_test_accounts)
       .pipe(log_shape, "after drop_test_accounts")
       .drop_duplicates(subset=["cpf", "conta"])
       .pipe(log_shape, "after dedup")
   )
   ```
   On pandas 3.x `pd.col("x")` can replace `lambda d: d["x"]` inside `.assign()`; keep lambdas if the pinned version is 2.x.
6. **Merge with contracts.**
   ```python
   m = left.merge(right, on="id_cliente", how="left",
                  validate="many_to_one", indicator=True)
   print(m["_merge"].value_counts())        # counts only
   assert len(m) == len(left)               # left join must not fan out
   m = m.drop(columns="_merge")
   ```
7. **Aggregate with named aggregations** and explicit categorical handling:
   ```python
   resumo = df.groupby("segmento", observed=True).agg(
       n_clientes=("id_cliente", "nunique"),
       saldo_mediano=("saldo", "median"),
       pct_inadimplente=("inadimplente", "mean"),
   )
   ```
8. **Validate as code** (step 9 checks below, or a pandera schema) at the boundary: after load and before anything is saved or modelled.
9. **EDA** following references/eda-checklist.md; end with a short written finding (5-10 bullets: data, coverage, quality issues, leakage suspects, open questions).
10. **Persist** intermediate results as Parquet (`df.to_parquet(path, index=False)`) under a git-ignored data dir; never commit data files.
11. **Move logic out of notebooks** into `src/<pkg>/` modules; the notebook only orchestrates and plots aggregates. Add tests for every cleaning function with synthetic, fake data.

## Data-quality checks as code

Minimum set, run at load and before save:

```python
def check(df: pd.DataFrame, *, key: list[str], null_budget: dict[str, float]) -> pd.DataFrame:
    assert not df.duplicated(subset=key).any(), f"duplicate keys: {df.duplicated(subset=key).sum()}"
    rates = df[list(null_budget)].isna().mean()
    over = rates[rates > pd.Series(null_budget)]
    assert over.empty, f"null budget exceeded: {over.round(4).to_dict()}"
    assert df["cpf"].str.fullmatch(r"\d{11}").all(), "malformed CPF present"
    assert df["saldo"].between(-1e9, 1e10).all(), "saldo out of range"
    return df
```

- Key uniqueness, null budget per column, value ranges, allowed category sets, referential integrity (keys present in the dimension table), temporal coverage (min/max date, no missing months).
- pandera (optional, if in the project): `import pandera.pandas as pa`, declare a `DataFrameSchema`/`DataFrameModel` with `unique=`, `nullable=`, `pa.Check.in_range`, and call `schema.validate(df, lazy=True)` to collect all failures at once. Failure reports contain row values - report counts and check names, not `failure_cases` rows with personal data.

Helper used in chains:

```python
import logging
log = logging.getLogger(__name__)

def log_shape(df: pd.DataFrame, step: str) -> pd.DataFrame:
    log.info("%s: %d rows x %d cols", step, *df.shape)
    return df
```

## pandas 3.x behaviour to rely on

- **Copy-on-Write is the only mode**: every indexing result behaves like a copy; `SettingWithCopyWarning` is gone; defensive `.copy()` is unnecessary except to free memory from a large parent.
- **Default string dtype `str`** (PyArrow-backed when `pyarrow` is installed): text columns are no longer `object`. Use `pd.api.types.is_string_dtype`, not `dtype == object`. Install `pyarrow`.
- **Nullable dtypes**: `Int64`/`Int16`, `Float64`, `boolean`, `string` keep integers integer when nulls appear. Use them for integer and flag columns with gaps; `dtype_backend="pyarrow"` on readers gives Arrow types end to end.
- **Datetime resolution is inferred** (not always `ns`): do not assume `datetime64[ns]` in asserts; compare with `pd.api.types.is_datetime64_any_dtype`.
- **`groupby(..., observed=True)`** is the default for categoricals; pass it explicitly anyway for 2.x compatibility.
- Use `category` for low-cardinality text (segmento, UF, produto) - large memory win and fixed allowed values; set `pd.CategoricalDtype(categories=..., ordered=...)` explicitly when order matters (rating bands).

## Scale: when pandas is the wrong tool

- Fits comfortably in RAM (rule of thumb: data under ~1/5 of free memory after typing): pandas.
- Larger, or heavy group-bys/joins on many GB: polars lazy (`pl.scan_parquet(...)...collect()`) or DuckDB SQL directly over Parquet/CSV (`duckdb.sql("SELECT ... FROM 'x.parquet'")`), then hand a small aggregated result to pandas (`.to_pandas()` / `.df()`).
- Data already in the warehouse: aggregate in SQL there; pull only the result. Details in references/scale-and-memory.md.

## Notebook hygiene

- Restart kernel and run all before sharing or concluding; a result that only exists in a dirty kernel is not a result.
- No hidden state: no cells out of order, no variables defined in deleted cells, imports at the top.
- Strip outputs before committing (outputs can hold personal data): `uvx nbstripout --install` in the repo, and check `git diff` shows no output blobs.
- Parameters (paths, dates, seeds) in one top cell; secrets never in the notebook.

## Anti-patterns

- `df.head()` / `print(df)` / `df.sample(5)` on personal data, in chat, logs or committed notebook output.
- Reading CPF/CNPJ/conta as numbers (lost leading zeros, float `1.23e+10`), or letting pandas infer dtypes on a 2 GB CSV.
- `encoding="utf-8"` by default on government/bank exports, then "fixing" mojibake by hand.
- `df[df.x > 0]["y"] = 1` (chained assignment) or sprinkling `.copy()` to silence warnings.
- `merge` without `validate=` and without checking the row count afterwards (silent fan-out duplicates money).
- `iterrows()`/`apply(axis=1)` for arithmetic or conditionals.
- `fillna(0)` on balances or `dropna()` on the whole frame with no count reported.
- `pd.to_datetime(s)` without `format=` on dd/mm/yyyy strings (day and month swap when day <= 12).
- Mixing naive and aware datetimes, or localizing UTC timestamps as if they were local.
- Features computed with information from after the prediction date (target leakage) left unflagged.
- `inplace=True` (no benefit, breaks chains) and growing a DataFrame row by row in a loop (`concat` in loop).
- Saving intermediate data as CSV when it will be reread (types lost) - use Parquet.

## Proof

Report the commands you ran and their outcome:

- `uv run ruff check .` and `uv run ruff format --check .` - clean.
- `uv run pyright` (or `uv run mypy src`) - no new errors on touched modules.
- `uv run pytest -q` - cleaning/transform functions tested with synthetic data, including a merge-fan-out test and a dtype test (IDs stay strings with leading zeros).
- Data-quality checks / pandera `validate(lazy=True)` pass - report checks run and counts, not rows.
- Row-count ledger: one line per step (`raw: N`, `after dedup: N'` ...) with every delta explained.
- Determinism: run the pipeline twice (fixed seed) and compare a content hash:
  `hashlib.sha256(pd.util.hash_pandas_object(df, index=False).values.tobytes()).hexdigest()` must match.
- Notebooks: `uv run jupyter nbconvert --to notebook --execute nb.ipynb --output nb.executed.ipynb` succeeds (restart-and-run-all), and the executed copy is not committed.
- DuckDB/SQL pushed down: `EXPLAIN` (or `EXPLAIN ANALYZE`) shows filters/projections pushed to the scan.

Checked against: pandas 3.0.x (3.0.6), pyarrow current, pandera 0.36 (`pandera.pandas` API), polars 2.x, DuckDB 2.0.x, uv/ruff current - as of 2026-12-01. Always defer to the project's pinned versions and adapt.
