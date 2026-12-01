# Banking Data Security & Compliance Checklist (BRB / Nacao BRB FLA)

Reference checklist for Brazilian banking data science under **LC 105/2001**, **LGPD (Lei 13.709/2018)**, **BACEN Res. CMN 4.893/2021**, **Res. CMN 4.557/2017** and **PCI-DSS v4.0.1**.

---

## 1. Data Classification Matrix

| Tier | Definition | Nacao BRB FLA Examples | Storage & Access | Cloud LLM / Chat / Git / Screenshots |
|------|------------|------------------------|------------------|--------------------------------------|
| **1. Public** | Approved for external release | Published fee schedules, BCB/IBGE open datasets, synthetic fixtures (`SYNTH_*`), public docs | Standard repo or public bucket | **Allowed** (cite source; clearly label synthetic data) |
| **2. Internal** | Non-public bank metadata & safe aggregates | Table/column DDLs, aggregate KPIs (`n >= 20`), model AUC/Gini/KS/PSI tables, non-sensitive code | Bank repo / internal BI | **Metadata & safe aggregates only**; strip internal IPs, hostnames, employee IDs and secrets |
| **3. Confidential (LGPD)** | Personal data identifying or linkable to a natural person (LGPD Art. 5) | CPF, CNPJ (MEI/socio), nome, email, telefone, endereco, 8-digit CEP, data de nascimento, renda declarada, device ID, IP, +Mengao fan profile/behavior | Encrypted bank DWH/lake; RBAC + read-only roles; data minimization | **FORBIDDEN.** Never paste rows, samples, `df.head()`, unredacted logs or notebook outputs |
| **4. Restricted (Sigilo Bancario / PCI-DSS)** | Active/passive banking operations (LC 105/2001), cardholder data (PCI-DSS), credentials | Conta, agencia, chave Pix, extrato, saldo, limite, faturas, SCR/Bacen, contratos de credito, investimentos, sinistros de seguro, PAN, CVV/CVC (never store!), tokens, DSNs, salts | Strict bank perimeter / CDE (PCI); tokenized PAN only in DS; zero CVV storage | **STRICTLY FORBIDDEN.** Criminal/regulatory liability under LC 105/2001 & PCI-DSS |

---

## 2. Regulatory Controls Mapping

| Regulation | Core Requirement for Data Science | Concrete Control |
|------------|-----------------------------------|------------------|
| **LC 105/2001** (Sigilo Bancario) | Banking operations, balances, transfers, Pix and credit records are strictly confidential; unauthorized disclosure carries criminal and administrative liability. | Keep all account/transaction data inside bank perimeter; aggregate in DB; never export raw customer rows to third-party/cloud AI tools. |
| **LGPD (Lei 13.709/2018)** — Art. 6, 7, 11, 12 | Purpose limitation, minimization (necessity), security, non-discrimination, ban on unjustified sensitive data (Art. 11), irreversible anonymization (Art. 12). | Select minimum columns (`usecols` / explicit `SELECT`); drop direct identifiers early; use keyed HMAC-SHA256 for internal joins; enforce k-anonymity (`n >= 10/20`) on exports. |
| **LGPD — Art. 20** | Data subjects have the right to request review of decisions made solely by automated processing (credit, limits, card approval, Pix fraud blocks, pricing). | Map out-of-sample explanations (SHAP / permutation importance) to plain-language Portuguese reason codes; log decision version/inputs internally; provide human review path. |
| **BACEN Res. CMN 4.893/2021** | Cybersecurity policy, cloud & third-party service boundary, access control, audit logging, incident response. | Zero `Confidential`/`Restricted` data sent to external LLM APIs without approved bank contract/boundary; read-only DB roles; secret scanning (`gitleaks`); log redaction. |
| **BACEN Res. CMN 4.557/2017** | Integrated risk management & model risk governance (inventory, documentation, independent validation, monitoring). | Maintain model card, data snapshot hash, pinned dependencies, deterministic seeds, PSI/drift monitoring, and independent review before production. |
| **PCI-DSS v4.0.1** | Protect cardholder data (PAN) and prohibit post-authorization storage of Sensitive Authentication Data (CVV/CVC, PIN, track data). | Never ingest PAN/CVV into DS sandboxes; use tokenized `card_token` from the CDE; regex-scan logs and repos for 13-19 digit PAN patterns. |

---

## 3. Technical Safeguards Checklist

### Database & Credentials
- [ ] Analytics/notebook connections use a **read-only (`SELECT`-only)** database role with least-privilege views/marts and `statement_timeout` set.
- [ ] Credentials come exclusively from `.env` (gitignored, user-only NTFS ACL) or PowerShell `$env:VAR` / corporate vault.
- [ ] All SQL queries are parameterized (`params=` / bound parameters); zero f-string SQL concatenation.
- [ ] No writes (`INSERT`/`UPDATE`/`DELETE`/`DDL`/`MERGE`) to non-dev systems without explicit user approval.

### Pseudonymization & Masking
- [ ] Join keys (`cpf`, `cnpj`, `id_conta`) are pseudonymized with **keyed HMAC-SHA256** (`os.environ["PSEUDO_SALT"]`, >= 256-bit secret salt).
- [ ] **Never** use unsalted `MD5` or `SHA-256` on CPF/CNPJ (11-digit CPF has only $10^9$ valid values -> brute-forced in seconds on a laptop).
- [ ] `PSEUDO_SALT` is stored separately from datasets and never committed to git or logged.
- [ ] Display masking (`***.456.789-**`) is used only when internal ops explicitly require partial visibility; analytical pipelines use opaque HMAC tokens or counts.

### k-Anonymity & Cell Suppression on Exports / BI
- [ ] Every exported aggregate table, chart and Power BI visual suppresses cells with **`n < 10`** (or **`n < 20`** for sensitive credit/fraud/delinquency/match-day regional slices).
- [ ] **Secondary (complementary) suppression** applied whenever a `Total` row/column is shown: if only one row in a group is suppressed (`n = 4`), also suppress the second-smallest row so `Total - sum(visible)` cannot recover the hidden count.
- [ ] No exact `min`/`max` monetary values printed on small cohorts (a single high-net-worth balance can single out a VIP customer; report quantiles `p05/p50/p95` or order-of-magnitude buckets).

### Repository, Notebook & Artifact Hygiene
- [ ] `.gitignore` blocks all sensitive/binary artifacts:
  ```gitignore
  .env
  .env.*
  *.pem
  *.key
  data/raw/
  data/interim/
  data/external/
  *.parquet
  *.csv
  *.xlsx
  *.xls
  *.pkl
  *.joblib
  *.pbix
  ```
- [ ] `nbstripout` installed in repo (`uvx nbstripout --install`); `nbstripout --status` reports active; zero cached notebook outputs in `git diff`.
- [ ] `gitleaks detect --no-banner --redact` passes with 0 findings before commit/PR.
- [ ] Model artifacts serialized with `skops.io` and loaded ONLY after verifying `skops.io.get_untrusted_types(file=artifact)` against an explicit allow-list (never blind trust), or verified by SHA-256 digest before loading.

---

## 4. LGPD Art. 20 Explainability & Proxy-Attribute Audit

### Prohibited Direct Attributes (Exclude from `X`)
- LGPD Art. 11 sensitive personal data: racial/ethnic origin, religious belief, political opinion, union/political/religious affiliation, health/medical data, genetic/biometric data, sexual life/orientation.
- Direct identifiers: `cpf`, `cnpj`, `nome`, `email`, `telefone`, `conta`, `agencia`, `chave_pix`, `pan`, `endereco`.
- Protected demographic attributes (`sexo`/`genero`, `estado_civil`, `nacionalidade`) excluded from credit/pricing features unless legally justified and approved by Compliance/DPO (keep separately in an audit-only table for fairness testing).

### Brazilian Proxy Attributes Audit Table

| Candidate Feature | Proxy Risk | Required Mitigation |
|-------------------|------------|---------------------|
| **Raw 8-digit CEP / neighborhood (`bairro`)** | Strong socioeconomic and racial redlining proxy | Drop raw 8-digit CEP from `X`; if geography is needed, coarsen to UF or macro-region and run disparate-impact parity check. |
| **Customer first/last name** | Encodes gender, ethnicity and socioeconomic origin | Drop completely at ingestion. |
| **Device model / OS / telco carrier** | Socioeconomic proxy (especially on Nacao BRB FLA mobile-first base) | Justify business signal (e.g., fraud risk only, not credit pricing); test subgroup FPR/FNR parity. |
| **Match-day stadium geo-fencing / +Mengao tier** | Behavioral & regional skew during Flamengo match spikes | Separate fraud velocity thresholds from creditworthiness; verify non-Rio / non-match-day cohorts are not penalized. |
| **Merchant Category Code (MCC) — health/religion/union** | Can reveal LGPD Art. 11 sensitive data (clinics, pharmacies, churches, unions) | Exclude sensitive MCCs from behavioral features before feature engineering. |

### LGPD Art. 20 Reason Codes & Governance Sign-Off
- [ ] **Plain-language Portuguese reason codes**: map top 3 adverse drivers per declined/blocked/repriced decision to clear customer-facing reasons (e.g., `"Comprometimento elevado de renda"`, `"Historico recente de atraso"`, `"Comportamento atipico de transacao Pix"`) without exposing proprietary weights or other customers' data.
- [ ] **Fairness metrics on OOT holdout** (computed on slices with `n >= 20`): selection-rate ratio (disparate impact) >= 0.80, plus FPR, FNR and calibration-in-the-large parity across UF/macro-region and approved demographic audit slices.
- [ ] **Decision audit trail (CMN 4.557)**: inside bank storage, log `decision_id`, `model_version`, `artifact_sha256`, `timestamp_utc`, `score`, `decision`, `top_reason_codes`, and `human_review_status`.
- [ ] **Human-in-the-loop escalation**: documented operational channel for a customer to contest an automated credit, card or Pix-block decision under LGPD Art. 20.
