# Production Drift, Calibration & Vintage / Safra Reference

Use this reference to monitor live ML models (credit scoring, limit assignment, fraud, churn, cross-sell) under BACEN Res. CMN 4.557 (model risk governance), LGPD Art. 20 (automated decision review), LC 105/2001, and Res. CMN 4.893/2021.

## 1. Drift taxonomy & response matrix

| Signal | Metric | Green | Amber | Red | First action |
|---|---|---|---|---|---|
| **Upstream data / schema** | Null-rate delta, unseen categories, volume drop | `< 1 pp` | `1 - 5 pp` | `> 5 pp` or schema break | Halt scoring alert; check ETL/warehouse feed before touching model |
| **Score population drift** | **PSI** (score deciles vs reference) | `< 0.10` | `0.10 - 0.25` | `> 0.25` | Decompose by feature CSI and acquisition channel (e.g., match-day campaign) |
| **Feature covariate drift** | **CSI** per top feature (frozen reference bins) | `< 0.10` | `0.10 - 0.25` | `> 0.25` | Check upstream definition change vs true population shift |
| **Calibration decay** | Brier score delta, calibration slope (`1.0` ideal) | slope `0.90 - 1.10` | `0.85 - 0.90` or `1.10 - 1.15` | `< 0.85` or `> 1.15` | Recalibrate (Platt / isotonic on recent mature OOT) if ranking holds |
| **Concept / ranking drift** | KS / Gini / PR-AUC drop vs OOT baseline | `< 3 pts` KS | `3 - 5 pts` KS | `> 5 pts` KS | Trigger champion-challenger retrain + Res. CMN 4.557 review |
| **Early-warning credit drift** | FPD (First Payment Default) / MOB 1-2 `15+ DPD` | Within historical band | `+15%` rel. vs prior 3 safras | `+25%` rel. or 2 consecutive safras | Tighten cutoff / manual review while `90+ DPD` matures |

## 2. PSI & CSI implementation (frozen reference bins)

**Critical rule:** Fit bin edges ONCE on the reference (OOT validation or promotion baseline) distribution and persist those edges with the model artifact. Never recompute quantiles on the live production window.

```python
import numpy as np
import pandas as pd

def fit_psi_bins(ref_series: pd.Series, n_bins: int = 10) -> tuple[np.ndarray, np.ndarray]:
    """Return (bin_edges, ref_proportions) with -inf/+inf outer bounds."""
    clean = ref_series.dropna().to_numpy()
    quantiles = np.linspace(0.0, 1.0, n_bins + 1)
    edges = np.unique(np.quantile(clean, quantiles))
    edges[0], edges[-1] = -np.inf, np.inf
    counts, _ = np.histogram(clean, bins=edges)
    ref_pct = counts / counts.sum()
    return edges, ref_pct

def score_psi(cur_series: pd.Series, edges: np.ndarray, ref_pct: np.ndarray, eps: float = 1e-6) -> float:
    clean = cur_series.dropna().to_numpy()
    if len(clean) == 0:
        return float("nan")
    counts, _ = np.histogram(clean, bins=edges)
    cur_pct = counts / counts.sum()
    e = np.clip(ref_pct, eps, 1.0)
    a = np.clip(cur_pct, eps, 1.0)
    return float(np.sum((a - e) * np.log(a / e)))
```

- For categorical features, compute PSI over the reference category proportions plus an explicit `"__OTHER__"` bucket and a `"__MISSING__"` bucket.
- **Evidently / SciPy note:** If using `evidently` (0.7.x) or `scipy.stats.ks_2samp` / `wasserstein_distance` (1.18.x), run strictly inside the bank's internal environment on aggregated or pseudonymized frames; never upload customer-level scoring logs to external cloud dashboards (BACEN Res. CMN 4.893/2021, LC 105/2001).

## 3. Calibration & concept drift checks

When predicted probabilities drive credit pricing, provisioning, or expected loss (`PD * LGD * EAD`):

1. **Calibration slope & intercept:** Fit a univariate logistic regression of observed mature target `y` on `logit(p_hat)`. Ideal: `intercept = 0`, `slope = 1`.
   - `intercept != 0` with `slope ~ 1` -> base-rate shift (macro/seasonality); recalibration can fix it quickly.
   - `slope < 0.85` -> overconfident predictions; shrink/recalibrate or retrain.
2. **Brier score & reliability table:** Report mean predicted PD vs observed default rate per score decile (aggregate counts only, zero PII).
3. **Retrain vs recalibrate decision:**
   - Ranking (KS/Gini) intact + calibration off -> **recalibrate** on recent mature OOT window.
   - Ranking degraded + high CSI on key features -> **retrain** champion-challenger with recent mature safras.
   - Sudden PSI > 0.25 with null/schema spike -> **fix ETL pipeline**, do not retrain on corrupt data.

## 4. Delayed labels & Vintage / Safra analysis

In banking credit and card fraud, ground-truth labels arrive months after scoring (`30+ DPD`, `60+ DPD`, `90+ DPD`, or chargeback window). Treating an immature account (`MOB 1`) as `y = 0` injects severe **right-censoring bias** and makes recent cohorts look artificially low-risk.

### Right-censoring guard (mandatory before training or OOT evaluation)

```python
def filter_mature_cohorts(
    df: pd.DataFrame,
    orig_col: str,
    as_of_date: pd.Timestamp,
    maturation_days: int,
) -> pd.DataFrame:
    """Keep only cohorts with full observation window for the target definition."""
    age_days = (as_of_date - pd.to_datetime(df[orig_col])).dt.days
    mature = df.loc[age_days >= maturation_days].copy()
    assert len(mature) > 0, f"No mature cohorts for maturation_days={maturation_days}"
    return mature
```

Recommended minimum maturation windows (verify against BRB credit policy):
- `FPD` (First Payment Default): `~45-60 days` from origination (1st due date + grace/clearing).
- `Ever 30+ DPD in 6m`: `MOB >= 6` (~180 days).
- `Ever 90+ DPD in 12m` (standard PD target): `MOB >= 12` (~365 days; minimum `MOB >= 4` just to observe first `90+ DPD`).

### Vintage / Safra maturation matrix (example structure — aggregates only)

| Safra (Origination) | N Contracts | MOB 1 (15+ DPD) | MOB 2 (30+ DPD) | MOB 3 (30+ DPD) | MOB 6 (90+ DPD) | MOB 12 (90+ DPD) | Status |
|---|---:|---:|---:|---:|---:|---:|---|
| 2025-11 | 42,100 | 1.8% | 2.9% | 3.6% | 4.8% | 6.1% | Mature (12m) |
| 2026-05 | 45,300 | 2.0% | 3.1% | 3.9% | 5.2% | *immature* | Mature (6m only) |
| 2026-09 | 51,800 | 2.6% | 4.1% | *immature* | *immature* | *immature* | **Amber early warning** |
| 2026-10 | 48,900 | 2.8% | *immature* | *immature* | *immature* | *immature* | **Monitor FPD** |

Read horizontally to see a safra's maturation curve; read vertically at fixed `MOB` to compare origination quality across safras without right-censoring distortion.

## 5. Monthly model monitoring report template (Res. CMN 4.557 & LGPD Art. 20)

Save as markdown in `.specs/docs/` (aggregates only — **zero PII, zero customer rows**):

```markdown
# Model Monitoring Report — <model_name> (<version>)
- Period: <YYYY-MM> | Snapshot hash: `<sha256>` | Scored volume: <N>
- Overall status: GREEN | AMBER | RED
- Population & Feature Drift: Score PSI = <val> (<band>); Top 3 CSI features: `<f1>=<v1>`, `<f2>=<v2>`, `<f3>=<v3>`
- Data Quality: Null-rate deltas `<max_pp>`; unseen categories `<count>`; schema checks `PASS/FAIL`
- Performance (mature safras `<= YYYY-MM` only): KS = <val> (OOT baseline <base>), Brier = <val>, Cal. slope = <val>
- Early Warning (immature safras): FPD = <val>% vs 3-safra avg <base>%; MOB 2 30+ DPD = <val>%
- Governance & LGPD Art. 20: Human-review queue SLA met (`Y/N`); reason-code stability checked (`Y/N`)
- Decision: Keep champion | Recalibrate | Launch challenger retrain | Escalate to Model Risk Committee
```
