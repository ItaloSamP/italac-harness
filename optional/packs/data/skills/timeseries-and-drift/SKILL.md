---
name: timeseries-and-drift
description: Build leak-free time-series forecasts with Brazilian calendar/event effects and monitor production ML drift, calibration decay, and credit vintage curves. Use when forecasting Pix/TPV/churn/delinquency, "serie temporal", "previsao", "forecast", "drift", "PSI", "analise de safra", or "monitoramento de modelo".
---

# Time-series forecasting & production drift monitoring

Deliver horizon-honest forecasts and early-warning production monitoring for banking portfolios (Nacao BRB FLA: ~4M customers across digital accounts, credit/prepaid cards, Pix, personal credit, investments, insurance, and +Mengao loyalty).
All data here is protected by Brazilian Bank Secrecy (LC 105/2001), LGPD (Lei 13.709/2018, including Art. 20 right to review automated decisions), BACEN Res. CMN 4.893/2021 (cloud/AI data boundary), and Res. CMN 4.557 (model risk governance): follow the general data-handling rules in .claude/agents/data-scientist.md at every step.

Deep material:
- [references/forecasting-checklist.md](references/forecasting-checklist.md) — Brazilian/ANBIMA calendars, match-day & payday regressors, walk-forward CV, causal lag templates, metrics, conformal intervals.
- [references/drift-and-vintage.md](references/drift-and-vintage.md) — PSI/CSI formulas & thresholds, calibration decay, vintage/safra maturation curves (MOB 1..12), and Res. CMN 4.557 monitoring report template.

## Hard rules

1. **Check pinned versions first** (`pyproject.toml`, `uv.lock`, `requirements*.txt`) before choosing `statsforecast`, `statsmodels`, `evidently`, `scipy`, or `bizdays` APIs.
2. **Never use random K-fold on temporal data.** Validate with walk-forward / expanding-window CV, adding an embargo gap whenever target labels mature after the prediction date.
3. **Zero lookahead in lags and regressors.** Every lag or rolling feature for horizon `h` must be shifted by at least `h` (or generated recursively); exogenous regressors must be strictly known at forecast origin `t`.
4. **Beat naive baselines first.** Score Naive, Seasonal Naive (7d / 12m), and Moving Average on the exact same walk-forward folds before training `statsforecast` (AutoETS/AutoARIMA) or tabular GBDT.
5. **Use zero-safe, decision-aligned metrics.** Report `WAPE`, `MASE`, `RMSE`, and pinball loss (quantiles) plus interval coverage. Never use `MAPE` when zeros or near-zeros exist.
6. **Encode the Brazilian & Nacao BRB FLA calendar explicitly.** Include ANBIMA business days (`bizdays`/`workalendar`), national/bank holidays, 5th business day (5o dia util), 13th salary, Black Friday, and Flamengo match-day/finals flags.
7. **Never label right-censored cohorts as good.** For 30/60/90+ DPD credit or fraud targets, exclude immature origination cohorts (`as_of_date - origination_date < maturation_days`) from training and OOT evaluation; track maturation via vintage/safra curves.
8. **Monitor population, features, calibration, and target.** Enforce PSI/CSI bands (`<0.10` stable, `0.10-0.25` monitor, `>0.25` investigate/retrain) alongside Brier/calibration-slope checks and early-warning roll rates (FPD / MOB 1-2).
9. **Enforce LC 105/2001, LGPD, and BACEN Res. CMN 4.893/2021.** Keep PII and raw account rows out of logs, monitoring dashboards, notebooks, and external cloud/AI endpoints; compute forecasts and drift metrics on internal aggregates or pseudonymized tables only.
10. **Maintain Res. CMN 4.557 & LGPD Art. 20 traceability.** Record model version, training snapshot hash, backtest fold metrics, drift thresholds, and human-review escalation triggers for automated credit or limit decisions.

## Workflow

### Part A — Time-series forecasting

1. **Frame the decision and grain.** Write down: forecast origin `t`, horizon `h` (e.g., daily Pix volume for `h=1..14`, monthly card TPV for `h=1..6`, monthly delinquency inflow), series hierarchy (`unique_id`), update cadence, and action tied to the forecast.
2. **Audit temporal integrity.** Enforce a complete regular calendar index per series (explicitly distinguish missing rows from true zeros), timezone `America/Sao_Paulo`, and no duplicate `(unique_id, ds)` keys.
3. **Build the known-in-advance calendar table.** Generate ANBIMA business-day indicators (`bizdays`), Brazilian national/bank holidays, payday markers (1st and 5th business day, 13th salary windows), Black Friday, and Nacao BRB FLA event flags (Flamengo match days, finals, +Mengao campaigns). See [references/forecasting-checklist.md](references/forecasting-checklist.md).
4. **Run walk-forward baselines first.** Use `StatsForecast` (`Naive`, `SeasonalNaive`, `WindowAverage`) with `cross_validation(n_windows>=4, h=H, step_size=STEP)`:
   ```python
   from statsforecast import StatsForecast
   from statsforecast.models import AutoARIMA, AutoETS, Naive, SeasonalNaive

   sf = StatsForecast(
       models=[Naive(), SeasonalNaive(season_length=7), AutoETS(season_length=7), AutoARIMA(season_length=7)],
       freq="D",
       n_jobs=-1,
   )
   cv_df = sf.cross_validation(df=ts_df, h=14, step_size=7, n_windows=6)
   ```
5. **Escalate only when baselines are beaten.** Compare `AutoETS` / `AutoARIMA` against tabular GBDT with strictly causal features (`shift(h)` lags, `shift(h).rolling(w)` stats, calendar/event regressors). For multi-step GBDT, pick direct models per horizon or recursive forecasting and prove zero lookahead in unit tests.
6. **Produce calibrated prediction intervals.** Add conformal intervals (`PredictionIntervals(n_windows=4, h=H)` in `statsforecast`, or split-conformal residual quantiles on calibration folds for GBDT) and verify empirical coverage (e.g., 80% / 90% nominal vs observed).

### Part B — Production drift & vintage monitoring

7. **Freeze the reference baseline.** At model promotion, persist reference score bin edges (10 quantiles), per-feature reference histograms, OOT calibration curve, and OOT metric baseline alongside the training snapshot hash.
8. **Run scheduled PSI, CSI, and schema checks.** On every scoring batch (daily/weekly), compute score PSI, feature CSI (using frozen reference bins), null-rate deltas, and unseen category rates. Alert on `PSI/CSI >= 0.10` (Amber) and `>= 0.25` (Red).
   ```python
   import numpy as np

   def compute_psi(expected_pct: np.ndarray, actual_pct: np.ndarray, eps: float = 1e-6) -> float:
       e = np.clip(expected_pct, eps, 1.0)
       a = np.clip(actual_pct, eps, 1.0)
       return float(np.sum((a - e) * np.log(a / e)))
   ```
9. **Track calibration and concept drift.** As labels arrive, compare predicted vs observed rates by decile, Brier score, calibration slope/intercept, and KS/Gini against OOT benchmarks. Distinguish covariate shift (reweight/retrain) from calibration drift (recalibrate first) and upstream ETL breakage (fix pipeline, do not retrain on broken feeds).
10. **Build vintage / safra maturation curves.** Group originations by `safra` (YYYY-MM) and `MOB` (Months on Book `1..12`). Plot cumulative `30/60/90+ DPD` (or chargeback rate) per safra, flag early-warning `FPD` and `MOB 1-2` divergence before `90+ DPD` matures, and enforce a right-censoring filter before any retrain dataset is built. See [references/drift-and-vintage.md](references/drift-and-vintage.md).

## Anti-patterns

- Random `train_test_split` or random K-fold on time-indexed banking data (leaks future regime and inflates accuracy).
- Computing rolling means/stds without `shift(h)` or scaling/imputing across the full timeline before splitting.
- Using `MAPE` on daily Pix/channel/delinquency series with zeros or small denominators (division by zero / extreme skew).
- Ignoring Brazilian bank holidays, 5o dia util payday spikes, or Flamengo match-day surges, then blaming "unexplained noise".
- Treating immature credit cohorts (`MOB < maturation_window`) as `y = 0` (non-default) in training or OOT evaluation.
- Relying only on 90+ DPD target metrics for monitoring while missing a broken feature pipeline or score PSI > 0.30 for three months.
- Re-binning PSI quantiles on every new production window instead of using frozen reference bin edges.
- Retraining immediately when a pipeline bug or one-off campaign caused the drift, baking corrupt distributions into the next model.
- Sending customer-level scoring logs or raw transactions to external monitoring SaaS/LLMs (violates LC 105/2001 and BACEN Res. CMN 4.893/2021).

## Proof

Report exact commands run and aggregate evidence only (no PII or raw customer rows):

- **Code quality & tests:** `uv run ruff check .`, `uv run ruff format --check .`, and `uv run pytest -q` pass, including:
  - A **zero-lookahead test** asserting features at origin `t` do not change when `y[t+1:]` is perturbed.
  - A **synthetic drift test** asserting `compute_psi` flags a known shifted distribution (`> 0.25`) and stays `< 0.10` on an unshifted resample.
  - A **right-censoring test** asserting immature safras (`MOB < maturation`) are excluded from training/eval frames.
- **Walk-forward scorecard:** Table of `WAPE`, `MASE`, `RMSE`, and empirical interval coverage across all folds vs `Naive` and `SeasonalNaive` baselines (with fold spread).
- **Determinism:** Re-running training/backtest with fixed seed produces identical metric hashes.
- **Governance artifact:** Monitoring summary or model card (no PII) logging snapshot hash, PSI/CSI traffic lights, calibration slope/Brier, vintage MOB table, and Res. CMN 4.557 / LGPD Art. 20 escalation criteria.

Checked against: statsforecast 2.1.1, statsmodels 0.15.0, evidently 0.7.23, scipy 1.18.1, bizdays 2.0.0, workalendar 17.0.0 - as of 2026-12-01. Always check pinned versions in pyproject.toml / uv.lock first and adapt.
