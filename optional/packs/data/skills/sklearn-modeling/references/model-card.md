# Model Card & metadata sidecar template (BRB)

Every promoted model at BRB ships with two governance files committed to docs/artifacts (containing **zero** customer PII, per `.claude/agents/data-scientist.md`, LGPD Lei 13.709/2018 and LC 105/2001):
1. A human-readable **Model Card** (`.specs/docs/model-card-<model-id>.md` or `docs/models/<model-id>.md`).
2. A machine-readable **`<model-id>.meta.json` sidecar** next to `<model-id>.skops` for automated schema validation and serving endpoints.

---

## 1. Markdown Model Card template

```markdown
# Model Card: <model_id> (v<major.minor.patch>)

## 1. Identity & Governance
- **Business domain**: Credit Risk | Fraud Prevention | Churn / Retention | Pricing & Limits
- **Owner squad / unit**: <team_name>
- **Independent validation tier (CMN Res. 4.557 / BCB)**: Tier 1 (High materiality) | Tier 2 | Tier 3
- **Training date**: YYYY-MM-DD
- **Git commit SHA**: `<git_sha>`
- **Artifact file & SHA-256**: `<path_to_skops>` (`<sha256_hex>`)
- **Runtime stack (`uv.lock`)**: Python `<x.y.z>`, scikit-learn `<x.y.z>`, skops `<x.y.z>`, numpy `<x.y.z>`, pandas `<x.y.z>`

## 2. Intended Use & Out-of-Scope Uses
- **Primary decision supported**: <e.g., Automated retail PF personal-loan origination PD cutoff + risk band assignment>
- **Eligible population**: <e.g., Active PF account holders >= 18yo applying via mobile/branch, ticket R$ 500 - R$ 80,000>
- **Out-of-scope / prohibited uses**: <e.g., PJ corporate credit, debt renegotiation/recovery pricing, HR decisions, marketing exclusion>
- **Human-in-the-loop / override policy**: <e.g., Grey-zone PD in [0.06, 0.11] routed to credit analyst desk; automated declines reviewable on request per LGPD Art. 20>

## 3. Problem Framing & Window Specification
- **Unit of prediction**: <e.g., `id_proposta` per `id_cliente` at `dt_submissao` ($t_0$)>
- **Target definition ($Y = 1$)**: <e.g., >= 90 days past due on any installment within 12 months of disbursement>
- **Observation window**: $[t_0 - 12\text{m}, t_0]$, respecting source availability lag (`dt_disponivel <= t_0`)
- **Performance window & maturation gap**: $(t_0, t_0 + 12\text{m}]$; all `train` and `calib` cohorts matured on or before `<oot_start_date>`
- **Exclusions & indeterminate treatment**: <e.g., Cancelled proposals not disbursed; fraud-flagged accounts handled by separate fraud model>
- **Error cost assumptions**: $C_{\text{FP}} = \text{R\$ } <x>$ (lost margin / review), $C_{\text{FN}} = \text{R\$ } <y>$ ($\text{LGD} \times \text{EAD}$)

## 4. Cohort & Data Lineage Summary (Aggregates Only)
| Cohort | Safra range (`dt_ref`) | Rows | Unique customers | Event rate ($\bar{y}$) | Dataset SHA-256 |
|--------|------------------------|------|------------------|------------------------|-----------------|
| Train (5-fold CV) | YYYY-MM to YYYY-MM | <N> | <M> | <p%> | `<sha256>` |
| Calibration / Threshold | YYYY-MM to YYYY-MM | <N> | <M> | <p%> | `<sha256>` |
| OOT Holdout (touched once) | YYYY-MM to YYYY-MM | <N> | <M> | <p%> | `<sha256>` |

- **Upstream tables / views**: `<schema.table_a>`, `<schema.table_b>` (read-only; point-in-time verified)

## 5. Pipeline Architecture, Features & LGPD Art. 20 Explainability
- **Preprocessing**: `ColumnTransformer` (`SimpleImputer(strategy="median", add_indicator=True)`, `OneHotEncoder(handle_unknown="infrequent_if_exist")`, `TargetEncoder(random_state=42)`)
- **Estimator**: `<estimator_class_and_key_hyperparams>`
- **Calibration & threshold**: `CalibratedClassifierCV(FrozenEstimator(pipe), method="sigmoid")` + `<TunedThresholdClassifierCV | FixedThresholdClassifier>` (`threshold = <0.xxxx>`)
- **Excluded sensitive / proxy columns**: `cpf`, `nome`, `conta`, `agencia`, gender, race, marital status, raw 8-digit `cep`
- **Top OOT permutation importance drivers (`scoring="average_precision"`, 10 repeats)** & **LGPD Art. 20 reason codes**:

| Feature | OOT Perm. Importance (mean +/- std) | Expected monotonicity | Plain-language Art. 20 review criteria |
|---------|-------------------------------------|-----------------------|----------------------------------------|
| `<feat_1>` | `<0.0xxx +/- 0.00xx>` | `<+ / ->` | `<e.g., Ratio of monthly debt service to verified income>` |
| `<feat_2>` | `<0.0xxx +/- 0.00xx>` | `<+ / ->` | `<e.g., Days in arrears across credit bureau facilities in prior 6m>` |

## 6. Performance Benchmark
| Model | Split | ROC-AUC | Gini | KS | PR-AUC | Brier | Calib. Ratio ($\overline{\hat{p}}/\bar{y}$) | Net Cost / Obs |
|-------|-------|---------|------|----|--------|-------|---------------------------------------------|----------------|
| `DummyClassifier("prior")` | OOT | 0.500 | 0.000 | 0.000 | `<pi>` | `<x>` | `<x>` | `<x>` |
| `LogisticRegression` baseline | Train CV | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` |
| `LogisticRegression` baseline | OOT | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` |
| **Final calibrated pipeline** | Train CV | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` |
| **Final calibrated pipeline** | OOT | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` | `<x>` |

- **OOT decile monotonicity**: `<PASS | FAIL>` (attach 10-bin decile capture table)

## 7. Fairness & Subgroup Audit (OOT)
| Slice / Group | Share of OOT | Approval / Selection Rate | Disparate Impact Ratio (vs ref) | FPR | FNR | Calib. Ratio ($\overline{\hat{p}}/\bar{y}$) |
|---------------|--------------|---------------------------|---------------------------------|-----|-----|---------------------------------------------|
| Age 18-25 | `<p%>` | `<p%>` | `<0.xx>` | `<x>` | `<x>` | `<x>` |
| Age 26-60 (ref) | `<p%>` | `<p%>` | `1.00` | `<x>` | `<x>` | `<x>` |
| Age 60+ (Estatuto do Idoso check) | `<p%>` | `<p%>` | `<0.xx>` | `<x>` | `<x>` | `<x>` |
| Region DF vs Entorno/Other UF | `<p%>` | `<p%>` | `<0.xx>` | `<x>` | `<x>` | `<x>` |
| New-to-bank vs Existing client | `<p%>` | `<p%>` | `<0.xx>` | `<x>` | `<x>` | `<x>` |

- **Fairness sign-off**: Flag any Disparate Impact Ratio $< 0.80$ or calibration gap $> \pm 15\%$ for business/legal review before deployment.

## 8. Stability, Monitoring & Kill-Switch Plan
- **Initial Score PSI (`train` vs `oot`)**: `<0.0xx>` | **Max top-10 feature CSI**: `<0.0xx>` (`<feat_name>`)
- **Production monitoring cadence**: Weekly input null-rate & Score PSI; monthly CSI + early delinquency proxy (FPD30 / SPD60); full 12m realized Gini/KS/calibration upon cohort maturation.
- **Alert & fallback triggers**:
  - Score PSI $\ge 0.10$ or any top-5 feature CSI $\ge 0.15$: open investigation ticket within 5 business days.
  - Score PSI $\ge 0.25$, realized OOT KS drop $> 0.08$, or calibration ratio outside $[0.80, 1.25]$: freeze automated expansion, route borderline band to manual desk or fall back to policy ruleset `<fallback_id>`.

## 9. Known Limitations & Open Risks
- <Bullet list of structural blind spots, thin segments, macro-cycle limitations and scheduled re-validation date>
```

---

## 2. Companion `<model-id>.meta.json` sidecar schema

Emit this JSON file next to `<model-id>.skops` during training so inference services validate inputs and expose `GET /model/version` without reading training data:

```json
{
  "model_id": "credit_pd_pf_pessoal",
  "model_version": "1.0.0",
  "created_at_utc": "2026-12-01T20:00:00Z",
  "git_commit": "a1b2c3d4e5f6",
  "artifact_file": "credit_pd_pf_pessoal_v1.skops",
  "artifact_sha256": "<64-char-hex>",
  "versions": {
    "python": "3.13.x",
    "scikit_learn": "1.9.1",
    "skops": "0.16.0",
    "numpy": "2.5.5",
    "pandas": "3.0.6"
  },
  "windows": {
    "observation_months": 12,
    "performance_months": 12,
    "train_start": "2023-06-01",
    "train_end": "2025-03-31",
    "calib_start": "2025-04-01",
    "calib_end": "2025-06-30",
    "oot_start": "2025-07-01",
    "oot_end": "2025-11-30"
  },
  "data_hashes": {
    "train_sha256": "<64-char-hex>",
    "calib_sha256": "<64-char-hex>",
    "oot_sha256": "<64-char-hex>"
  },
  "decision_threshold": 0.0842,
  "feature_schema": [
    {"name": "comprometimento_renda", "dtype": "float64", "nullable": true, "min": 0.0, "max": 5.0},
    {"name": "qtd_consultas_90d", "dtype": "int64", "nullable": true, "min": 0, "max": 200},
    {"name": "canal_origem", "dtype": "string", "nullable": false, "allowed": ["app", "agencia", "correspondente"]}
  ],
  "oot_metrics": {
    "n_obs": 48210,
    "prevalence": 0.0614,
    "roc_auc": 0.774,
    "gini": 0.548,
    "ks": 0.412,
    "pr_auc": 0.246,
    "brier": 0.0518,
    "calibration_ratio": 0.986,
    "score_psi_train_vs_oot": 0.038
  }
}
```
