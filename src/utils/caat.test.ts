import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authorizeAiEndpoint,
  detectProhibitedClassification,
  PINNED_GEMINI_MODEL,
  PINNED_VERTEX_REGION,
} from '../../server/geminiService.ts';
import {
  INITIAL_RMADS_MAPPINGS,
  INITIAL_WORKSPACES,
  SAMPLE_CYCLONEDX_JSON,
  SAMPLE_RMADS_CSV,
  SAMPLE_RMADS_NARRATIVE,
  SAMPLE_SARIF_JSON,
  TODAY_ISO,
} from '../data/caatSeed.ts';
import { buildCompleteProposalMarkdown } from '../data/architectureDocs.ts';
import { DEFENCE_IMAGERY, TLB_THUMBNAIL_KEY } from '../data/defenceImagery.ts';
import {
  aggregateAttributeBreakdown,
  aggregateMigrationBreakdown,
  aggregatePortfolioPrinciples,
  aggregatePortfolioSummary,
  aggregatePortfolioVulnerabilitySeries,
  aggregateSroBreakdown,
  aggregateTlbBreakdown,
  CAPABILITY_DOMAINS,
  CAPABILITY_TLBS,
  countActivePortfolioFilters,
  DEFAULT_PORTFOLIO_FILTERS,
  exportSyntheticCapabilitiesCsv,
  filterSyntheticCapabilities,
  generateSyntheticCapabilities,
  getPriorityAttentionCapabilities,
  HOSTING_MODELS,
  isValidCapabilityTlb,
  materializeCapabilityWorkspace,
  SYNTHETIC_CAPABILITIES,
  TLB_PROFILES,
  TOTAL_SYNTHETIC_CAPABILITIES,
} from '../data/syntheticCapabilitiesDb.ts';
import {
  canRolePerform,
  computeDriftAlerts,
  computeOverallMaturity,
  computeQuarterlyDiff,
  filterPrinciplesForRole,
  filterVulnerabilitySeries,
} from './maturityCalc.ts';
import {
  applyMigratedRowsToPrinciples,
  computeSha256Hex,
  escapeCsvCell,
  exportCaatBundleCsv,
  exportCaatBundleJson,
  parseRmadsCsv,
  parseRmadsJson,
  parseRmadsNarrativeText,
  parseVulnerabilityFeedJson,
  translateBilToGsc,
} from './rmadsMapper.ts';

test('computeOverallMaturity calculates accurate averages, gaps, and readiness state', () => {
  const maritime = INITIAL_WORKSPACES[0];
  const summary = computeOverallMaturity(maritime.principles);

  assert.equal(summary.totalControls, 14);
  assert.ok(summary.overallScore > 3.0 && summary.overallScore < 4.0);
  assert.equal(summary.targetScore, 3.86);
  assert.equal(summary.overdueControls, 1);
  assert.equal(summary.readinessState, 'Remediation Required');
  assert.ok(summary.quarterDelta > 0);

  const identity = INITIAL_WORKSPACES[2];
  const idSummary = computeOverallMaturity(identity.principles);
  assert.equal(idSummary.overdueControls, 0);
  assert.equal(idSummary.readinessState, 'Pending Assurance Review');
});

test('computeDriftAlerts identifies overdue controls, stale evidence, SLA breaches, and expiring waivers', () => {
  const maritime = INITIAL_WORKSPACES[0];
  const drift = computeDriftAlerts(
    maritime.principles,
    maritime.findings,
    maritime.exceptions,
    TODAY_ISO
  );

  assert.equal(drift.overdueControls, 1);
  assert.equal(drift.staleEvidence, 2);
  assert.equal(drift.slaBreachedFindings, 2); // vf-1 (2026-12-03) and vf-2 (2026-12-04)
  assert.equal(drift.expiringExceptions, 1); // ex-1 (2026-12-18 = 10d left)
  assert.equal(drift.totalAlerts, 6);
});

test('computeQuarterlyDiff produces 7 principle deltas', () => {
  const diff = computeQuarterlyDiff(INITIAL_WORKSPACES[0].principles);
  assert.equal(diff.length, 7);
  assert.equal(diff[0].principleId, 'p1');
  assert.ok(typeof diff[0].delta === 'number');
});

test('RBAC permissions & Supplier scoping strictly isolate least privilege', () => {
  assert.equal(canRolePerform('sro', 'sign_off_soa'), true);
  assert.equal(canRolePerform('sro', 'approve_exception'), true);
  assert.equal(canRolePerform('sro', 'edit_control_score'), false);

  assert.equal(canRolePerform('assurance', 'edit_control_score'), true);
  assert.equal(canRolePerform('assurance', 'sign_off_soa'), false);
  assert.equal(canRolePerform('assurance', 'approve_rmads_migration'), true);

  assert.equal(canRolePerform('operational', 'edit_vulnerability_status'), true);
  assert.equal(canRolePerform('operational', 'view_audit_log'), false);

  assert.equal(canRolePerform('supplier', 'sign_off_soa'), false);
  assert.equal(canRolePerform('supplier', 'view_risk_balance'), false);
  assert.equal(canRolePerform('supplier', 'view_audit_log'), false);
  assert.equal(canRolePerform('supplier', 'export_brief'), false);
  assert.equal(canRolePerform('supplier', 'edit_control_evidence'), true);

  const scoped = filterPrinciplesForRole(INITIAL_WORKSPACES[0].principles, 'supplier');
  const count = scoped.flatMap((p) => p.controls).length;
  assert.ok(count > 0 && count < 14);
  assert.ok(scoped.flatMap((p) => p.controls).every((c) => c.supplierScoped));
});

test('escapeCsvCell neutralizes spreadsheet formula injection (CWE-1236)', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), `'+SUM(A1:A2)`);
  assert.equal(escapeCsvCell('-1+2'), `'-1+2`);
  assert.equal(escapeCsvCell('@evil'), `'@evil`);
  assert.equal(escapeCsvCell('Safe value'), 'Safe value');
});

test('translateBilToGsc maps legacy HMG BIL levels to GSC tiers', () => {
  assert.equal(translateBilToGsc('Confidentiality BIL 2 dataset'), 'BIL 2 → OFFICIAL');
  assert.equal(translateBilToGsc('Profile BIL 3-3-2 records'), 'BIL 3 → OFFICIAL-SENSITIVE');
  assert.ok(translateBilToGsc('Legacy BIL 4 enclave')?.includes('Escalate'));
  assert.equal(translateBilToGsc('No impact level mentioned'), null);
});

test('RMADS CSV, JSON, and DOCX/PDF narrative parsers validate and auto-map cleanly', () => {
  const csvRes = parseRmadsCsv(SAMPLE_RMADS_CSV);
  assert.equal(csvRes.error, null);
  assert.equal(csvRes.rows.length, 5);
  assert.ok(csvRes.rows[0].notes.includes('OFFICIAL-SENSITIVE'));

  const badCsv = parseRmadsCsv('onlyOneColumn\nfoo');
  assert.ok(badCsv.error !== null);

  const jsonRes = parseRmadsJson(
    JSON.stringify([
      {
        rmadsRef: 'RMADS §4.9',
        rmadsSection: 'TLS Cryptography Control',
        legacySummary: 'Enforce TLS 1.3 and KMS rotation.',
        legacyRating: 'Compliant',
      },
    ])
  );
  assert.equal(jsonRes.error, null);
  assert.equal(jsonRes.rows[0].caatPrincipleId, 'p4');

  const badJson = parseRmadsJson('{broken json');
  assert.ok(badJson.error !== null);

  const narRes = parseRmadsNarrativeText(SAMPLE_RMADS_NARRATIVE);
  assert.equal(narRes.error, null);
  assert.equal(narRes.rows.length, 3);
  assert.equal(narRes.rows[0].rmadsRef, 'RMADS §1.4');
  assert.equal(narRes.rows[2].caatPrincipleId, 'p6');
});

test('parseVulnerabilityFeedJson supports SARIF 2.1.0, CycloneDX SBOM, and rejects malformed JSON', () => {
  const sarif = parseVulnerabilityFeedJson(SAMPLE_SARIF_JSON, TODAY_ISO);
  assert.equal(sarif.error, null);
  assert.equal(sarif.formatDetected, 'SARIF 2.1.0');
  assert.equal(sarif.findings.length, 2);
  assert.equal(sarif.findings[0].severity, 'High');

  const sbom = parseVulnerabilityFeedJson(SAMPLE_CYCLONEDX_JSON, TODAY_ISO);
  assert.equal(sbom.error, null);
  assert.equal(sbom.formatDetected, 'CycloneDX SBOM');
  assert.equal(sbom.findings.length, 2);
  assert.equal(sbom.findings[0].severity, 'Critical');
  assert.equal(sbom.findings[0].cve, 'CVE-2026-41208');

  const invalid = parseVulnerabilityFeedJson('{"unknown": true}', TODAY_ISO);
  assert.ok(invalid.error !== null);
});

test('applyMigratedRowsToPrinciples is strictly idempotent and exports produce valid bundles', () => {
  const base = INITIAL_WORKSPACES[0].principles;
  const first = applyMigratedRowsToPrinciples(base, INITIAL_RMADS_MAPPINGS);
  assert.ok(first.addedCount > 0);
  const second = applyMigratedRowsToPrinciples(first.updated, INITIAL_RMADS_MAPPINGS);
  assert.equal(second.addedCount, 0);

  const bundleJson = JSON.parse(
    exportCaatBundleJson(INITIAL_RMADS_MAPPINGS, 'Maritime Logistics Platform')
  );
  assert.equal(bundleJson.schema, 'uk.mod.sbd.caat-migration/1.0');
  assert.equal(bundleJson.migratedArtifacts.length, INITIAL_RMADS_MAPPINGS.length);

  const bundleCsv = exportCaatBundleCsv(INITIAL_RMADS_MAPPINGS);
  assert.ok(bundleCsv.startsWith('rmadsRef,rmadsSection,'));
});

test('computeSha256Hex returns 64-character hex digest and filters vulnerability series', async () => {
  const hashA = await computeSha256Hex('soa-snapshot-q4-2026');
  const hashB = await computeSha256Hex('soa-snapshot-q4-2026');
  const hashC = await computeSha256Hex('soa-snapshot-q3-2026');
  assert.match(hashA, /^[0-9a-f]{64}$/);
  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashC);

  const filtered = filterVulnerabilitySeries(INITIAL_WORKSPACES[0].vulnerabilitySeries, '6M');
  assert.equal(filtered.points.length, 6);
  assert.ok(filtered.deltaCriticalHigh < 0);
});

test('buildCompleteProposalMarkdown includes both migration strategy and technical architecture', () => {
  const md = buildCompleteProposalMarkdown();
  assert.ok(md.includes('Legacy RMADS → CAAT Data Migration Strategy'));
  assert.ok(md.includes('Technical Architecture Proposal'));
  assert.ok(md.includes('CREATE TABLE capabilities'));
  assert.ok(md.includes('Recharts'));
  assert.ok(md.includes('Apache ECharts'));
});

test('1,000-capability synthetic database is exact, unique, deterministic, and anchors flagship capabilities', () => {
  assert.equal(SYNTHETIC_CAPABILITIES.length, TOTAL_SYNTHETIC_CAPABILITIES);
  assert.equal(SYNTHETIC_CAPABILITIES.length, 1000);

  // Flagship anchors match INITIAL_WORKSPACES
  assert.equal(SYNTHETIC_CAPABILITIES[0].id, 'cap-maritime-logistics');
  assert.equal(SYNTHETIC_CAPABILITIES[0].code, 'CAP-0001');
  assert.equal(SYNTHETIC_CAPABILITIES[1].id, 'cap-tactical-comms');
  assert.equal(SYNTHETIC_CAPABILITIES[2].id, 'cap-identity-federation');
  assert.equal(SYNTHETIC_CAPABILITIES[3].id, 'cap-0004');
  assert.equal(SYNTHETIC_CAPABILITIES[3].code, 'CAP-0004');

  // Unique IDs, codes, and names across all 1,000 rows
  const ids = new Set(SYNTHETIC_CAPABILITIES.map((c) => c.id));
  const codes = new Set(SYNTHETIC_CAPABILITIES.map((c) => c.code));
  const names = new Set(SYNTHETIC_CAPABILITIES.map((c) => c.name));
  assert.equal(ids.size, 1000);
  assert.equal(codes.size, 1000);
  assert.equal(names.size, 1000);

  // Determinism across fresh generator invocation
  const secondRun = generateSyntheticCapabilities(1000, 20261208);
  assert.equal(secondRun[42].name, SYNTHETIC_CAPABILITIES[42].name);
  assert.equal(secondRun[42].overallMaturity, SYNTHETIC_CAPABILITIES[42].overallMaturity);
  assert.equal(secondRun[999].code, 'CAP-1000');
  assert.equal(secondRun[999].id, 'cap-1000');

  // Valid attribute ranges
  for (const cap of SYNTHETIC_CAPABILITIES) {
    assert.ok(cap.overallMaturity >= 1 && cap.overallMaturity <= 5);
    assert.ok(cap.compliancePercent >= 0 && cap.compliancePercent <= 100);
    assert.equal(
      cap.compliantControls + cap.overdueControls + cap.actionNeededControls + cap.inReviewControls,
      cap.totalControls
    );
    assert.ok(cap.slaBreaches <= cap.openCritical + cap.openHigh);
    assert.ok(DEFENCE_IMAGERY[cap.imageKey]);
  }
});

test('Portfolio filters, Supplier RBAC isolation, and aggregations match exact sums', () => {
  const rnCapabilities = filterSyntheticCapabilities(
    SYNTHETIC_CAPABILITIES,
    { ...DEFAULT_PORTFOLIO_FILTERS, tlb: 'Royal Navy' },
    'assurance'
  );
  assert.ok(rnCapabilities.length > 50 && rnCapabilities.length < 400);
  assert.ok(rnCapabilities.every((c) => c.tlb === 'Royal Navy'));

  // Supplier role strictly isolates to supplierScoped capabilities
  const supplierCapabilities = filterSyntheticCapabilities(
    SYNTHETIC_CAPABILITIES,
    DEFAULT_PORTFOLIO_FILTERS,
    'supplier'
  );
  assert.ok(supplierCapabilities.length > 100 && supplierCapabilities.length < 500);
  assert.ok(supplierCapabilities.every((c) => c.supplierScoped));

  // Direct sum parity for aggregatePortfolioSummary
  const summary = aggregatePortfolioSummary(SYNTHETIC_CAPABILITIES);
  assert.equal(summary.capabilityCount, 1000);
  assert.equal(
    summary.readyCount + summary.pendingCount + summary.remediationCount,
    1000
  );
  const directCrit = SYNTHETIC_CAPABILITIES.reduce((a, c) => a + c.openCritical, 0);
  const directHigh = SYNTHETIC_CAPABILITIES.reduce((a, c) => a + c.openHigh, 0);
  assert.equal(summary.openCritical, directCrit);
  assert.equal(summary.openHigh, directHigh);
  assert.equal(summary.openCriticalHigh, directCrit + directHigh);

  // TLB and Migration breakdowns partition all 1,000 capabilities cleanly
  const tlbRows = aggregateTlbBreakdown(SYNTHETIC_CAPABILITIES);
  assert.equal(tlbRows.length, CAPABILITY_TLBS.length);
  assert.equal(tlbRows.reduce((a, r) => a + r.count, 0), 1000);
  for (const tlb of CAPABILITY_TLBS) {
    assert.ok(DEFENCE_IMAGERY[TLB_THUMBNAIL_KEY[tlb]]);
  }

  const migRows = aggregateMigrationBreakdown(SYNTHETIC_CAPABILITIES);
  assert.equal(migRows.reduce((a, r) => a + r.count, 0), 1000);
  assert.equal(migRows.reduce((a, r) => a + r.percent, 0), 100);

  // Principle averages and latest vulnerability point match live totals
  const principles = aggregatePortfolioPrinciples(SYNTHETIC_CAPABILITIES);
  assert.equal(principles.length, 7);
  const vuln = aggregatePortfolioVulnerabilitySeries(SYNTHETIC_CAPABILITIES, '6M');
  assert.equal(vuln.points.length, 6);
  assert.equal(vuln.latestOpenCriticalHigh, directCrit + directHigh);
});

test('exportSyntheticCapabilitiesCsv neutralizes formulas and materializeCapabilityWorkspace synthesizes valid workspace', () => {
  const sample = { ...SYNTHETIC_CAPABILITIES[15], name: '=HYPERLINK("http://evil")' };
  const csv = exportSyntheticCapabilitiesCsv([sample]);
  assert.ok(csv.startsWith('code,name,tlb,'));
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`));

  const ws = materializeCapabilityWorkspace(SYNTHETIC_CAPABILITIES[450]);
  assert.equal(ws.meta.id, SYNTHETIC_CAPABILITIES[450].id);
  assert.equal(ws.principles.length, 7);
  assert.equal(ws.principles.flatMap((p) => p.controls).length, 14);
  assert.equal(ws.vulnerabilitySeries.length, 12);
  assert.equal(ws.statements.length, 1);
  assert.match(ws.statements[0].hashDigest, /^[0-9a-f]{64}$/);
});

test('TLB profiles, deep-link validation, drift filters, and breakdown aggregations are exact', () => {
  for (const tlb of CAPABILITY_TLBS) {
    assert.equal(isValidCapabilityTlb(tlb), true);
    const meta = TLB_PROFILES[tlb];
    assert.ok(meta && meta.shortCode.length >= 2);
    assert.ok(meta.hq.length > 0 && meta.commandLead.length > 0 && meta.mandate.length > 10);
  }
  assert.equal(isValidCapabilityTlb('Unknown Command'), false);
  assert.equal(isValidCapabilityTlb(''), false);

  // Drift flag filters (stale evidence & expiring waivers)
  const stale = filterSyntheticCapabilities(
    SYNTHETIC_CAPABILITIES,
    { ...DEFAULT_PORTFOLIO_FILTERS, onlyStaleEvidence: true },
    'assurance'
  );
  assert.ok(stale.length > 0 && stale.length < 1000);
  assert.ok(stale.every((c) => c.staleEvidenceCount > 0));

  const waivers = filterSyntheticCapabilities(
    SYNTHETIC_CAPABILITIES,
    { ...DEFAULT_PORTFOLIO_FILTERS, onlyExpiringWaivers: true },
    'assurance'
  );
  assert.ok(waivers.length > 0 && waivers.length < 1000);
  assert.ok(waivers.every((c) => c.expiringExceptions > 0));

  assert.equal(
    countActivePortfolioFilters({
      ...DEFAULT_PORTFOLIO_FILTERS,
      onlyStaleEvidence: true,
      onlyExpiringWaivers: true,
    }),
    2
  );

  // Individual TLB attribute breakdowns partition cleanly and sum to 100%
  const rn = filterSyntheticCapabilities(
    SYNTHETIC_CAPABILITIES,
    { ...DEFAULT_PORTFOLIO_FILTERS, tlb: 'Royal Navy' },
    'assurance'
  );
  const domains = aggregateAttributeBreakdown(rn, CAPABILITY_DOMAINS, (c) => c.domain);
  assert.equal(domains.reduce((a, r) => a + r.count, 0), rn.length);
  assert.equal(domains.reduce((a, r) => a + r.percent, 0), 100);

  const hosting = aggregateAttributeBreakdown(rn, HOSTING_MODELS, (c) => c.hostingModel);
  assert.equal(hosting.reduce((a, r) => a + r.count, 0), rn.length);
  assert.equal(hosting.reduce((a, r) => a + r.percent, 0), 100);

  // SRO roster returns top leaders ordered by count descending
  const sros = aggregateSroBreakdown(rn, 6);
  assert.ok(sros.length > 0 && sros.length <= 6);
  for (let i = 1; i < sros.length; i++) {
    assert.ok(sros[i - 1].capabilityCount >= sros[i].capabilityCount);
  }

  // Priority attention capabilities returns up to 5 highest-risk capabilities
  const priority = getPriorityAttentionCapabilities(rn, 5);
  assert.equal(priority.length, 5);
  assert.ok(priority.every((c) => c.tlb === 'Royal Navy'));
});

test('Gemini AI residency, MOD classification pre-flight guardrails, and RBAC allowlists enforce invariants', () => {
  // 1. Sovereign UK residency & model pinning
  assert.equal(PINNED_VERTEX_REGION, 'europe-west2');
  assert.equal(PINNED_GEMINI_MODEL, 'gemini-3.5-flash');

  // 2. Workspaces initialize empty append-only aiAdvisories arrays
  assert.ok(INITIAL_WORKSPACES.every((w) => Array.isArray(w.aiAdvisories)));
  const materialized = materializeCapabilityWorkspace(SYNTHETIC_CAPABILITIES[0]);
  assert.ok(Array.isArray(materialized.aiAdvisories));

  // 3. Classification scanner allows OFFICIAL / OFFICIAL-SENSITIVE / BIL 0-3 & technical secret strings
  assert.equal(detectProhibitedClassification(SAMPLE_RMADS_CSV), null);
  assert.equal(detectProhibitedClassification(SAMPLE_RMADS_NARRATIVE), null);
  assert.equal(
    detectProhibitedClassification('OFFICIAL-SENSITIVE · Hardcoded API secret in CI pipeline · AWS_SECRET_ACCESS_KEY'),
    null
  );

  // 4. Classification scanner blocks SECRET / TOP SECRET / STRAP / BIL 4-6
  assert.ok(detectProhibitedClassification('TOP SECRET // UK EYES ONLY annex'));
  assert.ok(detectProhibitedClassification('MOD SECRET tactical feeder interface'));
  assert.ok(detectProhibitedClassification('Classification: Secret'));
  assert.ok(detectProhibitedClassification('Document header [SECRET] restricted'));
  assert.ok(detectProhibitedClassification('Asset register rated BIL 4 Confidentiality'));
  assert.ok(detectProhibitedClassification('Compound rating BIL 3-4-2'));
  assert.ok(detectProhibitedClassification('Strategic system BIL6 availability'));

  // 5. Server-side RBAC blocks supplier everywhere and enforces per-endpoint role gates
  for (const endpoint of [
    'rmads-crosswalk',
    'soa-draft',
    'exception-draft',
    'exception-sro-brief',
    'vulnerability-triage',
  ] as const) {
    const denied = authorizeAiEndpoint(endpoint, 'supplier');
    assert.ok(denied);
    assert.equal(denied.httpStatus, 403);
    assert.equal(denied.code, 'RBAC_DENIED');
  }

  assert.equal(authorizeAiEndpoint('rmads-crosswalk', 'assurance'), null);
  assert.equal(authorizeAiEndpoint('soa-draft', 'sro'), null);
  assert.equal(authorizeAiEndpoint('soa-draft', 'operational')?.httpStatus, 403);
  assert.equal(authorizeAiEndpoint('exception-draft', 'system_owner'), null);
  assert.equal(authorizeAiEndpoint('exception-draft', 'sro')?.httpStatus, 403);
  assert.equal(authorizeAiEndpoint('exception-sro-brief', 'sro'), null);
  assert.equal(authorizeAiEndpoint('vulnerability-triage', 'operational'), null);
  assert.equal(authorizeAiEndpoint('vulnerability-triage', undefined)?.httpStatus, 400);
});



