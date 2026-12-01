# Executive storytelling, Quarto reports, and Streamlit apps

Reference guide for structuring analytical communication for **Nação BRB FLA** leadership, Product/CRM teams, and Risk/Compliance committees (Res. CMN 4.557, Res. CMN 4.893/2021, LGPD Art. 20).

## 1. Pyramid Principle (Barbara Minto) & SCQA

Executives decide top-down, not chronologically. Never narrate the data-cleaning journey first; state the conclusion and recommendation up front, then support with 2–3 mutually exclusive, collectively exhaustive (MECE) evidence pillars.

### SCQA executive memo / deck opening
- **Situation:** Stable, agreed baseline fact (*"A carteira de crédito pessoal Nação BRB FLA atingiu R$ 1,4B em Q2/2026 com 410 mil contratos ativos."*).
- **Complication:** What changed or threatens the target (*"A inadimplência 90d subiu 1,8 p.p. nas safras de mar–abr após expansão de aquisição em dias de jogo."*).
- **Question:** The decision required (*"O ajuste de política de corte no score v2.4 conteve a deterioração sem sacrificar margem?"*).
- **Answer (Lead with this!):** Actionable takeaway (*"Sim: a safra Q3 reduziu a inadimplência 90d em 1,4 p.p. (IC 95%: -1,7 a -1,1 p.p.) preservando 89% do volume aprovado; recomendamos manter o corte e recalibrar o segmento Sem Histórico."*).

## 2. Anatomy of a decision-grade figure

Every chart shipped in a deck, Quarto report, or Streamlit view must include four text elements:

1. **Action title (bold, top-left):** States the *finding*, not the chart type.
   - Bad: *"Inadimplência 90d por safra (Q1–Q3/2026)"*
   - Good: *"Inadimplência 90d caiu 1,4 p.p. na safra Q3 após ajuste de corte"*
2. **Subtitle (muted gray, directly under title):** States grain, period, denominator (`n=`), and source.
   - Example: *"Contratos CDC Nação BRB FLA · Safras Q1–Q3/2026 · n = 142.300 · Fonte: DW Crédito (snapshot 2026-11-30)"*
3. **Callout annotation (in-plot):** Points directly to the inflection, policy change, or match-day spike.
   - Example: *"Ajuste de corte (01/07): -1,4 p.p. em 90d"* or *"Final Libertadores: pico Pix +68% vs média de domingo"*
4. **Caveat footer (small gray, bottom-left):** Explicitly states what the chart cannot prove, censoring, suppression, or model metadata.
   - Example: *"Nota: Safra set/2026 com maturação parcial (72%); segmentos com n < 10 suprimidos (LGPD). Modelo PD v2.4 (OOT)."*

## 3. Domain storytelling patterns for Nação BRB FLA

### A. Match-day spikes (Pix, cards, app traffic, +Mengão cashback)
- **Trap:** Comparing a Flamengo match-day weekend against a non-match weekday creates fake growth or false anomaly alerts.
- **Fix:** Plot the daily series with vertical shaded bands for match days (`"Dia de Jogo — Maracanã/TV"`), overlay a 28-day non-match-day baseline in muted gray, and annotate the lift in `R$` and `%` with `n=` active accounts.

### B. Credit vintages & risk governance (Res. CMN 4.557)
- **Trap:** Reporting portfolio-wide 90d delinquency during rapid customer acquisition hides deteriorating new vintages (denominator growth masks early default).
- **Fix:** Use a **vintage curve** (x-axis = MOB 1..12, y-axis = cumulative 90d+ default rate) highlighting the newest mature cohort in accent blue and older cohorts in muted gray. Include a small table or annotation of `n` contracts per vintage.

### C. Automated decision explainability (LGPD Art. 20)
- When presenting credit-denial or limit-reduction drivers to Risk/Legal/Ouvidoria:
  - Show **cohort-level** top feature attributions (mean |SHAP| or reason-code distribution across denied cohorts, `n >= 10` per reason).
  - Never display an individual customer's CPF or raw feature vector in a shared deck; if an individual Art. 20 review is needed, route through the bank's authorized case-management channel with masked identifiers.

## 4. Reproducible static & Quarto report checklist

### Deterministic PNG + SVG export
```python
def save_figure(fig, stem: str, out_dir: str = "outputs/figures") -> None:
    from pathlib import Path

    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    fig.savefig(out / f"{stem}.png", dpi=300, bbox_inches="tight", facecolor="white")
    fig.savefig(out / f"{stem}.svg", bbox_inches="tight", facecolor="white")
```

### Quarto executive report header (`.qmd`, Quarto 1.11+)
```yaml
---
title: "Revisão de Safra Crédito Pessoal — Q3/2026"
subtitle: "Nação BRB FLA · Comitê de Risco"
date: "2026-12-01"
lang: pt-BR
format:
  html:
    embed-resources: true
    toc: true
    theme: cosmo
    code-fold: false
execute:
  echo: false
  warning: false
  message: false
---
```
- `embed-resources: true` guarantees a single offline HTML file with zero external CDN requests (Res. CMN 4.893/2021).
- Pass snapshot dates and paths via Quarto parameters (`params:`) so reports regenerate cleanly in CI or scheduled runs.

## 5. Secure & fast Streamlit analytical apps (`1.67.x`)

### Required `.streamlit/config.toml`
```toml
[browser]
gatherUsageStats = false

[server]
enableAgentApi = false
maxCacheDataSize = 256

[client]
showErrorDetails = false
```
- `gatherUsageStats = false`: no outbound usage telemetry (Res. CMN 4.893/2021).
- `enableAgentApi = false`: disable experimental HTTP/MCP agent endpoints unless explicitly approved by Security.
- `showErrorDetails = false`: prevents stack traces or query fragments from leaking to browser users.

### Caching, credentials, and privacy in Streamlit
```python
import os
import pandas as pd
import streamlit as st


@st.cache_data(ttl=3600, max_size="256MB", show_spinner="Carregando agregados...")
def load_vintage_aggregates(snapshot_date: str) -> pd.DataFrame:
    dsn = os.environ["BRB_DW_RO_DSN"]  # Read-only credential from env var only
    # Query must aggregate in SQL and never select CPF/nome/conta
    ...


def render_dashboard() -> None:
    st.set_page_config(page_title="Nação BRB FLA — Safras", layout="wide")
    df = load_vintage_aggregates("2026-11-30")

    tier = st.multiselect("Faixa +Mengão", sorted(df["faixa"].unique()))
    filtered = df[df["faixa"].isin(tier)] if tier else df

    # Re-apply n >= 10 guard AFTER user filters!
    safe = filtered.loc[filtered["n_clientes"] >= 10]
    if safe.empty:
        st.warning("Segmento com menos de 10 clientes suprimido por privacidade (LGPD).")
        return
    ...
```

### App verification before handoff
- Test filter logic and privacy suppression with `streamlit.testing.v1.AppTest.from_file("app.py")` using synthetic aggregated fixtures (never real customer data).
- Verify no `.streamlit/secrets.toml` or `.env` file is tracked in git.
- Confirm every metric card and chart displays `n=` and snapshot timestamp.
