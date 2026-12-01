---
name: gradient-boosting-and-tuning
description: Train, tune, constrain, explain and persist production GBDT models (LightGBM, XGBoost, CatBoost) with Optuna CV, monotonic constraints, SHAP reason codes and WoE scorecard benchmarks. Use when building or tuning tabular banking ML models: "LightGBM", "XGBoost", "CatBoost", "Optuna", "SHAP", "otimizar hiperparametros", "scorecard".
---

# Gradient boosting and tuning

Build governed, monotonic, explainable GBDT models (LightGBM, XGBoost, CatBoost) for BRB / Nacao BRB FLA (~4M digital banking customers: accounts, cards, Pix, personal credit, investments, insurance, +Mengao loyalty/cashback, match-day spikes) under LC 105/2001 (bank secrecy), LGPD (Lei 13.709/2018, Art. 20), BACEN Res. CMN 4.893/2021 (cybersecurity and cloud/AI data boundary) and Res. CMN 4.557 (model risk governance). Follow all general data-handling rules in `.claude/agents/data-scientist.md`.

Check pinned versions in `pyproject.toml`, `uv.lock` or `requirements*.txt` before writing code and target those exact APIs. If nothing is pinned, start from the versions at the bottom of this file.

Deep references:
- [references/monotonic-and-shap.md](references/monotonic-and-shap.md) - GBDT vs WoE scorecard gate, monotonic/interaction constraints across engines, `shap.TreeExplainer`, LGPD Art. 20 adverse-action reason codes and proxy discrimination audit.
- [references/optuna-cv-template.md](references/optuna-cv-template.md) - leakage-free temporal CV + inner early stopping, Optuna 5.x study template, engine comparison and safe serialization with `model.meta.json`.

## Hard rules

1. **Check pinned versions first.** Respect `pyproject.toml` / `uv.lock`. On LightGBM >= 4.0 pass `callbacks=[lgb.early_stopping(...)]` (never `early_stopping_rounds=` in `lgb.train`); on XGBoost >= 3.0 use `tree_method="hist"` with `.ubj`/`.json` for native categoricals; on Optuna >= 5.0 note `TPESampler` defaults to multivariate TPE with constant liar.
2. **Enforce bank secrecy and cloud boundaries (LC 105/2001, Res. CMN 4.893/2021).** Strip direct identifiers (`cpf`, `cnpj`, `conta`, `cartao`, `nome`, `email`, `telefone`) before modeling. Never write customer rows, raw SHAP explanations with IDs, or Optuna trial payloads containing PII to logs, git or unapproved external services.
3. **Beat a WoE / logistic scorecard baseline first (Res. CMN 4.557).** Always benchmark a regularized logistic regression (or WoE/IV scorecard) on the exact same out-of-time (OOT) split. Promote a GBDT only when it delivers a material OOT lift (e.g., >= +1.5 to 2.0 pp KS or verified net credit value gain) that justifies higher complexity and governance cost.
4. **Use native categoricals and native missingness by default.** Pass `category` dtype to LightGBM, `category` + `enable_categorical=True` + `tree_method="hist"` to XGBoost, and `cat_features` to CatBoost. Do not blind-impute missing bureau/history values when missingness is informative; freeze category levels from training folds only.
5. **Leakage-free early stopping.** Run early stopping strictly on an inner validation fold inside temporal/grouped CV. Never pass the OOT holdout set as `eval_set` or `valid_sets`. Refit the final model with the CV median `best_iteration` (scaled for train size) or a dedicated disjoint pre-OOT validation slice.
6. **Enforce monotonic and interaction constraints on regulated risk/pricing models.** Encode business direction via `monotone_constraints` (e.g., higher `dias_atraso` or card utilization must never lower predicted PD; higher verified income must not raise PD) and isolate volatile signals (such as match-day spikes or loyalty promos) with `interaction_constraints` where needed. Set `0` for categorical columns in LightGBM.
7. **Bound and seed every Optuna study.** Use `TPESampler(seed=SEED)` with `MedianPruner` or `HyperbandPruner`, explicit `n_trials` and `timeout` caps, and nested/temporal CV (`TimeSeriesSplit` with maturation gap or `StratifiedGroupKFold` by `id_cliente`). Log study metadata to a local RDB/JSONL artifact without PII.
8. **Calibrate before decisioning.** Raw GBDT margins or probabilities are uncalibrated under class imbalance or weighting. Fit post-hoc calibration (`sigmoid` or `isotonic` with >= 1,000 positives) on a disjoint temporal calibration cohort before applying PD cutoffs or pricing tiers.
9. **Explain on held-out data and map LGPD Art. 20 reason codes.** Compute `shap.TreeExplainer` on validation/OOT slices (never training fit), map top-K adverse SHAP contributions (grouped by business factor) to plain Portuguese reason codes, and audit proxy discrimination (CEP, region, demographic/behavioral proxies).
10. **Persist safely with schema and feature-order lock.** Save native model formats (`model.save_model` to `.txt` with `num_iteration=best_iteration` for LightGBM, `.ubj`/`.json` for XGBoost, `.cbm` for CatBoost) or `skops.io` with an explicit type allow-list. Avoid raw `pickle`. Emit a `model.meta.json` sidecar with exact feature order, category levels, constraints, library versions and SHA-256.

## Workflow

1. **Benchmark the baseline scorecard.** Partition `train`, `calib` and `oot` temporally respecting label maturation (`dt_ref + W_perf <= cutoff_oot`) and customer grouping. Fit a regularized `LogisticRegression` / WoE scorecard and record OOT ROC-AUC, Gini, KS, PR-AUC and Brier.
2. **Choose the GBDT engine and freeze schema.**
   - **LightGBM**: default for large tabular tables (~4M Nacao BRB FLA customers, fast histogram training, leaf-wise splits).
   - **XGBoost**: strong when GPU/hist speed, UBJSON portability or strict interaction/monotonic constraints are required.
   - **CatBoost**: strong when high-cardinality categoricals (MCC, channel, campaign, product tier) dominate.
   Cast categoricals to `pd.CategoricalDtype(categories=train_cats)` (with explicit `"__MISSING__"` for CatBoost) and keep numeric `NaN` native.
3. **Define monotonic and interaction constraints.** Map every constrained feature from the domain sign table in [references/monotonic-and-shap.md](references/monotonic-and-shap.md) into a vector aligned to `FEATURE_ORDER`.
4. **Tune with Optuna on temporal/grouped CV with inner early stopping.**
   ```python
   import lightgbm as lgb
   import numpy as np
   import optuna
   from sklearn.metrics import average_precision_score

   SEED = 42
   sampler = optuna.samplers.TPESampler(seed=SEED)
   pruner = optuna.pruners.MedianPruner(n_startup_trials=10, n_warmup_steps=1)

   def objective(trial: optuna.Trial) -> float:
       params = {
           "objective": "binary", "metric": "average_precision", "verbose": -1,
           "random_state": SEED, "n_jobs": 4, "monotone_constraints": MONOTONE_VEC,
           "learning_rate": trial.suggest_float("learning_rate", 0.01, 0.1, log=True),
           "num_leaves": trial.suggest_int("num_leaves", 15, 63),
           "min_child_samples": trial.suggest_int("min_child_samples", 50, 500),
           "subsample": trial.suggest_float("subsample", 0.6, 1.0),
           "colsample_bytree": trial.suggest_float("colsample_bytree", 0.5, 1.0),
           "reg_alpha": trial.suggest_float("reg_alpha", 1e-3, 10.0, log=True),
           "reg_lambda": trial.suggest_float("reg_lambda", 1e-3, 10.0, log=True),
       }
       scores, best_iters = [], []
       for step, (tr_idx, va_idx) in enumerate(TEMPORAL_SPLITS):
           dtr = lgb.Dataset(X_tr.iloc[tr_idx], label=y_tr.iloc[tr_idx])
           dva = lgb.Dataset(X_tr.iloc[va_idx], label=y_tr.iloc[va_idx], reference=dtr)
           bst = lgb.train(
               params, dtr, num_boost_round=2000, valid_sets=[dva],
               callbacks=[lgb.early_stopping(50, verbose=False)],
           )
           preds = bst.predict(X_tr.iloc[va_idx], num_iteration=bst.best_iteration)
           scores.append(average_precision_score(y_tr.iloc[va_idx], preds))
           best_iters.append(bst.best_iteration)
           trial.report(float(np.mean(scores)), step=step)
           if trial.should_prune():
               raise optuna.TrialPruned()
       trial.set_user_attr("median_best_iter", int(np.median(best_iters)))
       return float(np.mean(scores))

   study = optuna.create_study(direction="maximize", sampler=sampler, pruner=pruner)
   study.optimize(objective, n_trials=40, timeout=1800)
   ```
   See [references/optuna-cv-template.md](references/optuna-cv-template.md) for XGBoost/CatBoost variants, `HyperbandPruner` and study persistence.
5. **Refit, calibrate and evaluate once on OOT.** Refit the best configuration on `train` using `median_best_iter`, calibrate on disjoint `calib`, then evaluate **once** on `oot`. Verify OOT lift over the WoE/logistic baseline, monotonic decile bad rates and Score/Feature PSI.
6. **Explain with SHAP and audit compliance.** Run `shap.TreeExplainer(bst)` on a stratified OOT sample (never training data). Verify zero monotonicity violations on constrained features, generate Portuguese LGPD Art. 20 adverse-action reason codes, and run the proxy discrimination audit from [references/monotonic-and-shap.md](references/monotonic-and-shap.md).
7. **Persist safely with metadata.**
   ```python
   import hashlib, json, pathlib

   model_path = pathlib.Path("artifacts/pd_lgbm_v1.txt")
   model_path.parent.mkdir(parents=True, exist_ok=True)
   final_bst.save_model(str(model_path), num_iteration=final_iters)
   sha256 = hashlib.sha256(model_path.read_bytes()).hexdigest()
   # Write model.meta.json with feature_order, categorical_levels, monotone_constraints, sha256, versions
   ```

## Proof

Run and attach command outputs plus aggregate tables (zero customer rows or PII):

- `uv sync --locked`, `uv run ruff format --check .`, `uv run ruff check .`, `uv run pyright` (or `mypy`) - zero errors.
- `uv run pytest -q` - passes automated tests for: zero monotonicity violations on perturbed OOT features, feature-order mismatch rejection, determinism across two runs, and native model round-trip prediction parity (`np.allclose`).
- **Champion vs challenger table** on CV (mean +/- std) and OOT: WoE/logistic baseline vs GBDT candidate on ROC-AUC, Gini, KS, PR-AUC, Brier and calibration ratio ($\overline{\hat{p}}/\bar{y}$).
- **Optuna study ledger**: sampler, pruner, seed, completed/pruned trial counts, best CV score, `median_best_iter` and wall-clock runtime.
- **SHAP & LGPD Art. 20 summary**: top-10 mean `|SHAP|` on OOT, reason-code coverage table (non-empty Portuguese reasons for 100% of declined cases), and proxy/fairness slice metrics (disparate impact >= 0.80, FPR/FNR/calibration parity).
- **Artifact integrity**: native model path (`.txt`/`.ubj`/`.cbm` or `.skops`), SHA-256 digest and validated `model.meta.json`.

## Anti-patterns

- Promoting a GBDT over a WoE/logistic scorecard without a material OOT KS/Gini/PR-AUC or economic lift.
- Passing the OOT holdout set as `eval_set` / `valid_sets` for early stopping (silent target leakage into iteration count and tuning).
- Fitting `OneHotEncoder` or target encoding on high-cardinality columns across the full dataset instead of using native categoricals fitted per fold.
- Leaving `monotone_constraints` unset on regulated credit PD/limit models so higher arrears can lower risk scores.
- Passing `early_stopping_rounds=` directly to `lgb.train()` on LightGBM 4.x (removed; use `callbacks=[lgb.early_stopping(...)]`).
- Saving an XGBoost `enable_categorical=True` model with `pickle` instead of `.ubj` or `.json` (breaks categorical metadata and creates deserialization risk).
- Running unbounded Optuna studies without `seed`, `n_trials`/`timeout` caps or pruning, or selecting trials by OOT score.
- Using tree split-count / gain `feature_importances_` or training-set SHAP values to justify LGPD Art. 20 adverse-action reason codes.
- Exposing raw column names (e.g., `vlr_fat_3m_null_flag`) or customer IDs in LGPD reason codes, notebooks or third-party AI tools.

Checked against: LightGBM 4.7.0, XGBoost 3.4.1, CatBoost 1.2.10, Optuna 5.1.0, SHAP 0.54.1, skops 0.16.0, Python 3.11-3.14 - as of 2026-12-01. Always check pinned versions in `pyproject.toml` / `uv.lock` first and adapt.
