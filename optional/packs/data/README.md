# Data pack — data science, banking security, SQL, FastAPI & Power BI

Opt-in skills for projects where the work is data science, analytics, ML, SQL, model serving or BI — designed with banking-grade privacy and compliance defaults (LGPD, Sigilo Bancário LC 105/2001, BACEN Res. CMN 4.893/2021 & CMN 4.557).

The core harness already has `@data-scientist`, the `analysis` / `pipeline` / `dashboard` verification kinds, and hardened dataset/secret guards; this pack adds 13 stack-specific playbooks without taxing non-data projects' context budget.

## Install

```powershell
# CLI (Windows)
./install.ps1 -Target C:\caminho\do\projeto -Pack data -Mcp preset:data
```

```bash
# CLI (macOS / Linux)
./install.sh /caminho/do/projeto --pack data --mcp preset:data
```

You can also install/update this pack and its MCPs with 1 click inside the **Harness Hub** (`node scripts/hub.mjs serve` → **MCPs & Packs**).

The installer copies `skills/*` into the project's `.claude/skills/` and `pack.json` to `.claude/packs/data.json`; `scripts/validate-harness.mjs` then grants the pack's `descBudget` on top of the core ceiling. Re-running the installer later refreshes every pack already recorded in `.claude/packs/`.

## Skills (13)

| Skill | Use for | Needs |
|-------|---------|-------|
| `banking-data-security` | LGPD, LC 105/2001 bank secrecy, CMN 4.893 cloud/AI boundary, safe-handoff recipes (schema-only SQL, offline synthetic summaries, `$env:` credentials, log redaction) | — |
| `pandas-data-wrangling` | Loading (Brazilian CSV/Excel quirks, CPF/CNPJ/CEP/IBGE), cleaning, validated merges, EDA protocol, data-quality assertions, Polars/DuckDB scale ladder, notebook hygiene | Python, pandas |
| `sklearn-modeling` | Supervised ML end to end: framing, baselines, leak-free Pipelines, out-of-time & grouped splits, imbalance, calibration, risk metrics (KS/Gini/PR-AUC), model card | Python, scikit-learn |
| `gradient-boosting-and-tuning` | LightGBM / XGBoost / CatBoost + Optuna CV tuning, monotonic constraints for credit/risk, SHAP + LGPD Art. 20 adverse-action reason codes, WoE scorecard comparison | Python, LightGBM/XGBoost/CatBoost, Optuna, SHAP |
| `stats-and-experimentation` | Power/MDE, A/B testing (SRM, CUPED, sequential/peeking, FDR) and observational causal inference (DiD + parallel trends, RDD around score cutoffs, IPW/Doubly Robust) | Python, scipy, statsmodels |
| `timeseries-and-drift` | Forecasting (ANBIMA/BR calendar, match-day spikes, Naive/AutoETS/AutoARIMA, causal lags, walk-forward backtests) + production drift (PSI, CSI, vintage/safra maturation curves) | Python, statsforecast / statsmodels |
| `data-viz-and-storytelling` | Decision-grade charts and executive narratives (`matplotlib`, `seaborn`, `plotly`, Streamlit/Quarto) with perceptual honesty, Pyramid Principle and `n >= 10` privacy floors | Python |
| `sql-analytics` | Dialect-aware analytical SQL (Oracle, SQL Server, PostgreSQL, Db2, DuckDB, Spark), grain & fan-out checks, SARGable dates, plans, parametrised Python access, safe writes | Read-only DB role |
| `fastapi-service` | APIs and ML model serving with FastAPI + Pydantic v2: layout, `pydantic-settings`, `lifespan` model loading, sync/async, auth, PII-free logs, tests, Docker, real HTTP proof | Python, FastAPI |
| `pbi-modelo-review` | Audit of a Power BI project (PBIP/TMDL): score 0–100, prioritised issues, HTML + Markdown report | Project saved as `.pbip` |
| `pbi-doc` | Full documentation of a PBIP model: 5 Markdown files + a navigable HTML site | Project saved as `.pbip` |
| `pbi-dax-create` | New DAX measure from a Portuguese description, using the model's real columns and naming | Project saved as `.pbip` |
| `powerbi-modeling` | Star schema, relationships, DAX, RLS and performance guidance on a live model | Power BI Modeling MCP server (`-Mcp powerbi-modeling`) |

## Origin

- 9 data-science & banking-security skills: authored for this harness.
- `pbi-modelo-review`, `pbi-doc`, `pbi-dax-create`: adapted from the user's earlier setup (upstream [xperiun/claude-code-powerbi-skills](https://github.com/xperiun/claude-code-powerbi-skills)); external footer/CTA branding removed from HTML templates for clean corporate use.
- `powerbi-modeling`: vendored verbatim from the same setup (Microsoft Power BI Modeling MCP guidance).
