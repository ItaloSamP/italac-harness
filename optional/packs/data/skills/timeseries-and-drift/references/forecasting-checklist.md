# Forecasting Checklist & Calendar Reference (BRB / Nacao BRB FLA)

Use this reference when building daily or monthly forecasts for Pix volume, card TPV, account inflows, churn, or delinquency inflow.

## 1. Brazilian & Nacao BRB FLA calendar regressors

Every exogenous regressor must be **known in advance** at forecast origin `t`. Maintain a versioned calendar dimension table (`dim_calendar_br`) covering at least `[min_history_date, max_forecast_date + 365d]`.

| Feature | Type | Why it matters at BRB / Nacao BRB FLA | Source / Rule |
|---|---|---|---|
| `is_anbima_bd` | bool | Pix/boleto/TED settlement and credit billing follow ANBIMA bank days | `bizdays.Calendar.load("ANBIMA")` |
| `bd_of_month` | int (0..23) | **5o dia util** (5th business day) drives payroll inflows, Pix spikes, card payments | Cumulative sum of `is_anbima_bd` per month |
| `is_payday_window` | bool | Private payroll (5o dia util), civil servants/DF government (last/1st BD), INSS | Flag `bd_of_month in (1, 5)` + last BD of month |
| `is_13_salario_window` | bool | 1st installment (late Nov) and 2nd installment (Dec 15-20) boost TPV & repayments | Nov 25-30, Dec 15-20 |
| `is_br_holiday` | bool | National & bank holidays (Carnival, Good Friday, Tiradentes, Corpus Christi, Nov 20 Consciencia Negra, Christmas) | `bizdays` ANBIMA + DF local holidays if applicable |
| `is_black_friday_week` | bool | Major card TPV and Pix e-commerce surge (late Nov) | Friday after 4th Thursday of Nov ± 3 days |
| `is_fla_match_day` | bool | **Nacao BRB FLA** spike in card spend, stadium/bar Pix, ticket purchases, app logins | Official CBF/CONMEBOL match schedule |
| `is_fla_final_or_derby` | bool | Libertadores/Copa do Brasil finals and Fla-Flu/classicos create extreme outlier spikes | Scheduled knockout/derby flag |
| `is_mengao_promo` | bool | +Mengao loyalty/cashback campaigns shift spend timing (pull-forward effect) | Marketing campaign calendar (known ahead) |

### ANBIMA business days & 5o dia util snippet

```python
import pandas as pd
from bizdays import Calendar

cal = Calendar.load("ANBIMA")

def build_br_calendar(start: str, end: str) -> pd.DataFrame:
    dates = pd.date_range(start, end, freq="D")
    is_bd = [cal.isbizday(d.date()) for d in dates]
    df = pd.DataFrame({"ds": dates, "is_anbima_bd": is_bd})
    df["ym"] = df["ds"].dt.to_period("M")
    df["bd_of_month"] = df.groupby("ym")["is_anbima_bd"].cumsum().where(df["is_anbima_bd"], 0)
    df["is_5th_bd"] = df["bd_of_month"].eq(5)
    df["is_last_bd"] = df["is_anbima_bd"] & (
        df["bd_of_month"] == df.groupby("ym")["bd_of_month"].transform("max")
    )
    df["dow"] = df["ds"].dt.dayofweek
    return df.drop(columns="ym")
```

Alternative if ANBIMA calendar files are unavailable offline: `workalendar.america.BrazilBankCalendar` (verify pinned version in `pyproject.toml`).

## 2. Baseline-first model ladder

Always evaluate on the exact same walk-forward folds before moving up a rung:

| Rung | Models | When to use | Notes |
|---|---|---|---|
| 0 — Baselines | `Naive`, `SeasonalNaive(7)` / `SeasonalNaive(12)`, `WindowAverage` | **Mandatory for every project** | Any ML model that fails to beat Seasonal Naive is rejected |
| 1 — Statistical | `statsforecast`: `AutoETS`, `AutoARIMA`, `MSTL` | Single or thousands of series with strong seasonality, limited exogenous vars | Fast, strong out-of-the-box intervals, low overfitting risk |
| 2 — Exogenous statistical | `statsmodels.tsa.statespace.SARIMAX`, `AutoARIMA` with `X_df` | Moderate series count where calendar/match-day/promo regressors drive spikes | Requires future `X_df` aligned to horizon `h` |
| 3 — Tabular GBDT | LightGBM / XGBoost / CatBoost (direct per `h` or recursive) | Global cross-series learning, rich exogenous features, non-linear interactions | Highest leakage risk; requires strict `shift(h)` tests |

## 3. Strictly causal feature engineering (zero lookahead)

For a **direct** model predicting `y_{t+h}` from features available at origin `t`, every target-derived feature MUST be shifted by at least `h` (when indexed by target date `ds = t + h`):

```python
def make_causal_features(df: pd.DataFrame, horizon: int) -> pd.DataFrame:
    """df sorted by ['unique_id', 'ds'] with regular daily frequency."""
    g = df.groupby("unique_id", observed=True)["y"]
    return df.assign(
        lag_h=g.shift(horizon),
        lag_h_7=g.shift(horizon + 7),
        lag_h_28=g.shift(horizon + 28),
        roll_mean_7=g.transform(lambda s: s.shift(horizon).rolling(7, min_periods=7).mean()),
        roll_std_28=g.transform(lambda s: s.shift(horizon).rolling(28, min_periods=14).std()),
    )
```

### Automated zero-lookahead unit test (put in `tests/`)

```python
def test_no_lookahead_leakage(sample_ts_df):
    h = 7
    cutoff = sample_ts_df["ds"].iloc[60]
    base_feats = make_causal_features(sample_ts_df, horizon=h)

    perturbed = sample_ts_df.copy()
    perturbed.loc[perturbed["ds"] > cutoff, "y"] *= 99.0
    pert_feats = make_causal_features(perturbed, horizon=h)

    # Features for target dates up to cutoff + h depend only on y <= cutoff
    check_mask = base_feats["ds"] <= cutoff + pd.Timedelta(days=h)
    pd.testing.assert_frame_equal(
        base_feats.loc[check_mask].drop(columns="y"),
        pert_feats.loc[check_mask].drop(columns="y"),
    )
```

## 4. Walk-forward cross-validation design

- **Expanding window** (default for growing portfolios like Nacao BRB FLA): train grows from `[t_0, t_k]` and tests on `(t_k, t_k + h]`.
- **Sliding window**: use only when older regimes are structurally obsolete (e.g., pre-Pix era vs post-Pix era) and prove it beats expanding window on recent folds.
- **Fold count:** At least `4` to `6` cutoffs spanning different calendar regimes (normal month, payday peak, holiday/Black Friday, match-day surge).
- **Embargo / gap:** If target `y` is not finalized until `D` days after `t` (e.g., settled card TPV with T+2 clearing, or 30+ DPD delinquency), enforce a gap of `>= D` between train end and validation origin.

## 5. Metrics & prediction intervals

| Metric | Formula / Meaning | Use when | Avoid when |
|---|---|---|---|
| **WAPE** | `sum(|y - y_hat|) / sum(|y|)` | Volume-weighted accuracy (Pix, card TPV, cash) — zero-safe | Series can be negative (net flows) |
| **MASE** | `MAE(model) / MAE(in-sample SeasonalNaive)` | Comparing across series of different scales (`< 1.0` beats seasonal naive) | Constant in-sample series (denominator = 0) |
| **RMSE** | `sqrt(mean((y - y_hat)^2))` | Large misses are disproportionately costly (liquidity/capacity peaks) | Uncleaned single-day data glitches |
| **Pinball Loss** | Quantile loss at `q in {0.10, 0.50, 0.90}` | Asymmetric costs (under-provisioning Pix capacity vs over-provisioning) | Point-only reporting |
| **MAPE** | `mean(|y - y_hat| / |y|)` | Strictly positive, high-volume aggregates only | **Never** when zeros or near-zeros exist |

### Prediction & conformal intervals

- In `statsforecast`: pass `prediction_intervals=ConformalIntervals(h=14, n_windows=4)` (or `PredictionIntervals` depending on pinned version) and `level=[80, 90]`.
- For GBDT: compute absolute residuals `|y - y_hat|` on held-out calibration folds (never training residuals) and take the `(1 - alpha)` empirical quantile per horizon `h` (split-conformal interval).
- **Proof check:** Empirical 80% interval coverage across walk-forward folds should fall roughly within `[75%, 85%]`; report both coverage and average interval width.
