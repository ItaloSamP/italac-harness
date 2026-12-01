---
name: stats-and-experimentation
description: Design and analyze A/B tests, hypothesis tests and causal inference studies for banking, CRM and +Mengao loyalty (power/MDE, SRM, CUPED, DiD, RDD, IPW/DR). Use when sizing or evaluating experiments and policies: "teste A/B", "significancia estatistica", "inferencia causal", "tamanho da amostra", "diferenca em diferencas", "impacto da campanha".
---

# Statistics, A/B experimentation and causal inference

Design, size, validate and interpret online experiments and observational causal studies for digital banking (~4M Nacao BRB FLA customers: digital accounts, cards, Pix, personal credit, investments, insurance, +Mengao loyalty/cashback) under Brazilian Bank Secrecy (LC 105/2001), LGPD (Lei 13.709/2018, Art. 6 and Art. 20), BACEN Res. CMN 4.893/2021 (cloud/AI data boundary) and Res. CMN 4.557 (model risk governance). Follow all general data-handling rules in `.claude/agents/data-scientist.md`.

Check pinned versions in `pyproject.toml`, `uv.lock` or `requirements*.txt` before writing code and target those exact APIs. If nothing is pinned, start from the versions at the bottom of this file.

Deep references:
- [references/ab-testing-protocol.md](references/ab-testing-protocol.md) - pre-registration template, power/MDE formulas, SRM triage, CUPED, sequential testing, bootstrap/Mann-Whitney for skewed metrics, multiple testing and readout template.
- [references/causal-inference.md](references/causal-inference.md) - method selection matrix, Difference-in-Differences (event-study & staggered adoption), Regression Discontinuity (credit cutoffs), IPW/Doubly Robust (`econml`), survival (`lifelines`) and CMN 4.557 / LGPD Art. 20 governance.

## Hard rules

1. **Check pinned versions first** (`pyproject.toml`, `uv.lock`, `requirements*.txt`) and record exact library versions and random seeds (`SEED`) in every experiment or causal readout.
2. **Protect banking secrecy and LGPD boundaries (LC 105/2001, LGPD, BACEN Res. CMN 4.893/2021).** Never print, log, plot or send customer-level rows or identifiers (CPF, account, card, phone, email) to notebooks, artifacts or external AI/cloud APIs. Aggregate in the warehouse; report counts, hashes and summary intervals only, per `.claude/agents/data-scientist.md`.
3. **Pre-register before launch.** Lock in writing: business hypothesis, randomization unit, eligibility criteria, ONE primary metric, guardrail metrics (e.g., 30/90d delinquency, churn, app/Pix p99 latency, SAC/Ouvidoria tickets), MDE, sample size, fixed duration (covering full weekly, payday/5o dia util and Flamengo match-day cycles) and stopping rule.
4. **Unit of randomization equals unit of analysis.** Randomize and analyze at customer (`id_cliente`) or account level. Never run row-level tests on transactions (Pix, card swipes) without customer-level aggregation or cluster-robust standard errors (`cov_type="cluster"`).
5. **SRM halts the readout.** Run a chi-square Sample Ratio Mismatch test on assignment counts before inspecting outcomes. If $p < 0.001$, **stop immediately**, invalidate the readout and debug assignment/logging bias. Always verify pre-period covariate balance (`SMD < 0.10`).
6. **Never peek at fixed-horizon tests.** Repeatedly checking p-values inflates false positives past 25%. Either wait for the pre-registered horizon or pre-commit to Group Sequential alpha spending (O'Brien-Fleming) or always-valid p-values (mSPRT).
7. **Use strictly pre-assignment covariates for CUPED.** Compute $\theta = \text{Cov}(Y, X)/\text{Var}(X)$ pooled across arms using pre-experiment $X$ (e.g., prior 28d TPV or Pix count). Never adjust on post-assignment variables (collider/mediator bias).
8. **Handle skewed monetary metrics honestly.** Pix/card TPV, personal credit ticket and cashback spend are zero-inflated and heavy-tailed. Validate means with percentile/BCa bootstrap (`scipy.stats.bootstrap`) or pre-registered winsorization (report capped and uncapped); use Mann-Whitney U only for rank/stochastic-shift questions, never as a test of mean spend.
9. **Control multiplicity.** When testing multiple arms, segments or secondary metrics, apply Holm-Bonferroni (FWER for co-primary/arms) or Benjamini-Hochberg FDR (exploratory/segment slices) and report adjusted p-values/q-values.
10. **No observational causal claim without falsification checks.** DiD requires event-study pre-trend checks and clustered SEs; RDD around credit score cutoffs requires density-manipulation and covariate-continuity tests; IPW/DR requires common-support trimming and post-weighting balance (`SMD < 0.10`).
11. **Govern credit, rate and limit experiments under LGPD Art. 20 and Res. CMN 4.557.** Document fairness across protected/regional slices, ensure transparent explanation of automated credit decisions and obtain Risk/Compliance sign-off before altering credit pricing or limits.
12. **Never report bare p-values.** Every result states: absolute and relative effect size, 95% confidence interval, guardrail status, annualized business impact in R$ (net of cashback/funding/default cost) and threats to validity.

## Workflow

1. **Choose the design.**
   - Randomization feasible and compliant (CRM push, +Mengao cashback tier, UX flow, investment nudge) -> A/B test ([references/ab-testing-protocol.md](references/ab-testing-protocol.md)).
   - Rollout already happened, regulatory/ethical constraint blocks randomization, or policy uses a score cutoff -> observational causal inference ([references/causal-inference.md](references/causal-inference.md)).
2. **Pre-register and size the experiment (before launch).**
   ```python
   import numpy as np
   from statsmodels.stats.power import NormalIndPower, TTestIndPower
   from statsmodels.stats.proportion import proportion_effectsize

   # Binary conversion / activation (e.g., 8.0% baseline, +0.4pp MDE, 80% power, alpha=0.05)
   es = proportion_effectsize(0.084, 0.080)
   n_per_arm = int(np.ceil(NormalIndPower().solve_power(effect_size=es, power=0.80, alpha=0.05, ratio=1.0)))

   # Continuous metric (e.g., monthly card spend: std=R$ 650, MDE=R$ 15)
   d = 15.0 / 650.0
   n_cont = int(np.ceil(TTestIndPower().solve_power(effect_size=d, power=0.80, alpha=0.05, ratio=1.0)))
   ```
   Verify duration covers at least 2 full weeks, one payday (5o dia util) and Flamengo match-day traffic spikes so novelty and calendar effects do not bias the estimate.
3. **Run mandatory sanity checks (before reading outcomes).**
   ```python
   from scipy import stats

   obs_counts = np.array([n_ctrl, n_treat])
   exp_counts = obs_counts.sum() * np.array([0.5, 0.5])
   srm_stat, srm_p = stats.chisquare(obs_counts, f_exp=exp_counts)
   assert srm_p >= 1e-3, f"SRM detected (p={srm_p:.2e}) - HALT readout and audit assignment."
   ```
   Check pre-period Standardized Mean Difference (`abs(smd) < 0.10`) across pre-experiment spend, Pix volume, tenure and +Mengao tier.
4. **Estimate treatment effect (CUPED + robust inference + multiplicity).**
   ```python
   import numpy as np
   from scipy import stats
   from statsmodels.stats.multitest import multipletests

   # CUPED using strictly pre-experiment covariate x (pooled theta)
   theta = np.cov(y, x, ddof=1)[0, 1] / np.var(x, ddof=1)
   y_cuped = y - theta * (x - np.mean(x))

   ctrl, treat = y_cuped[arm == 0], y_cuped[arm == 1]
   res = stats.ttest_ind(treat, ctrl, equal_var=False)
   ci = res.confidence_interval(confidence_level=0.95)

   # Non-parametric bootstrap CI for heavy-tailed monetary metrics (seeded)
   rng = np.random.default_rng(42)
   boot = stats.bootstrap((treat, ctrl), lambda a, b: np.mean(a) - np.mean(b),
                          n_resamples=5000, vectorized=False, random_state=rng)
   # Multiplicity adjustment across secondary/segment tests
   reject, p_adj, _, _ = multipletests(raw_pvals, alpha=0.05, method="fdr_bh")
   ```
   For clustered units (e.g., household/agency/merchant clusters), fit OLS/WLS in `statsmodels` with `cov_type="cluster", cov_kwds={"groups": cluster_id}`.
5. **Observational causal branch (when randomization is infeasible).**
   - **DiD**: Plot event-study leads/lags, run joint pre-trend F-test, cluster SEs by customer, and use cohort-safe estimators for staggered rollouts.
   - **RDD**: Fit local linear regression around credit score cutoff $c$, test density continuity (no manipulation) and covariate balance at $c$, and check bandwidth sensitivity ($0.5h$ to $2h$).
   - **IPW / Doubly Robust**: Estimate propensity scores with cross-fitting, enforce overlap (`[0.05, 0.95]`), verify post-weighting `SMD < 0.10`, and fit `econml.dr.DRLearner` or `econml.dml.LinearDML` for ATE/CATE with honest CIs.
6. **Translate to R$ business impact and write the decision memo.**
   Compute annualized net incremental value:
   $$\text{Net R\$} = N_{\text{eligible}} \times \Delta_{\text{effect}} \times \text{Unit Margin} - \text{Campaign/Cashback Cost} - \Delta \text{Expected Credit Loss}$$
   Report point estimate, 95% CI (low/high R$ scenario), guardrail table, caveats and explicit Ship / Iterate / Kill recommendation.

## Proof

Run and attach command outputs plus aggregate tables (zero customer rows or PII):

- `uv sync --locked`, `uv run ruff format --check .`, `uv run ruff check .` - zero errors.
- `uv run pytest -q` - synthetic unit tests verifying: SRM detector triggers on imbalanced counts, CUPED reduces variance on correlated pre-period data without shifting expectation under the null, bootstrap/DiD/RDD estimators recover known synthetic treatment effects with recorded `SEED`.
- Pre-registration ledger: hypothesis, unit, MDE, required $N$, actual $N$, date window (noting payday and match-day coverage) and dataset SHA-256 hash.
- Sanity table: SRM $\chi^2$ and p-value (`>= 0.001`), pre-period balance table (`SMD < 0.10` across covariates).
- Results table: primary metric and every guardrail with control mean, treatment mean, absolute/relative lift, 95% CI, raw and adjusted p-value, and net incremental R$ range.
- For observational studies: event-study pre-trend F-test (DiD), density & covariate continuity checks + bandwidth sensitivity (RDD), or propensity overlap + pre/post-weighting SMD table + E-value (IPW/DR).

## Anti-patterns

- Running an A/B test without pre-launch power/MDE sizing, then declaring "no effect" on an underpowered sample.
- Ignoring SRM ($p < 0.001$) or "re-weighting" a broken randomization instead of halting and fixing telemetry/assignment.
- Analyzing Pix or card transactions as independent rows when randomization is at customer level (artificially tiny SEs and false positives).
- Peeking at p-values daily on a fixed-horizon test and stopping as soon as $p < 0.05$.
- Using post-assignment features (e.g., email opened, app sessions after launch) as CUPED covariates or regression controls.
- Reporting raw p-values without effect size, 95% CI, guardrail checks or net R$ impact (statistically significant R$ 0.12 lift that costs R$ 2.00 in cashback).
- Running a 5-day campaign test across a Flamengo Libertadores match day or 5o dia util and extrapolating linearly to the full year.
- Claiming causal impact from naive before/after comparisons or DiD without checking pre-trends, clustered SEs or staggered-adoption bias.
- Using unclipped IPW weights (exploding variance) or claiming RDD/IPW validity without overlap and `SMD < 0.10` balance tables.
- Exporting raw customer-level experiment tables to external SaaS/LLM endpoints in violation of LC 105/2001 and BACEN Res. CMN 4.893/2021.

Checked against: scipy 1.18.1, statsmodels 0.15.0, econml 0.17.0, lifelines 0.30.3, numpy 2.5.5, Python 3.11-3.14 - as of 2026-12-01. Always check pinned versions in `pyproject.toml` / `uv.lock` first and adapt.
