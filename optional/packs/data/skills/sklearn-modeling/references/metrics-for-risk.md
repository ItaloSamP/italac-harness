# Risk, credit & fraud metrics reference

Standard mathematical definitions, banking benchmarks and vectorized implementations for credit scoring, PD, fraud and churn models at BRB. All outputs below are aggregate statistics - never emit customer-level identifiers or raw rows (per `.claude/agents/data-scientist.md`).

## 1. Discrimination & rank-ordering metrics

Let $y \in \{0, 1\}$ denote the adverse event (`1` = default / fraud / churn) with prevalence $\pi = P(Y = 1)$ and predicted event probability $\hat{p} = \hat{P}(Y = 1 \mid X)$.

| Metric | Definition / API | Banking interpretation & typical ranges |
|--------|------------------|-----------------------------------------|
| **ROC-AUC** | `roc_auc_score(y, p)` | Probability a random bad ranks above a random good ($0.5$ = random, $1.0$ = perfect). |
| **Gini (Somers' D)** | $\text{Gini} = 2 \cdot \text{ROC-AUC} - 1$ | Standard credit risk discrimination index. Retail application scorecards typically fall in $0.35\text{--}0.60$; behavioral scorecards $0.55\text{--}0.75$. Values $> 0.80$ trigger a mandatory leakage audit. |
| **KS Statistic** | $\max_t \|F_1(t) - F_0(t)\|$ | Maximum separation between cumulative distributions of bads and goods ($0\text{--}1$, often quoted in percentage points: $0.35 \equiv 35\text{ pp}$). Retail credit usually targets $\text{KS} \ge 0.30$. |
| **PR-AUC** | `average_precision_score(y, p)` | Area under Precision-Recall curve (step-wise non-interpolated). Mandatory primary rank metric when $\pi < 0.05$ (fraud, severe default). Baseline is $\pi$, **not** $0.50$. |

```python
import numpy as np
import pandas as pd
from scipy.stats import ks_2samp
from sklearn.metrics import average_precision_score, brier_score_loss, log_loss, roc_auc_score

def risk_summary_metrics(y_true: np.ndarray, y_prob: np.ndarray) -> dict[str, float]:
    y_t = np.asarray(y_true, dtype=int)
    y_p = np.asarray(y_prob, dtype=float)
    auc = float(roc_auc_score(y_t, y_p))
    ks = float(ks_2samp(y_p[y_t == 1], y_p[y_t == 0]).statistic)
    mean_pred = float(np.mean(y_p))
    prevalence = float(np.mean(y_t))
    return {
        "n_obs": int(len(y_t)),
        "n_events": int(np.sum(y_t)),
        "prevalence": prevalence,
        "roc_auc": auc,
        "gini": 2.0 * auc - 1.0,
        "ks": ks,
        "pr_auc": float(average_precision_score(y_t, y_p)),
        "brier": float(brier_score_loss(y_t, y_p)),
        "log_loss": float(log_loss(y_t, y_p)),
        "mean_pred_pd": mean_pred,
        "calibration_ratio": mean_pred / max(prevalence, 1e-12),
    }
```

## 2. Decile capture, lift & KS table

Governance reviews require a 10-band (decile) efficiency table ordered from **highest predicted risk (decile 1)** to **lowest predicted risk (decile 10)**:

```python
def decile_capture_table(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> pd.DataFrame:
    df = pd.DataFrame({"y": np.asarray(y_true, dtype=int), "p": np.asarray(y_prob, dtype=float)})
    # Rank descending by risk; break ties deterministically via method="first"
    ranks = df["p"].rank(method="first", ascending=False)
    df["decile"] = pd.qcut(ranks, q=n_bins, labels=range(1, n_bins + 1)).astype(int)

    tbl = (
        df.groupby("decile", observed=True)
        .agg(
            n_obs=("y", "count"),
            n_bad=("y", "sum"),
            min_pd=("p", "min"),
            max_pd=("p", "max"),
            mean_pd=("p", "mean"),
            bad_rate=("y", "mean"),
        )
        .reset_index()
    )
    tbl["n_good"] = tbl["n_obs"] - tbl["n_bad"]
    total_bad = max(int(tbl["n_bad"].sum()), 1)
    total_good = max(int(tbl["n_good"].sum()), 1)
    overall_bad_rate = total_bad / len(df)

    tbl["cum_pct_pop"] = tbl["n_obs"].cumsum() / len(df)
    tbl["cum_pct_bad"] = tbl["n_bad"].cumsum() / total_bad   # cumulative recall / capture
    tbl["cum_pct_good"] = tbl["n_good"].cumsum() / total_good
    tbl["ks_decile"] = (tbl["cum_pct_bad"] - tbl["cum_pct_good"]).abs()
    tbl["lift"] = tbl["bad_rate"] / overall_bad_rate
    tbl["is_monotonic"] = tbl["bad_rate"].diff().fillna(0.0) <= 0.0
    return tbl
```

Review checks on the decile table:
- **Monotonicity**: `bad_rate` must decrease monotonically from decile 1 to decile 10. Non-monotonic inversions on OOT indicate overfitted splits, noisy target encoding or thin deciles.
- **Top-decile capture**: in fraud/collections prioritization, report recall at fixed operational capacity (e.g., top 1%, 5%, 10% volume).
- **Band calibration**: `mean_pd` in each decile should closely track `bad_rate` when probabilities drive PD/Expected Loss.

## 3. Probability calibration for PD & Expected Loss

When predicted probabilities feed Expected Loss ($\text{EL} = \text{PD} \times \text{LGD} \times \text{EAD}$), risk-adjusted pricing or BCB Res. 4.966 / IFRS 9 staging, rank order alone is insufficient:
- **Calibration-in-the-large ($\overline{\hat{p}} / \bar{y}$)**: target $0.90\text{--}1.10$ overall and across major rating grades; systematic over- or under-prediction directly misprices credit or provisions.
- **Expected Calibration Error (ECE)**: weighted mean absolute gap $\sum_b \frac{n_b}{N} |\overline{\hat{p}}_b - \bar{y}_b|$ across probability/quantile bins (`CalibrationDisplay.from_predictions(y_oot, p_oot, n_bins=10, strategy="quantile")`).
- **Method selection in `CalibratedClassifierCV(FrozenEstimator(pipe), method=...)`**:
  - `"sigmoid"` (Platt scaling): parametric 2-parameter logistic map; preferred default when the calibration cohort has $< 1{,}000$ positive events.
  - `"isotonic"`: non-parametric monotonic step map; use only when the calibration cohort has $\ge 1{,}000\text{--}2{,}000$ positive events, otherwise it overfits plateaus and breaks out-of-time monotonicity.

## 4. Cost-sensitive thresholding

Never leave `.predict()` at `0.5` when prevalence is $\ll 0.5$ or error costs are asymmetric. Under Bayes-optimal risk with calibrated $\hat{p}$, a false-positive cost $C_{\text{FP}}$ and a false-negative cost $C_{\text{FN}}$ imply theoretical cutoff:

$$t^* = \frac{C_{\text{FP}}}{C_{\text{FP}} + C_{\text{FN}}}$$

Empirical tuning via `TunedThresholdClassifierCV(FrozenEstimator(cal_model), scoring=cost_scorer, thresholds=200, cv=5, random_state=SEED)` handles sample-specific exposure weights or capacity constraints; use `FixedThresholdClassifier(FrozenEstimator(cal_model), threshold=t_policy)` when credit policy fixes a regulatory or appetite PD cap.

## 5. Population & Characteristic Stability Index (PSI / CSI)

Measure distributional shift between the reference training cohort (`expected`) and each monitoring `safra` or OOT cohort (`actual`). **Always freeze quantile bin edges on `expected`** - never re-compute quantiles on `actual`.

$$\text{PSI} = \sum_{b=1}^{B} \left(a_b - e_b\right) \ln\left(\frac{a_b}{e_b}\right)$$

```python
def compute_psi(
    expected: np.ndarray,
    actual: np.ndarray,
    *,
    n_bins: int = 10,
    eps: float = 1e-4,
) -> float:
    exp_arr = np.asarray(expected, dtype=float)
    act_arr = np.asarray(actual, dtype=float)

    # Separate NaN share explicitly so missingness spikes are caught!
    exp_nan, act_nan = np.isnan(exp_arr), np.isnan(act_arr)
    quantiles = np.linspace(0.0, 1.0, n_bins + 1)
    edges = np.unique(np.quantile(exp_arr[~exp_nan], quantiles))
    edges[0], edges[-1] = -np.inf, np.inf

    exp_counts, _ = np.histogram(exp_arr[~exp_nan], bins=edges)
    act_counts, _ = np.histogram(act_arr[~act_nan], bins=edges)

    if exp_nan.any() or act_nan.any():
        exp_counts = np.append(exp_counts, int(exp_nan.sum()))
        act_counts = np.append(act_counts, int(act_nan.sum()))

    e_pct = np.clip(exp_counts / max(len(exp_arr), 1), eps, None)
    a_pct = np.clip(act_counts / max(len(act_arr), 1), eps, None)
    e_pct /= e_pct.sum()
    a_pct /= a_pct.sum()
    return float(np.sum((a_pct - e_pct) * np.log(a_pct / e_pct)))
```

Standard banking governance thresholds:
- **$\text{PSI} < 0.10$ (Green)**: stable distribution; keep routine monitoring.
- **$0.10 \le \text{PSI} < 0.25$ (Amber)**: moderate shift; inspect channel mix, macro shock or upstream ETL changes via per-feature CSI.
- **$\text{PSI} \ge 0.25$ (Red)**: severe population shift; escalate to Model Risk Governance, audit feature pipelines and recalibrate or retrain.
