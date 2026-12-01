# Observational Causal Inference — Nacao BRB FLA Digital Bank

Methods and falsification protocols when randomization is impossible, unethical or regulated (e.g., statutory Pix/regulatory changes, credit score approval cutoffs, historical +Mengao partnerships, app-wide outages, regional rollouts).

---

## 1. Method Selection Matrix

| Situation | Recommended Method | Key Identification Assumption | Mandatory Falsification Check |
|-----------|--------------------|-------------------------------|-------------------------------|
| Rollout affects a subset of customers/regions at time $t_0$ with pre/post panel data | **Difference-in-Differences (DiD)** | Parallel trends + no anticipation | Event-study plot + joint F-test on pre-treatment leads ($k < -1$) |
| Staggered rollout across cohorts/dates | **Cohort-specific DiD** (Callaway-Sant'Anna / Sun-Abraham) | Cohort parallel trends (never naive TWFE alone) | Cohort-by-cohort pre-trends + Goodman-Bacon decomposition |
| Policy/credit decision triggered by a sharp score/income cutoff $c$ | **Regression Discontinuity (RDD)** | Continuity of potential outcomes & no sorting at $c$ | Density continuity test at $c$ + covariate continuity + bandwidth sensitivity |
| Opt-in program (e.g., +Mengao cashback activation, investment product) with rich observed confounders | **IPW / Doubly Robust (AIPW / DML)** | Conditional ignorability (unconfoundedness) + overlap | Common-support trimming + post-weighting `SMD < 0.10` + E-value sensitivity |
| Time-to-churn, time-to-default, or time-to-first-Pix with right-censoring | **Survival Analysis (`lifelines`)** | Non-informative censoring (+ proportional hazards for Cox) | `check_assumptions()` on Cox PH; Kaplan-Meier log-rank check |

---

## 2. Difference-in-Differences (DiD)

### 2.1 Canonical & Event-Study Specification

Never run a bare 2x2 `post * treat` regression without inspecting pre-trends. Estimate the event-study model with unit ($\alpha_i$) and time ($\lambda_t$) fixed effects and **cluster standard errors by customer (`id_cliente`)** (or by treatment cluster, e.g., region/branch):

$$Y_{it} = \alpha_i + \lambda_t + \sum_{k = -K,\, k \neq -1}^{L} \beta_k \cdot \mathbf{1}[t - t_0 = k] \cdot D_i + \varepsilon_{it}$$

- Reference period $k = -1$ (the period immediately before treatment) is omitted.
- **Pre-trend check**: inspect $\hat{\beta}_{-K}, \dots, \hat{\beta}_{-2}$ visually (should hover around 0 with CIs crossing 0) and run a joint Wald/F-test $H_0: \beta_{-K} = \dots = \beta_{-2} = 0$.
- **Caveat (Roth 2022 / Rambachan-Roth)**: failing to reject $H_0$ does not *prove* parallel trends (low power can hide meaningful pre-trends). Report the minimum detectable pre-trend slope and test sensitivity to linear trend violations.

```python
import numpy as np
import pandas as pd
import statsmodels.formula.api as smf


def fit_event_study(df: pd.DataFrame, outcome: str, unit_col: str, time_col: str, rel_time_col: str) -> object:
    """
    df: balanced panel with unit_col, time_col, and rel_time_col (integer k; -999 for never-treated).
    Omits k = -1 as reference period. Clusters SEs at unit_col.
    """
    work = df.copy()
    leads_lags = sorted(k for k in work[rel_time_col].unique() if k not in (-1, -999))
    terms = []
    for k in leads_lags:
        col = f"k_{'m' if k < 0 else 'p'}{abs(k)}"
        work[col] = (work[rel_time_col] == k).astype(int)
        terms.append(col)

    formula = f"{outcome} ~ " + " + ".join(terms) + f" + C({time_col}) + C({unit_col})"
    # For large N (>5k customers), demean Y and regressors within unit (Frisch-Waugh-Lovell) instead of C(unit_col).
    model = smf.ols(formula, data=work).fit(cov_type="cluster", cov_kwds={"groups": work[unit_col]})
    return model
```

### 2.2 Staggered Adoption Warning

When different cohorts receive treatment at different dates (e.g., phased +Mengao feature rollout across 4M accounts), standard Two-Way Fixed Effects (TWFE) uses **already-treated units as controls for later-treated units**, causing negative weighting bias under heterogeneous or dynamic treatment effects.
- **Fix**: restrict controls to **never-treated** or **not-yet-treated** customers per cohort (Callaway & Sant'Anna 2021) or fit cohort-specific interaction event studies (Sun & Abraham 2021) and aggregate weighted by cohort share.

---

## 3. Regression Discontinuity Design (RDD) — Credit Score Cutoffs

Ideal for BRB personal credit approval, pre-approved card limit tiers, or interest-rate brackets assigned by an internal score $S_i$ crossing a hard threshold $c$ (e.g., $S_i \ge 650$).

### 3.1 Sharp vs Fuzzy RDD

- **Sharp RDD**: treatment flips deterministically from 0 to 1 at $S_i = c$. Estimate the local jump at $x_i = S_i - c = 0$:
  $$Y_i = \alpha + \tau D_i + \beta_1 x_i + \beta_2 (D_i \cdot x_i) + \varepsilon_i, \quad |x_i| \le h$$
  using triangular kernel weights $w_i = \max(0, 1 - |x_i|/h)$ and heteroscedasticity-robust (`HC3`) or clustered SEs.
- **Fuzzy RDD**: compliance is imperfect (e.g., manual credit underwriter overrides near $c$). Estimate $\tau_{\text{LATE}} = \frac{\text{Jump in } Y}{\text{Jump in } D}$ via local 2SLS (`D ~ Z` first stage, where $Z_i = \mathbf{1}[S_i \ge c]$) and verify strong first stage ($F > 10$).

```python
import numpy as np
import pandas as pd
import statsmodels.api as sm


def local_linear_rdd(df: pd.DataFrame, score_col: str, outcome_col: str, cutoff: float, bandwidth: float) -> dict:
    sub = df.loc[(df[score_col] - cutoff).abs() <= bandwidth].copy()
    x = (sub[score_col] - cutoff).to_numpy(dtype=float)
    d = (sub[score_col] >= cutoff).astype(float).to_numpy()
    w = 1.0 - np.abs(x) / bandwidth  # triangular kernel

    X = sm.add_constant(np.column_stack([d, x, d * x]))
    fit = sm.WLS(sub[outcome_col].to_numpy(dtype=float), X, weights=w).fit(cov_type="HC3")
    ci = fit.conf_int()[1]
    return {
        "late": float(fit.params[1]),
        "se": float(fit.bse[1]),
        "ci_low": float(ci[0]),
        "ci_high": float(ci[1]),
        "p_value": float(fit.pvalues[1]),
        "n_window": int(len(sub)),
    }
```

### 3.2 Mandatory RDD Validity Checks

1. **No manipulation / sorting at cutoff (McCrary density test)**: plot a fine histogram of $S_i$ around $c$ and test continuity of the density right vs left of $c$. A spike just above $c$ indicates score gaming or manual re-scoring -> RDD is invalid.
2. **Covariate continuity**: run `local_linear_rdd` on pre-determined covariates (customer age, tenure, prior Pix volume, region). Every pre-determined covariate must show zero statistically/economically meaningful jump at $c$.
3. **Bandwidth & specification sensitivity**: re-estimate at $0.5h, 0.75h, h, 1.5h, 2h$ and with a donut-hole (excluding exact boundary $c$ if scores are rounded); check that $\hat{\tau}$ is stable.
4. **External validity**: RDD identifies the **Local Average Treatment Effect (LATE)** at $S = c$. Never extrapolate a cutoff effect at score 650 to the entire 4M portfolio without explicit justification.

---

## 4. Propensity Score, IPW & Doubly Robust Estimation

Use when treatment is self-selected or targeted based on observed features (e.g., CRM propensity-targeted campaign without holdout, voluntary +Mengao cashback opt-in).

### 4.1 Overlap (Positivity) & Balance Checks

1. **Cross-fit propensity scores** $\hat{e}(X_i) = P(T_i = 1 \mid X_i)$ using out-of-fold predictions (`StratifiedKFold`, never in-sample) with strictly pre-treatment confounders $X$.
2. **Check overlap**: plot $\hat{e}(X)$ distributions for treated vs control. Trim units outside common support (standard: $\hat{e}(X) \in [0.05, 0.95]$) and report the exact % trimmed (trimming changes the estimand to the overlap population).
3. **Check Effective Sample Size (ESS)** for IPW weights $w_i$:
   $$\text{ESS} = \frac{(\sum w_i)^2}{\sum w_i^2}$$
   If $\text{ESS} \ll N$, weights are too extreme -> trim or use overlap weights $w_1 = 1-\hat{e}(X)$, $w_0 = \hat{e}(X)$.
4. **Verify post-weighting balance**: compute weighted Standardized Mean Difference on every confounder. **Hard bar: $|\text{SMD}_{\text{weighted}}| < 0.10$ on every confounder** (display pre vs post Love plot).

### 4.2 Doubly Robust Estimation (`econml`)

Doubly Robust (AIPW / `DRLearner` / `LinearDML`) is consistent if **either** the propensity model OR the outcome model is correctly specified, and enables heterogeneous treatment effect (CATE) estimation across +Mengao segments:

```python
from econml.dr import DRLearner
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor

SEED = 42
dr = DRLearner(
    model_propensity=HistGradientBoostingClassifier(max_depth=4, min_samples_leaf=50, random_state=SEED),
    model_regression=HistGradientBoostingRegressor(max_depth=4, min_samples_leaf=50, random_state=SEED),
    model_final=HistGradientBoostingRegressor(max_depth=3, min_samples_leaf=100, random_state=SEED),
    cv=5,
    min_propensity=0.05,
    random_state=SEED,
)
dr.fit(Y=y, T=treat, X=X_effect_mods, W=W_confounders)
ate = dr.ate(X=X_effect_mods)
ate_low, ate_high = dr.ate_interval(X=X_effect_mods, alpha=0.05)
```

### 4.3 Sensitivity to Unobserved Confounding

Because unconfoundedness is untestable, always report an **E-value** (VanderWeele & Ding 2017) for the point estimate and lower CI bound: the minimum strength of association (on the risk-ratio scale) an unmeasured confounder would need with both treatment and outcome to explain away the estimated effect.

---

## 5. Survival & Time-to-Event Analysis (`lifelines`)

Use for customer churn, time-to-first-default, or time-to-card-activation when follow-up is right-censored (customers joined at different dates).

```python
from lifelines import CoxPHFitter, KaplanMeierFitter

kmf = KaplanMeierFitter()
kmf.fit(durations=df["days_observed"], event_observed=df["churned"], label="Treatment")

cph = CoxPHFitter(penalizer=0.1)
cph.fit(df[["days_observed", "churned", "treat", "tenure_days", "pre_tpv"]],
        duration_col="days_observed", event_col="churned")
cph.check_assumptions(df, p_value_threshold=0.05)  # mandatory proportional hazards check
```

Never drop right-censored customers or treat censored duration as an observed event time (survivorship bias).

---

## 6. Regulatory & Governance Checklist (BRB)

| Regulation | Requirement for Experimentation & Causal Studies |
|------------|--------------------------------------------------|
| **LC 105/2001** (Bank Secrecy) | Keep all customer-level assignment, balance and outcome tables inside approved BRB environments; zero PII or raw rows in reports, plots or notebooks. |
| **LGPD (Lei 13.709/2018, Art. 6 & Art. 20)** | Honor marketing/push opt-outs in CRM experiments; for automated credit limit/rate policies, ensure explainable criteria and audit subgroup disparate impact across protected/regional slices. |
| **BACEN Res. CMN 4.893/2021** | Never transmit raw customer data, identifiers or granular transaction extracts to unapproved third-party cloud/AI endpoints for analysis or plotting. |
| **BACEN Res. CMN 4.557** (Model Risk) | Archive pre-registration, SQL snapshot hash, seed, code version, falsification checks, caveats and R$ impact memo whenever an experiment or causal estimate drives credit policy, pricing or provisioning. |
