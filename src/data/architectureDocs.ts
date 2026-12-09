export interface MigrationPhase {
  phase: string;
  title: string;
  duration: string;
  objective: string;
  keyOutputs: string;
  exitGate: string;
}

export interface CrosswalkReferenceRow {
  rmadsSource: string;
  legacyStandard: string;
  caatPrinciple: string;
  caatEntity: string;
  transformRule: string;
  integrityCheck: string;
}

export interface VizLibraryRow {
  library: string;
  rendering: string;
  bundleProfile: string;
  strengths: string;
  limitations: string;
  recommendedRole: string;
}

export const MIGRATION_PHASES: MigrationPhase[] = [
  {
    phase: 'Phase 1',
    title: 'Artefact Discovery & Inventory',
    duration: 'Weeks 1–2',
    objective: 'Catalog all active legacy RMADS packs, SyOPs booklets, CHECK ITHC annexes, IS1&2 spreadsheets, and historical waivers across the Top-Level Budget (TLB).',
    keyOutputs: 'Signed inventory manifest with SHA-256 checksums of source DOCX/PDF/XLSX files.',
    exitGate: 'Every legacy capability assigned a named System Owner and SRO.',
  },
  {
    phase: 'Phase 2',
    title: 'Extraction & Structural Normalisation',
    duration: 'Weeks 2–4',
    objective: 'Parse structured CSV/XLSX risk registers, JSON/OSCAL packages, and DOCX/PDF section headings into canonical staging rows without mutating source archives.',
    keyOutputs: 'Normalised staging records containing rmadsRef, section title, summary, legacy rating, and raw source hash.',
    exitGate: '100% row-count reconciliation between source register and staging queue.',
  },
  {
    phase: 'Phase 3',
    title: 'Taxonomy Crosswalk & BIL Translation',
    duration: 'Weeks 4–6',
    objective: 'Map HMG IA Standards 1&2 controls and Business Impact Levels (BIL 1–6) onto the 7 MOD Secure by Design principles and UK Government Security Classifications.',
    keyOutputs: 'Confidence-scored mappings (0–100%), BIL→GSC hints, and initial 1–5 capability maturity baseline estimates.',
    exitGate: 'Zero records left above OFFICIAL-SENSITIVE unescalated; all mappings <88% flagged for human review.',
  },
  {
    phase: 'Phase 4',
    title: 'Assurance Moderation & Exception Time-Boxing',
    duration: 'Weeks 6–8',
    objective: 'Independent Cyber Risk Manager reviews flagged mappings, assigns fresh evidence owners, and converts indefinite RMADS waivers into time-bound exceptions (≤180 days).',
    keyOutputs: 'Approved migration batch, named control owners, and expiry-dated RiskException records.',
    exitGate: 'Assurance Lead sign-off on confidence exceptions and duplicate check passed.',
  },
  {
    phase: 'Phase 5',
    title: 'Idempotent Promotion & Dual-Run Cutover',
    duration: 'Weeks 8–10',
    objective: 'Promote approved records into live CAAT controls via idempotent keys (Migrated: RMADS §X.Y), run first SRO living Statement of Assurance endorsement, and archive static RMADS as read-only.',
    keyOutputs: 'Locked Q1 living Statement of Assurance with SHA-256 digest and immutable lineage audit trail.',
    exitGate: 'SRO formally replaces annual RMADS accreditation cycle with quarterly CAAT cadence.',
  },
];

export const CROSSWALK_REFERENCE: CrosswalkReferenceRow[] = [
  {
    rmadsSource: '§1 System Overview & Architecture',
    legacyStandard: 'HMG IS1&2 / JSP 440',
    caatPrinciple: 'P1 · Understand & Define Context',
    caatEntity: 'Capability & SBD-1.1 Boundary Control',
    transformRule: 'Extract enclave diagram links, MoDNet interconnects, and mission criticality tags.',
    integrityCheck: 'Verify non-empty boundary owner & diagram timestamp.',
  },
  {
    rmadsSource: '§2 Data Classification & Legacy BILs',
    legacyStandard: 'Legacy BIL 0–6 Matrix',
    caatPrinciple: 'P1 · Understand & Define Context',
    caatEntity: 'Classification Profile (GSC)',
    transformRule: 'BIL 0–2 → OFFICIAL; BIL 3 → OFFICIAL-SENSITIVE; BIL 4–6 → Escalate (air-gapped SECRET enclave).',
    integrityCheck: 'Block import of BIL 4+ records into OFFICIAL-SENSITIVE tenant.',
  },
  {
    rmadsSource: '§3 Threat & Technical Risk Assessment',
    legacyStandard: 'IS1&2 Likelihood × Impact',
    caatPrinciple: 'P2 · Plan Security Activities',
    caatEntity: 'Living Threat Model (STRIDE / ATT&CK)',
    transformRule: 'Convert annual tabular risk rows into sprint-linked threat scenarios.',
    integrityCheck: 'Retain legacy risk ID for 7-year JSP audit traceability.',
  },
  {
    rmadsSource: '§4 Statement of Applicability (SoA)',
    legacyStandard: 'JSP 440 / ISO 27001 Annex A',
    caatPrinciple: 'P4 · Define & Implement Controls',
    caatEntity: 'ControlAssessment (Level 1–5)',
    transformRule: 'Translate binary Yes/Partial/No into evidence-backed maturity levels (capped at L4 without CI telemetry).',
    integrityCheck: 'Require sourceArtifact string and evidenceAgeDays calculation.',
  },
  {
    rmadsSource: '§5 Security Operating Procedures (SyOPs)',
    legacyStandard: 'JSP 440 Leaflet 5',
    caatPrinciple: 'P7 · Plan Through-Life Approach',
    caatEntity: 'Operational Playbook Control',
    transformRule: 'Split admin vs end-user procedures; link to IaC/SSO runbooks.',
    integrityCheck: 'Flag PDF acknowledgements older than 180 days as stale.',
  },
  {
    rmadsSource: '§6 CHECK IT Health Check Annex',
    legacyStandard: 'NCSC CHECK Scheme',
    caatPrinciple: 'P6 · Assure, Verify & Test',
    caatEntity: 'VulnerabilityFinding (source: ITHC)',
    transformRule: 'Ingest open High/Critical findings with SLA dates (7d Crit, 14d High, 30d Med, 60d Low).',
    integrityCheck: 'Cross-check finding count against CHECK report executive summary.',
  },
  {
    rmadsSource: '§7–8 Residual Risk & Waivers Log',
    legacyStandard: 'Risk Balance Case',
    caatPrinciple: 'P3 · Continuous Risk Management',
    caatEntity: 'RiskException + SoA Endorsement',
    transformRule: 'Convert indefinite accreditor waivers into Pending exceptions with mandatory ≤180d expiresAt.',
    integrityCheck: 'Reject promotion without compensatingControls ≥5 chars and expiry date.',
  },
  {
    rmadsSource: '§9 Supplier & Hosting Declarations',
    legacyStandard: 'ISO 27001 / Hosting Letter',
    caatPrinciple: 'P5 · Engage & Manage Supply Chain',
    caatEntity: 'DCPP / DEFSTAN 05-138 Control',
    transformRule: 'Map subcontractor certificates and flag missing DEFSTAN 05-138 Risk Assessment References (RAR).',
    integrityCheck: 'Mark rows lacking DCPP SAQ reference as Unmapped / confidence <70%.',
  },
  {
    rmadsSource: '§10 Protective Monitoring Plan',
    legacyStandard: 'NCSC GPG 13',
    caatPrinciple: 'P7 · Plan Through-Life Approach',
    caatEntity: 'MOD SOC SIEM Feed Control',
    transformRule: 'Bind GPG 13 accounting profiles to automated SIEM ingestion heartbeat checks.',
    integrityCheck: 'Confirm log retention period meets JSP 440 minimum threshold.',
  },
];

export const VIZ_LIBRARY_COMPARISON: VizLibraryRow[] = [
  {
    library: 'Recharts (Implemented)',
    rendering: 'Declarative React SVG',
    bundleProfile: 'Medium (~110 kB gzip)',
    strengths: 'Native React composition, clean responsive containers, crisp print/PDF SVG export, accessible ARIA integration, ideal for 7-axis Radar, Bullet Bars, and Stacked Area charts.',
    limitations: 'Lower frame rate above ~5,000 live canvas data points.',
    recommendedRole: 'Primary library for MOD SbD Maturity Radar, Grouped Gap Bars, and Vulnerability Trend Series.',
  },
  {
    library: 'Apache ECharts',
    rendering: 'Canvas / SVG hybrid',
    bundleProfile: 'Larger (~280 kB tree-shaken)',
    strengths: 'Handles tens of thousands of SIEM/scanner points, rich portfolio heatmaps, treemaps, and built-in dataZoom brushing.',
    limitations: 'Imperative config object requires React wrapper; heavier bundle for small single-capability views.',
    recommendedRole: 'Recommended upgrade when scaling to multi-hundred-capability TLB portfolio heatmaps.',
  },
  {
    library: 'Nivo',
    rendering: 'React SVG / Canvas / HTML',
    bundleProfile: 'Modular per chart',
    strengths: 'Polished executive defaults, built-in Radar/Heatmap/Calendar matrices, server-side SVG rendering support for automated PDF briefs.',
    limitations: 'Opinionated theming; heavier animation runtime unless explicitly disabled.',
    recommendedRole: 'Strong alternative for automated server-side executive briefing packs.',
  },
  {
    library: 'Visx / D3.js',
    rendering: 'Low-level SVG / Math primitives',
    bundleProfile: 'Small (~25–60 kB)',
    strengths: 'Full pixel control for bespoke visuals such as RMADS-to-CAAT Sankey lineage flows or custom compliance decay timelines.',
    limitations: 'Requires custom tooltip, responsiveness, and keyboard accessibility engineering.',
    recommendedRole: 'Targeted companion strictly for bespoke Sankey migration lineage diagrams.',
  },
];

export const POSTGRES_DDL_SNIPPET = `-- Core Relational Schema (PostgreSQL 16 + Row-Level Security)
CREATE TABLE capabilities (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_uid         TEXT NOT NULL,
  name              VARCHAR(140) NOT NULL,
  tlb               VARCHAR(80) NOT NULL,
  classification    VARCHAR(32) NOT NULL CHECK (classification IN ('OFFICIAL', 'OFFICIAL-SENSITIVE')),
  lifecycle_stage   VARCHAR(24) NOT NULL CHECK (lifecycle_stage IN ('Discovery','Alpha','Beta','Live','Retiring')),
  target_maturity   NUMERIC(3,2) NOT NULL CHECK (target_maturity BETWEEN 1.00 AND 5.00),
  legacy_rmads_id   VARCHAR(80),
  sro_name          VARCHAR(120) NOT NULL,
  system_owner_name VARCHAR(120) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE control_assessments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capability_id       UUID NOT NULL REFERENCES capabilities(id) ON DELETE CASCADE,
  principle_id        VARCHAR(4) NOT NULL CHECK (principle_id IN ('p1','p2','p3','p4','p5','p6','p7')),
  code                VARCHAR(32) NOT NULL,
  title               VARCHAR(240) NOT NULL,
  current_level       SMALLINT NOT NULL CHECK (current_level BETWEEN 1 AND 5),
  target_level        SMALLINT NOT NULL CHECK (target_level BETWEEN 1 AND 5),
  status              VARCHAR(24) NOT NULL CHECK (status IN ('Compliant','In Review','Action Needed','Overdue')),
  evidence_age_days   INTEGER NOT NULL DEFAULT 0 CHECK (evidence_age_days >= 0),
  source_artifact     VARCHAR(180) NOT NULL,
  legacy_rmads_ref    VARCHAR(80),
  supplier_scoped     BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (capability_id, code)
);

CREATE TABLE vulnerability_findings (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capability_id  UUID NOT NULL REFERENCES capabilities(id) ON DELETE CASCADE,
  ref_code       VARCHAR(48) NOT NULL,
  source         VARCHAR(16) NOT NULL CHECK (source IN ('ITHC','SAST','DAST','SBOM','CSPM')),
  severity       VARCHAR(16) NOT NULL CHECK (severity IN ('Critical','High','Medium','Low')),
  status         VARCHAR(24) NOT NULL CHECK (status IN ('Open','In Progress','Remediated','Accepted')),
  cve            VARCHAR(48),
  detected_at    DATE NOT NULL,
  sla_due_at     DATE NOT NULL
);

-- Append-only tamper-evident audit log (REVOKE UPDATE, DELETE FROM app_role)
CREATE TABLE audit_log_events (
  id             BIGSERIAL PRIMARY KEY,
  capability_id  UUID NOT NULL REFERENCES capabilities(id),
  actor_uid      TEXT NOT NULL,
  actor_role     VARCHAR(32) NOT NULL,
  action         VARCHAR(80) NOT NULL,
  outcome        VARCHAR(16) NOT NULL CHECK (outcome IN ('Allowed','Denied')),
  entity_type    VARCHAR(64) NOT NULL,
  entity_ref     VARCHAR(80) NOT NULL,
  before_state   JSONB,
  after_state    JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Sample PostgreSQL RLS Policy enforcing Supplier work-package scoping
ALTER TABLE control_assessments ENABLE ROW LEVEL SECURITY;
CREATE POLICY supplier_scoped_controls ON control_assessments
  FOR SELECT USING (
    current_setting('app.role', true) <> 'supplier' OR supplier_scoped = TRUE
  );`;

export const FIRESTORE_SCHEMA_SNIPPET = `// Active Firestore Document Hierarchy (Deployed Rules Enforced)
/users/{userId}
  └── { uid, displayName, email, role, createdAt, updatedAt }
      // Strictly isolated: owner get/displayName-only update; list admin-only

/capabilities/{capabilityId}
  ├── { ownerId, name, tlb, classification, lifecycleStage, targetMaturity,
  │     legacyRmadsId, sroName, systemOwnerName, createdAt, updatedAt }
  │
  ├── /controls/{controlId}
  │     { ownerId, capabilityId, principleId, code, title, currentLevel (1..5),
  │       targetLevel (1..5), status, controlOwner, evidenceAgeDays, sourceArtifact,
  │       rationale, legacyRmadsRef, migratedFromRmads, supplierScoped, lastUpdated }
  │
  ├── /vulnerabilities/{findingId}
  │     { ownerId, capabilityId, refCode, title, source (ITHC|SAST|DAST|SBOM|CSPM),
  │       severity, cve, status, assignee, detectedAt, slaDueAt }
  │
  ├── /exceptions/{exceptionId}
  │     { ownerId, capabilityId, code, controlCode, title, rationale,
  │       compensatingControls, requestedBy, status (Pending -> Approved|Rejected|Expired),
  │       approvedBySro, expiresAt }   // Terminal state locked in Firestore Rules
  │
  ├── /statements/{soaId}              // IMMUTABLE (allow update, delete: if false)
  │     { ownerId, capabilityId, quarter, overallScore, targetScore, compliancePercent,
  │       overdueCount, signerName, signerTitle, endorsedAt, residualRiskNotes,
  │       reviewCycleDays, hashDigest (SHA-256), locked: true, createdAt }
  │
  ├── /rmadsMappings/{mappingId}
  │     { ownerId, capabilityId, rmadsRef, rmadsSection, legacySummary, legacyRating,
  │       caatPrincipleId, caatEntity, suggestedLevel, confidence, status, notes }
  │
  └── /auditLogs/{eventId}             // APPEND-ONLY (allow update, delete: if false)
        { ownerId, capabilityId, actorUid, actorName, actorRole, action,
          outcome (Allowed|Denied), entityType, entityRef, summary,
          beforeState, afterState, createdAt }`;

export const API_CONTRACTS_MARKDOWN = `| Method & Route | Auth / Role Guard | Purpose & Idempotency |
|---|---|---|
| \`GET /api/v1/capabilities/{id}/summary\` | Authenticated (ABAC scoped) | Returns rolled-up 7-principle maturity scores, prior-quarter delta, compliance %, and active drift alerts. |
| \`PATCH /api/v1/capabilities/{id}/controls/{code}\` | \`system_owner\`, \`assurance\` | Updates control maturity level (1–5), status, or evidence URI. Appends immutable before/after audit record. |
| \`POST /api/v1/capabilities/{id}/telemetry/vulnerabilities\` | \`operational\`, CI token | Ingests SARIF 2.1.0, CycloneDX 1.5 SBOM, or CHECK ITHC JSON payloads; deduplicates by \`(source, refCode)\`. |
| \`POST /api/v1/capabilities/{id}/exceptions\` | \`system_owner\`, \`assurance\`, \`operational\` | Submits time-bound waiver request with mandatory \`expiresAt <= 180d\` and compensating controls. |
| \`POST /api/v1/capabilities/{id}/exceptions/{exId}/decide\` | \`sro\` only (HTTP 403 logged) | Transitions \`Pending\` → \`Approved\` or \`Rejected\` with terminal-state lock. |
| \`POST /api/v1/capabilities/{id}/soa/endorse\` | \`sro\` only | Computes server-side SHA-256 snapshot digest and writes immutable living Statement of Assurance record. |
| \`POST /api/v1/capabilities/{id}/migration/rmads\` | \`assurance\`, \`system_owner\` | Stages parsed CSV, JSON, or DOCX/PDF narrative sections with confidence scoring and BIL→GSC hints. |
| \`POST /api/v1/capabilities/{id}/migration/rmads/promote\` | \`assurance\`, \`system_owner\` | Idempotently promotes \`Approved\` staging rows into live controls keyed by \`Migrated: {rmadsRef}\`. |
| \`GET /api/v1/capabilities/{id}/audit-logs?format=csv\` | \`sro\`, \`assurance\`, \`system_owner\` | Streams tamper-evident audit log with RFC 4180 + CWE-1236 formula-injection neutralisation. |`;

export function buildCompleteProposalMarkdown(): string {
  const phaseLines = MIGRATION_PHASES.map(
    (p) => `### ${p.phase}: ${p.title} (${p.duration})\n- **Objective:** ${p.objective}\n- **Key Outputs:** ${p.keyOutputs}\n- **Exit Gate:** ${p.exitGate}`
  ).join('\n\n');

  const crosswalkTable = [
    '| Legacy RMADS Section | Legacy Standard | Target CAAT Principle | Target Entity | Transformation Rule | Data Integrity Check |',
    '|---|---|---|---|---|---|',
    ...CROSSWALK_REFERENCE.map(
      (r) =>
        `| ${r.rmadsSource} | ${r.legacyStandard} | ${r.caatPrinciple} | ${r.caatEntity} | ${r.transformRule} | ${r.integrityCheck} |`
    ),
  ].join('\n');

  const vizTable = [
    '| Library | Rendering | Bundle | Strengths | Limitations | Recommended Role |',
    '|---|---|---|---|---|---|',
    ...VIZ_LIBRARY_COMPARISON.map(
      (v) =>
        `| ${v.library} | ${v.rendering} | ${v.bundleProfile} | ${v.strengths} | ${v.limitations} | ${v.recommendedRole} |`
    ),
  ].join('\n');

  return `# Defence Digital Capability Portal (CAAT)
## Data Migration Strategy & Technical Architecture Proposal

Aligned with UK Ministry of Defence *Secure by Design* (JSP 440 Leaflet 5C & JSP 604) CAAT Maturity Assessments:
https://www.digital.mod.uk/policy-rules-standards-and-guidance/secure-by-design/implement-continuous-risk-management/caat-maturity-assessments

---

# Part 1: Legacy RMADS → CAAT Data Migration Strategy

## 1.1 Strategic Objective
Replace static, paper-heavy, annual Risk Management and Accreditation Document Sets (**RMADS**, HMG IA Standards 1&2) with continuous, evidence-linked **CAAT** maturity records without losing historical audit lineage, accepted risks, or CHECK ITHC remediation context.

## 1.2 Five-Phase Migration Lifecycle

${phaseLines}

## 1.3 Canonical Control Mapping Logic (RMADS → 7 MOD SbD Principles)

${crosswalkTable}

## 1.4 Maturity Baseline Heuristic
- **Base Level (2 or 3):** Derived from mapped SbD principle rule table.
- **Evidence Adjustment:** Verified / Closed / Compliant legacy ratings add +1 level (capped at Level 4 — **Level 5 cannot be auto-assigned** without continuous automated telemetry proof).
- **Risk Adjustment:** Open High/Critical findings, overdue checks, or missing DEFSTAN 05-138 RAR references subtract 1 level (floor Level 1).
- **Confidence Gating:**
  - \`>= 88%\` → Pre-approved for promotion (spot-checkable)
  - \`68–87%\` → Flagged \`Review Needed\` for Assurance Lead moderation
  - \`< 68%\` → Flagged \`Unmapped\` requiring manual principle assignment

## 1.5 Data Integrity, Idempotency & Security Controls During Import
1. **Source Immutability:** Retain original RMADS DOCX/PDF/XLSX packages in read-only archival storage indexed by SHA-256 hash.
2. **Classification Gate (BIL → GSC):** Automatically translate legacy BIL 0–2 → \`OFFICIAL\` and BIL 3 → \`OFFICIAL-SENSITIVE\`. Block and escalate any BIL 4–6 artefacts destined for higher enclaves.
3. **Strict Schema Validation:** Reject malformed CSV headers, missing section/summary columns, or invalid JSON with explicit row-level error messages (never silently drop records).
4. **Idempotent Promotion Keys:** Deduplicate promoted controls on \`Migrated: {rmadsRef}\` so repeated import runs never duplicate controls or skew maturity averages.
5. **Spreadsheet Formula Injection Neutralisation (CWE-1236):** Prefix exported cells beginning with \`=\`, \`+\`, \`-\`, \`@\`, tab, or CR with a single quote (\`'\`).
6. **Exception Expiry Enforcement:** Indefinite legacy RMADS waivers cannot become indefinite CAAT waivers; every imported exception enters \`Pending\` status with a mandatory SRO review date (\`<= 180 days\`).

---

# Part 2: Technical Architecture Proposal

## 2.1 High-Level Reference Architecture
- **Presentation Tier:** React 19 + TypeScript (strict) SPA styled with Tailwind CSS, using tabular typography (\`tabular-nums\`), zero-clutter institutional surfaces, and print-ready \`@media print\` executive brief stylesheets.
- **Visualisation Tier:** Declarative SVG charting via **Recharts** (7-axis Radar, Grouped Horizontal Gap Bars, Stacked Area Severity Trends, and Sprint Burn-Down Bars).
- **Identity & Access Tier:** Federated OIDC/SSO (Google Sign-In implemented in this environment; Defence Identity / Azure AD OIDC with FIDO2 MFA for MoDNet production).
- **Persistence & Audit Tier:** Live **Cloud Firestore** with Eight-Pillar Security Rules enforcing ownership, verified identity, action-scoped field updates, terminal exception locking, immutable SoA snapshots, and append-only audit logs. Equivalent **PostgreSQL 16 + Row-Level Security (RLS)** DDL is provided below for sovereign on-premise/cloud-relational deployments.
- **Ingestion Pipelines:** Automated webhook/CLI ingestion for SARIF 2.1.0 (SAST/DAST), CycloneDX 1.5 (SBOM), CHECK ITHC JSON, and MOD SOC SIEM heartbeats.

## 2.2 Relational Data Schema (PostgreSQL 16 + RLS)

\`\`\`sql
${POSTGRES_DDL_SNIPPET}
\`\`\`

## 2.3 Active NoSQL Document Schema (Firestore Blueprint)

\`\`\`text
${FIRESTORE_SCHEMA_SNIPPET}
\`\`\`

## 2.4 REST / OpenAPI Contract Summary

${API_CONTRACTS_MARKDOWN}

## 2.5 Role-Based & Attribute-Based Access Control (RBAC / ABAC)
- **Senior Responsible Owner (SRO):** Full executive portfolio visibility, residual risk balance review, exclusive \`Approve / Reject\` authority on Risk Exceptions, and exclusive \`Statement of Assurance (SoA)\` endorsement & cryptographic locking.
- **System Owner / Delivery Manager:** Edits capability self-assessment control scores, uploads evidence artefacts, submits time-bound exceptions, and manages RMADS migration mapping queues.
- **Assurance Team / Cyber Risk Manager:** Independently moderates maturity scores, challenges stale evidence (>60 days), manages RMADS crosswalk approvals, and inspects full tamper-evident audit logs.
- **Operational / DevSecOps Team:** Full vulnerability triage authority across ITHC/SAST/DAST/SBOM/CSPM feeds, updates control compliance statuses, and submits CI/CD evidence telemetry.
- **External Supplier / Delivery Partner:** Strictly ABAC-scoped via \`supplierScoped == true\` (work-package controls, DCPP/SBOM submissions only). Completely denied access to cross-programme portfolio roll-ups, residual risk balance, exceptions, SoA sign-off, and audit logs. Every denied action generates an append-only \`Denied\` audit event.

## 2.6 Visualisation Library Comparison & Recommendation

${vizTable}

---
*Generated by Defence Digital Capability Portal (CAAT) — Living Continuous Assurance Architecture Reference.*
`;
}
