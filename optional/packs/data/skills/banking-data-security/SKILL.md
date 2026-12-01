---
name: banking-data-security
description: Bank-grade data privacy, secrecy and safe AI handoff for Brazilian banking (LC 105/2001, LGPD, CMN 4.893/4.557, PCI-DSS): classification, schema-only handoff, HMAC masking, k-anonymity and Art. 20 audits. Use when handling "dados sigilosos", "LGPD", "sigilo bancario", "anonimizar base", "mascarar CPF" or "como passar os dados com seguranca".
---

# Banking data security & safe AI collaboration

Operate safely on BRB / Nacao BRB FLA data (~4M digital-bank customers across accounts, cards, Pix, credit, investments, insurance and +Mengao loyalty) under **LC 105/2001** (Bank Secrecy), **LGPD (Lei 13.709/2018)**, **BACEN Res. CMN 4.893/2021** (cybersecurity and cloud/AI third-party boundary), **Res. CMN 4.557/2017** (model risk governance) and **PCI-DSS v4.0.1**. Follow the general data-handling rules in `.claude/agents/data-scientist.md` at every step.

Deep references:
- [references/safe-handoff-recipes.md](references/safe-handoff-recipes.md) - copy-paste SQL schema-only queries (Postgres, Oracle, SQL Server), offline Python metadata + synthetic-fixture generator, `.env` / PowerShell secret injection, and log/stacktrace redactor.
- [references/compliance-checklist.md](references/compliance-checklist.md) - 4-tier data classification matrix, regulatory mapping (LC 105, LGPD Art. 6/11/20, CMN 4.893/4.557, PCI-DSS), proxy-attribute audit, k-anonymity suppression rules, and repo/notebook hygiene checklist.

## Hard rules

1. **Zero real customer data in cloud LLMs, chat, logs, git, screenshots or notebook outputs.** Never paste or print raw rows, CPF, CNPJ, nome, conta, agencia, chave Pix, PAN/CVV/expiry, extrato, saldo, limite, free-text descriptions, credentials, tokens or internal IPs/hostnames.
2. **Stop and issue a Safe Handoff recipe whenever raw data or credentials are missing.** Never ask the user to paste a CSV sample, SQL result, `.env` file or unredacted stacktrace. Respond in Portuguese ("Como me fornecer com seguranca") with a copy-paste local script from [references/safe-handoff-recipes.md](references/safe-handoff-recipes.md) that extracts metadata only or generates a synthetic fixture.
3. **Classify every dataset before touching it.** Tag inputs as `Public`, `Internal`, `Confidential (LGPD)` or `Restricted (Sigilo Bancario / PCI-DSS)`. Anything `Confidential` or `Restricted` stays strictly inside approved bank infrastructure; only schemas, aggregates (`n >= 10`), hashes or synthetic fixtures cross the AI boundary (CMN 4.893/2021).
4. **Read-only credentials from environment variables only.** Connect with a least-privilege `SELECT`-only DB role loaded from `.env` (gitignored) or PowerShell `$env:VAR` / corporate vault. Never hard-code DSNs, echo env vars, or run `INSERT`/`UPDATE`/`DELETE`/`DDL` on non-dev systems without explicit user approval.
5. **Pseudonymize with keyed HMAC-SHA256, never unsalted hashes.** Unsalted MD5/SHA-256 of an 11-digit CPF has only $10^9$ valid combinations and is brute-forced in seconds. Use `hmac.new(os.environ["PSEUDO_SALT"].encode(), value.encode(), hashlib.sha256).hexdigest()` with a >= 256-bit secret salt stored outside the dataset and repo.
6. **Enforce k-anonymity on all exported aggregates and charts.** Suppress any cell, bar, bucket or Power BI slice with `n < 10` (use `n < 20` for sensitive credit/fraud/health-adjacent cuts) and apply secondary suppression so totals cannot reconstruct hidden cells.
7. **Keep raw data, extracts, models and notebook outputs out of git.** Install `nbstripout` (`uvx nbstripout --install`), gitignore `data/raw/`, `*.parquet`, `*.csv`, `*.xlsx`, `*.pkl`, `*.joblib`, `*.pbix`, `.env*`, `*.pem`, `*.key`, and scan commits with `gitleaks`.
8. **Serialize models safely.** Use `skops.io.dump` / `skops.io.load` verified against an explicit allow-list (never blind `trusted=get_untrusted_types(...)`), or verify SHA-256 digests before loading any artifact. Never unpickle untrusted files.
9. **Build LGPD Art. 20 explainability and proxy audits into automated decisions.** Every model affecting credit, limits, card approval, Pix fraud blocks or +Mengao pricing must exclude LGPD Art. 11 sensitive attributes, audit Brazilian proxies (8-digit CEP, name-inferred gender, device tier), emit customer-safe reason codes, and keep a human-review escalation path (CMN 4.557).
10. **Check pinned versions first.** Read `pyproject.toml`, `uv.lock` or `requirements*.txt` before writing code and adapt to those exact versions.

## Data classification boundary (quick view)

| Tier | Examples (Nacao BRB FLA) | Allowed in cloud LLM / chat / git? |
|------|--------------------------|------------------------------------|
| **Public** | Published tariffs, BCB/IBGE open tables, synthetic fixtures | Yes (cite source; mark synthetic) |
| **Internal** | Anonymized KPIs (`n >= 20`), table DDL/column names, aggregate PSI/AUC | Metadata & safe aggregates only; no internal hostnames/IPs |
| **Confidential (LGPD)** | CPF, nome, email, telefone, endereco, CEP, renda, device ID, behavioral logs | **NEVER.** Local bank env only; pseudonymize + minimize columns |
| **Restricted (Sigilo / PCI)** | Conta, agencia, chave Pix, extrato, saldo, limite, SCR, PAN, CVV, auth secrets | **NEVER.** Strict bank perimeter; PCI cardholder data never enters DS sandboxes |

Full matrix and regulatory triggers in [references/compliance-checklist.md](references/compliance-checklist.md).

## Workflow

1. **Classify & scope.** Identify the highest data tier involved, the legal basis (LGPD Art. 7) and minimum columns required. Drop direct identifiers (`cpf`, `cnpj`, `nome`, `conta`, `email`, `telefone`, `chave_pix`, `pan`) at ingestion; never ingest CVV/track data.
2. **Gate the boundary (Safe Handoff Protocol).** If you need schema, distributions, credentials or error context from a `Confidential`/`Restricted` source:
   - Stop and state clearly what you must **not** see.
   - Give the user the matching local recipe from [references/safe-handoff-recipes.md](references/safe-handoff-recipes.md):
     - **Schema only:** `INFORMATION_SCHEMA.COLUMNS` / Oracle `ALL_TAB_COLUMNS` / SQL Server `sys.columns`.
     - **Profile + synthetic fixture:** offline Python script emitting dtypes, null %, order-of-magnitude bounds (`10^k`), cardinality buckets (zero raw cell values) plus a seeded synthetic Parquet/CSV.
     - **Credentials:** `.env` or PowerShell `$env:VAR` snippet (never pasted in chat).
     - **Errors:** local regex redactor before pasting stacktraces.
3. **Harden the workspace.** Verify `.gitignore` blocks data/secrets/models, `nbstripout` git filter is active, and DB connections use a read-only role with parameterized SQL.
4. **Pseudonymize & minimize locally.** Replace join keys with keyed HMAC-SHA256 using `os.environ["PSEUDO_SALT"]`:
   ```python
   import hashlib, hmac, os

   def pseudo_id(raw_value: str, *, salt_env: str = "PSEUDO_SALT") -> str:
       salt = os.environ[salt_env].encode("utf-8")
       norm = "".join(ch for ch in raw_value.strip() if ch.isdigit())
       return hmac.new(salt, norm.encode("utf-8"), hashlib.sha256).hexdigest()
   ```
   Mask display values in internal logs only when operationally required (`***.456.789-**`); prefer opaque HMAC IDs or counts.
5. **Suppress small cells on outputs.** Before exporting any table, chart or BI extract, enforce `k >= 10` (or `k >= 20` on sensitive slices) with secondary suppression:
   ```python
   def suppress_small_cells(df, count_col: str = "n_clientes", k: int = 10):
       out = df.copy()
       mask = out[count_col] < k
       value_cols = [c for c in out.columns if c != count_col]
       out.loc[mask, value_cols] = None
       out.loc[mask, count_col] = None
       return out
   ```
6. **Audit automated decisions (LGPD Art. 20 & CMN 4.557).** Verify no prohibited or unmitigated proxy attributes enter `X`, generate plain-language Portuguese reason codes from out-of-sample explanations (SHAP / permutation importance), log decision inputs/version/timestamp inside bank storage for review, and check subgroup parity (selection rate ratio >= 0.80, FPR/FNR/calibration) on slices with `n >= 20`.
7. **Verify hygiene before sharing or committing.** Run secret scan, notebook output check, `.gitignore` check and artifact SHA-256 verification.

## Proof

Report commands run and aggregate outcomes only (never raw rows, secrets or PII):

- `.gitignore` check: `git check-ignore -v .env data/raw/sample.parquet model.pkl report.pbix` confirms every sensitive pattern is ignored.
- Notebook hygiene: `nbstripout --status` reports installed, and `git diff --cached` shows zero notebook `outputs` blobs.
- Secret & PII scan: `gitleaks detect --no-banner --redact` exits 0 with zero findings; `git status` shows no `data/raw/`, `.env`, `.parquet`, `.csv` or `.pbix` staged.
- Pseudonymization test: `uv run pytest -q` passes unit tests verifying HMAC output changes with `PSEUDO_SALT`, rejects missing salt, and never logs raw CPF/CNPJ/PAN.
- k-anonymity check: exported aggregate tables assert `(df["n_clientes"].dropna() >= 10).all()` (or `>= 20`) and no single-row secondary-suppression leak.
- Model serialization & Art. 20 check: `skops.io.get_untrusted_types(file=artifact)` is a subset of the explicit allow-list; SHA-256 digest recorded; reason-code mapping and proxy-attribute audit signed off in [references/compliance-checklist.md](references/compliance-checklist.md).

## Anti-patterns

- Asking the user to "paste 10 sample rows" of a BRB customer, Pix or card table into chat.
- Hashing CPF with unsalted `hashlib.md5` or `hashlib.sha256` (trivially reversed over $10^9$ valid CPFs).
- Pasting connection strings, Bearer/JWT tokens, `.env` contents or raw Oracle/SQL Server stacktraces containing bind values into prompts or issues.
- Exporting regional or match-day cohort tables where a slice has `n = 3` customers (re-identification by singling out) or omitting secondary suppression next to a `Total` row.
- Committing `.ipynb` files with cached `df.head()` / `df.describe()` outputs, `.pbix` files with embedded tables, or `data/raw/*.csv`.
- Putting raw 8-digit CEP, customer name, CPF or LGPD Art. 11 sensitive attributes into a credit/fraud feature matrix, or shipping a credit/blocking model without LGPD Art. 20 reason codes.
- Loading `.pkl` / `.joblib` files without SHA-256 verification, or passing `trusted=sio.get_untrusted_types(file=f)` blindly to `skops.io.load`.
- Using a DBA or read-write database account for exploratory analytics or notebooks.

Checked against: Python 3.11-3.14, nbstripout 0.9.2, skops 0.16.0, gitleaks 8.30.1, python-dotenv 1.2.4, PCI-DSS v4.0.1, LC 105/2001, LGPD (Lei 13.709/2018), BACEN Res. CMN 4.893/2021 & CMN 4.557/2017 - as of 2026-12-01. Always check pinned versions in `pyproject.toml` / `uv.lock` first and adapt.
