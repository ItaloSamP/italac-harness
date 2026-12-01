---
name: sql-analytics
description: Write, review, optimize and reconcile dialect-aware analytical SQL (Oracle, SQL Server, PostgreSQL, Db2, DuckDB, Spark/Trino) with grain contracts, fan-out checks, SARGable predicates, window functions, execution plans and parameterized Python access. Use when writing or auditing queries, "consulta SQL", "extrair base", "otimizar query", or "reconciliar números".
---

# SQL analytics

Write dialect-exact, auditable analytical SQL across enterprise banking warehouses and lakehouses, and prove every extract with counts and control totals rather than eyeballs.
Data at BRB (Banco de Brasília) is personal and banking-protected (LGPD Lei 13.709/2018; bank secrecy LC 105/2001): follow the general data-handling rules in `.claude/agents/data-scientist.md` at every step.

Deep material:
- [references/dialects.md](references/dialects.md) - syntax matrix, date/math/NULL/quoting rules, execution plans, and SQLAlchemy 2.1 drivers across Oracle, SQL Server (T-SQL), PostgreSQL, Db2, DuckDB, and Spark/Trino.
- [references/review-checklist.md](references/review-checklist.md) - pre-execution safety gate, grain and fan-out audit SQL, reconciliation templates, `.sqlfluff` configuration, and synthetic DuckDB/SQLite + `dbt test` harnesses.

## Hard rules

1. **Detect the SQL dialect and engine version first.** Confirm whether the target is Oracle, SQL Server (T-SQL), PostgreSQL, Db2, DuckDB, or Spark/Trino before writing SQL (`FETCH FIRST` vs `TOP` vs `LIMIT`, date math, `NVL`/`ISNULL`/`COALESCE`, integer division, identifier quoting - see [references/dialects.md](references/dialects.md)).
2. **Read-only credentials from environment variables only.** Load connection strings via `os.environ` or `pydantic-settings` using least-privilege read-only roles and statement timeouts. Never hard-code, log, commit, or echo credentials.
3. **Aggregate and sample in the database; never echo PII rows.** Push `WHERE`, `GROUP BY`, projections, and row limits into the warehouse - never pull millions of raw customer or transaction rows into Python when a `GROUP BY` answers the question. Never print rows containing CPF, CNPJ, nome, agência, conta, cartão, chave Pix, saldo, telefone, e-mail, endereço, or free-text histórico; report counts, control sums, null rates, quantiles, hashes, or masked synthetic examples.
4. **Non-dev writes require explicit approval, a transaction, and pre/post counts.** Any `INSERT`, `UPDATE`, `DELETE`, `MERGE`, or DDL (`CREATE`/`ALTER`/`DROP`/`TRUNCATE`) outside disposable local/dev schemas requires the user's explicit approval first, an explicit transaction (note Oracle auto-commits around DDL), a dry-run `SELECT` over the exact predicate, and verified pre/post row counts plus control totals before `COMMIT`.
5. **Parameterized queries ONLY from Python.** Execute every statement via `sqlalchemy.text("... WHERE dt_ref >= :dt_ini AND dt_ref < :dt_fim")` (use `bindparam(..., expanding=True)` for `IN` lists) with bound parameters. Zero f-strings, `%` formatting, `.format()`, or string concatenation in SQL.
6. **Declare and verify the grain contract before delivering.** Begin every query and non-trivial CTE with `-- Grain: 1 row per <entity> per <period>` and verify uniqueness (`COUNT(*) = COUNT(DISTINCT key)`, or duplicate count `= 0` on composite keys).
7. **Check join fan-out before and after every join; pre-aggregate 1:N tables in CTEs.** Aggregate or deduplicate 1:N child tables (transactions, parcelas, Pix events) to 1 row per join key in a CTE before joining to the parent spine. Never join two raw 1:N tables to the same spine (chasm trap). Assert `COUNT(*)` and financial control totals before and after every join.
8. **Write SARGable predicates with half-open date ranges.** Filter dates and timestamps with `dt_mov >= DATE '2026-01-01' AND dt_mov < DATE '2026-02-01'` (or dialect literal equivalent) - never `YEAR(dt_mov) = 2026`, `TRUNC(dt_mov) = ...`, `BETWEEN` on timestamps, or functions/casts on indexed or partitioned columns. Always filter on the physical partition key with matching data types.
9. **Explicit column lists and exact decimal arithmetic.** Never write `SELECT *` in deliverables, views, `UNION ALL` branches, or Python pulls. Cast integer division explicitly (`CAST(num AS NUMERIC(18, 6)) / NULLIF(den, 0)`) and represent BRL currency as `NUMERIC(18, 2)` / `DECIMAL(18, 2)` - never binary `FLOAT`/`DOUBLE`.
10. **Defend against NULL three-valued logic traps.** Use `NOT EXISTS` instead of `NOT IN` (one `NULL` in `NOT IN` makes the entire query return zero rows), handle `NULL` omission in `<>` predicates explicitly, apply `COALESCE` only where a default is domain-valid (never silently zeroing missing balances or risk scores), and distinguish `COUNT(*)` from `COUNT(col)` and `AVG(col)`.
11. **Deterministic window functions and explicit frames.** Every `ROW_NUMBER()` deduplication includes a unique tie-breaker column in `ORDER BY`. Every ordered cumulative or rolling window specifies `ROWS BETWEEN ...` explicitly (ANSI default `RANGE` merges ties and traps `LAST_VALUE`). Confirm a dense entity-period spine before computing `LAG`/`LEAD` deltas.
12. **Inspect execution plans, reconcile numbers, lint, and test on synthetic fixtures.** Read `EXPLAIN` to confirm partition pruning and scan health, run source-vs-target reconciliation queries, lint with `sqlfluff`, and verify SQL logic on fake fixtures in DuckDB/SQLite (`dbt test` when dbt is present).

## Workflow

1. **Frame and identify the engine.** Record the business question, target grain, reference period, reconciliation baseline, and exact SQL dialect + version (see [references/dialects.md](references/dialects.md)). Inspect pinned tools (`pyproject.toml`, `uv.lock`, `.sqlfluff`, `dbt_project.yml`).
2. **Probe catalog metadata and cardinalities safely.** Inspect column types, primary/foreign keys, indexes, and partition keys via catalog views (`INFORMATION_SCHEMA`, `ALL_TAB_COLUMNS`, `ALL_PART_KEY_COLUMNS`). Profile date coverage and row volume with `COUNT(*)`, `MIN(dt_ref)`, `MAX(dt_ref)` - never raw row dumps.
3. **Write CTEs around an explicit grain spine.** Keep one clear responsibility per CTE:
   ```sql
   -- Dialect: PostgreSQL / DuckDB / Trino (adapt DATE literals for T-SQL; see references/dialects.md)
   -- Grain: 1 row per id_contrato per anomes_ref (202601)
   WITH contratos_dedup AS (
       -- Grain: 1 row per id_contrato (latest snapshot in window, deterministic tie-breaker)
       SELECT
           c.id_contrato,
           c.id_cliente,
           c.cod_produto,
           c.vlr_saldo_devedor,
           ROW_NUMBER() OVER (
               PARTITION BY c.id_contrato
               ORDER BY c.dt_atualizacao DESC, c.id_evento DESC
           ) AS rn
       FROM dw.tb_contratos AS c
       WHERE c.anomes_ref = :anomes_ref
         AND c.dt_abertura >= :dt_ini
         AND c.dt_abertura < :dt_fim
         AND c.cod_produto IN :produtos
         AND NOT EXISTS (
             SELECT 1
             FROM dw.tb_contratos_expurgo AS x
             WHERE x.id_contrato = c.id_contrato
         )
   ),
   spine AS (
       SELECT id_contrato, id_cliente, cod_produto, vlr_saldo_devedor
       FROM contratos_dedup
       WHERE rn = 1
   ),
   pagamentos_mes AS (
       -- Pre-aggregate 1:N child table to spine grain BEFORE joining
       -- Grain: 1 row per id_contrato
       SELECT
           p.id_contrato,
           COUNT(*) AS qtd_pagamentos,
           CAST(SUM(p.vlr_pago) AS NUMERIC(18, 2)) AS vlr_pago_mes
       FROM dw.tb_pagamentos AS p
       WHERE p.dt_pagamento >= :dt_ini
         AND p.dt_pagamento < :dt_fim
       GROUP BY p.id_contrato
   )
   SELECT
       s.id_contrato,
       s.cod_produto,
       s.vlr_saldo_devedor,
       COALESCE(pm.qtd_pagamentos, 0) AS qtd_pagamentos,
       COALESCE(pm.vlr_pago_mes, CAST(0 AS NUMERIC(18, 2))) AS vlr_pago_mes,
       CAST(COALESCE(pm.vlr_pago_mes, 0) AS NUMERIC(18, 6))
           / NULLIF(s.vlr_saldo_devedor, 0) AS razao_pagamento_saldo
   FROM spine AS s
   LEFT JOIN pagamentos_mes AS pm
       ON pm.id_contrato = s.id_contrato;
   ```
   For rolling balances and period-over-period deltas (`LAG`), always build or assert a dense `(entity, period)` spine first and declare `ROWS BETWEEN` explicitly:
   ```sql
   -- Grain: 1 row per id_conta per anomes_ref (dense monthly spine verified)
   SELECT
       s.id_conta,
       s.anomes_ref,
       s.vlr_saldo_final,
       s.vlr_saldo_final - LAG(s.vlr_saldo_final, 1) OVER (
           PARTITION BY s.id_conta
           ORDER BY s.anomes_ref
       ) AS delta_saldo_mom,
       AVG(s.vlr_saldo_final) OVER (
           PARTITION BY s.id_conta
           ORDER BY s.anomes_ref
           ROWS BETWEEN 2 PRECEDING AND CURRENT ROW
       ) AS media_movel_3m
   FROM spine_conta_mes_denso AS s;
   ```
4. **Assert grain uniqueness, join preservation, and control totals.** Run the grain/fan-out audit and source-vs-target reconciliation queries from [references/review-checklist.md](references/review-checklist.md) (`n_rows = n_distinct_keys`, pre-join `SUM(vlr_saldo_devedor)` equals post-join `SUM(vlr_saldo_devedor)`).
5. **Call from Python with bound parameters and explicit dtypes.**
   ```python
   import os
   from datetime import date
   import pandas as pd
   from sqlalchemy import bindparam, create_engine, text

   engine = create_engine(os.environ["DB_READONLY_URL"], pool_pre_ping=True)
   stmt = text(SQL_STR).bindparams(bindparam("produtos", expanding=True))
   params = {
       "anomes_ref": 202601,
       "dt_ini": date(2026, 1, 1),
       "dt_fim": date(2026, 2, 1),
       "produtos": ["CONSIGNADO", "IMOBILIARIO"],
   }
   with engine.connect() as conn:
       df = pd.read_sql(
           stmt, conn, params=params,
           dtype={"id_contrato": "string", "cod_produto": "category"},
       )
   assert not df["id_contrato"].duplicated().any(), "grain violation"
   print({"rows": len(df), "saldo_total": str(df["vlr_saldo_devedor"].sum())})
   ```
6. **Inspect the execution plan.** Run dialect `EXPLAIN` (see [references/dialects.md](references/dialects.md)) and verify partition pruning, index usage on selective predicates, absence of implicit type casts (`VARCHAR` IDs compared to strings, never integers), and join strategy.
7. **Lint and test on synthetic fixtures.** Run `sqlfluff lint --dialect <dialect>` and execute `pytest` unit tests over fake in-memory fixtures in DuckDB (`duckdb.connect(":memory:")`) or SQLite covering duplicate timestamps, `NULL` anti-join keys, half-open date edges, and 1:N joins (plus `dbt test` when `dbt_project.yml` exists).
8. **Controlled write protocol (only if requested).** Show the exact statement, target object, and rollback plan; get explicit user approval; open a transaction; log pre-write counts/sums; execute DML; verify post-write counts/sums match the expected delta; `COMMIT` only on exact match, else `ROLLBACK`.

## Proof

Report the commands executed and summary metrics only (never customer rows):

- `uvx sqlfluff lint --dialect <dialect> sql/` (or `uv run sqlfluff lint ...`) - zero findings.
- `uv run ruff check .`, `uv run ruff format --check .`, and `uv run pyright` (or `uv run mypy src`) - clean on Python database callers.
- `uv run pytest -q` - synthetic DuckDB/SQLite fixture tests green (grain uniqueness, 1:N fan-out immunity, `NOT EXISTS` with `NULL`, tie-breaker determinism, boundary timestamp inclusion/exclusion). When dbt is present: `dbt test` (or `dbt build --select <model>`) passes.
- **Grain & fan-out ledger**: `spine: N rows, N distinct keys (0 dups)` -> `after join pagamentos_mes: N rows, control sum delta = 0.00`.
- **Reconciliation ledger**: source baseline vs query output (`row_count_diff = 0`, `control_sum_diff = 0.00` or within documented rounding tolerance).
- **Execution plan evidence**: `EXPLAIN` summary showing pruned partitions and zero unintended full-history scans or implicit-cast scans.
- **Privacy check**: logs, test fixtures, notebook cells, and handoff verified free of PII and credentials.

## Anti-patterns

- Writing dialect-blind SQL (`LIMIT` on SQL Server, `NVL` on PostgreSQL/T-SQL, `TOP` on Trino/DuckDB, Oracle `ROWNUM <= 10` before `ORDER BY`).
- Interpolating SQL with Python f-strings, `%`, `.format()`, or `+`, or hard-coding warehouse credentials.
- Pulling millions of detail rows into Python for `.groupby()`, or echoing `df.head()` / sample customer rows to chat or logs.
- `SELECT *` in deliverables, views, `UNION ALL` branches, or Python extracts (breaks on schema drift, defeats columnar pruning, leaks PII).
- Joining raw 1:N detail tables directly to a spine, or joining multiple 1:N tables in the same `SELECT` (chasm trap multiplying money).
- Non-SARGable filters on indexed or partitioned columns: `YEAR(dt) = 2026`, `TRUNC(dt) = ...`, `TO_CHAR(dt, 'YYYYMM') = '202601'`, `UPPER(cod) = ...`, or comparing `VARCHAR` CPF/conta to integer literals (forces implicit cast + scan).
- `dt BETWEEN '2026-01-01' AND '2026-01-31'` on `TIMESTAMP`/`DATETIME` columns (drops events after `00:00:00` on Jan 31).
- `WHERE id NOT IN (SELECT id FROM ...)` over a nullable column (returns 0 rows when a single `NULL` appears).
- Uncast integer division (`1 / 2 = 0` in T-SQL, PostgreSQL, Db2, Trino), missing `NULLIF(den, 0)`, or `FLOAT`/`DOUBLE` for BRL balances.
- `ROW_NUMBER()` dedup without a deterministic tie-breaker; `SUM(x) OVER (ORDER BY dt)` without `ROWS BETWEEN`; `LAG(x, 1)` on sparse monthly tables assuming consecutive rows are consecutive months.
- Blanket `WITH (NOLOCK)` / `WITH UR` on financial reconciliations (dirty reads double-count or skip rows during page splits).
- Running non-dev `UPDATE`/`DELETE`/`MERGE`/DDL without user approval, explicit transaction, dry-run `SELECT`, and pre/post control counts.

Checked against: SQLAlchemy 2.1.9 (2.0.58 maintenance), sqlfluff 4.5.0, DuckDB 2.0.1 LTS, dbt 2.0.x / dbt-core 1.12.x, Python 3.11-3.14 - as of 2026-12-01. Always check and defer to the project's pinned versions and target engine release.
