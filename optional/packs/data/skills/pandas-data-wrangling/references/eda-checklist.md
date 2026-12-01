# PII-Safe Exploratory Data Analysis Checklist

Run every step using **aggregates, counts, quantiles, and schema metadata only**.
Never call `df.head()`, `df.tail()`, `df.sample()`, `print(df)`, or `display(df)` on personal or banking data (LGPD / LC 105/2001 — follow .claude/agents/data-scientist.md).

## 1. Shape & Grain Check

Declare the expected grain before touching values (e.g., one row per `["id_cliente", "ano_mes"]`) and verify it matches the row count:

```python
GRAIN = ["id_cliente", "ano_mes"]
n_rows, n_cols = df.shape
n_grain = df.groupby(GRAIN, dropna=False, observed=True).ngroups
print({"rows": n_rows, "cols": n_cols, "distinct_grain": n_grain, "excess_rows": n_rows - n_grain})
```

Stop and investigate before merging or aggregating if `excess_rows > 0`.

## 2. Dtype Audit

Verify that identifiers are strings, timestamps carry expected resolution/timezone, and no unintended `object` columns remain:

```python
dtype_audit = pd.DataFrame({
    "dtype": df.dtypes.astype("string"),
    "is_str": [pd.api.types.is_string_dtype(t) for t in df.dtypes],
    "is_dt": [pd.api.types.is_datetime64_any_dtype(t) for t in df.dtypes],
    "mib": (df.memory_usage(deep=True).iloc[1:] / 2**20).round(2).values,
}, index=df.columns)
print(dtype_audit)
```

## 3. Missingness Table & Mechanism Hypotheses

Compute null counts and rates across every column:

```python
nulls = (
    pd.DataFrame({"n_null": df.isna().sum(), "pct_null": df.isna().mean().round(4)})
    .query("n_null > 0")
    .sort_values("pct_null", ascending=False)
)
print(nulls)
```

Test and record a mechanism hypothesis for each column exceeding its null budget:
- **MCAR (Missing Completely at Random):** missingness rate is flat across time (`ano_mes`), channels, and segments.
- **MAR (Missing at Random):** missingness depends on observed columns — check `df["renda"].isna().groupby(df["canal"], observed=True).mean()`.
- **MNAR (Missing Not at Random):** missingness depends on the unobserved value itself (e.g., omitted self-reported income, absent bureau score for thin-file clients). Preserve an explicit `col_is_null` boolean flag instead of naive mean/zero imputation.

## 4. Duplicate Key Check

Separate exact full-row duplicates from grain collisions caused by upstream fan-out or late-arriving updates:

```python
dup_summary = {
    "exact_row_dups": int(df.duplicated().sum()),
    "grain_dups": int(df.duplicated(subset=GRAIN).sum()),
}
multiplicity = df.groupby(GRAIN, dropna=False, observed=True).size().value_counts().head(10)
print(dup_summary)
print(multiplicity)
```

## 5. Numerical Quantiles & Outliers

Profile distributions via quantiles and IQR fences — never print top/bottom individual rows (extreme balances can re-identify clients):

```python
num_cols = df.select_dtypes(include="number").columns
qs = df[num_cols].quantile([0.0, 0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99, 1.0]).T
iqr = qs[0.75] - qs[0.25]
lo, hi = qs[0.25] - 1.5 * iqr, qs[0.75] + 1.5 * iqr
num_profile = qs.assign(
    pct_zero=(df[num_cols] == 0).mean().round(4),
    pct_neg=(df[num_cols] < 0).mean().round(4),
    pct_iqr_outlier=(df[num_cols].lt(lo, axis=1) | df[num_cols].gt(hi, axis=1)).mean().round(4),
)
print(num_profile)
```

## 6. Categorical Cardinality & Rare Levels

Audit cardinality first; only print level frequency tables on bounded code/status columns — **never** on names, emails, addresses, or document IDs:

```python
SAFE_CATS = ["segmento", "uf", "produto", "canal"]  # exclude PII columns explicitly
for col in SAFE_CATS:
    freq = df[col].value_counts(dropna=False, normalize=True)
    print(col, {"nunique": int(freq.size), "rare_lt_05pct": int((freq < 0.005).sum()),
                "rare_mass": round(float(freq[freq < 0.005].sum()), 4)})
    print(freq.head(10).round(4))
```

## 7. Temporal Coverage & Gaps

Verify min/max dates, detect missing calendar months, and check monthly volume stability:

```python
months = df["dt_ref"].dt.to_period("M")
vol = months.value_counts().sort_index()
full_spine = pd.period_range(vol.index.min(), vol.index.max(), freq="M")
missing_months = full_spine.difference(vol.index)
stability = pd.DataFrame({"n_rows": vol, "mom_pct": vol.pct_change().round(4)})
print({"min": str(df["dt_ref"].min()), "max": str(df["dt_ref"].max()),
       "missing_months": [str(m) for m in missing_months]})
print(stability)
```

## 8. Target Rate Over Time & Leakage Suspect Scan

Track target incidence by cohort month to spot maturation bias (recent cohorts still curing) or definition drift, then scan features for future leakage:

```python
target_by_month = df.groupby(df["dt_ref"].dt.to_period("M"), observed=True)["alvo"].agg(["count", "mean"])
print(target_by_month)

# 1) Timestamp leakage: feature timestamp strictly after reference cut-off
ts_cols = [c for c in df.columns if pd.api.types.is_datetime64_any_dtype(df[c]) and c != "dt_ref"]
future_hits = {c: int((df[c] > df["dt_ref"]).sum()) for c in ts_cols}

# 2) Suspicious univariate association or target-conditioned null split
corrs = df[num_cols].corrwith(df["alvo"]).abs().sort_values(ascending=False)
null_gap = df[num_cols].isna().groupby(df["alvo"], observed=True).mean().diff().iloc[-1].abs()
print({"future_ts_rows": future_hits, "corr_gt_080": corrs[corrs > 0.80].round(4).to_dict(),
       "null_gap_gt_020": null_gap[null_gap > 0.20].round(4).to_dict()})
```

Flag post-event columns (renegotiation dates, write-off flags, collection stages, closing balances after `dt_ref`) for immediate removal.

## 9. Findings Template (`.specs/docs/research-<slug>.md`)

Write a concise, aggregate-only report at `.specs/docs/research-<slug>.md`:

```markdown
# EDA Finding: <Dataset / Domain>

- **Date:** YYYY-MM-DD | **Sources:** `<parquet/table names>` | **PII printed:** None (aggregates only)
- **Grain & Shape:** `<rows>` rows x `<cols>` cols; grain = `<keys>` (`<0 or N>` duplicate keys)
- **Temporal Coverage:** `<YYYY-MM-DD>` to `<YYYY-MM-DD>`; missing months = `<none | list>`; MoM volume range = `<min%..max%>`
- **Target Stability:** overall rate `<X.XX%>`; monthly band `<min%..max%>`; maturation cutoff at `<YYYY-MM>`
- **Quality & Missingness:**
  - `<col>`: `<pct_null%>` null — hypothesis `<MCAR|MAR|MNAR>`, proposed treatment `<flag + keep | drop | domain rule>`
  - `<col>`: `<range/outlier/coercion issue and count>`
- **Leakage Suspects:** `<columns with future timestamps, |corr| > 0.80, or post-outcome semantics>`
- **Open Questions & Decisions Needed:**
  1. `<business rule or cutoff question for @product-manager / domain owner>`
```
