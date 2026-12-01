# Optuna Temporal CV Template & Safe GBDT Persistence

Production template for leakage-free hyperparameter tuning, inner-fold early stopping, engine selection and safe artifact serialization for BRB / Nacao BRB FLA tabular models.

---

## 1. Leakage-Free Temporal & Grouped Split Layout

Never tune hyperparameters or run early stopping on the out-of-time (OOT) holdout. Respect label maturation ($t_{\text{train}} + W_{\text{perf}} \le t_{\text{next}}$) and customer grouping (`id_cliente`).

```text
|<------------------ TRAIN (Optuna CV) ------------------>|<- gap ->|<-- CALIB -->|<-- OOT (touch once) -->|
| Fold 1: [Tr 1] -> (Inner Val 1: ES + CV score)          |         | Calibrate   | Final Gini/KS/PR-AUC   |
| Fold 2: [Tr 1..2] -> (Inner Val 2: ES + CV score)       |         | PD + tune   | Deciles, PSI, SHAP,    |
| Fold 3: [Tr 1..3] -> (Inner Val 3: ES + CV score)       |         | threshold   | Fairness & Monotonicity|
```

- **Inner validation fold:** Used **both** for early stopping (`best_iteration`) and computing the fold's Optuna objective score.
- **Maturation gap:** Drop rows whose performance window overlaps the validation/OOT start date so immature accounts are never labeled as non-defaults.
- **Repeat customers:** If customers appear in multiple `safras`, ensure no `id_cliente` in a fold's validation slice leaks future behavior into the same fold's training slice (or use `StratifiedGroupKFold` for cross-sectional tasks).

---

## 2. Engine Comparison: LightGBM vs XGBoost vs CatBoost

| Dimension | LightGBM (4.7.x) | XGBoost (3.4.x) | CatBoost (1.2.x) |
|-----------|------------------|-----------------|------------------|
| Best fit | Default for ~4M-row tabular credit/churn/fraud | Strict interaction/monotonic constraints, GPU `hist`, UBJSON portability | High-cardinality categoricals (MCC, campaign, merchant, channel) |
| Native categoricals | `pandas` `category` dtype (auto-detected) | `pandas` `category` + `enable_categorical=True` + `tree_method="hist"` | `cat_features=[...]` (pass `str`/`int`; replace `NaN` with `"__MISSING__"`) |
| Native missingness | `np.nan` handled natively | `np.nan` handled natively | Numeric `np.nan` via `nan_mode="Min"` or `"Max"` |
| Early stopping API | `callbacks=[lgb.early_stopping(50, verbose=False)]` | `early_stopping_rounds=50` in constructor + `eval_set=[(X_va, y_va)]` | `early_stopping_rounds=50` + `eval_set=(X_va, y_va)` |
| Safe native format | `.txt` via `bst.save_model(path, num_iteration=best_iter)` | `.ubj` or `.json` via `model.save_model(path)` | `.cbm` via `model.save_model(path, format="cbm")` |

---

## 3. Optuna 5.x Multi-Engine Tuning Template

Optuna 5.x defaults `TPESampler` to **multivariate TPE** with **constant liar** enabled. Always fix `seed`, bound `n_trials` and `timeout`, and log studies to local storage (never containing PII).

```python
from __future__ import annotations

import json
import pathlib
import lightgbm as lgb
import numpy as np
import optuna
import pandas as pd
import xgboost as xgb
from catboost import CatBoostClassifier, Pool
from sklearn.metrics import average_precision_score

SEED = 42

def make_study(study_name: str, db_path: pathlib.Path, pruner_kind: str = "median") -> optuna.Study:
    sampler = optuna.samplers.TPESampler(seed=SEED)
    pruner: optuna.pruners.BasePruner = (
        optuna.pruners.HyperbandPruner(min_resource=1, max_resource=5, reduction_factor=2)
        if pruner_kind == "hyperband"
        else optuna.pruners.MedianPruner(n_startup_trials=10, n_warmup_steps=1)
    )
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return optuna.create_study(
        study_name=study_name,
        storage=f"sqlite:///{db_path.as_posix()}",
        load_if_exists=True,
        direction="maximize",
        sampler=sampler,
        pruner=pruner,
    )

def tune_xgboost(
    X_tr: pd.DataFrame,
    y_tr: pd.Series,
    splits: list[tuple[np.ndarray, np.ndarray]],
    monotone_vec: tuple[int, ...],
    n_trials: int = 40,
    timeout_sec: int = 1800,
) -> optuna.Study:
    study = make_study("pd_xgb_v1", pathlib.Path("artifacts/optuna_pd_xgb.db"))

    def objective(trial: optuna.Trial) -> float:
        params = {
            "objective": "binary:logistic",
            "eval_metric": "aucpr",
            "tree_method": "hist",
            "enable_categorical": True,
            "monotone_constraints": monotone_vec,
            "n_estimators": 2000,
            "early_stopping_rounds": 50,
            "random_state": SEED,
            "n_jobs": 4,
            "learning_rate": trial.suggest_float("learning_rate", 0.01, 0.1, log=True),
            "max_depth": trial.suggest_int("max_depth", 3, 7),
            "min_child_weight": trial.suggest_float("min_child_weight", 10.0, 200.0, log=True),
            "subsample": trial.suggest_float("subsample", 0.6, 1.0),
            "colsample_bytree": trial.suggest_float("colsample_bytree", 0.5, 1.0),
            "reg_alpha": trial.suggest_float("reg_alpha", 1e-3, 10.0, log=True),
            "reg_lambda": trial.suggest_float("reg_lambda", 1e-2, 50.0, log=True),
        }
        scores, best_iters = [], []
        for step, (tr_idx, va_idx) in enumerate(splits):
            clf = xgb.XGBClassifier(**params)
            clf.fit(
                X_tr.iloc[tr_idx], y_tr.iloc[tr_idx],
                eval_set=[(X_tr.iloc[va_idx], y_tr.iloc[va_idx])],
                verbose=False,
            )
            preds = clf.predict_proba(X_tr.iloc[va_idx])[:, 1]
            scores.append(average_precision_score(y_tr.iloc[va_idx], preds))
            best_iters.append(int(clf.best_iteration_) + 1)
            trial.report(float(np.mean(scores)), step=step)
            if trial.should_prune():
                raise optuna.TrialPruned()
        trial.set_user_attr("median_best_iter", int(np.median(best_iters)))
        return float(np.mean(scores))

    study.optimize(objective, n_trials=n_trials, timeout=timeout_sec)
    return study

def fit_catboost_fold(
    X_tr: pd.DataFrame, y_tr: pd.Series,
    X_va: pd.DataFrame, y_va: pd.Series,
    cat_cols: list[str],
    monotone_vec: list[int],
    trial: optuna.Trial,
) -> tuple[float, int]:
    tr_pool = Pool(X_tr, y_tr, cat_features=cat_cols)
    va_pool = Pool(X_va, y_va, cat_features=cat_cols)
    clf = CatBoostClassifier(
        loss_function="Logloss",
        eval_metric="PRAUC",
        iterations=2500,
        early_stopping_rounds=50,
        random_seed=SEED,
        monotone_constraints=monotone_vec,
        learning_rate=trial.suggest_float("learning_rate", 0.01, 0.1, log=True),
        depth=trial.suggest_int("depth", 4, 7),
        l2_leaf_reg=trial.suggest_float("l2_leaf_reg", 1.0, 30.0, log=True),
        random_strength=trial.suggest_float("random_strength", 0.5, 5.0),
        verbose=False,
    )
    clf.fit(tr_pool, eval_set=va_pool, use_best_model=True)
    preds = clf.predict_proba(va_pool)[:, 1]
    return float(average_precision_score(y_va, preds)), int(clf.get_best_iteration()) + 1
```

### Refitting After Early Stopping Without Peeking at OOT
- **Option A (recommended for expanding temporal CV):** Take `median_best_iter` from the winning trial's CV folds and refit on full `train` with `n_estimators = max(50, int(median_best_iter * 1.1))` (no `eval_set`).
- **Option B (large sample):** Hold out the most recent pre-`calib` temporal slice inside `train` strictly for final early stopping, keeping `calib` and `oot` completely untouched.
- **Export study summary:** Save `study.trials_dataframe()[["number", "value", "state", "params_*", "user_attrs_*"]]` to `artifacts/optuna_summary.json` (contains only hyperparameters and aggregate CV metrics, zero customer data).

---

## 4. Safe Persistence & `model.meta.json` Sidecar

Never persist production models with raw `pickle` (arbitrary code execution on load, brittle across library versions, and breaks XGBoost native categorical metadata).

| Engine / Wrapper | Preferred Format | Verification on Reload |
|------------------|------------------|------------------------|
| LightGBM `Booster` | `bst.save_model("model.txt", num_iteration=best_iter)` | `lgb.Booster(model_file="model.txt")` + `np.allclose` on synthetic/OOT slice |
| XGBoost `XGBClassifier` | `clf.save_model("model.ubj")` (or `.json`) | `loaded.load_model("model.ubj")` + `np.allclose` |
| CatBoost `CatBoostClassifier` | `clf.save_model("model.cbm", format="cbm")` | `loaded.load_model("model.cbm")` + `np.allclose` |
| Calibrated sklearn wrapper | `skops.io.dump(cal_model, "cal.skops")` | Check `sio.get_untrusted_types(file=...) <= ALLOWED_SKOPS_TYPES` before `sio.load` |

### Required `model.meta.json` Schema

Write this sidecar next to every model artifact so `@developer` and validation teams can enforce exact schema, category levels and reproducibility:

```json
{
  "model_id": "nacao_brb_fla_pd_lgbm_v1",
  "engine": "lightgbm",
  "artifact_path": "artifacts/pd_lgbm_v1.txt",
  "artifact_sha256": "<64-hex-sha256>",
  "created_at_utc": "2026-12-01T18:00:00Z",
  "seed": 42,
  "feature_order": [
    "dias_atraso_max_90d",
    "utilizacao_limite_cartao",
    "qtd_consultas_bureau_30d",
    "renda_verificada_mensal",
    "tempo_relacionamento_meses",
    "canal_aquisicao"
  ],
  "categorical_levels": {
    "canal_aquisicao": ["app_organico", "campanha_mengao", "indicacao", "outros"]
  },
  "monotone_constraints": {
    "dias_atraso_max_90d": 1,
    "utilizacao_limite_cartao": 1,
    "qtd_consultas_bureau_30d": 1,
    "renda_verificada_mensal": -1,
    "tempo_relacionamento_meses": -1,
    "canal_aquisicao": 0
  },
  "cohorts": {
    "train_range": ["2024-01-01", "2025-06-30"],
    "calib_range": ["2025-10-01", "2025-12-31"],
    "oot_range": ["2026-04-01", "2026-06-30"],
    "maturation_days": 90
  },
  "optuna": {
    "sampler": "TPESampler(seed=42)",
    "pruner": "MedianPruner",
    "n_trials_completed": 34,
    "n_trials_pruned": 6,
    "best_cv_pr_auc": 0.412,
    "median_best_iter": 385
  },
  "library_versions": {
    "python": "3.12.x",
    "lightgbm": "4.7.0",
    "optuna": "5.1.0",
    "shap": "0.54.1",
    "skops": "0.16.0"
  }
}
```
