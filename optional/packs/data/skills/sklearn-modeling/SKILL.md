---
name: sklearn-modeling
description: Train, validate, calibrate, explain and persist scikit-learn pipelines - zero-leakage ColumnTransformer, temporal/group splits, threshold tuning, PD calibration, risk metrics (AUC, Gini, KS, PR-AUC, PSI) and LGPD fairness checks. Use when building credit, risk, churn or fraud models: "treinar modelo", "credit scoring", "classificação", "regressão", "validação cruzada".
---

# scikit-learn modeling

Build leak-free, calibrated, auditable tabular ML pipelines for banking (credit scoring, PD/LGD/EAD, fraud, churn, limits) under LGPD (Lei 13.709/2018, Art. 6 and Art. 20) and bank secrecy (LC 105/2001). Follow the data-handling rules in `.claude/agents/data-scientist.md` at every step.

Check pinned versions in `pyproject.toml`, `uv.lock` or `requirements*.txt` before writing code and target those exact APIs. If nothing is pinned, start from the versions at the bottom of this file.

Deep references:
- [references/leakage-checklist.md](references/leakage-checklist.md) - temporal, entity, target and preprocessing leakage audit + pytest suite.
- [references/metrics-for-risk.md](references/metrics-for-risk.md) - Gini, KS, PR-AUC, decile capture/lift table, PSI/CSI, calibration and cost thresholds.
- [references/model-card.md](references/model-card.md) - BRB governance Model Card template (LGPD Art. 20, BCB/CMN model risk) and `model.meta.json` schema.

## Hard rules

1. **Check pinned versions first** (`pyproject.toml`, `uv.lock`, `requirements*.txt`). On scikit-learn >= 1.6 (including 1.9.x), wrap pre-fitted models in `FrozenEstimator(model)` - never pass deprecated `cv="prefit"`.
2. **Never expose PII in logs, plots, SHAP exports, tests or artifacts.** Drop identifiers (`cpf`, `cnpj`, `conta`, `agencia`, `nome`, `email`, `telefone`) from feature matrices before fitting; keep entity/date keys only in separate index arrays for splitting and cohort slicing. Report counts, hashes and aggregate metrics only, per `.claude/agents/data-scientist.md`.
3. **Frame windows and error costs before touching estimators.** Write down: unit of prediction, binary/continuous target formula, observation window $[t_0 - W_{\text{obs}}, t_0]$, performance window $(t_0, t_0 + W_{\text{perf}}]$, maturation/cure buffer, and business cost of FP vs FN (e.g., $\text{LGD} \times \text{EAD}$ vs lost margin or review cost).
4. **Baselines first.** Always benchmark `DummyClassifier(strategy="prior")` (or `DummyRegressor(strategy="median")` / `"mean"`) and a simple linear/shallow-tree pipeline (`LogisticRegression` or `Ridge`) on the exact same splits before promoting `HistGradientBoosting*` or ensembles.
5. **Split out-of-time and by entity - never random `train_test_split` on banking cohorts.** Default to an explicit temporal cutoff for out-of-time (OOT) validation/holdout (`t_train + W_perf <= t_oot` so training outcomes have matured before `t_oot`) and `TimeSeriesSplit(gap=...)` across cohorts (`safras`). Use `StratifiedGroupKFold` (`groups=id_cliente`) whenever a customer appears in multiple rows. Touch the OOT holdout **once**, at final evaluation.
6. **Zero leakage: every stateful transform lives inside `Pipeline` + `ColumnTransformer`.** Configure `.set_output(transform="pandas")` and `remainder="drop"`. Place `TargetEncoder(random_state=SEED)`, imputers, scalers and feature selectors strictly inside the pipeline so CV fits them per fold. Every feature must exist at prediction timestamp $t_0$.
7. **Never use raw accuracy on imbalanced targets.** Evaluate ranking with PR-AUC (`average_precision`), ROC-AUC, Gini ($2\cdot\text{AUC}-1$) and KS. Do not apply SMOTE/oversampling before splitting or when calibrated probabilities are needed (it distorts base rates); decouple probability estimation from thresholding via `TunedThresholdClassifierCV` or `FixedThresholdClassifier`.
8. **Calibrate probabilities whenever scores represent PD, Expected Loss or risk bands.** Fit `CalibratedClassifierCV(FrozenEstimator(pipe), method="sigmoid")` (use `"isotonic"` only with >= 1,000 positive calibration events) on a disjoint temporal calibration cohort, and verify with Brier score, calibration-in-the-large ($\overline{\hat{p}}/\bar{y}$) and `CalibrationDisplay`.
9. **Explain with out-of-sample permutation importance, never impurity importance.** Run `permutation_importance` on validation/OOT data with the business/risk scorer; use `shap` or `PartialDependenceDisplay` for directional sanity and LGPD Art. 20 reason codes.
10. **Audit fairness and protected proxies (LGPD Art. 6 & Art. 20).** Exclude protected attributes from `X`, test geographic/socioeconomic proxies (e.g., raw CEP), and report subgroup selection-rate ratio (disparate impact), FPR, FNR and calibration parity across demographic/regional slices.
11. **Deterministic end to end.** Pass `random_state=SEED` to every splitter, encoder, estimator, calibrator, threshold tuner and importance call; record dataset SHA-256 hashes and lock dependencies (`uv.lock`).
12. **Persist one self-contained pipeline safely.** Prefer `skops.io.dump` / `skops.io.load` with an explicit allow-list checked against `get_untrusted_types`, or `joblib.dump` verified by SHA-256 before loading. Never unpickle untrusted files. Emit a `model.meta.json` sidecar alongside every artifact.

## Workflow

1. **Frame & audit leakage.** Document unit, target, observation/performance windows, exclusions and cost matrix. Walk [references/leakage-checklist.md](references/leakage-checklist.md) on every candidate column.
2. **Partition cohorts.** Sort by reference timestamp `dt_ref`. Carve disjoint `train`, `calib` (for calibration + threshold tuning) and `oot` (final holdout) cohorts respecting label maturation (`dt_ref + W_perf <= cutoff_oot`). Build CV folds on `train` with `TimeSeriesSplit(n_splits=5, gap=...)` or `StratifiedGroupKFold(n_splits=5)`.
3. **Fit baselines.** Evaluate `DummyClassifier(strategy="prior")` and a regularized `LogisticRegression` pipeline (`DummyRegressor` + `Ridge` for regression targets such as LGD/EAD/income; score with MAE, RMSE and pinball loss).
4. **Assemble the leak-free pipeline.**
   ```python
   import numpy as np
   from sklearn.calibration import CalibratedClassifierCV
   from sklearn.compose import ColumnTransformer
   from sklearn.ensemble import HistGradientBoostingClassifier
   from sklearn.frozen import FrozenEstimator
   from sklearn.impute import SimpleImputer
   from sklearn.metrics import make_scorer
   from sklearn.model_selection import StratifiedGroupKFold, TunedThresholdClassifierCV, cross_validate
   from sklearn.pipeline import Pipeline
   from sklearn.preprocessing import OneHotEncoder, TargetEncoder

   SEED = 42
   pre = ColumnTransformer(
       transformers=[
           ("num", SimpleImputer(strategy="median", add_indicator=True), NUM_COLS),
           ("low_cat", OneHotEncoder(handle_unknown="infrequent_if_exist", min_frequency=0.01, sparse_output=False), LOW_CARD_COLS),
           ("high_cat", TargetEncoder(target_type="binary", smooth="auto", random_state=SEED), HIGH_CARD_COLS),
       ],
       remainder="drop",
       verbose_feature_names_out=False,
   ).set_output(transform="pandas")

   pipe = Pipeline([
       ("pre", pre),
       ("clf", HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, min_samples_leaf=50, random_state=SEED)),
   ])
   ```
5. **Cross-validate on `train`.**
   ```python
   cv = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=SEED)
   cv_res = cross_validate(
       pipe, X_train, y_train, groups=groups_train, cv=cv,
       scoring={"roc_auc": "roc_auc", "pr_auc": "average_precision", "brier": "neg_brier_score"},
       n_jobs=-1, error_score="raise",
   )
   ```
6. **Fit, calibrate PD and tune the decision threshold on disjoint cohorts.**
   ```python
   pipe.fit(X_train, y_train)
   cal_model = CalibratedClassifierCV(FrozenEstimator(pipe), method="sigmoid").fit(X_calib, y_calib)

   def net_credit_value(y_true: np.ndarray, y_pred: np.ndarray, *, c_fp: float = 150.0, c_fn: float = 4_500.0) -> float:
       fp = np.sum((y_true == 0) & (y_pred == 1))
       fn = np.sum((y_true == 1) & (y_pred == 0))
       return -float(c_fp * fp + c_fn * fn) / len(y_true)

   cost_scorer = make_scorer(net_credit_value, greater_is_better=True, response_method="predict")
   decision_model = TunedThresholdClassifierCV(
       FrozenEstimator(cal_model), scoring=cost_scorer, cv=5, random_state=SEED,
   ).fit(X_thresh, y_thresh)  # or FixedThresholdClassifier(FrozenEstimator(cal_model), threshold=pd_cutoff)
   ```
7. **Evaluate once on OOT holdout.** Compute ROC-AUC, Gini, KS, PR-AUC, Brier, calibration ratio ($\overline{\hat{p}}/\bar{y}$), decile capture table (verifying monotonic bad rates across deciles) and Score/Feature PSI across `safras` using [references/metrics-for-risk.md](references/metrics-for-risk.md).
8. **Explain & audit fairness.** Compute `permutation_importance(cal_model, X_oot, y_oot, scoring="average_precision", n_repeats=10, random_state=SEED)`. Check correlated-feature clusters, verify directional monotonicity on key risk drivers, map top drivers to plain-language LGPD Art. 20 reason codes, and run sliced fairness checks (selection rate ratio >= 0.80, FPR/FNR/calibration parity).
9. **Persist artifact + metadata sidecar + Model Card.**
   ```python
   import hashlib, json, pathlib, skops.io as sio

   artifact = pathlib.Path("artifacts/credit_pd_v1.skops")
   artifact.parent.mkdir(parents=True, exist_ok=True)
   sio.dump(decision_model, artifact)
   sha256 = hashlib.sha256(artifact.read_bytes()).hexdigest()

   unknown = sio.get_untrusted_types(file=artifact)
   assert set(unknown) <= ALLOWED_SKOPS_TYPES, f"Blocked types: {set(unknown) - ALLOWED_SKOPS_TYPES}"
   reloaded = sio.load(artifact, trusted=list(ALLOWED_SKOPS_TYPES))
   assert np.allclose(decision_model.predict_proba(X_oot[:32]), reloaded.predict_proba(X_oot[:32]))
   ```
   Write `credit_pd_v1.meta.json` and complete [references/model-card.md](references/model-card.md).

## Proof

Run and paste command outputs plus aggregate tables (never customer rows):

- `uv sync --locked`, `uv run ruff format --check .`, `uv run ruff check .`, `uv run pyright` (or `uv run mypy src`) - zero errors.
- `uv run pytest -q` - passes synthetic tests for: schema rejection on missing/extra columns, group/temporal split disjointness, pipeline non-leakage (perturbing test features of row $i$ never alters prediction of row $j$), determinism across two runs, and `.skops` round-trip parity.
- Cohort ledger: date ranges, row counts, unique entities, event prevalence and SHA-256 hashes for `train`, `calib`/`thresh` and `oot`.
- Benchmark table comparing `Dummy*`, linear baseline and final pipeline across CV (mean +/- std) and OOT: ROC-AUC, Gini, KS, PR-AUC, Brier, calibration ratio $\overline{\hat{p}}/\bar{y}$ and optimal threshold `decision_model.best_threshold_`.
- Decile capture table (10 bins on OOT showing monotonic bad-rate ordering) and PSI summary (`train` vs `oot` score PSI + top-5 feature CSI).
- Permutation importance top-10 table on OOT + subgroup fairness table (selection-rate ratio, FPR, FNR, calibration ratio).
- Artifact path, SHA-256 digest and validated `model.meta.json` + Model Card path.

## Anti-patterns

- Random `train_test_split` on longitudinal credit, fraud or churn tables (future safras and repeat customers leak into training).
- Calling `.fit()` / `.fit_transform()` on scalers, imputers, `TargetEncoder`, feature selectors or SMOTE over the full DataFrame before CV/OOT splitting.
- Including post-origination or post-event columns (collection actions, renegotiation flags, late fees, updated account status, unlagged bureau pulls).
- Optimizing or reporting raw `accuracy` on 1% default/fraud prevalence, or leaving the classification threshold at `0.5` without cost/capacity analysis.
- Using `CalibratedClassifierCV(..., cv="prefit")` (deprecated; wrap in `FrozenEstimator` instead) or fitting `"isotonic"` calibration on tiny positive counts (< 1,000 events).
- Interpreting `clf.feature_importances_` (impurity decrease) as feature contribution or LGPD Art. 20 explanation.
- Feeding CPF, conta, raw CEP or protected demographic attributes into `X`, or printing sample customer rows/SHAP records in logs or notebooks.
- Tuning hyperparameters, selecting features or picking thresholds on the OOT holdout cohort.
- Loading `.pkl` / `.joblib` files from unverified sources, or calling `skops.io.load(f, trusted=sio.get_untrusted_types(file=f))` blindly without checking an allow-list.
- Shipping a model binary without `random_state` seeds, feature schema, cutoff dates, SHA-256 digest and a completed Model Card.

Checked against: scikit-learn 1.9.1, skops 0.16.0, joblib 1.6.0, numpy 2.5.5, scipy 1.18.1, shap 0.54.1, Python 3.11-3.14 - as of 2026-12-01. Always check pinned versions in `pyproject.toml` / `uv.lock` first and adapt.
