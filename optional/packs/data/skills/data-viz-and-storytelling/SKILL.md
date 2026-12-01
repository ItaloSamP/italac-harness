---
name: data-viz-and-storytelling
description: Build decision-grade charts, executive narratives and analytical apps in Python (matplotlib, seaborn, plotly, Streamlit, Quarto) with perceptual honesty, Brazilian formatting and zero PII leakage. Use when creating "gráfico", "visualização", "storytelling", "apresentação executiva", "dashboard Python", "Streamlit", or "relatório" for stakeholders.
---

# Data visualization and executive storytelling

Turn verified aggregates into decision-grade visuals, executive narratives, and reproducible analytical apps for **Nação BRB FLA** (~4M digital banking customers: accounts, cards, Pix, personal credit, investments, insurance, +Mengão cashback, match-day spikes).
All data is subject to Brazilian Bank Secrecy (**LC 105/2001**), **LGPD (Lei 13.709/2018)** including Art. 20 (review of automated decisions), **BACEN Res. CMN 4.893/2021** (cybersecurity & third-party boundary), and **Res. CMN 4.557** (model risk governance). Follow the general data-handling rules in `.claude/agents/data-scientist.md` at every step.

Deep material:
- [references/chart-selection-and-style.md](references/chart-selection-and-style.md) — chart selection matrix, Okabe-Ito/viridis palettes, Brazilian number/currency formatters, matplotlib/seaborn/plotly templates, and privacy aggregation guards.
- [references/executive-narrative.md](references/executive-narrative.md) — Pyramid Principle (Minto) & SCQA templates, action-title patterns, match-day/vintage/risk storytelling, Quarto & Streamlit delivery checklists.

## Hard rules

1. **Check pinned versions first.** Read `pyproject.toml`, `uv.lock`, or `requirements*.txt` before writing plotting or app code; adapt APIs to the installed versions.
2. **Aggregate before plotting; enforce `n >= 10`.** Never pass raw customer-level rows into a chart, Plotly `customdata` or hover tooltip, or Streamlit session state. Every plotted cell, bar, bin, or heatmap tile must have `n >= 10` distinct customers (suppress or roll up into `"Outros (<10)"`) to prevent re-identification under LGPD and LC 105/2001.
3. **Zero PII in visuals or artifacts.** Never plot raw customer IDs, CPFs, account/card numbers, names, or free-text memos as labels, scatter points, annotations, or HTML payloads. Strip notebook outputs before committing.
4. **Perceptual honesty is non-negotiable.** Bar charts and area charts start at zero. Never use 3D charts. Never use pie/donut charts with more than 3 slices (use sorted horizontal bars). Avoid dual y-axes (use small multiples or indexed `%` change; if unavoidable, declare the distortion risk explicitly).
5. **Show uncertainty and denominator.** Every rate, average, or lift chart displays sample size (`n=`) and uncertainty (95% CI, IQR, or bootstrap band). Never present a point estimate on a small segment without its interval.
6. **Colorblind-safe, focus-driven design.** Use Okabe-Ito for categorical series and `viridis`/`cividis` for sequential scales. Highlight only the focal series in accent color; mute context series in neutral gray (`#9E9E9E`). Prefer direct end-of-line/bar labels over cluttered legends.
7. **Action title + complete metadata.** Every executive figure has: (a) an action title stating the takeaway, (b) a subtitle with grain, period, source, and `n=`, (c) a callout annotation on the key inflection, and (d) a caveat footer (confounders, censoring, or model limits).
8. **Brazilian formatting for Portuguese audiences.** Format currency as `R$ 1,2M` / `R$ 450k`, percentages as `12,4%`, percentage-point deltas as `1,4 p.p.`, thousands with `.` and decimals with `,`.
9. **Respect the third-party boundary (Res. CMN 4.893/2021).** Export Plotly HTML with `include_plotlyjs=True` (offline bundle, no external CDN). Disable telemetry in Streamlit (`browser.gatherUsageStats = false`). Never hard-code credentials or deploy bank aggregates to unapproved public clouds.
10. **Model risk & Art. 20 traceability (Res. CMN 4.557 / LGPD).** Credit, fraud, and churn model charts (calibration, KS, vintage delinquency, SHAP/feature attribution) must record model version, snapshot date, split (OOT), and cohort definition in the figure footer.

## Workflow

1. **State the decision and audience.** Identify who decides (Diretoria, Comitê de Risco, Produto/CRM), what action the chart supports, and the baseline/target it compares against.
2. **Aggregate and guard privacy.** Compute the exact plotting table in SQL/DuckDB/pandas at the required grain, then apply the `n >= 10` suppression guard before any plotting call:
   ```python
   def guard_min_cell(df, count_col="n_clientes", min_n=10):
       masked = df.loc[df[count_col] >= min_n].copy()
       dropped = len(df) - len(masked)
       return masked, dropped
   ```
   Log `dropped` in the footnote (`"Segmentos com n < 10 suprimidos por privacidade"`).
3. **Select the chart by analytical task** (full matrix in [references/chart-selection-and-style.md](references/chart-selection-and-style.md)):
   - **Trend over time** (Pix volume, match-day spikes, DAU) -> line chart with event callouts.
   - **Category comparison** (product adoption, cashback cost by tier) -> horizontal bar sorted descending.
   - **Distribution** (ticket size, credit limit utilization) -> histogram + ECDF or box + jittered aggregated quantiles (never raw PII strip plots).
   - **Cohort / vintage** (safra 90d delinquency, +Mengão retention) -> vintage line chart or cohort heatmap with `n=` per cohort row.
   - **Model calibration & discrimination** (Res. CMN 4.557) -> reliability diagram (predicted vs observed PD + histogram of scores) and KS CDF curves.
4. **Apply style, focus, and Brazilian formatting.** Use a shared style helper (`rcParams` / Plotly template): remove top/right spines, light horizontal gridlines, Okabe-Ito accent on the focal series, muted gray for peers, direct labels, and `R$ 1,2M` / `12,4%` formatters.
5. **Write the Pyramid Principle narrative** ([references/executive-narrative.md](references/executive-narrative.md)):
   - Lead with the **answer** in the title: *"Inadimplência 90d caiu 1,4 p.p. na safra Q3 após ajuste de corte"*.
   - Add subtitle (`Base: contratos CDC · Safra Q1–Q3/2026 · n = 142.300 · Fonte: DW Crédito`), callout arrow on the cutoff date, and caveat footer (`"Safra Q3 ainda com 15% em maturação; comparar apenas contratos com >= 90d"`).
6. **Export reproducibly.**
   - **Static (decks/PDFs):** Save deterministic 300 DPI PNG + vector SVG (`fig.savefig(path, dpi=300, bbox_inches="tight")`) from a script in `src/`, not by right-clicking a notebook.
   - **Reports (Quarto):** Author `.qmd` with `execute: {echo: false, warning: false}`, parameterized dates, and `embed-resources: true` for self-contained HTML/PDF.
   - **Interactive apps (Streamlit):** Wrap aggregated data loads in `@st.cache_data(ttl=3600, max_size="256MB")`, read DB credentials from env vars (read-only), re-apply `guard_min_cell` after every user filter, and keep `.streamlit/config.toml` telemetry off.

## Anti-patterns

- Plotting raw customer tables or exposing `cpf`, `id_cliente`, or `nome` in Plotly hover text / `customdata`.
- Granular cross-tab filters in Streamlit or heatmaps that yield cells with `n < 10` (re-identification risk).
- Truncated y-axes on bar charts that visually exaggerate a `0,3 p.p.` move into a 2x jump.
- Pie/donut charts with 6+ slices, 3D exploded charts, or rainbow (`jet`) colormaps.
- Dual y-axes with arbitrary scales that imply false correlation between Pix volume and churn.
- Descriptive ("Gráfico de Inadimplência por Mês") instead of action titles ("Inadimplência 90d caiu 1,4 p.p. após novo corte").
- Reporting averages on skewed banking metrics (ticket Pix, saldo em conta) without median/IQR or `n=`.
- Using US number formatting (`$1.2M`, `12.4%`) in Portuguese executive decks for BRB leadership.
- Uncached DB queries inside Streamlit reruns, hard-coded secrets, or Plotly HTML depending on external CDNs.
- Manual screenshot exports from dirty notebooks that cannot be regenerated from code.

## Proof

Report the commands run and their outcomes before handing off:

- **Lint & types:** `uv run ruff check .` and `uv run ruff format --check .` clean on plotting/app modules.
- **Privacy & unit tests:** `uv run pytest -q` passes tests covering `guard_min_cell` (`n < 10` suppressed), Brazilian formatters (`R$ 1,2M`, `12,4%`), and zero-PII assertions on exported SVG/HTML text.
- **Reproducible figure build:** Run the figure generation script from a clean shell (`uv run python -m src.viz.build_figures`) and verify output files exist with expected DPI/dimensions and non-empty bytes.
- **Interactive / Quarto build (if applicable):** `quarto render report.qmd` exits 0 with `embed-resources: true`; Streamlit app passes `streamlit.testing.v1.AppTest` with synthetic aggregated fixtures and verifies `.streamlit/config.toml` has `gatherUsageStats = false`.
- **Visual & narrative audit:** Confirm every figure has action title, grain/period/source/`n=`, uncertainty indicator, caveat footer, colorblind-safe palette, and zero-based bars.

Checked against: matplotlib 3.11.2, seaborn 0.13.2, plotly 7.2.0, streamlit 1.67.0, Quarto 1.11 - as of 2026-12-01. Always check pinned `pyproject.toml` / `uv.lock` first and adapt.
