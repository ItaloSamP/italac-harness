# Chart selection, perceptual style, and privacy guards

Reference guide for **Nação BRB FLA** analytics and model governance visualizations.

## 1. Chart selection matrix

| Analytical task | Recommended chart | Nação BRB FLA banking example | Never use |
|---|---|---|---|
| **Trend over time** | Line chart (annotate events/spikes) | Daily Pix volume with Flamengo match-day callouts | Vertical bar with >20 bars; 3D ribbon |
| **Category comparison** | Horizontal bar sorted descending by value | +Mengão cashback cost by product tier | Pie/donut (>3 slices); unsorted vertical bars with rotated labels |
| **Part-to-whole (<=3 parts)** | 100% stacked horizontal bar (or 2–3 slice donut) | Share of active customers: Pix-only vs Card+Pix vs Full-bank | Pie with 5+ slices; exploded 3D pie |
| **Distribution** | Histogram + ECDF, or box + quantile summary | Credit limit utilization or Pix ticket size (right-skewed) | Mean-only bar chart ("dynamite plot"); raw PII strip plot |
| **Cohort / vintage** | Vintage line chart (MOB on x-axis) or cohort heatmap | Safra 90d delinquency (MOB 1–12); +Mengão 90d retention | Unaligned calendar-month totals hiding maturation bias |
| **Model calibration (CMN 4.557)** | Reliability diagram (observed vs predicted PD + score histogram) | Personal credit PD model OOT calibration by decile | Single scalar Brier score without decile plot |
| **Risk discrimination (CMN 4.557)** | KS CDF curves (Good vs Bad cumulative %) + PR curve | Credit score KS separation on OOT holdout | Accuracy bar chart on 3% default class |
| **Before / after or delta** | Slope chart or waterfall chart | NII bridge or churn delta pre/post app onboarding redesign | Dual y-axis line chart with mismatched baselines |
| **Relationship (2 numeric vars)** | Hexbin / 2D density / binned scatter (`n >= 10` per bin) | Income decile vs average card spend | Raw customer-level scatter plot (re-identification + overplotting) |

### Dual y-axis policy
- Default: **do not use dual y-axes**. Scaling two axes independently can manufacture or hide correlations.
- Alternatives: (1) **Small multiples** stacked vertically with a shared x-axis (e.g., top panel = Pix transactions/day, bottom panel = match-day app crash rate); (2) **Indexed series** (`Base 100 = Jan/2026`).
- If a stakeholder insists on dual axes, restrict to exact unit conversions (e.g., `R$` and `% of portfolio` of the *same* series) or add an explicit warning in the footer.

## 2. Perceptual honesty rules

1. **Zero baseline for length/area encodings.** Bar charts and filled area charts must start at `0`. Line charts may zoom to show small rate movements (e.g., Selic or 90d delinquency from `4,0%` to `7,0%`), but must label the y-axis range clearly and never imply a 2x jump visually.
2. **Uncertainty is mandatory on estimates.**
   - Rates/proportions (delinquency, conversion, churn): Wilson 95% CI (`statsmodels.stats.proportion.proportion_confint(..., method="wilson")`).
   - Skewed monetary metrics (Pix ticket, account balance): report **median + IQR (P25–P75)** alongside mean if needed.
   - Model metrics (KS, AUC, lift): bootstrap 95% CI on the OOT split.
3. **Pre-attentive focus.** Assign one accent color to the focal series/bar; render all benchmark/peer series in neutral gray (`#9E9E9E` / `#BDBDBD`).
4. **Direct labeling.** Put value labels directly at bar ends or line endpoints (for <=5 series) instead of forcing readers to scan back and forth to a legend.
5. **Visual hierarchy.** Remove top and right spines; use subtle light-gray horizontal gridlines (`#E5E7EB`); keep data ink > 70% of figure ink.

## 3. Colorblind-safe palettes

Avoid red-green traffic-light encoding as the sole channel (~8% of male readers have red-green deficiency). Pair color with shape, line style, or text (`▲` / `▼`).

```python
# Okabe-Ito categorical palette (colorblind-safe)
OKABE_ITO = {
    "blue": "#0072B2",       # Primary focal series
    "vermilion": "#D55E00",  # Alert / risk / negative delta
    "bluish_green": "#009E73",  # Positive / target met
    "orange": "#E69F00",     # Secondary highlight
    "sky_blue": "#56B4E9",   # Supporting series
    "reddish_purple": "#CC79A7",
    "yellow": "#F0E442",     # Avoid for thin lines on white
    "black": "#111827",      # Text / titles
}

# Neutral context tones
NEUTRAL = {
    "muted": "#9E9E9E",      # Non-focal bars/lines
    "grid": "#E5E7EB",       # Subtle gridlines
    "subtitle": "#4B5563",   # Subtitle / footer text
    "callout_bg": "#F9FAFB",
}
```

- **Sequential (heatmaps, density, vintage rates):** `viridis`, `cividis`, or single-hue `Blues` / `Greys`. Never `jet` or `rainbow`.
- **Diverging (deltas around zero, SHAP, lift vs baseline):** `RdBu_r` or `BrBG` centered strictly at `0` (`TwoSlopeNorm(vcenter=0)`).

## 4. Brazilian number, currency, and percentage formatters

Use explicit formatters instead of relying on OS `locale.setlocale` (which fails unpredictably across Windows/Linux containers):

```python
from matplotlib.ticker import FuncFormatter


def fmt_br_int(x: float) -> str:
    return f"{int(round(x)):,}".replace(",", ".")


def fmt_br_pct(x: float, decimals: int = 1, is_ratio: bool = True) -> str:
    val = x * 100.0 if is_ratio else x
    return f"{val:,.{decimals}f}%".replace(",", "X").replace(".", ",").replace("X", ".")


def fmt_br_pp(delta: float, decimals: int = 1, is_ratio: bool = True) -> str:
    val = delta * 100.0 if is_ratio else delta
    sign = "+" if val > 0 else ""
    num = f"{val:,.{decimals}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{sign}{num} p.p."


def fmt_brl_compact(x: float) -> str:
    abs_x = abs(x)
    sign = "-" if x < 0 else ""
    if abs_x >= 1e9:
        v, suf = abs_x / 1e9, "B"
    elif abs_x >= 1e6:
        v, suf = abs_x / 1e6, "M"
    elif abs_x >= 1e3:
        v, suf = abs_x / 1e3, "k"
    else:
        return f"{sign}R$ {fmt_br_int(abs_x)}"
    num = f"{v:,.1f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{sign}R$ {num}{suf}"


BRL_FORMATTER = FuncFormatter(lambda x, _: fmt_brl_compact(x))
PCT_FORMATTER = FuncFormatter(lambda x, _: fmt_br_pct(x, decimals=1, is_ratio=True))
```

## 5. Privacy-preserving aggregation guard (LGPD & LC 105/2001)

Run this guard on **every** aggregated table before plotting or rendering in Streamlit/Quarto:

```python
import pandas as pd


def suppress_small_cells(
    df: pd.DataFrame,
    count_col: str = "n_clientes",
    min_n: int = 10,
    label_col: str | None = None,
    other_label: str = "Outros (n < 10)",
) -> tuple[pd.DataFrame, int]:
    """Drop cells below min_n to prevent re-identification.
    Returns (safe_df, n_suppressed_rows).
    """
    if count_col not in df.columns:
        raise ValueError(f"Missing required count column: {count_col}")
    mask = df[count_col] >= min_n
    n_suppressed = int((~mask).sum())
    safe = df.loc[mask].copy()
    if label_col and n_suppressed > 0 and df.loc[~mask, count_col].sum() >= min_n:
        # Optional roll-up only if the combined 'Outros' bucket itself meets min_n
        pass
    return safe, n_suppressed
```

Checklist before saving or serving any chart:
- No column named `cpf`, `cnpj`, `id_cliente`, `conta`, `cartao`, `nome`, `email`, `telefone` exists in the plotting DataFrame.
- Plotly `hover_data` / `customdata` contains only aggregated metrics and `n_clientes`.
- For scatter/distribution views, bin into hexbin/quantiles/histogram where every plotted bin has `n >= 10`.

## 6. Reusable matplotlib & Plotly style templates

### Matplotlib clean style (`3.11.x`)

```python
import matplotlib.pyplot as plt


def apply_brb_style() -> None:
    plt.rcParams.update({
        "figure.dpi": 150,
        "savefig.dpi": 300,
        "figure.facecolor": "white",
        "axes.facecolor": "white",
        "axes.edgecolor": "#D1D5DB",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "axes.grid.axis": "y",
        "grid.color": "#E5E7EB",
        "grid.linewidth": 0.8,
        "font.family": "sans-serif",
        "font.sans-serif": ["Inter", "DejaVu Sans", "Arial"],
        "axes.titlesize": 13,
        "axes.titleweight": "bold",
        "axes.labelsize": 10,
        "xtick.labelsize": 9,
        "ytick.labelsize": 9,
        "legend.frameon": False,
    })
```

### Calibration & KS diagnostic plots (Res. CMN 4.557)

- **Reliability diagram:** Plot mean predicted probability vs observed default rate across 10 quantile bins (`n >= 10` per bin), overlay the 45-degree `y = x` perfect-calibration dashed line, add Wilson 95% CI error bars, and place a compact score-distribution histogram directly underneath.
- **KS CDF curve:** Plot cumulative `% of Bads` (`y=1`) and cumulative `% of Goods` (`y=0`) against score deciles/percentiles; draw a vertical double-arrow annotation at `argmax |CDF_bad - CDF_good|` labeled `KS = 42,3 p.p. (corte p=0,18)`.
- Always print in the footer: `Modelo: <nome>@<versão> · Split: OOT (<meses>) · n = <total> · Taxa de evento: <x,x%>`.

### Plotly offline export (`7.2.x`, Res. CMN 4.893/2021)

```python
# Always embed plotly.js locally — never rely on external CDN in bank artifacts
fig.write_html(
    "outputs/safra_q3_inadimplencia.html",
    include_plotlyjs=True,
    full_html=True,
    config={"displaylogo": False, "modeBarButtonsToRemove": ["lasso2d", "select2d"]},
)
```
