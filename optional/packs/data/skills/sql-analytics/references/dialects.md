# SQL Dialect Reference (Banking Warehouses & Lakehouses)

Confirm the exact database engine and major release before writing SQL. Enterprise banking environments typically span legacy mainframe/relational cores (**IBM Db2**, **Oracle**), departmental marts (**SQL Server**, **PostgreSQL**), federated lakehouses (**Spark SQL / Databricks**, **Trino**), and local analytical/test engines (**DuckDB**).

---

## 1. Dialect & Version Detection Probes

Run a read-only probe first when the target engine or release is unknown:

| Engine | Version probe | `sqlfluff` dialect |
|---|---|---|
| **Oracle** (19c / 23ai) | `SELECT banner_full FROM v$version;` (fallback: `SELECT version FROM v$instance;`) | `oracle` |
| **SQL Server / Azure SQL** (2019 / 2022+) | `SELECT @@VERSION AS ver, SERVERPROPERTY('ProductMajorVersion') AS major;` | `tsql` |
| **PostgreSQL** (15–17+) | `SELECT version(), current_setting('server_version_num');` | `postgres` |
| **IBM Db2** (LUW / z/OS) | `SELECT service_level, fixpack_num FROM sysibmadm.env_inst_info;` (z/OS: `SELECT GETVARIABLE('SYSIBM.VERSION') FROM sysibm.sysdummy1;`) | `db2` |
| **DuckDB** (2.0.x) | `SELECT version();` | `duckdb` |
| **Spark SQL / Databricks** | `SELECT version();` | `sparksql` / `databricks` |
| **Trino** | `SELECT node_version FROM system.runtime.nodes LIMIT 1;` | `trino` |

---

## 2. Cross-Dialect Syntax & Trap Matrix

### Row limiting & sampling

| Feature | Oracle (12c+) | SQL Server (T-SQL) | PostgreSQL | IBM Db2 | DuckDB | Spark SQL / Trino |
|---|---|---|---|---|---|---|
| Top *N* rows | `FETCH FIRST 100 ROWS ONLY` | `SELECT TOP (100) ...` or `OFFSET 0 ROWS FETCH NEXT 100 ROWS ONLY` (requires `ORDER BY`) | `LIMIT 100` or `FETCH FIRST 100 ROWS ONLY` | `FETCH FIRST 100 ROWS ONLY` | `LIMIT 100` or `FETCH FIRST 100 ROWS ONLY` | `LIMIT 100` (Trino also accepts `FETCH FIRST 100 ROWS ONLY`) |
| Single-row dummy table | `FROM dual` (optional in 23ai) | Omit `FROM` | Omit `FROM` | `FROM sysibm.sysdummy1` | Omit `FROM` | Omit `FROM` |

- **Oracle `ROWNUM` trap:** `WHERE ROWNUM <= 10 ORDER BY vlr_saldo DESC` filters 10 arbitrary rows *before* sorting. Always use `ORDER BY vlr_saldo DESC FETCH FIRST 10 ROWS ONLY` (12c+) or sort inside an inner subquery before applying `ROWNUM`.
- **Deterministic limits:** `LIMIT` / `TOP` / `FETCH FIRST` without `ORDER BY` returns arbitrary physical scan order. Always add `ORDER BY` when reproducibility matters.

### Date literals, truncation & arithmetic

| Operation | Oracle | SQL Server (T-SQL) | PostgreSQL | IBM Db2 | DuckDB | Spark SQL / Trino |
|---|---|---|---|---|---|---|
| Safe date literal | `DATE '2026-01-01'` | `CAST('2026-01-01' AS DATE)` or `'20260101'` | `DATE '2026-01-01'` | `DATE '2026-01-01'` | `DATE '2026-01-01'` | `DATE '2026-01-01'` |
| Truncate to 1st of month | `TRUNC(dt, 'MM')` | `DATETRUNC(month, dt)` (2022+) or `DATEFROMPARTS(YEAR(dt), MONTH(dt), 1)` | `DATE_TRUNC('month', dt)::DATE` | `TRUNC_TIMESTAMP(dt, 'MM')` or `dt - (DAY(dt) - 1) DAYS` | `DATE_TRUNC('month', dt)` | Spark: `TRUNC(dt, 'MM')` / `DATE_TRUNC('MM', ts)`; Trino: `DATE_TRUNC('month', dt)` |
| Add 1 month | `ADD_MONTHS(dt, 1)` | `DATEADD(month, 1, dt)` | `(dt + INTERVAL '1 month')::DATE` | `dt + 1 MONTH` or `ADD_MONTHS(dt, 1)` | `dt + INTERVAL 1 MONTH` | Spark: `ADD_MONTHS(dt, 1)`; Trino: `DATE_ADD('month', 1, dt)` |
| Days between dates | `CAST(dt2 AS DATE) - CAST(dt1 AS DATE)` | `DATEDIFF(day, dt1, dt2)` | `dt2::DATE - dt1::DATE` | `DAYS(dt2) - DAYS(dt1)` | `DATEDIFF('day', dt1, dt2)` or `dt2 - dt1` | Spark: `DATEDIFF(dt2, dt1)`; Trino: `DATE_DIFF('day', dt1, dt2)` |
| Current timestamp (SP tz) | `SYSTIMESTAMP AT TIME ZONE 'America/Sao_Paulo'` | `SYSDATETIMEOFFSET() AT TIME ZONE 'E. South America Standard Time'` | `CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo'` | `CURRENT TIMESTAMP` (session tz) | `(CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')` | `FROM_UTC_TIMESTAMP(CURRENT_TIMESTAMP(), 'America/Sao_Paulo')` (Spark) / `CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo'` (Trino) |

- **T-SQL string literal trap:** `'2026-01-02'` in T-SQL `DATETIME` (legacy type) can parse as `YYYY-DD-MM` under `SET DATEFORMAT dmy` / Brazilian Portuguese logins! Always bind native Python `datetime.date` parameters, or use `CAST('2026-01-02' AS DATE)` / unseparated `'20260102'`.
- **T-SQL `DATEDIFF` boundary trap:** `DATEDIFF(month, '2026-01-31', '2026-02-01')` returns `1` because it counts calendar month boundaries crossed, not elapsed 30-day periods.
- **Oracle `DATE` includes time:** Oracle's `DATE` type stores `YYYY-MM-DD HH24:MI:SS`! Filtering `WHERE dt_mov = DATE '2026-01-15'` misses `2026-01-15 14:30:00`. Always use half-open ranges: `dt_mov >= DATE '2026-01-15' AND dt_mov < DATE '2026-01-16'`.
- **Spark `DATEDIFF` argument order:** `DATEDIFF(endDate, startDate)` in Spark is `(end, start)`, whereas T-SQL, DuckDB, and Trino put `(unit, start, end)`. Verify sign on synthetic dates!

### NULL handling, strings & conditional logic

| Topic | Standard / Safe Form | Dialect-Specific Traps |
|---|---|---|
| **Coalescing** | `COALESCE(a, b, 0)` (all dialects) | Prefer `COALESCE` over Oracle/Db2/Spark `NVL(a, b)` and T-SQL `ISNULL(a, b)`. **T-SQL trap:** `ISNULL(col_char3, 'NAO_INFORMADO')` silently truncates `'NAO_INFORMADO'` to `'NAO'` because `ISNULL` inherits the first argument's type/length; `COALESCE` uses type precedence. |
| **Empty string vs `NULL`** | Explicit length/null checks | **Oracle** treats `''` (empty `VARCHAR2`) as `NULL` (`'' IS NULL` is TRUE!). Every other dialect treats `''` and `NULL` as distinct. |
| **String concatenation** | Handle `NULL` explicitly (`COALESCE(a, '')`) | `'A' \|\| NULL` evaluates to `'A'` in **Oracle**, `NULL` in **PostgreSQL, Db2, DuckDB, Trino** (and Spark under ANSI). In **T-SQL**, `'A' + NULL` is `NULL`. Note Oracle `CONCAT(a, b)` accepts **only 2 arguments**; use `\|\|` in Oracle. |
| **Null-safe equality** | `a IS NOT DISTINCT FROM b` (Postgres, DuckDB, Spark, Trino, Db2, T-SQL 2022+) | On Oracle (<23ai) use `DECODE(a, b, 1, 0) = 1` or `(a = b OR (a IS NULL AND b IS NULL))`. |
| **Window filtering** | CTE + outer `WHERE rn = 1` (works everywhere) | `QUALIFY ROW_NUMBER() OVER (...) = 1` works in **DuckDB** and **Spark 3.4+ / Databricks**, but **fails** in Oracle, SQL Server, PostgreSQL, Db2, and Trino. Prefer outer CTE `WHERE rn = 1` for portable SQL. |

### Division, numeric precision & identifier quoting

| Dialect | `1 / 2` result | Safe ratio idiom | Identifier quoting & unquoted case folding |
|---|---|---|---|
| **Oracle** | `0.5` (`NUMBER`) | `CAST(num AS NUMBER(18, 6)) / NULLIF(den, 0)` | `"col"` — unquoted folds to **UPPERCASE** (`"col"` creates case-sensitive trap; avoid quotes) |
| **SQL Server** | `0` (truncates!) | `CAST(num AS DECIMAL(18, 6)) / NULLIF(den, 0)` | `[col]` or `"col"` (`QUOTED_IDENTIFIER ON`) — case sensitivity follows collation |
| **PostgreSQL** | `0` (truncates!) | `CAST(num AS NUMERIC(18, 6)) / NULLIF(den, 0)` | `"col"` — unquoted folds to **lowercase** |
| **IBM Db2** | `0` (truncates!) | `CAST(num AS DECIMAL(18, 6)) / NULLIF(den, 0)` | `"col"` — unquoted folds to **UPPERCASE** |
| **DuckDB** | `0.5` (`DOUBLE`!) | `CAST(num AS DECIMAL(18, 6)) / NULLIF(den, 0)` | `"col"` — case-insensitive, preserves display case (watch `DOUBLE` float imprecision on `1 / 2` for money!) |
| **Spark SQL** | `0.5` (`DOUBLE`) | `CAST(num AS DECIMAL(18, 6)) / NULLIF(den, 0)` | `` `col` `` (backticks; `"col"` is a string literal unless ANSI config changed!) |
| **Trino** | `0` (truncates!) | `CAST(num AS DECIMAL(18, 6)) / NULLIF(den, 0)` | `"col"` — case-insensitive |

---

## 3. Reading Execution Plans & Verifying Partition Pruning

Always inspect the plan before running heavy analytical aggregations over partitioned fact tables (`tb_transacoes`, `tb_pix`, `tb_saldos_diarios`).

### Commands per dialect

- **Oracle:**
  ```sql
  EXPLAIN PLAN FOR <query>;
  SELECT * FROM TABLE(DBMS_XPLAN.DISPLAY(NULL, NULL, 'BASIC +PREDICATE +PARTITION +COST'));
  ```
  If authorized to inspect actual execution metrics on a bounded test run: add `/*+ GATHER_PLAN_STATISTICS */` and query `TABLE(DBMS_XPLAN.DISPLAY_CURSOR(NULL, NULL, 'ALLSTATS LAST PARTITION'))` comparing `E-Rows` vs `A-Rows`.
- **SQL Server (T-SQL):**
  - Plan without running: `SET SHOWPLAN_XML ON;` (or `SET SHOWPLAN_ALL ON;` in CLI).
  - Bounded run diagnostics: `SET STATISTICS IO, TIME ON;` — inspect logical reads and `Actual Partition Count`.
- **PostgreSQL:**
  - Plan only: `EXPLAIN (COSTS, VERBOSE, SETTINGS) <query>;`
  - Actual runtime stats (READ-ONLY queries; `ANALYZE` executes the query!): `EXPLAIN (ANALYZE, BUFFERS) <query>;`
- **IBM Db2:**
  - `EXPLAIN PLAN FOR <query>;` followed by `db2exfmt -d <db> -1 -o plan.txt` (or inspect `EXPLAIN_OPERATOR` / `EXPLAIN_PREDICATE`).
- **DuckDB:**
  - `EXPLAIN <query>;` (logical + physical plan; verify `Filters:` and `Projections:` pushed inside `READ_PARQUET` / `SEQ_SCAN`) or `EXPLAIN ANALYZE <query>;`.
- **Spark SQL / Databricks:**
  - `EXPLAIN FORMATTED <query>;` or `EXPLAIN COST <query>;` — inspect `PartitionFilters: [...]` and `PushedFilters: [...]` on `FileScan parquet` / `Delta`.
- **Trino:**
  - `EXPLAIN <query>;` or `EXPLAIN (TYPE DISTRIBUTED) <query>;` (actual stats: `EXPLAIN ANALYZE <query>;`).

### Four plan red flags that stop execution

1. **Missing partition pruning:** Oracle `Pstart = 1` to `Pstop = 1048575` (`KEY` unresolved or full range), Spark `PartitionFilters: []`, PostgreSQL scanning every child partition, or Trino scanning all Hive/Iceberg manifests. Fix: filter directly on the partition column (`anomes_ref = :anomes_ref`) without wrapping it in `CAST`, `COALESCE`, or date functions.
2. **Implicit conversion scan:** Comparing a `VARCHAR`/`CHAR` identifier (`cpf`, `agencia`, `conta`) to an integer parameter forces the engine to apply `TO_NUMBER(cpf)` or `CONVERT_IMPLICIT` to **every row in the table**, disabling indexes and risking conversion errors on malformed rows. Always pass string parameters for string keys.
3. **Cartesian or exploding Nested Loop / Broadcast:** Joining without a complete composite join condition (e.g., joining on `id_conta` while omitting `cod_agencia` or `anomes_ref`), or severe cardinality underestimation (`E-Rows = 1`, `A-Rows = 50,000,000`) causing nested loops over millions of probes.
4. **Repeated expensive CTE evaluation:** In SQL Server (all versions) and Spark/Trino (in some non-materialized paths), referencing a heavy multi-join CTE 4 times can re-scan the underlying tables 4 times. Materialize into a scoped `#temp` table (T-SQL dev/session) or verify plan reuse.

---

## 4. SQLAlchemy 2.1 Connection Drivers & Safe Session Setup

In SQLAlchemy 2.1+ (Python 3.11+), default drivers changed (`psycopg` v3 for PostgreSQL, `python-oracledb` thin mode for Oracle, plus native `mssql-python` for SQL Server). Always read the URL from an environment variable:

| Engine | Recommended SQLAlchemy 2.1 URL scheme (in `DB_READONLY_URL`) | Driver package |
|---|---|---|
| **Oracle** | `oracle+oracledb://.../?service_name=...` (thin mode, no Instant Client required unless thick features needed) | `oracledb` |
| **SQL Server** | `mssql+mssqlpython://...` (or `mssql+pyodbc://...?driver=ODBC+Driver+18+for+SQL+Server&TrustServerCertificate=no`) | `mssql-python` or `pyodbc` |
| **PostgreSQL** | `postgresql+psycopg://...` | `psycopg[binary]` |
| **IBM Db2** | `db2+ibm_db://...` | `ibm-db-sa`, `ibm-db` |
| **DuckDB** | `duckdb:///path/to/local.duckdb` (read-only: `connect_args={"read_only": True}`) or `duckdb:///:memory:` | `duckdb-engine`, `duckdb` |
| **Trino** | `trino://...` | `trino[sqlalchemy]` |
| **Databricks / Spark** | `databricks://...` | `databricks-sql-connector` |

### Enforcing read-only & query timeouts from Python

```python
import os
from sqlalchemy import create_engine, text

engine = create_engine(
    os.environ["DB_READONLY_URL"],
    pool_pre_ping=True,
    pool_size=2,
    max_overflow=0,
)

# PostgreSQL example: read-only transaction + 120s statement timeout
with engine.connect().execution_options(isolation_level="REPEATABLE READ") as conn:
    conn.execute(text("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY"))
    conn.execute(text("SET LOCAL statement_timeout = '120s'"))
    row = conn.execute(
        text("SELECT COUNT(*) AS n FROM dw.tb_contratos WHERE anomes_ref = :ref"),
        {"ref": 202601},
    ).mappings().one()
```

- **Oracle timeout:** configure `call_timeout` (milliseconds) in `connect_args={"call_timeout": 120_000}` on `oracledb`.
- **SQL Server timeout:** pass `connect_args={"timeout": 120}` and `SET LOCK_TIMEOUT 10000;` inside the session so analytical reads fail fast instead of queueing behind schema locks.
