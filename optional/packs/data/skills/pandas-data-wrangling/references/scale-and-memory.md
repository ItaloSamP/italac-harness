# Scale, Memory & Engine Selection

Measure memory before tuning dtypes, push column and row filters down to storage, and switch to DuckDB or Polars when the working set outgrows comfortable RAM.

## 1. Memory Footprint Inspection

Always pass `deep=True` so string and object buffers are measured rather than 8-byte pointers:

```python
def memory_report(df: pd.DataFrame, top_n: int = 15) -> pd.DataFrame:
    mem_mib = df.memory_usage(deep=True).iloc[1:] / 2**20
    total = float(mem_mib.sum())
    print(f"shape={df.shape} | total_ram={total:.2f} MiB")
    return (
        pd.DataFrame({"dtype": df.dtypes.astype("string"), "mib": mem_mib.round(2),
                      "pct": (mem_mib / max(total, 1e-9) * 100).round(1)})
        .sort_values("mib", ascending=False)
        .head(top_n)
    )
```

## 2. Arrow-Backed Dtypes, `category` & Narrowed Nullable Ints

1. **Arrow backend on read:** pass `dtype_backend="pyarrow"` (`pd.read_parquet(path, dtype_backend="pyarrow")` or `pd.read_csv(path, engine="pyarrow", dtype_backend="pyarrow")`) for contiguous Arrow buffers, compact UTF-8 strings, and 1-bit validity masks instead of Python objects.
2. **Low-cardinality text as `category`:** convert repeated codes (`nunique / len(df) < 0.05`, e.g., `uf`, `segmento`, `produto`); declare explicit ordering for rating bands:
   ```python
   rating_t = pd.CategoricalDtype(["AA", "A", "B", "C", "D", "E", "F", "G", "H"], ordered=True)
   df = df.assign(rating=df["rating"].astype(rating_t), uf=df["uf"].astype("category"))
   ```
3. **Narrow numeric widths deliberately:** fit bounded counts/flags into `"Int8"`, `"Int16"`, `"Int32"`, or `"boolean"`, and continuous ML features into `"Float32"` (keep monetary ledger amounts in `"Float64"`, `Decimal`, or `"Int64"` centavos; keep IDs as strings).
4. **Release parent buffers under Copy-on-Write:** pandas 3.x CoW shares underlying blocks on column subsets; `del raw` (or `.copy()` on a tiny filtered slice before dropping `raw`) so garbage collection frees multi-GB unreferenced columns.

## 3. Chunked Reads for Oversized CSVs

Never load a multi-GB CSV into pandas just to filter or aggregate it. Stream chunks with explicit `usecols=` and `dtype=`, reduce each chunk immediately, and concatenate once:

```python
partials: list[pd.DataFrame] = []
for chunk in pd.read_csv(
    csv_path, sep=";", encoding="cp1252", usecols=COLS, dtype=DTYPES, chunksize=500_000
):
    agg = (
        chunk.loc[chunk["ativo"] == 1]
        .groupby(["ano_mes", "segmento"], observed=True)
        .agg(n=("id_cliente", "count"), saldo_sum=("saldo", "sum"))
    )
    partials.append(agg)

resumo = pd.concat(partials).groupby(level=[0, 1], observed=True).sum().reset_index()
```

If you will query that CSV more than once, convert it to Parquet in one pass instead.

## 4. Parquet Partitioning & Predicate Pushdown

Write Zstandard-compressed Parquet partitioned only by coarse filter keys (`ano_mes` — keep partition count under ~500 to avoid small-file overhead), and push column selection + row-group filters down on read:

```python
df.to_parquet(out_dir, index=False, compression="zstd", partition_cols=["ano_mes"])

sub = pd.read_parquet(
    out_dir,
    columns=["id_cliente", "ano_mes", "uf", "saldo"],
    filters=[("ano_mes", ">=", "2025-01"), ("uf", "in", ["SP", "RJ", "MG"])],
    dtype_backend="pyarrow",
)
```

## 5. When to Switch to DuckDB or Polars

| Situation | Recommended Engine | Why |
|---|---|---|
| Post-filter table `< 20%` of free RAM (typically `< 1–3 GB`) | **pandas 3.x + pyarrow** | Lowest friction; rich ecosystem compatibility |
| Multi-GB Parquet/CSV joins, window functions, SQL-first group-bys | **DuckDB 2.x** | Out-of-core execution, automatic projection & filter pushdown |
| Multi-GB multi-step feature pipelines, rolling/group expressions | **Polars 2.x Lazy** | Query optimizer + multithreaded streaming without materializing intermediates |
| Data lives in warehouse / lakehouse | **Warehouse SQL** | Aggregate remotely; pull only final summary rows |

**DuckDB over Parquet (verify pushdown via `EXPLAIN`, return compact frame to pandas):**

```python
import duckdb

rel = duckdb.sql(
    """
    SELECT ano_mes, segmento, count(*) AS n_linhas, median(saldo) AS saldo_med
    FROM read_parquet('data/saldos/**/*.parquet', hive_partitioning = true)
    WHERE ano_mes >= $1 AND ativo = true
    GROUP BY ALL
    """,
    params=["2025-01"],
)
resumo_df = rel.df()
```

**Polars lazy scan with streaming collection into PyArrow-backed pandas:**

```python
import polars as pl

resumo_df = (
    pl.scan_parquet("data/saldos/**/*.parquet")
    .filter((pl.col("ano_mes") >= "2025-01") & pl.col("ativo"))
    .group_by(["ano_mes", "segmento"])
    .agg(pl.len().alias("n_linhas"), pl.col("saldo").median().alias("saldo_med"))
    .collect(engine="streaming")
    .to_pandas(use_pyarrow_extension_array=True)
)
```
