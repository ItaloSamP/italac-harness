# Leakage checklist for banking & risk models

Data leakage is the #1 reason banking models show Gini > 0.80 in development and fail in production. Walk every item below before training, and enforce the automated tests in `pytest`. Follow `.claude/agents/data-scientist.md` (aggregates only; never print real customer rows).

## 1. Point-in-time & window discipline

Define three timestamps for every training row $i$:
- **$t_0$ (`dt_referencia`)**: exact moment the model scores the entity in production (proposal submission, transaction arrival, monthly batch cutoff).
- **Observation window $[t_0 - W_{\text{obs}}, t_0]$**: feature lookback window. Every input feature must be recorded **and available in the source system** on or before $t_0$.
- **Performance window $(t_0, t_0 + W_{\text{perf}}]$**: target outcome window (e.g., 90+ days past due within 12 months for PD; chargeback within 60 days for card fraud; account closure/inactivity within 90 days for churn).

Checklist:
- [ ] **Publication / ingestion lag respected.** Bureau and regulatory feeds arrive with lag (e.g., BACEN SCR snapshots typically become available ~20-30 days after month-end; salary/tax updates may arrive days later). Join on `dt_disponibilidade <= dt_referencia`, never on `dt_competencia <= dt_referencia` alone.
- [ ] **Point-in-time joins only.** Replace plain `merge` on mutable dimension tables with `pd.merge_asof(..., by="id_cliente", left_on="dt_referencia", right_on="dt_atualizacao", direction="backward")`.
- [ ] **No in-place overwritten attributes.** Columns such as `renda_atual`, `limite_cartao`, `score_interno`, `situacao_cadastral` or `segmento` pulled from a `CURRENT` snapshot table reflect *today's* state (after limit cuts, upgrades or write-offs), not state at $t_0$. Source exclusively from historical/scd2 or event-log tables.
- [ ] **Label maturation gap at split boundaries.** A training cohort at $t_{\text{train}}$ with a 12-month performance window does not reveal its final label until $t_{\text{train}} + 12\text{m}$. Require `max(dt_referencia_train) + W_perf <= min(dt_referencia_oot)` and set `gap` in `TimeSeriesSplit` so validation cutoff dates never overlap immature training outcomes.
- [ ] **No survivorship bias.** Do not drop closed, blocked or written-off accounts from historical cohorts if those accounts were active and eligible at $t_0$.

## 2. Target & operational proxy leakage ("future in disguise")

Audit every feature with domain owners and check single-feature discrimination (`roc_auc_score` / KS per column on `train`):
- [ ] **Flag any single feature with ROC-AUC > 0.80 (Gini > 0.60) or KS > 0.50** for manual lineage inspection; assume leakage until proven point-in-time valid.
- [ ] **No post-origination contract identifiers or terms** in an application scorecard (e.g., approved interest rate, granted installment count, collateral registration date, disbursement channel when chosen only after approval).
- [ ] **No collection, recovery or fraud-ops artifacts**: `qtd_acionamentos`, `dias_atraso_atual` (unless strictly measured at $t_0$ for behavioral models), `flag_renegociacao`, `acordo_ativo`, `bloqueio_judicial`, `estorno_solicitado`, IFRS 9 / BCB Res. 4.966 stage assigned *after* the trigger event.
- [ ] **Missingness is not a backfill artifact.** Sometimes historical tables backfill a column only for surviving or non-defaulted accounts. Compare null rates across `safra` and `y`; an abrupt null-rate drop or a `missing_indicator` with huge lift signals pipeline/ETL leakage.

## 3. Entity & group leakage

- [ ] **Customer / economic-group disjointness in CV.** If `id_cliente` (hashed CPF/CNPJ) or `id_grupo_economico` (`raiz_cnpj` for PJ) appears across multiple proposals, contracts or months, pass `groups=entity_id` to `StratifiedGroupKFold` (or group-aware temporal folds).
- [ ] **Household / shared-device / counterparty links** (fraud & retail credit): co-borrowers, supplemental cardholders or shared device IDs spanning train and validation inflate fraud recall estimates. Group connected components when feasible.
- [ ] **Report OOT performance separately on existing vs new-to-bank (`novo_cliente`) entities** so repeat-customer memorization does not mask cold-start degradation.

## 4. Preprocessing, encoding & tuning leakage

- [ ] **Zero stateful logic before splitting.** No global imputation, winsorizing/clipping quantiles, scaling, vocabulary building, `TargetEncoder`, WOE binning, PCA or feature selection (`SelectFromModel`, `SequentialFeatureSelector`, mutual information) outside `Pipeline`.
- [ ] **`TargetEncoder` cross-fitted inside `ColumnTransformer`.** Never compute group target means via `df.groupby("uf")["y"].transform("mean")`.
- [ ] **No resampling inside validation or OOT**, and never SMOTE/undersample before splitting. If resampling is tested at all, keep validation/OOT at true population prevalence and recalibrate probabilities afterwards.
- [ ] **Strict cohort separation for post-processing:**
  - `train`: model & hyperparameter CV (`TimeSeriesSplit` / `StratifiedGroupKFold`).
  - `calib` / `thresh`: `CalibratedClassifierCV(FrozenEstimator(pipe))` and `TunedThresholdClassifierCV` (either disjoint sub-splits `calib` + `thresh` or internal CV over `calib`).
  - `oot`: untouched until the final evaluation run.

## 5. Automated leakage tests (`tests/test_leakage.py`)

Include synthetic unit tests in every modeling repository:

```python
import numpy as np
import pandas as pd
from sklearn.base import clone

def assert_temporal_and_label_maturation(
    dt_train: pd.Series,
    dt_oot: pd.Series,
    perf_window: pd.Timedelta,
) -> None:
    """Ensure every training label matured strictly on or before OOT starts."""
    train_mature_at = dt_train.max() + perf_window
    oot_start = dt_oot.min()
    assert train_mature_at <= oot_start, (
        f"Outcome overlap: train matures at {train_mature_at}, OOT starts at {oot_start}"
    )

def assert_group_disjoint(groups_a: pd.Series, groups_b: pd.Series) -> None:
    overlap = set(groups_a.dropna()).intersection(set(groups_b.dropna()))
    assert not overlap, f"Entity overlap across splits: {len(overlap)} shared IDs"

def assert_row_independent_inference(fitted_model, X_sample: pd.DataFrame) -> None:
    """Predicting row 0 must not depend on rows 1..N in the inference batch."""
    p_batch = fitted_model.predict_proba(X_sample)[0]
    X_perturbed = X_sample.copy()
    for col in X_perturbed.select_dtypes(include="number").columns:
        X_perturbed.iloc[1:, X_perturbed.columns.get_loc(col)] = 999_999.0
    p_perturbed = fitted_model.predict_proba(X_perturbed)[0]
    assert np.allclose(p_batch, p_perturbed, atol=1e-12), "Batch-level inference leakage detected"

def assert_clone_unfitted_clean(pipeline, X_synth: pd.DataFrame, y_synth: np.ndarray) -> None:
    """Confirm pipeline clones cleanly and reproduces identical predictions from seed."""
    p1 = clone(pipeline).fit(X_synth, y_synth).predict_proba(X_synth)
    p2 = clone(pipeline).fit(X_synth, y_synth).predict_proba(X_synth)
    assert np.allclose(p1, p2, atol=1e-12), "Non-deterministic pipeline fit"
```
