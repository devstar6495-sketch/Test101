import React, { useState } from 'react';
import { Check, Copy, Download, ExternalLink } from 'lucide-react';
import {
  API_CONTRACTS_MARKDOWN,
  buildCompleteProposalMarkdown,
  CROSSWALK_REFERENCE,
  FIRESTORE_SCHEMA_SNIPPET,
  MIGRATION_PHASES,
  POSTGRES_DDL_SNIPPET,
  VIZ_LIBRARY_COMPARISON,
} from '../data/architectureDocs';
import { MOD_CAAT_URL, TODAY_ISO } from '../data/caatSeed';
import { MarkdownRenderer } from './MarkdownRenderer';
import { DefenceImageBanner } from './DefenceImageBanner';
import { copyToClipboard, downloadTextFile } from '../utils/exportFile';

export const ArchitectureProposalView: React.FC = () => {
  const [subTab, setSubTab] = useState<'migration' | 'architecture'>('migration');
  const [schemaTab, setSchemaTab] = useState<'firestore' | 'postgres'>('firestore');
  const [copied, setCopied] = useState(false);

  const handleDownload = () => {
    const md = buildCompleteProposalMarkdown();
    downloadTextFile(
      `caat-migration-and-architecture-proposal-${TODAY_ISO}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
  };

  const handleCopy = async () => {
    const ok = await copyToClipboard(buildCompleteProposalMarkdown());
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <DefenceImageBanner
        imageKey="air"
        compact
        title="Strategy & Technical Architecture Proposal"
        subtitle="End-to-end data migration strategy (legacy RMADS → CAAT) and production technical architecture specification covering data schemas, RBAC/ABAC access enforcement, OpenAPI contracts, and visualisation library selection."
        actions={
          <>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 whitespace-nowrap shrink-0"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy Markdown'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#1d70b8] bg-white hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download Proposal (.md)
            </button>
          </>
        }
      />

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E6EC] pb-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Proposal sections">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'migration'}
            onClick={() => setSubTab('migration')}
            className={`px-3.5 py-2 text-xs font-medium border whitespace-nowrap ${
              subTab === 'migration'
                ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                : 'bg-white text-[#475569] border-[#CBD3DE] hover:text-[#0b0c0c]'
            }`}
          >
            01 · RMADS Data Migration Strategy
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'architecture'}
            onClick={() => setSubTab('architecture')}
            className={`px-3.5 py-2 text-xs font-medium border whitespace-nowrap ${
              subTab === 'architecture'
                ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                : 'bg-white text-[#475569] border-[#CBD3DE] hover:text-[#0b0c0c]'
            }`}
          >
            02 · Technical Architecture Proposal
          </button>
        </div>

        <a
          href={MOD_CAAT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-[#1d70b8] hover:underline whitespace-nowrap"
        >
          MOD CAAT Guidance
          <ExternalLink className="w-3 h-3" aria-hidden="true" />
        </a>
      </div>

      {subTab === 'migration' ? (
        <div className="space-y-6">
          {/* 5-Phase Migration Lifecycle */}
          <section className="bg-white border border-[#E2E6EC]">
            <div className="px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Five-Phase Migration Lifecycle (RMADS → Continuous CAAT)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Phased 10-week transition replacing static annual HMG IS1&amp;2 RMADS packs with evidence-backed continuous assurance.
              </p>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E6EC]">
              {MIGRATION_PHASES.map((step) => (
                <div key={step.phase} className="p-5 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between text-xs font-mono text-[#1d70b8] font-semibold">
                      <span>{step.phase}</span>
                      <span className="text-[#64748B] font-normal">{step.duration}</span>
                    </div>
                    <h3 className="mt-1.5 text-[13.5px] font-bold text-[#0b0c0c]">
                      {step.title}
                    </h3>
                    <p className="mt-2 text-xs text-[#475569] leading-relaxed">
                      {step.objective}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-[#E2E6EC] space-y-1.5 text-[11.5px]">
                    <div className="text-[#334155]">
                      <strong className="text-[#0b0c0c]">Output:</strong> {step.keyOutputs}
                    </div>
                    <div className="text-[#00703c]">
                      <strong>Gate:</strong> {step.exitGate}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Canonical Crosswalk Table */}
          <section className="bg-white border border-[#E2E6EC]">
            <div className="px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Canonical Control Mapping Logic (Legacy RMADS → 7 MOD SbD Principles)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Translates static RMADS chapters, BIL profiles, and risk balance cases directly into structured CAAT entities and integrity checks.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-xs text-[#475569]">
                    <th className="py-2.5 px-5 font-semibold whitespace-nowrap">RMADS Source Section</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Legacy Standard</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Target SbD Principle</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[200px]">Transformation Rule</th>
                    <th className="py-2.5 px-4 font-semibold min-w-[180px]">Data Integrity Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC]">
                  {CROSSWALK_REFERENCE.map((row) => (
                    <tr key={row.rmadsSource} className="hover:bg-[#f3f2f1]/60">
                      <td className="py-3 px-5 font-medium text-[#0b0c0c] align-top">
                        <div>{row.rmadsSource}</div>
                        <div className="font-mono text-[11px] text-[#64748B] mt-0.5">{row.caatEntity}</div>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#475569] whitespace-nowrap align-top">
                        {row.legacyStandard}
                      </td>
                      <td className="py-3 px-3 text-xs font-medium text-[#1d70b8] whitespace-nowrap align-top">
                        {row.caatPrinciple}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#334155] leading-relaxed align-top">
                        {row.transformRule}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475569] leading-relaxed align-top">
                        {row.integrityCheck}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Baseline Scoring Heuristics & Integrity Safeguards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white border border-[#E2E6EC] p-6 space-y-3">
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Initial Maturity Baseline Heuristic (1–5 Scale)
              </h2>
              <ul className="space-y-2 text-xs text-[#334155] leading-relaxed list-disc pl-4">
                <li>
                  <strong className="text-[#0b0c0c]">Rule Default (Level 2 or 3):</strong> Assigned automatically based on mapped Secure by Design principle complexity.
                </li>
                <li>
                  <strong className="text-[#0b0c0c]">Positive Rating Adjustment (+1, capped at Level 4):</strong> Verified, closed, or compliant RMADS legacy ratings advance by +1. <strong>Level 5 (Optimised)</strong> is never auto-assigned without live continuous telemetry attestation.
                </li>
                <li>
                  <strong className="text-[#0b0c0c]">Risk Penalty (-1, floor Level 1):</strong> Open High/Critical CHECK ITHC findings, overdue reviews, or missing DEFSTAN 05-138 Risk Assessment References (RAR) lower baseline maturity.
                </li>
                <li>
                  <strong className="text-[#0b0c0c]">Confidence Gating:</strong> <code className="font-mono text-[#1d70b8]">≥88%</code> pre-approved; <code className="font-mono text-[#B45309]">68–87%</code> flagged <em>Review Needed</em>; <code className="font-mono text-[#d4351c]">&lt;68%</code> flagged <em>Unmapped</em> for manual Cyber Risk Manager assignment.
                </li>
              </ul>
            </section>

            <section className="bg-white border border-[#E2E6EC] p-6 space-y-3">
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Data Integrity &amp; Security Controls During Import
              </h2>
              <ul className="space-y-2 text-xs text-[#334155] leading-relaxed list-disc pl-4">
                <li>
                  <strong className="text-[#0b0c0c]">Source Checksums:</strong> Preserve raw legacy RMADS DOCX/PDF/XLSX packages in read-only archival storage keyed by SHA-256 digest.
                </li>
                <li>
                  <strong className="text-[#0b0c0c]">BIL → GSC Classification Gate:</strong> Automatically map BIL 0–2 to <code className="font-mono">OFFICIAL</code> and BIL 3 to <code className="font-mono">OFFICIAL-SENSITIVE</code>. Block and escalate BIL 4–6 artefacts.
                </li>
                <li>
                  <strong className="text-[#0b0c0c]">Idempotent Promotion Keys:</strong> Deduplicate promoted controls on <code className="font-mono">Migrated: &#123;rmadsRef&#125;</code> so re-imports never duplicate controls or skew maturity averages.
                </li>
                <li>
                  <strong className="text-[#0b0c0c]">CWE-1236 Neutralisation:</strong> Escape cells beginning with <code className="font-mono">=, +, -, @, \t, \r</code> on CSV export to block spreadsheet formula injection.
                </li>
                <li>
                  <strong className="text-[#0b0c0c]">Mandatory Expiry Conversion:</strong> Indefinite legacy waivers enter <code className="font-mono">Pending</code> status with a required ≤180-day SRO review date.
                </li>
              </ul>
            </section>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Reference System Architecture SVG Diagram */}
          <section className="bg-white border border-[#E2E6EC]">
            <div className="px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Reference System Architecture (4-Tier Continuous Assurance Topology)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Decouples automated CI/CD telemetry ingestion, federated OIDC identity, RBAC/ABAC policy enforcement, and tamper-evident persistence.
              </p>
            </div>
            <div className="p-6 overflow-x-auto">
              <svg
                viewBox="0 0 960 230"
                className="w-full min-w-[720px] h-auto"
                role="img"
                aria-label="CAAT 4-tier technical architecture diagram showing ingestion sources, auth and RBAC layer, persistence store, and stakeholder dashboard UI"
              >
                {/* Background guide grid */}
                <rect x="0" y="0" width="960" height="230" fill="#f3f2f1" stroke="#E2E6EC" />

                {/* Tier 1: Ingestion & Legacy Sources */}
                <rect x="24" y="24" width="196" height="182" fill="#FFFFFF" stroke="#CBD3DE" />
                <text x="40" y="48" fill="#1d70b8" fontSize="11" fontWeight="700" fontFamily="monospace">01 · INGESTION SOURCES</text>
                <rect x="38" y="64" width="168" height="28" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="48" y="82" fill="#0b0c0c" fontSize="11">CHECK ITHC Reports</text>
                <rect x="38" y="100" width="168" height="28" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="48" y="118" fill="#0b0c0c" fontSize="11">SARIF 2.1 (SAST / DAST)</text>
                <rect x="38" y="136" width="168" height="28" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="48" y="154" fill="#0b0c0c" fontSize="11">CycloneDX 1.5 SBOM</text>
                <rect x="38" y="170" width="168" height="26" fill="#f4f8fb" stroke="#CBD3DE" />
                <text x="48" y="187" fill="#1d70b8" fontSize="10.5" fontWeight="600">Legacy RMADS Pack</text>

                {/* Arrow 1 -> 2 */}
                <line x1="220" y1="115" x2="256" y2="115" stroke="#1d70b8" strokeWidth="1.5" />
                <polygon points="256,110 264,115 256,120" fill="#1d70b8" />

                {/* Tier 2: Validation & Identity */}
                <rect x="266" y="24" width="206" height="182" fill="#FFFFFF" stroke="#1d70b8" strokeWidth="1.5" />
                <text x="282" y="48" fill="#1d70b8" fontSize="11" fontWeight="700" fontFamily="monospace">02 · AUTH &amp; RBAC GATE</text>
                <rect x="280" y="64" width="178" height="34" fill="#f4f8fb" stroke="#CBD3DE" />
                <text x="290" y="79" fill="#0b0c0c" fontSize="11" fontWeight="600">Federated OIDC / MFA</text>
                <text x="290" y="92" fill="#475569" fontSize="9.5">Defence ID / Google Auth</text>
                <rect x="280" y="106" width="178" height="38" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="290" y="122" fill="#0b0c0c" fontSize="11" fontWeight="600">Schema &amp; Crosswalk</text>
                <text x="290" y="136" fill="#475569" fontSize="9.5">BIL→GSC · CWE-1236 Escape</text>
                <rect x="280" y="152" width="178" height="42" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="290" y="169" fill="#0b0c0c" fontSize="11" fontWeight="600">RBAC / ABAC Policy</text>
                <text x="290" y="183" fill="#475569" fontSize="9.5">Rules / PostgreSQL RLS</text>

                {/* Arrow 2 -> 3 */}
                <line x1="472" y1="115" x2="508" y2="115" stroke="#1d70b8" strokeWidth="1.5" />
                <polygon points="508,110 516,115 508,120" fill="#1d70b8" />

                {/* Tier 3: Persistence & Audit */}
                <rect x="518" y="24" width="198" height="182" fill="#FFFFFF" stroke="#CBD3DE" />
                <text x="534" y="48" fill="#1d70b8" fontSize="11" fontWeight="700" fontFamily="monospace">03 · PERSISTENT STORE</text>
                <rect x="532" y="64" width="170" height="34" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="542" y="79" fill="#0b0c0c" fontSize="11" fontWeight="600">Firestore / Postgres</text>
                <text x="542" y="92" fill="#475569" fontSize="9.5">Capabilities &amp; Controls</text>
                <rect x="532" y="106" width="170" height="38" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="542" y="122" fill="#0b0c0c" fontSize="11" fontWeight="600">Locked SoA Archive</text>
                <text x="542" y="136" fill="#00703c" fontSize="9.5">SHA-256 · Immutable</text>
                <rect x="532" y="152" width="170" height="42" fill="#f3f2f1" stroke="#E2E6EC" />
                <text x="542" y="169" fill="#0b0c0c" fontSize="11" fontWeight="600">Append-Only Audit</text>
                <text x="542" y="183" fill="#d4351c" fontSize="9.5">Allowed &amp; Denied Events</text>

                {/* Arrow 3 -> 4 */}
                <line x1="716" y1="115" x2="752" y2="115" stroke="#1d70b8" strokeWidth="1.5" />
                <polygon points="752,110 760,115 752,120" fill="#1d70b8" />

                {/* Tier 4: Stakeholder Portal */}
                <rect x="762" y="24" width="174" height="182" fill="#1d70b8" />
                <text x="778" y="48" fill="#E2E8F0" fontSize="11" fontWeight="700" fontFamily="monospace">04 · CAAT PORTAL UI</text>
                <text x="778" y="76" fill="#FFFFFF" fontSize="11" fontWeight="600">SRO Executive View</text>
                <text x="778" y="91" fill="#CBD5E1" fontSize="9.5">Maturity · Risk · SoA</text>
                <text x="778" y="116" fill="#FFFFFF" fontSize="11" fontWeight="600">Assurance &amp; Owner</text>
                <text x="778" y="131" fill="#CBD5E1" fontSize="9.5">Moderation · RMADS</text>
                <text x="778" y="156" fill="#FFFFFF" fontSize="11" fontWeight="600">DevSecOps Triage</text>
                <text x="778" y="171" fill="#CBD5E1" fontSize="9.5">Vulns · MTTR · Feeds</text>
                <text x="778" y="194" fill="#93C5FD" fontSize="9.5">Supplier (Scoped ABAC)</text>
              </svg>
            </div>
          </section>

          {/* Data Schema Toggle: Active Firestore vs PostgreSQL 16 DDL */}
          <section className="bg-white border border-[#E2E6EC]">
            <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#0b0c0c]">
                  Data Schema Specification (Maturity, Vulnerabilities &amp; Audit)
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Toggle between the active deployed Cloud Firestore blueprint and the sovereign PostgreSQL 16 + RLS DDL.
                </p>
              </div>
              <div className="flex items-center border border-[#CBD3DE]">
                <button
                  type="button"
                  onClick={() => setSchemaTab('firestore')}
                  className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    schemaTab === 'firestore'
                      ? 'bg-[#1d70b8] text-white'
                      : 'bg-white text-[#475569]'
                  }`}
                >
                  Firestore Blueprint (Active)
                </button>
                <button
                  type="button"
                  onClick={() => setSchemaTab('postgres')}
                  className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    schemaTab === 'postgres'
                      ? 'bg-[#1d70b8] text-white'
                      : 'bg-white text-[#475569]'
                  }`}
                >
                  PostgreSQL 16 + RLS DDL
                </button>
              </div>
            </div>
            <pre className="p-5 overflow-x-auto bg-[#f3f2f1] font-mono text-[11.5px] leading-relaxed text-[#0b0c0c]">
              <code>{schemaTab === 'firestore' ? FIRESTORE_SCHEMA_SNIPPET : POSTGRES_DDL_SNIPPET}</code>
            </pre>
          </section>

          {/* OpenAPI / REST Contract Table */}
          <section className="bg-white border border-[#E2E6EC] px-6 py-5">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              REST / OpenAPI v3 Endpoint Contracts
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5 mb-3">
              Stateless HTTP contracts for CI/CD webhooks, SIEM heartbeats, and automated OSCAL exchange.
            </p>
            <MarkdownRenderer content={API_CONTRACTS_MARKDOWN} />
          </section>

          {/* Visualization Library Comparison */}
          <section className="bg-white border border-[#E2E6EC]">
            <div className="px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Modern Visualisation Library Recommendations
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Trade-off assessment for crisp SVG printing, responsive executive clarity, WCAG accessibility, and portfolio scale.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-xs text-[#475569]">
                    <th className="py-2.5 px-5 font-semibold whitespace-nowrap">Library</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Rendering / Size</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[200px]">Key Strengths</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[160px]">Limitations</th>
                    <th className="py-2.5 px-4 font-semibold min-w-[180px]">Recommended Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC]">
                  {VIZ_LIBRARY_COMPARISON.map((v) => (
                    <tr key={v.library} className="hover:bg-[#f3f2f1]/60">
                      <td className="py-3 px-5 font-semibold text-[#1d70b8] whitespace-nowrap align-top">
                        {v.library}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#475569] whitespace-nowrap align-top">
                        <div>{v.rendering}</div>
                        <div className="font-mono text-[11px] text-[#64748B] mt-0.5">{v.bundleProfile}</div>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#334155] leading-relaxed align-top">
                        {v.strengths}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#64748B] leading-relaxed align-top">
                        {v.limitations}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#0b0c0c] leading-relaxed align-top">
                        {v.recommendedRole}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
