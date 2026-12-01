# SQL Review, Reconciliation & Testing Checklist

Run this checklist before executing analytical queries against enterprise warehouses and before delivering any SQL file, dbt model, or Python extraction module.

---

## 1. Pre-Execution Safety & Privacy Gate (LGPD & LC 105/2001)

- [ ] **Dialect confirmed:** Target engine and major version verified; dialect-specific functions (`DATE_TRUNC` vs `TRUNC` vs `DATETRUNC`, `LIMIT` vs `TOP` vs `FETCH FIRST`, integer division) match the engine.
- [ ] **Read-only credentials from env:** Connection string comes from `os.environ` / `pydantic-settings` using a read-only database role; statement/call timeout is active.
- [ ] **Data minimization:** Only columns strictly required for the business metric or downstream in-DB join are selected; direct identifiers (`cpf`, `cnpj`, `nome`, `conta`, `cartao`, `chave_pix`, `email`, `telefone`, `endereco`, free-text `historico`) are omitted or hashed/aggregated inside SQL.
- [ ] **Zero PII in outputs:** Python scripts, CLI runs, logs, exceptions, and notebooks print only row counts, null rates, quantiles, hashes, and currency sums - never raw customer rows.
- [ ] **Partition & SARGability check:** Every large fact table has a direct predicate on its partition key (`anomes_ref = :anomes_ref` or half-open `dt_particao >= :dt_ini AND dt_particao < :dt_fim`) with zero functions or implicit casts on the column side.
- [ ] **No dirty-read hints on financials:** Zero `WITH (NOLOCK)` or `WITH UR` on accounting, balance, provision (PCLD), or regulatory (BACEN) queries unless explicitly documented for an approximate operational health check.

### Controlled Write Gate (Non-Dev `INSERT` / `UPDATE` / `DELETE` / `MERGE` / DDL)

Stop and verify every item when a task requires writing to a shared or non-dev database:

1. **Explicit approval:** Present target `schema.table`, exact SQL statement, estimated row impact, and rollback statement to the user; wait for explicit confirmation.
2. **DDL auto-commit check:** On Oracle (and MySQL), any DDL statement (`CREATE`, `ALTER`, `TRUNCATE`, `DROP`) implicitly commits the open transaction before and after execution. Never mix transactional DML tests with DDL in Oracle.
3. **Dry-run `SELECT`:** Run `SELECT COUNT(*) AS rows_affected, SUM(metric) AS total_metric` with the exact same `FROM` / `JOIN` / `WHERE` predicate first.
4. **Explicit transaction with pre/post assertions:**
   ```sql
   BEGIN TRANSACTION; -- (Postgres/T-SQL; in Oracle, DML starts a transaction automatically)

   -- 1. Record baseline count and control sum
   SELECT COUNT(*) AS pre_rows, COALESCE(SUM(vlr_saldo), 0) AS pre_sum
   FROM mart.tb_resumo_mensal
   WHERE anomes_ref = 202601;

   -- 2. Execute parameterized DML
   DELETE FROM mart.tb_resumo_mensal
   WHERE anomes_ref = 202601;

   -- 3. Verify expected post-state BEFORE committing
   SELECT COUNT(*) AS post_rows, COALESCE(SUM(vlr_saldo), 0) AS post_sum
   FROM mart.tb_resumo_mensal
   WHERE anomes_ref = 202601;

   -- Only if pre_rows - post_rows matches dry-run expectation:
   COMMIT;
   -- Otherwise: ROLLBACK;
   ```

---

## 2. Grain, Join Fan-Out & Chasm-Trap Audit

### Portable grain uniqueness check (single & composite keys)

`COUNT(DISTINCT a, b)` fails in SQL Server, Oracle, and PostgreSQL (without row-constructor caveats). Use `ROW_NUMBER()` over the declared grain keys so the check works identically across **every** dialect:

```sql
-- Verify: n_dups MUST equal 0
WITH candidate AS (
    -- <paste query or reference staging CTE/view here>
    SELECT id_contrato, anomes_ref, vlr_saldo_devedor
    FROM mart_staging_cte
),
numbered AS (
    SELECT
        id_contrato,
        anomes_ref,
        vlr_saldo_devedor,
        ROW_NUMBER() OVER (
            PARTITION BY id_contrato, anomes_ref
            ORDER BY id_contrato
        ) AS rn
    FROM candidate
)
SELECT
    COUNT(*) AS n_rows,
    SUM(CASE WHEN rn = 1 THEN 1 ELSE 0 END) AS n_distinct_grain,
    SUM(CASE WHEN rn > 1 THEN 1 ELSE 0 END) AS n_dups,
    CAST(COALESCE(SUM(vlr_saldo_devedor), 0) AS NUMERIC(18, 2)) AS total_saldo
FROM numbered;
```

### Join fan-out & chasm-trap diagnostic

Never join two 1:N child tables directly to a parent spine (`contratos LEFT JOIN parcelas LEFT JOIN renegociacoes` multiplies `M parcelas x K renegociacoes` per contract). Pre-aggregate each child table to `(id_contrato)` in its own CTE, then audit the join:

```sql
WITH spine_stats AS (
    SELECT
        COUNT(*) AS spine_rows,
        CAST(COALESCE(SUM(vlr_saldo_devedor), 0) AS NUMERIC(18, 2)) AS spine_saldo
    FROM spine
),
joined_stats AS (
    SELECT
        COUNT(*) AS joined_rows,
        SUM(CASE WHEN pm.id_contrato IS NOT NULL THEN 1 ELSE 0 END) AS matched_rows,
        SUM(CASE WHEN pm.id_contrato IS NULL THEN 1 ELSE 0 END) AS unmatched_rows,
        CAST(COALESCE(SUM(s.vlr_saldo_devedor), 0) AS NUMERIC(18, 2)) AS joined_saldo
    FROM spine AS s
    LEFT JOIN pagamentos_mes AS pm
        ON pm.id_contrato = s.id_contrato
)
SELECT
    sp.spine_rows,
    jn.joined_rows,
    jn.joined_rows - sp.spine_rows AS fanout_row_delta,       -- MUST be 0 for N:1 / 1:1 left join
    jn.matched_rows,
    jn.unmatched_rows,
    sp.spine_saldo,
    jn.joined_saldo,
    jn.joined_saldo - sp.spine_saldo AS fanout_saldo_delta   -- MUST be 0.00
FROM spine_stats AS sp
CROSS JOIN joined_stats AS jn;
```

---

## 3. Reconciliation Query Template ("Reconciliar Números")

When extracting a base, migrating a pipeline, or validating a BI/accounting number against an authoritative ledger (`contabilidade`, `SCR/BACEN`, or an upstream mart), run a structured source-vs-target reconciliation by period:

```sql
-- Grain: 1 row per anomes_ref
WITH src AS (
    SELECT
        anomes_ref,
        COUNT(*) AS src_rows,
        COUNT(DISTINCT id_contrato) AS src_contratos,
        SUM(CASE WHEN vlr_saldo_devedor IS NULL THEN 1 ELSE 0 END) AS src_null_saldo,
        CAST(COALESCE(SUM(vlr_saldo_devedor), 0) AS NUMERIC(18, 2)) AS src_vlr_saldo,
        CAST(COALESCE(SUM(vlr_prov_pcld), 0) AS NUMERIC(18, 2)) AS src_vlr_pcld
    FROM core_ledger.tb_carteira_fechamento
    WHERE anomes_ref BETWEEN :anomes_ini AND :anomes_fim
    GROUP BY anomes_ref
),
tgt AS (
    SELECT
        anomes_ref,
        COUNT(*) AS tgt_rows,
        COUNT(DISTINCT id_contrato) AS tgt_contratos,
        SUM(CASE WHEN vlr_saldo_devedor IS NULL THEN 1 ELSE 0 END) AS tgt_null_saldo,
        CAST(COALESCE(SUM(vlr_saldo_devedor), 0) AS NUMERIC(18, 2)) AS tgt_vlr_saldo,
        CAST(COALESCE(SUM(vlr_prov_pcld), 0) AS NUMERIC(18, 2)) AS tgt_vlr_pcld
    FROM analytics_mart.vw_carteira_analitica
    WHERE anomes_ref BETWEEN :anomes_ini AND :anomes_fim
    GROUP BY anomes_ref
)
SELECT
    COALESCE(s.anomes_ref, t.anomes_ref) AS anomes_ref,
    COALESCE(s.src_rows, 0) AS src_rows,
    COALESCE(t.tgt_rows, 0) AS tgt_rows,
    COALESCE(t.tgt_rows, 0) - COALESCE(s.src_rows, 0) AS diff_rows,
    COALESCE(t.tgt_contratos, 0) - COALESCE(s.src_contratos, 0) AS diff_contratos,
    COALESCE(t.tgt_null_saldo, 0) - COALESCE(s.src_null_saldo, 0) AS diff_null_saldo,
    COALESCE(s.src_vlr_saldo, CAST(0 AS NUMERIC(18, 2))) AS src_vlr_saldo,
    COALESCE(t.tgt_vlr_saldo, CAST(0 AS NUMERIC(18, 2))) AS tgt_vlr_saldo,
    COALESCE(t.tgt_vlr_saldo, CAST(0 AS NUMERIC(18, 2)))
        - COALESCE(s.src_vlr_saldo, CAST(0 AS NUMERIC(18, 2))) AS diff_vlr_saldo,
    COALESCE(t.tgt_vlr_pcld, CAST(0 AS NUMERIC(18, 2)))
        - COALESCE(s.src_vlr_pcld, CAST(0 AS NUMERIC(18, 2))) AS diff_vlr_pcld,
    CASE
        WHEN s.anomes_ref IS NULL OR t.anomes_ref IS NULL THEN 'FAIL_MISSING_PERIOD'
        WHEN t.tgt_rows <> s.src_rows OR t.tgt_contratos <> s.src_contratos THEN 'FAIL_COUNTS'
        WHEN ABS(t.tgt_vlr_saldo - s.src_vlr_saldo) > CAST(0.00 AS NUMERIC(18, 2)) THEN 'FAIL_SALDO'
        WHEN ABS(t.tgt_vlr_pcld - s.src_vlr_pcld) > CAST(0.00 AS NUMERIC(18, 2)) THEN 'FAIL_PCLD'
        ELSE 'PASS'
    END AS status_reconciliacao
FROM src AS s
FULL OUTER JOIN tgt AS t
    ON t.anomes_ref = s.anomes_ref
ORDER BY COALESCE(s.anomes_ref, t.anomes_ref);
```

*(Note: MySQL/SQLite lack `FULL OUTER JOIN`; emulate with `LEFT JOIN ... UNION ALL SELECT ... WHERE s.key IS NULL` if reconciling locally in SQLite.)*

---

## 4. `sqlfluff` Linting Configuration (v4.5+)

Drop a `.sqlfluff` file in the project root (adjust `dialect` to match the target warehouse: `oracle`, `tsql`, `postgres`, `db2`, `duckdb`, `sparksql`, `trino`, and set `templater = dbt` when using dbt):

```ini
[sqlfluff]
dialect = postgres
templater = raw
max_line_length = 100
# AM04: forbid SELECT * | RF02: qualify columns in joins | AL01/AL02: explicit AS aliases
rules = core

[sqlfluff:indentation]
indent_unit = space
tab_space_size = 4

[sqlfluff:rules:capitalisation.keywords]
capitalisation_policy = upper

[sqlfluff:rules:capitalisation.functions]
extended_capitalisation_policy = upper

[sqlfluff:rules:aliasing.table]
aliasing = explicit

[sqlfluff:rules:aliasing.column]
aliasing = explicit
```

Run before delivery:

```powershell
uvx sqlfluff lint --dialect postgres sql/
uvx sqlfluff fix --dialect postgres sql/
```

---

## 5. Synthetic Fixture Testing (DuckDB / SQLite + `dbt test`)

Never test SQL edge cases by eyeballing production data. Test query logic offline in `pytest` against synthetic in-memory fixtures in **DuckDB** (`duckdb.connect(":memory:")`) or **SQLite** (`sqlite3.connect(":memory:")`). If the production query uses minor dialect syntax (e.g., Oracle `FROM dual`), keep the core transformation in ANSI SQL or render dialect adapters cleanly so the logic is unit-testable.

### `pytest` + DuckDB synthetic test template

```python
from decimal import Decimal
import duckdb

QUERY = """
WITH contratos_dedup AS (
    SELECT
        c.id_contrato,
        c.vlr_saldo_devedor,
        ROW_NUMBER() OVER (
            PARTITION BY c.id_contrato
            ORDER BY c.dt_atualizacao DESC, c.id_evento DESC
        ) AS rn
    FROM tb_contratos AS c
    WHERE c.dt_abertura >= DATE '2026-01-01'
      AND c.dt_abertura < DATE '2026-02-01'
      AND NOT EXISTS (
          SELECT 1
          FROM tb_contratos_expurgo AS x
          WHERE x.id_contrato = c.id_contrato
      )
),
spine AS (
    SELECT id_contrato, vlr_saldo_devedor
    FROM contratos_dedup
    WHERE rn = 1
),
pagamentos_mes AS (
    SELECT
        p.id_contrato,
        COUNT(*) AS qtd_pagamentos,
        CAST(SUM(p.vlr_pago) AS DECIMAL(18, 2)) AS vlr_pago_mes
    FROM tb_pagamentos AS p
    WHERE p.dt_pagamento >= TIMESTAMP '2026-01-01 00:00:00'
      AND p.dt_pagamento < TIMESTAMP '2026-02-01 00:00:00'
    GROUP BY p.id_contrato
)
SELECT
    s.id_contrato,
    s.vlr_saldo_devedor,
    COALESCE(pm.qtd_pagamentos, 0) AS qtd_pagamentos,
    COALESCE(pm.vlr_pago_mes, CAST(0 AS DECIMAL(18, 2))) AS vlr_pago_mes
FROM spine AS s
LEFT JOIN pagamentos_mes AS pm
    ON pm.id_contrato = s.id_contrato
ORDER BY s.id_contrato;
"""


def test_carteira_query_handles_ties_null_antijoin_fanout_and_half_open_dates() -> None:
    con = duckdb.connect(":memory:")
    con.execute("""
        CREATE TABLE tb_contratos (
            id_contrato VARCHAR, dt_abertura TIMESTAMP,
            dt_atualizacao TIMESTAMP, id_evento BIGINT, vlr_saldo_devedor DECIMAL(18, 2)
        );
        CREATE TABLE tb_contratos_expurgo (id_contrato VARCHAR);
        CREATE TABLE tb_pagamentos (
            id_contrato VARCHAR, dt_pagamento TIMESTAMP, vlr_pago DECIMAL(18, 2)
        );
    """)
    # Synthetic rows only (fake contract keys, zero PII):
    # - '0001': tie on dt_atualizacao -> id_evento=2 must win (saldo 1000.00); 2 payments (fan-out test)
    # - '0002': Jan 31 23:59:59 (must be INCLUDED by half-open < 2026-02-01)
    # - '0003': Feb 01 00:00:00 (must be EXCLUDED by half-open < 2026-02-01)
    # - '0004': present in expurgo alongside a NULL row (NOT IN would fail and return 0 rows!)
    con.execute("""
        INSERT INTO tb_contratos VALUES
            ('0001', '2026-01-10 10:00:00', '2026-01-20 12:00:00', 1, 950.00),
            ('0001', '2026-01-10 10:00:00', '2026-01-20 12:00:00', 2, 1000.00),
            ('0002', '2026-01-31 23:59:59', '2026-01-31 23:59:59', 1, 500.50),
            ('0003', '2026-02-01 00:00:00', '2026-02-01 00:00:00', 1, 999.00),
            ('0004', '2026-01-15 08:00:00', '2026-01-15 08:00:00', 1, 300.00);
        INSERT INTO tb_contratos_expurgo VALUES ('0004'), (NULL);
        INSERT INTO tb_pagamentos VALUES
            ('0001', '2026-01-12 09:00:00', 100.25),
            ('0001', '2026-01-31 23:59:59', 200.75),
            ('0001', '2026-02-01 00:00:00', 999.99);
    """)

    rows = con.execute(QUERY).fetchall()
    assert rows == [
        ("0001", Decimal("1000.00"), 2, Decimal("301.00")),
        ("0002", Decimal("500.50"), 0, Decimal("0.00")),
    ]
```

### `dbt test` (when `dbt_project.yml` is present)

In dbt projects (`dbt` 2.0+ or `dbt-core` 1.8–1.12), pair schema data tests with deterministic `unit_tests:` using synthetic rows:

```yaml
version: 2

models:
  - name: fct_carteira_mensal
    description: "Grain: 1 row per id_contrato per anomes_ref."
    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [id_contrato, anomes_ref]
    columns:
      - name: id_contrato
        data_tests: [not_null]
      - name: anomes_ref
        data_tests: [not_null]
      - name: vlr_saldo_devedor
        data_tests: [not_null]

unit_tests:
  - name: test_fct_carteira_mensal_no_fanout_and_null_safe_expurgo
    model: fct_carteira_mensal
    given:
      - input: ref('stg_contratos')
        rows:
          - {id_contrato: "0001", anomes_ref: 202601, dt_atualizacao: "2026-01-20 12:00:00", id_evento: 2, vlr_saldo_devedor: 1000.00}
          - {id_contrato: "0004", anomes_ref: 202601, dt_atualizacao: "2026-01-15 08:00:00", id_evento: 1, vlr_saldo_devedor: 300.00}
      - input: ref('stg_contratos_expurgo')
        rows:
          - {id_contrato: "0004"}
          - {id_contrato: null}
      - input: ref('stg_pagamentos')
        rows:
          - {id_contrato: "0001", dt_pagamento: "2026-01-12 09:00:00", vlr_pago: 100.25}
          - {id_contrato: "0001", dt_pagamento: "2026-01-25 18:00:00", vlr_pago: 200.75}
    expect:
      rows:
        - {id_contrato: "0001", anomes_ref: 202601, vlr_saldo_devedor: 1000.00, qtd_pagamentos: 2, vlr_pago_mes: 301.00}
```

Run `dbt test --select fct_carteira_mensal` (or `dbt build --select fct_carteira_mensal`) and include pass counts in Proof.
