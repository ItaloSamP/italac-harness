# Monotonic Constraints, SHAP Explainability & Credit Governance

Reference guide for BRB / Nacao BRB FLA credit, pricing, fraud and retention models under **Res. CMN 4.557** (model risk governance), **LGPD (Lei 13.709/2018, Art. 6 & Art. 20)**, **LC 105/2001** (bank secrecy) and **Res. CMN 4.893/2021** (cloud/AI data boundary).

---

## 1. GBDT vs WoE / Logistic Scorecard Decision Gate

Under Res. CMN 4.557, model complexity must be justified by out-of-time (OOT) performance and operational value. Always build a regularized logistic regression or Weight-of-Evidence (WoE/IV) scorecard first.

| Criterion | Prefer WoE / Logistic Scorecard | Promote Constrained GBDT |
|-----------|---------------------------------|--------------------------|
| OOT lift (KS / Gini / PR-AUC) | GBDT gain < 1.5 pp KS or within CV noise | GBDT gain >= 1.5-2.0 pp KS (or clear net credit value lift) |
| Sample size (positives) | Small (< 1,500 defaults / thin product) | Large (>= 5,000 defaults; e.g. ~4M Nacao BRB FLA base) |
| Feature interactions | Mostly additive bureau + income ratios | Nonlinear behavioral interactions (Pix, card utilization, +Mengao loyalty, match-day spikes) |
| Explainability & audit | Exact additive points table out-of-the-box | Monotonic constraints + `TreeExplainer` reason codes + Res. CMN 4.557 validation |
| Stability under drift | High (coarse monotonic WoE bins resist outliers) | Requires PSI/CSI monitoring and bounded tree depth (`num_leaves` / `max_depth`) |

**Promotion rule:** Document both challenger (GBDT) and champion (WoE/logistic) on the exact same OOT cohort, decile capture table and calibration plot before requesting approval.

---

## 2. Monotonic & Interaction Constraints Across Engines

Monotonic constraints guarantee that increasing feature $x_j$ never decreases (`+1`) or never increases (`-1`) the raw model margin $f(x)$, holding all other features fixed.

| Capability | LightGBM (4.7.x) | XGBoost (3.4.x) | CatBoost (1.2.x) |
|------------|------------------|-----------------|------------------|
| Monotonic param | `monotone_constraints=[1, -1, 0]` | `monotone_constraints=(1, -1, 0)` or dict `{"col": 1}` | `monotone_constraints=[1, -1, 0]` or dict `{"col": 1}` |
| Categorical cols | **Must be `0`** (not supported on categoricals) | **Must be `0`** on categoricals | **Must be `0`** on `cat_features` |
| Missing values | Native `NaN` routed freely; check missing-value direction | Native `NaN` routed freely; check missing-value direction | `nan_mode="Min"` or `"Max"` fixes missing direction |
| Interaction param | `interaction_constraints=[[0, 1], [2, 3]]` | `interaction_constraints=[[0, 1], [2, 3]]` (or feature names) | Not natively supported via list param (control via `depth` or separate sub-models) |
| Strictness knob | `monotone_constraints_method="advanced"` (tighter splits) | Enforced natively in `tree_method="hist"` | Enforced natively on symmetric/oblivious trees |

### BRB / Nacao BRB FLA Credit PD Constraint Blueprint

Align every constraint to `FEATURE_ORDER` (example for 90-day default PD; `1` = higher feature increases PD, `-1` = higher feature lowers PD, `0` = unconstrained):

| Feature | Expected Sign | Constraint | Domain Rationale |
|---------|---------------|------------|------------------|
| `dias_atraso_max_90d` | Higher -> higher PD | `+1` | Past delinquency must never reduce predicted default risk |
| `utilizacao_limite_cartao` | Higher -> higher PD | `+1` | Near-100% credit card utilization signals liquidity stress |
| `qtd_consultas_bureau_30d` | Higher -> higher PD | `+1` | Credit-seeking bursts indicate higher short-term risk |
| `razao_parcela_renda` | Higher -> higher PD | `+1` | Higher debt-to-income burden increases default probability |
| `renda_verificada_mensal` | Higher -> lower PD | `-1` | Higher verified income increases repayment capacity |
| `tempo_relacionamento_meses` | Higher -> lower PD | `-1` | Longer Nacao BRB FLA tenure lowers early-default risk |
| `saldo_medio_investimentos_90d` | Higher -> lower PD | `-1` | Liquid investment buffer lowers PD |
| `canal_aquisicao` (categorical) | Unconstrained | `0` | Nominal category; LightGBM/XGBoost require `0` |
| `flag_matchday_flamengo_d0` | Unconstrained / isolated | `0` | Transient match-day volume spike; isolate in `interaction_constraints` so it does not distort credit-bureau splits |

---

## 3. Automated Monotonicity Verification (`pytest`)

Run this test in CI on every trained model before signing off:

```python
import numpy as np
import pandas as pd

def assert_monotonic_oot(
    predict_fn,
    X_oot: pd.DataFrame,
    constraints: dict[str, int],
    n_sample: int = 500,
    seed: int = 42,
    tol: float = 1e-7,
) -> None:
    """Verify zero monotonicity violations across empirical quantiles on OOT."""
    rng = np.random.default_rng(seed)
    sample = X_oot.iloc[rng.choice(len(X_oot), size=min(n_sample, len(X_oot)), replace=False)].copy()

    for col, direction in constraints.items():
        if direction == 0:
            continue
        grid = np.nanquantile(X_oot[col].dropna(), np.linspace(0.05, 0.95, 10))
        grid = np.unique(grid)
        preds = []
        for val in grid:
            perturbed = sample.copy()
            perturbed[col] = val
            preds.append(np.asarray(predict_fn(perturbed), dtype=float))
        diffs = np.diff(np.vstack(preds), axis=0)  # shape (len(grid)-1, n_sample)
        if direction == 1:
            violations = int(np.sum(diffs < -tol))
        else:
            violations = int(np.sum(diffs > tol))
        assert violations == 0, f"Monotonicity violation on {col} (dir={direction}): {violations} pairs"
```

---

## 4. `shap.TreeExplainer` Best Practices

1. **Always explain on validation/OOT slices, never on training rows.** Training SHAP overstates overfitted splits.
2. **Choose perturbation mode deliberately:**
   - `feature_perturbation="tree_path_dependent"` (default, fast, exact for trees, requires no background set): use for global importance and fast batch reason codes.
   - `feature_perturbation="interventional"` with a stratified `train` background sample (`n=200-1000`, zero PII): use when correlated features distort path-dependent credit attribution or when validating against linear/WoE baselines.
3. **Log-odds vs probability space:** TreeExplainer defaults to raw margin (log-odds for binary classification), which is additive and preserves sign cleanly for ranking adverse factors. Pass `model_output="probability"` only with an interventional background dataset when probability-scale attributions are explicitly required.
4. **LightGBM binary output shape:** On SHAP >= 0.45 (including 0.54.x), `explainer.shap_values(X)` for binary LightGBM/XGBoost returns a 2D array `(n_samples, n_features)` for the positive class; assert `shap_vals.ndim == 2` in code so version upgrades never silently slice the wrong axis.
5. **Group correlated features before reporting:** Sum SHAP values across engineered variants of the same concept (e.g., `utilizacao_cartao_30d` + `utilizacao_cartao_90d` -> `UTILIZACAO_CREDITO`) before ranking top-K drivers.

---

## 5. LGPD Art. 20 Adverse-Action Reason Codes

LGPD Art. 20 grants customers the right to request review and clear, adequate criteria for automated decisions (credit denial, limit reduction, pricing tier).

### Reason-Code Mapping Rules
- Map **grouped SHAP contributions** that **increase risk** (`shap_group > 0` for PD models) sorted descending, taking the top 3-4 factors.
- Never expose internal column names, thresholds, model weights or raw customer data.
- Keep reason codes in clear Portuguese approved jointly by Credit Risk, Legal/DPO and Customer Experience.
- Log only `decision_id`, `model_version`, `reason_codes` (codes only) and aggregate counts — never PII in ML telemetry (LC 105/2001, Res. CMN 4.893/2021).

```python
import numpy as np
import pandas as pd
import shap

FEATURE_TO_FACTOR = {
    "dias_atraso_max_90d": "HISTORICO_PAGAMENTO",
    "qtd_parcelas_atraso_12m": "HISTORICO_PAGAMENTO",
    "utilizacao_limite_cartao": "COMPROMETIMENTO_LIMITE",
    "razao_parcela_renda": "COMPROMETIMENTO_RENDA",
    "qtd_consultas_bureau_30d": "CONSULTAS_RECENTES",
    "tempo_relacionamento_meses": "TEMPO_RELACIONAMENTO",
    "renda_verificada_mensal": "CAPACIDADE_PAGAMENTO",
}

FACTOR_TO_PT_REASON = {
    "HISTORICO_PAGAMENTO": "Historico recente de atrasos ou apontamentos de pagamento",
    "COMPROMETIMENTO_LIMITE": "Alto percentual de utilizacao do limite de credito disponivel",
    "COMPROMETIMENTO_RENDA": "Comprometimento elevado da renda com obrigacoes de credito",
    "CONSULTAS_RECENTES": "Volume elevado de consultas recentes de credito no mercado",
    "TEMPO_RELACIONAMENTO": "Historico de relacionamento ainda insuficiente para o limite solicitado",
    "CAPACIDADE_PAGAMENTO": "Renda comprovada incompativel com o valor ou parcela solicitada",
}

def build_adverse_reason_codes(
    model,
    X_declined: pd.DataFrame,
    top_k: int = 3,
) -> list[list[str]]:
    explainer = shap.TreeExplainer(model, feature_perturbation="tree_path_dependent")
    shap_vals = np.asarray(explainer.shap_values(X_declined))
    assert shap_vals.ndim == 2 and shap_vals.shape[1] == X_declined.shape[1]

    cols = list(X_declined.columns)
    reasons_out: list[list[str]] = []
    for row in shap_vals:
        factor_totals: dict[str, float] = {}
        for col, val in zip(cols, row, strict=True):
            factor = FEATURE_TO_FACTOR.get(col)
            if factor is not None:
                factor_totals[factor] = factor_totals.get(factor, 0.0) + float(val)
        adverse = sorted(
            ((f, v) for f, v in factor_totals.items() if v > 0.0),
            key=lambda kv: kv[1],
            reverse=True,
        )
        reasons_out.append([FACTOR_TO_PT_REASON[f] for f, _ in adverse[:top_k]])
    return reasons_out
```

---

## 6. Proxy Discrimination & Fairness Audit (LGPD Art. 6 IX)

Even when protected attributes are excluded from `X`, GBDTs can reconstruct them via proxies (raw CEP, device model, regional match-day spending, payroll employer type).

### Mandatory Checks on OOT (using separately stored, non-feature audit slices)
1. **Selection-rate ratio (Disparate Impact):** $\text{DIR} = \frac{P(\hat{y}_{\text{approve}}=1 \mid g)}{P(\hat{y}_{\text{approve}}=1 \mid g_{\text{ref}})}$. Flag any protected/regional group with $\text{DIR} < 0.80$.
2. **Error-rate parity:** Report FPR and FNR gaps across age bands, gender (where legally collected for compliance audit) and UF/macro-region.
3. **Calibration parity:** Check $\overline{\hat{p}}_g / \bar{y}_g$ per group to ensure PD is not systematically over-estimated for specific regions or Nacao BRB FLA segments.
4. **Proxy-SHAP correlation check:** Measure Spearman/mutual-information correlation between each feature's SHAP values and held-out protected/geographic attributes (e.g., CEP prefix -> macro-region). Replace raw `cep` with coarse macroeconomic indicators only if justified and non-discriminatory.
5. **Res. CMN 4.893/2021 data boundary:** Never upload OOT slices, SHAP matrices or audit tables to external LLM/cloud endpoints. Run all fairness and SHAP notebooks inside BRB-approved infrastructure.
