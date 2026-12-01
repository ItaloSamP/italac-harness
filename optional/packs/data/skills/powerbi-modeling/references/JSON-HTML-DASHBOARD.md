# JSON + HTML Dashboard — Visuais Customizados no Power BI

## Visão Geral

Gera dashboards visuais interativos (KPIs, gráficos Canvas, filtro de data) que rodam diretamente no visual HTML Viewer do Power BI — sem depender de visuais customizados pagos, sem servidor externo, sem JavaScript externo. Tudo via medidas DAX.

## Quando usar

- Precisa de visual que o Power BI nativo não oferece (ex: gráfico customizado com Canvas)
- Quer KPI cards com design premium (gradiente, hover, animação)
- Precisa de filtro de data interativo dentro do próprio visual
- Quer impressionar com algo que nenhum candidato entrega
- Precisa de dashboard standalone que funciona offline

## Quando NÃO usar

- Dashboards simples com visuais nativos bastam → use visuais padrão
- Modelo com poucas linhas (<100) → JSON pode ser overkill; medidas tradicionais bastam
- Precisa de cross-filtering entre visuais → HTML Viewer não propaga filtros entre visuais

## Princípio Fundamental: Duas Medidas, Uma Responsabilidade Cada

**NUNCA** colocar dados e HTML em uma única medida gigante. **SEMPRE** separar:

```
M_JSON Dashboard  →  serializa os dados em JSON (leve, reutilizável)
M_HTML Dashboard  →  lê o JSON e renderiza o visual (HTML + JS puro)
```

**Benefícios:**
- M_JSON pode ser reutilizada por múltiplos visuais HTML
- M_HTML fica legível e manutenível
- Debug separado: validar JSON antes de construir o HTML
- Edição independente de cada medida

## Convenções de Nomenclatura

| Prefixo | Uso |
|---|---|
| `M_` | Todas as medidas (padrão recomendado) |
| `M_JSON_` | Medidas que serializam dados em JSON |
| `M_HTML_` | Medidas que geram visuais HTML |
| `M_Aux_` | Medidas auxiliares internas (ocultar no modelo) |

## Fluxo de Trabalho Obrigatório

```
1. CRIAR medidas base (SUM, DIVIDE, CALCULATE)
2. CRIAR M_JSON Dashboard com CONCATENATEX + SUMMARIZE
3. VALIDAR o JSON no Power BI (colar num visual de cartão e verificar)
4. CRIAR M_HTML Dashboard que lê o JSON via getElementById
5. TESTAR o filtro de data com diferentes intervalos
6. DEBUGAR com console.log se necessário
```

## Medidas Base — Padrões

Criar sempre ANTES do JSON. Exemplos com prefixo `M_`:

```dax
-- Receita
M_Receita Total =
SUM(meli_vendas[receita_liquida])

M_Receita Bruta =
SUM(meli_vendas[receita_bruta])

M_Desconto Total =
[M_Receita Bruta] - [M_Receita Total]

M_Desconto % =
DIVIDE([M_Desconto Total], [M_Receita Bruta], 0)

-- Volume
M_Quantidade Total =
SUM(meli_vendas[quantidade])

M_Ticket Medio =
DIVIDE([M_Receita Total], [M_Quantidade Total], 0)

M_Produtos Unicos =
DISTINCTCOUNT(meli_vendas[product_name])
```

## Time Intelligence sem Tabela Calendário

Quando não há `dCalendario` marcada, usar diretamente a coluna de data da fato:

```dax
-- YTD sem tabela calendário
M_Receita YTD =
CALCULATE(
    [M_Receita Total],
    FILTER(
        ALL(meli_vendas[data]),
        meli_vendas[data] <= MAX(meli_vendas[data]) &&
        YEAR(meli_vendas[data]) = YEAR(MAX(meli_vendas[data]))
    )
)

-- Últimos 30 dias
M_Receita Ultimos 30d =
CALCULATE(
    [M_Receita Total],
    FILTER(
        ALL(meli_vendas[data]),
        meli_vendas[data] >= TODAY() - 30 &&
        meli_vendas[data] <= TODAY()
    )
)

-- Acumulado rolling 12 meses
M_Receita Rolling 12M =
CALCULATE(
    [M_Receita Total],
    FILTER(
        ALL(meli_vendas[data]),
        meli_vendas[data] >= EDATE(MAX(meli_vendas[data]), -12) &&
        meli_vendas[data] <= MAX(meli_vendas[data])
    )
)

-- MoM com PREVIOUSMONTH direto na fato
M_Receita Mes Atual =
CALCULATE(
    [M_Receita Total],
    MONTH(meli_vendas[data]) = MONTH(TODAY()),
    YEAR(meli_vendas[data]) = YEAR(TODAY())
)

M_Receita Mes Anterior =
CALCULATE(
    [M_Receita Total],
    PREVIOUSMONTH(meli_vendas[data])
)

M_Crescimento MoM % =
DIVIDE(
    [M_Receita Mes Atual] - [M_Receita Mes Anterior],
    [M_Receita Mes Anterior],
    0
)
```

**Aviso**: sempre que possível, crie uma tabela calendário dedicada. Time intelligence direto na fato funciona, mas tem limitações com dados esparsos e performance.

## M_JSON Dashboard — Serialização de Dados

### Regras invioláveis
1. Usar `CONCATENATEX` + `SUMMARIZE` — nunca `ADDCOLUMNS` em iteração livre
2. Campo `date` sempre em formato ISO `"YYYY-MM-DD"` via `FORMAT()`
3. Números sem ponto de milhar: `FIXED(valor, 2, TRUE)` — o `TRUE` remove separador de milhar
4. Strings sem aspas internas problemáticas — sanitizar se necessário
5. Ordenar por data: `ORDER BY meli_vendas[data]` dentro do SUMMARIZE se possível
6. A medida respeita o contexto de filtro do relatório — não usar ALL()

```dax
M_JSON Dashboard =
VAR _tabela =
    SUMMARIZE(
        meli_vendas,
        meli_vendas[data],
        meli_vendas[category],
        meli_vendas[product_name],
        "receita",    [M_Receita Total],
        "quantidade", [M_Quantidade Total],
        "desconto",   [M_Desconto %]
    )
VAR _json =
    CONCATENATEX(
        _tabela,
        "{" &
            """date"":"     & """" & FORMAT(meli_vendas[data], "YYYY-MM-DD") & """," &
            """category"":" & """" & meli_vendas[category]    & """," &
            """product"":"  & """" & meli_vendas[product_name] & """," &
            """revenue"":"  & FIXED([receita],    2, TRUE) & "," &
            """qty"":"      & FIXED([quantidade], 0, TRUE) & "," &
            """discount"":" & FIXED([desconto],   4, TRUE) &
        "}",
        ",",
        meli_vendas[data], ASC
    )
RETURN
    IF(ISBLANK(_json), "[]", "[" & _json & "]")
```

### Como validar o JSON antes de criar o HTML
Criar um visual de **Cartão** no Power BI com a medida `M_JSON Dashboard`. O valor deve começar com `[{` e terminar com `}]`. Se retornar `[]`, o contexto de filtro está vazio.

## M_HTML Dashboard — Renderização do Visual

A medida HTML **NÃO gera dados** — ela apenas:
1. Injeta o JSON da `M_JSON Dashboard` num elemento oculto
2. Constrói a estrutura HTML/CSS
3. Escreve o JavaScript que lê e filtra o JSON

```dax
M_HTML Dashboard =
VAR _json = [M_JSON Dashboard]
VAR _html =
"<!DOCTYPE html><html><head><meta charset='UTF-8'>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: #0f1117; color: #e2e8f0; font-family: Inter, -apple-system, sans-serif; padding: 16px; }

  .filter-bar { display:flex; align-items:center; gap:12px; background:#1e2130; padding:12px 16px; border-radius:10px; margin-bottom:20px; }
  .filter-bar label { font-size:13px; color:#94a3b8; }
  .filter-bar input[type=date] { background:#0f1117; color:#e2e8f0; border:1px solid #334155; border-radius:6px; padding:6px 10px; font-size:13px; }

  .kpi-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:14px; margin-bottom:20px; }
  .card { background:#1e2130; border-radius:12px; padding:18px; border:1px solid #1e293b; transition:transform .2s,box-shadow .2s; }
  .card:hover { transform:translateY(-3px); box-shadow:0 8px 24px rgba(79,142,247,.15); }
  .card .label { font-size:12px; color:#64748b; text-transform:uppercase; letter-spacing:.05em; margin-bottom:8px; }
  .card .value { font-size:22px; font-weight:700; background:linear-gradient(135deg,#4f8ef7,#7c3aed); -webkit-background-clip:text; -webkit-text-fill-color:transparent; }
  .card .delta { font-size:11px; color:#64748b; margin-top:4px; }

  .chart-wrap { background:#1e2130; border-radius:12px; padding:18px; margin-bottom:16px; border:1px solid #1e293b; }
  .chart-title { font-size:13px; font-weight:600; color:#94a3b8; margin-bottom:14px; text-transform:uppercase; letter-spacing:.05em; }
  canvas { width:100% !important; }

  #no-data { display:none; text-align:center; padding:40px; color:#64748b; font-size:14px; background:#1e2130; border-radius:12px; }
</style>
</head><body>

<div id=""raw-data"" style=""display:none"">" & _json & "</div>

<div class=""filter-bar"">
  <label>De</label>
  <input type=""date"" id=""startDate"" onchange=""update()"">
  <label>até</label>
  <input type=""date"" id=""endDate"" onchange=""update()"">
</div>

<div class=""kpi-grid"">
  <div class=""card""><div class=""label"">Receita Total</div><div class=""value"" id=""kpi-revenue""></div></div>
  <div class=""card""><div class=""label"">Ticket Médio</div><div class=""value"" id=""kpi-ticket""></div></div>
  <div class=""card""><div class=""label"">Quantidade</div><div class=""value"" id=""kpi-qty""></div></div>
  <div class=""card""><div class=""label"">Desconto Médio</div><div class=""value"" id=""kpi-discount""></div></div>
</div>

<div class=""chart-wrap""><div class=""chart-title"">Receita por Mês</div><canvas id=""chart-timeline"" height=""180""></canvas></div>
<div class=""chart-wrap""><div class=""chart-title"">Top 10 Produtos</div><canvas id=""chart-products"" height=""220""></canvas></div>
<div class=""chart-wrap""><div class=""chart-title"">Receita por Categoria</div><canvas id=""chart-categories"" height=""180""></canvas></div>

<div id=""no-data"">Nenhum dado encontrado para o período selecionado.</div>

<script>
const raw = JSON.parse(document.getElementById('raw-data').innerText || '[]');

const fmt  = v => 'R$ ' + v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const fmtN = v => Math.round(v).toLocaleString('pt-BR');
const fmtP = v => (v * 100).toFixed(1) + '%';

function groupBy(arr, key, val) {
  return arr.reduce((acc, r) => {
    acc[r[key]] = (acc[r[key]] || 0) + r[val];
    return acc;
  }, {});
}

function drawBar(id, labels, values, color, horizontal) {
  const canvas = document.getElementById(id);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.offsetWidth || 600;
  const H = canvas.height;
  canvas.width = W;
  ctx.clearRect(0, 0, W, H);

  const max = Math.max(...values) || 1;
  const pad = { top:10, right:20, bottom:horizontal?10:40, left:horizontal?140:50 };
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;
  const barCount = labels.length;

  if (horizontal) {
    const barH = Math.min(28, (chartH / barCount) - 4);
    labels.forEach((label, i) => {
      const y = pad.top + i * (chartH / barCount) + (chartH / barCount - barH) / 2;
      const barW = (values[i] / max) * chartW;
      const grad = ctx.createLinearGradient(pad.left, 0, pad.left + barW, 0);
      grad.addColorStop(0, '#4f8ef7');
      grad.addColorStop(1, '#7c3aed');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(pad.left, y, barW, barH, 4);
      ctx.fill();
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.fillText(label.length > 22 ? label.slice(0,22)+'...' : label, pad.left - 6, y + barH/2 + 4);
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.fillText(fmt(values[i]), pad.left + barW + 6, y + barH/2 + 4);
    });
  } else {
    const barW = Math.min(40, chartW / barCount - 4);
    labels.forEach((label, i) => {
      const x = pad.left + i * (chartW / barCount) + (chartW / barCount - barW) / 2;
      const barH = (values[i] / max) * chartH;
      const y = pad.top + chartH - barH;
      const grad = ctx.createLinearGradient(0, y, 0, y + barH);
      grad.addColorStop(0, '#4f8ef7');
      grad.addColorStop(1, '#7c3aed');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 4);
      ctx.fill();
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText(label.slice(0,8), x + barW/2, pad.top + chartH + 16);
    });
  }
}

function drawLine(id, labels, values) {
  const canvas = document.getElementById(id);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.offsetWidth || 600;
  const H = canvas.height;
  canvas.width = W;
  ctx.clearRect(0, 0, W, H);

  const max = Math.max(...values) || 1;
  const pad = { top:20, right:20, bottom:30, left:70 };
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;
  const n = labels.length;

  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  [0, .25, .5, .75, 1].forEach(t => {
    const y = pad.top + chartH * (1 - t);
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + chartW, y); ctx.stroke();
    ctx.fillStyle = '#475569'; ctx.font = '10px Inter,sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(fmt(max * t), pad.left - 6, y + 4);
  });

  const pts = values.map((v, i) => ({
    x: pad.left + i * (chartW / (n - 1 || 1)),
    y: pad.top + chartH - (v / max) * chartH
  }));

  const grad = ctx.createLinearGradient(pad.left, 0, pad.left + chartW, 0);
  grad.addColorStop(0, '#4f8ef7');
  grad.addColorStop(1, '#7c3aed');
  ctx.strokeStyle = grad;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.stroke();

  const areaGrad = ctx.createLinearGradient(0, pad.top, 0, pad.top + chartH);
  areaGrad.addColorStop(0, 'rgba(79,142,247,0.18)');
  areaGrad.addColorStop(1, 'rgba(79,142,247,0)');
  ctx.fillStyle = areaGrad;
  ctx.beginPath();
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.lineTo(pts[pts.length-1].x, pad.top + chartH);
  ctx.lineTo(pts[0].x, pad.top + chartH);
  ctx.closePath(); ctx.fill();

  ctx.fillStyle = '#475569'; ctx.textAlign = 'center'; ctx.font = '10px Inter,sans-serif';
  pts.forEach((p, i) => {
    if (i % Math.ceil(n / 8) === 0) ctx.fillText(labels[i], p.x, pad.top + chartH + 18);
  });

  pts.forEach(p => {
    ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#4f8ef7'; ctx.fill();
  });
}

function update() {
  const start = document.getElementById('startDate').value;
  const end   = document.getElementById('endDate').value;

  const filtered = raw.filter(r =>
    (!start || r.date >= start) &&
    (!end   || r.date <= end)
  );

  const noData = document.getElementById('no-data');
  noData.style.display = filtered.length === 0 ? 'block' : 'none';
  if (filtered.length === 0) return;

  const totalRev  = filtered.reduce((s, r) => s + r.revenue, 0);
  const totalQty  = filtered.reduce((s, r) => s + r.qty, 0);
  const avgTicket = totalRev / (totalQty || 1);
  const avgDisc   = filtered.reduce((s, r) => s + r.discount, 0) / filtered.length;

  document.getElementById('kpi-revenue').innerText  = fmt(totalRev);
  document.getElementById('kpi-ticket').innerText   = fmt(avgTicket);
  document.getElementById('kpi-qty').innerText      = fmtN(totalQty);
  document.getElementById('kpi-discount').innerText = fmtP(avgDisc);

  const byMonth = groupBy(filtered, r => r.date.slice(0,7), 'revenue');
  const months  = Object.keys(byMonth).sort();
  drawLine('chart-timeline', months, months.map(m => byMonth[m]));

  const byProd = groupBy(filtered, r => r.product, 'revenue');
  const top10  = Object.entries(byProd).sort((a,b) => b[1]-a[1]).slice(0,10);
  drawBar('chart-products', top10.map(x=>x[0]), top10.map(x=>x[1]), '#4f8ef7', true);

  const byCat = groupBy(filtered, r => r.category, 'revenue');
  const cats  = Object.entries(byCat).sort((a,b) => b[1]-a[1]);
  drawBar('chart-categories', cats.map(x=>x[0]), cats.map(x=>x[1]), '#7c3aed', false);
}

window.addEventListener('load', () => {
  if (raw.length === 0) { document.getElementById('no-data').style.display = 'block'; return; }
  const dates = raw.map(r => r.date).sort();
  document.getElementById('startDate').value = dates[0];
  document.getElementById('endDate').value   = dates[dates.length - 1];
  update();
});
</script>
</body></html>"
RETURN _html
```

## Adaptação para o modelo do usuário

Ao gerar o JSON+HTML para um modelo específico, **sempre adaptar**:
- Nomes das colunas → usar as colunas reais do modelo do usuário
- Campos do JSON → apenas os campos que existem e fazem sentido
- KPIs → métricas relevantes ao negócio do usuário
- Labels e títulos → português claro e contextualizado
- CSS → paleta de cores pode ser adaptada ao tema da empresa
- Número de gráficos → só incluir os que fazem sentido com os dados disponíveis

## Diagnóstico — Problemas Comuns com JSON + HTML

| Problema | Causa | Solução |
|---|---|---|
| JSON retorna `[]` | Contexto de filtro vazio | Verificar se tabela tem dados no período |
| `Unexpected token` no JS | Aspas duplas não escapadas no DAX | Usar `""` (aspas duplas duplas) no DAX |
| Gráfico em branco | Canvas redesenhado antes do DOM carregar | Usar `window.addEventListener('load', ...)` |
| Números com vírgula no JSON | `FIXED` com separador de milhar | Usar `FIXED(valor, 2, TRUE)` — TRUE remove milhar |
| Data fora do formato ISO | `FORMAT()` com template errado | Usar `FORMAT(campo, "YYYY-MM-DD")` |
| Filtro não funciona | JSON não tem campo `date` | Verificar nome exato do campo no CONCATENATEX |
| Visual em branco no PBI | Medida HTML acima do limite de texto | Reduzir JSON — remover campos desnecessários |
| `groupBy` retorna objeto vazio | Arrow function passada como string | Verificar sintaxe JS dentro da string DAX |

## Checklist para JSON + HTML

- [ ] Medidas base criadas e testadas antes da JSON
- [ ] M_JSON válida: começa com `[{` e termina com `}]`
- [ ] Datas no JSON em formato `yyyy-MM-dd`
- [ ] Números sem separador de milhar (`FIXED(v, 2, TRUE)`)
- [ ] M_HTML lê de `getElementById('raw-data')`
- [ ] Função `update()` filtra por `r.date >= start && r.date <= end`
- [ ] Canvas limpo com `ctx.clearRect` antes de redesenhar
- [ ] `window.addEventListener('load', ...)` para inicialização
- [ ] Mensagem de "sem dados" implementada
- [ ] Testado com período sem dados (deve mostrar mensagem)
- [ ] Adaptado às colunas reais do modelo do usuário
