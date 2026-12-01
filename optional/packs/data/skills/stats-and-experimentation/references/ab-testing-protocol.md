# A/B Testing Protocol — Nacao BRB FLA Digital Bank

Operational protocol for designing, running and auditing randomized controlled experiments across ~4M customers (digital accounts, cards, Pix, personal credit, investments, insurance and +Mengao loyalty/cashback).

---

## 1. Pre-Registration Template

Complete and freeze this spec in `.specs/docs/exp-<slug>.md` **before** traffic allocation starts.

| Field | Required content |
|-------|------------------|
| Experiment ID & Owner | `exp-YYYYMMDD-<slug>`, DS owner, Product/CRM owner, Risk/Compliance sign-off (mandatory for credit/pricing) |
| Decision & Hypothesis | "If we [intervention], then [primary metric] will change by at least [MDE] because [mechanism], leading to [Ship/Kill decision]." |
| Population & Eligibility | Exact SQL filter / cohort definition (e.g., active digital account >= 60d, not in collection, opted-in to push under LGPD) |
| Randomization Unit & Salt | `id_cliente` (SHA-256 hash with experiment-specific salt); split ratio (e.g., 50/50 or 80/20); stratification keys if used |
| Primary Metric (1 only) | Exact numerator, denominator, window, unit (e.g., 28d incremental card TPV per assigned customer, R$) |
| Guardrail Metrics | 30/90d delinquency (inadimplencia), account churn/opt-out, app/Pix p99 latency, SAC/Ouvidoria tickets per 10k customers, cashback cost ratio |
| Power & MDE | $\alpha = 0.05$ (two-sided), power $1-\beta = 0.80$, baseline mean/rate & std from last 28d, MDE (minimum economically worthwhile lift in R$ or pp), required $N$ per arm |
| Horizon & Calendar | Start/end dates; must span >= 14d, at least one payday (5o dia util) and Flamengo match-day cycle; post-exposure maturation window if measuring credit/retention |
| Analysis Plan | Fixed horizon vs Group Sequential (spending function); CUPED pre-period covariate $X$; winsorization cap (if any, e.g., p99.5); multiplicity method (Holm or BH-FDR) |
| Stopping / Kill Rule | Immediate halt if SRM $p < 0.001$, critical guardrail breaches SLA, or Risk/Compliance flags anomalous default/fraud spike |

---

## 2. Power Analysis, MDE & Clustering

### Sample Size Formulas (Two-Sided, Equal Arms)

- **Continuous metric**:
  $$n_{\text{arm}} = \frac{2 (z_{1-\alpha/2} + z_{1-\beta})^2 \, \sigma^2}{\text{MDE}^2}$$
- **Binary proportion** ($p_0$ baseline, $p_1 = p_0 + \text{MDE}$):
  $$n_{\text{arm}} = \frac{(z_{1-\alpha/2}\sqrt{2\bar{p}(1-\bar{p})} + z_{1-\beta}\sqrt{p_0(1-p_0)+p_1(1-p_1)})^2}{(p_1 - p_0)^2}, \quad \bar{p} = \frac{p_0+p_1}{2}$$
- **With CUPED**: multiply $n_{\text{arm}}$ by $(1 - \rho^2)$, where $\rho = \text{Corr}(Y, X_{\text{pre}})$ estimated from historical data.
- **Cluster-randomized experiments** (e.g., branch, region, merchant, household): multiply $n_{\text{arm}}$ by the Design Effect:
  $$\text{DEFF} = 1 + (\bar{m} - 1)\,\text{ICC}$$
  where $\bar{m}$ is average cluster size and $\text{ICC}$ is the intraclass correlation coefficient.

```python
import numpy as np
from statsmodels.stats.power import NormalIndPower, TTestIndPower
from statsmodels.stats.proportion import proportion_effectsize


def size_proportion(p0: float, mde_abs: float, alpha: float = 0.05, power: float = 0.80, ratio: float = 1.0) -> int:
    es = proportion_effectsize(p0 + mde_abs, p0)
    return int(np.ceil(NormalIndPower().solve_power(effect_size=es, alpha=alpha, power=power, ratio=ratio)))


def size_continuous(std: float, mde_abs: float, cuped_rho: float = 0.0, alpha: float = 0.05, power: float = 0.80) -> int:
    eff_std = std * np.sqrt(max(1e-6, 1.0 - cuped_rho**2))
    d = mde_abs / eff_std
    return int(np.ceil(TTestIndPower().solve_power(effect_size=d, alpha=alpha, power=power, ratio=1.0)))
```

### Unit of Randomization vs Analysis

| Scenario | Correct Unit | Trap to Avoid |
|----------|--------------|---------------|
| Push / +Mengao cashback campaign | `id_cliente` | Testing per push sent or per Pix transaction (ignores within-customer correlation) |
| Credit card limit / rate offer | `id_cliente` (or `id_conta` if 1:1) | Splitting multiple cards of the same CPF across arms (spillover) |
| App UX flow change | `id_cliente` (logged-in) | Session-level randomization (same customer sees both variants) |
| Ratio metric (e.g., spend per active user, approval rate per application) | Customer-level delta method or cluster bootstrap | Naive binomial test on applications when customers submit multiple applications |

---

## 3. Mandatory Sanity Checks

Run **before** looking at treatment outcomes.

### 3.1 Sample Ratio Mismatch (SRM)

```python
import numpy as np
from scipy import stats


def check_srm(counts: list[int], expected_ratios: list[float], threshold: float = 1e-3) -> dict:
    obs = np.asarray(counts, dtype=float)
    exp = obs.sum() * np.asarray(expected_ratios, dtype=float)
    stat, pval = stats.chisquare(obs, f_exp=exp)
    return {"chi2": float(stat), "p_value": float(pval), "halted": bool(pval < threshold)}
```

**If `p_value < 0.001` -> HALT.** Common banking root causes:
1. Trigger logging fires after a treatment-dependent step (e.g., push delivered vs push eligible, or app crash on treatment screen).
2. Different app versions (iOS/Android) or bot/crawler filters applied asymmetrically.
3. Re-randomization on retry or salt collision with a concurrent CRM campaign.
4. Eligibility query includes a mutable field (e.g., current balance) instead of a frozen pre-launch snapshot.

### 3.2 Pre-Period Balance Check (A/A)

Verify balance across pre-experiment covariates (prior 28d Pix count, card TPV, account balance bucket, tenure, +Mengao tier, credit band):

$$\text{SMD} = \frac{\bar{X}_T - \bar{X}_C}{\sqrt{(s_T^2 + s_C^2)/2}}$$

- Target: $|\text{SMD}| < 0.10$ on every covariate (prefer $< 0.05$ on large $N$).
- Also run an A/A test on the pre-period primary metric; if significant with large SMD, audit the randomization pipeline.

### 3.3 Calendar, Novelty & Match-Day Effects

Nacao BRB FLA traffic exhibits strong non-stationarity:
- **Flamengo match days** (Brasileirao, Libertadores, Copa do Brasil): sharp spikes in app opens, +Mengao engagement, Pix and card spend. Always run full multi-week windows or stratify/control by calendar day.
- **Payday & macro cycles**: 5o dia util, 15th/30th, 13o salario, Black Friday, invoice due dates (vencimento da fatura).
- **Novelty / primacy decay**: plot daily cumulative and day-by-day treatment effect across the horizon; if the lift decays monotonically toward zero after day 3-5, do not extrapolate day-1 lift to a full year.

---

## 4. Variance Reduction (CUPED)

CUPED (Controlled-experiment Using Pre-Experiment Data) reduces variance by $1 - \rho^2$ without biasing the ATE, provided $X$ is **strictly pre-assignment**:

$$Y_i^{\text{cuped}} = Y_i - \hat{\theta}(X_i - \bar{X}), \qquad \hat{\theta} = \frac{\widehat{\text{Cov}}(Y, X)}{\widehat{\text{Var}}(X)}$$

```python
import numpy as np
from scipy import stats


def cuped_ate(y: np.ndarray, x_pre: np.ndarray, treat: np.ndarray) -> dict:
    # Pooled theta across arms (equivalent to ANCOVA without interaction for balanced arms)
    var_x = np.var(x_pre, ddof=1)
    theta = np.cov(y, x_pre, ddof=1)[0, 1] / var_x if var_x > 0 else 0.0
    y_adj = y - theta * (x_pre - np.mean(x_pre))

    y1, y0 = y_adj[treat == 1], y_adj[treat == 0]
    res = stats.ttest_ind(y1, y0, equal_var=False)
    ci = res.confidence_interval(confidence_level=0.95)
    vr = 1.0 - (np.var(y_adj, ddof=1) / np.var(y, ddof=1))
    return {
        "ate": float(np.mean(y1) - np.mean(y0)),
        "ci_low": float(ci.low),
        "ci_high": float(ci.high),
        "p_value": float(res.pvalue),
        "theta": float(theta),
        "variance_reduction": float(vr),
    }
```

- For multiple pre-period covariates (CUPAC / Lin 2013 regression adjustment), fit `Y ~ treat + X_centered + treat:X_centered` with `cov_type="HC3"` in `statsmodels`; the coefficient on `treat` is the unbiased, variance-reduced ATE.
- Missing pre-period values (brand-new customers): impute with pooled mean + missingness indicator (fitted strictly on pre-period data).

---

## 5. Peeking Trap & Sequential Testing

Checking a fixed-horizon test daily for 14 days at $\alpha = 0.05$ raises the true Type I error rate above 20-25%.

| Regime | When to Use | Rule |
|--------|-------------|------|
| **Fixed Horizon** (default) | Standard CRM, cashback, UX tests | Lock $N$ and end date; compute p-value **once** at horizon end. |
| **Group Sequential (O'Brien-Fleming)** | High-risk credit/pricing or long tests needing 2-4 planned interim looks | Pre-register interim looks (e.g., 50%, 75%, 100% of $N$). Early looks require extreme evidence (e.g., $p < 0.003$ at 50% $N$) so final look stays near $\alpha \approx 0.048$. |
| **Always-Valid p-values (mSPRT)** | Continuous monitoring / rapid guardrail kill-switches | Use mixture Sequential Probability Ratio Test (Johari et al.) with pre-specified mixing variance $\tau^2$; valid at any stopping time, at the cost of ~15-25% larger average sample size. |

---

## 6. Skewed Monetary Metrics & Heavy Tails

Pix TPV, card spend, investment inflow and personal credit amounts are zero-inflated and right-skewed.

1. **Bootstrap CI (primary check for means)**:
   ```python
   rng = np.random.default_rng(42)
   boot = stats.bootstrap(
       (y_treat, y_ctrl),
       statistic=lambda a, b: np.mean(a) - np.mean(b),
       n_resamples=5000,
       method="percentile",  # or "BCa" when N allows
       vectorized=False,
       random_state=rng,
   )
   ```
2. **Pre-registered winsorization**: cap extreme outliers at a pre-specified quantile (e.g., p99.5 computed on pooled or control distribution) to prevent 2 whale transfers from flipping a R$ 10M decision. Always report **both** winsorized and uncapped estimates.
3. **Mann-Whitney U (`scipy.stats.mannwhitneyu`)**: tests stochastic dominance $P(Y_T > Y_C) > 0.5$, **not** equality of arithmetic means. Use alongside mean/bootstrap when asking "did typical customer spend shift?" — never convert a Mann-Whitney p-value into a R$ revenue claim.
4. **Log transform (`log1p`) caveat**: a difference in `mean(log1p(Y))` measures geometric mean ratio, not arithmetic mean R$. Back-transforming `exp(delta) - 1` is biased under heteroscedasticity.

---

## 7. Multiple Testing Correction

| Situation | Correction | `statsmodels` call |
|-----------|------------|--------------------|
| Multiple treatment arms vs control or co-primary metrics (strict FWER control) | Holm-Bonferroni | `multipletests(pvals, alpha=0.05, method="holm")` |
| Many secondary metrics or customer segment slices (+Mengao tiers, regions) | Benjamini-Hochberg FDR | `multipletests(pvals, alpha=0.05, method="fdr_bh")` |

Always report both raw `p_value` and adjusted `p_adj` / `q_value`. Segment winners discovered post-hoc without pre-registration are hypotheses for a follow-up test, not shippable proof.

---

## 8. Readout Report Template

```markdown
## Experiment Readout: <exp-YYYYMMDD-slug>

- **Decision**: SHIP | ITERATE | KILL
- **Window**: YYYY-MM-DD to YYYY-MM-DD (includes 5o dia util: Y/N; Flamengo match days: N)
- **Sample**: Control N = X, Treatment N = Y | SRM chi2 = ..., p = ... (PASS >= 0.001)
- **Pre-period balance**: Max |SMD| = 0.0X across K covariates (PASS < 0.10)
- **Method**: Fixed horizon | CUPED (rho = ..., VR = ...%) | Bootstrap 5,000 resamples (SEED=42)

| Metric | Role | Control | Treatment | Lift (Abs / Rel) | 95% CI | p-val (adj) | Status |
|--------|------|---------|-----------|------------------|--------|-------------|--------|
| ... | Primary | ... | ... | ... | [..., ...] | ... | PASS/FAIL |
| 30d Delinquency | Guardrail | ... | ... | ... | [..., ...] | ... | OK/BREACH |

- **Business Impact (Annualized Net R$)**: Point estimate R$ X (95% CI: R$ Low to R$ High), net of cashback/funding/credit loss.
- **Caveats & Next Step**: Novelty decay, external validity, follow-up test.
```
