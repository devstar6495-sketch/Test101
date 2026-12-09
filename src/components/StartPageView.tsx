import React, { useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ROLE_META } from '../data/caatSeed';
import { DEFENCE_IMAGERY, DEFENCE_IMAGERY_URL } from '../data/defenceImagery';
import {
  aggregatePortfolioSummary,
  aggregateTlbBreakdown,
  SYNTHETIC_CAPABILITIES,
  TOTAL_SYNTHETIC_CAPABILITIES,
} from '../data/syntheticCapabilitiesDb';
import { CapabilityTlb, PortalTab, StakeholderRole } from '../types/caat';
import { MOD_CAAT_GUIDANCE_URL } from './GovUkChrome';

interface StartPageViewProps {
  activeRole: StakeholderRole;
  onChangeRole: (role: StakeholderRole) => void;
  onStartDashboard: () => void;
  onOpenTlbDetail: (tlb: CapabilityTlb) => void;
  onNavigateTab: (tab: PortalTab) => void;
  onExportBrief: () => void;
  user: User | null;
  authReady: boolean;
  isCurrentCloudSynced: boolean;
  syncBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncWorkspace: () => void;
}

const ROLE_OPTIONS: { id: StakeholderRole; label: string; hint: string }[] = [
  {
    id: 'assurance',
    label: 'Assurance Team',
    hint: 'Score Secure by Design controls, validate evidence freshness, and approve RMADS mappings.',
  },
  {
    id: 'sro',
    label: 'Senior Responsible Owner (SRO)',
    hint: 'Review portfolio posture, decide time-bound waivers, and endorse living Statements of Assurance.',
  },
  {
    id: 'system_owner',
    label: 'System Owner',
    hint: 'Update control status, refresh evidence artefacts, and submit time-bound risk exceptions.',
  },
  {
    id: 'operational',
    label: 'Operational Delivery Team',
    hint: 'Triage vulnerability findings and ingest automated SARIF 2.1.0 or CycloneDX SBOM feeds.',
  },
  {
    id: 'supplier',
    label: 'External Supplier (DEFSTAN 05-138)',
    hint: 'Least-privilege view scoped strictly to assigned partner capabilities and evidence uploads.',
  },
];

/**
 * Authentic GOV.UK Start Page modeled directly on
 * https://www.gov.uk/log-in-register-hmrc-online-services
 * (two-thirds main column + one-third Related content column, green Start now
 * CTA with chevron, plain-English sections, GOV.UK radios, and details disclosure).
 */
export const StartPageView: React.FC<StartPageViewProps> = ({
  activeRole,
  onChangeRole,
  onStartDashboard,
  onOpenTlbDetail,
  onNavigateTab,
  onExportBrief,
  user,
  authReady,
  isCurrentCloudSynced,
  syncBusy,
  onSignIn,
  onSignOut,
  onSyncWorkspace,
}) => {
  const [rolePanelOpen, setRolePanelOpen] = useState(false);

  const estateSummary = useMemo(() => aggregatePortfolioSummary(SYNTHETIC_CAPABILITIES), []);
  const tlbRows = useMemo(() => aggregateTlbBreakdown(SYNTHETIC_CAPABILITIES), []);
  const heroAsset = DEFENCE_IMAGERY.cyber;

  return (
    <div className="pt-4 pb-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 xl:gap-12 items-start">
        {/* Main Two-Thirds Column (govuk-grid-column-two-thirds) */}
        <article className="lg:col-span-8 space-y-6 max-w-[740px]">
          <header className="space-y-4">
            <h1 className="text-[32px] sm:text-[42px] font-bold tracking-[-0.02em] text-[#0b0c0c] leading-[1.1]">
              MOD cyber assurance services (CAAT): sign in or open dashboard
            </h1>
            <p className="text-[18px] sm:text-[19px] text-[#0b0c0c] leading-[1.45]">
              Use the Cyber Activity and Assurance Tracker (CAAT) to manage continuous Secure by
              Design maturity assessments, vulnerability trends, and legacy RMADS transitions across{' '}
              <span className="tabular-nums font-medium">
                {TOTAL_SYNTHETIC_CAPABILITIES.toLocaleString()}
              </span>{' '}
              Ministry of Defence capabilities.
            </p>
          </header>

          <div className="space-y-3 text-[16px] text-[#0b0c0c] leading-[1.55]">
            <p>Use this online service to:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                review maturity scores, real-time control compliance, and vulnerability burn-down by
                Top-Level Budget (TLB)
              </li>
              <li>
                track overdue controls, evidence older than 60 days, SLA breaches, and expiring
                waivers
              </li>
              <li>
                record and endorse living Statements of Assurance (SoA) with SHA-256 integrity
                digests
              </li>
              <li>
                import and map legacy Risk Management and Accreditation Document Sets (RMADS) into
                continuous CAAT controls
              </li>
            </ul>
          </div>

          {/* Primary GOV.UK Start now button (exact #00703c green + chevron arrow) */}
          <div className="pt-1 pb-1 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onStartDashboard}
              className="govuk-button-primary inline-flex items-center gap-2.5 px-5 py-3 text-[19px] font-bold leading-none whitespace-nowrap"
            >
              <span>Start now</span>
              <svg
                className="w-[17px] h-[19px] shrink-0"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 33 40"
                aria-hidden="true"
                focusable="false"
              >
                <path fill="currentColor" d="M0 0h13l20 20-20 20H0l20-20z" />
              </svg>
            </button>

            {authReady && (
              user ? (
                <div className="flex flex-wrap items-center gap-3 text-[15px]">
                  <span className="text-[#0b0c0c]">
                    Signed in as <strong>{user.displayName || user.email}</strong>
                  </span>
                  {!isCurrentCloudSynced && (
                    <button
                      type="button"
                      onClick={onSyncWorkspace}
                      disabled={syncBusy}
                      className="govuk-link font-semibold"
                    >
                      {syncBusy ? 'Syncing workspace…' : 'Save workspace to cloud'}
                    </button>
                  )}
                  <button type="button" onClick={onSignOut} className="govuk-link">
                    Sign out
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="govuk-button-secondary px-4 py-3 text-[16px] font-semibold leading-none whitespace-nowrap"
                >
                  Sign in with Google
                </button>
              )
            )}
          </div>

          {/* Compact Official UK MOD Defence Imagery strip (editorial, OGL attributed) */}
          <figure className="border border-[#b1b4b6] bg-[#f3f2f1] overflow-hidden">
            <div className="relative h-36 sm:h-44 w-full overflow-hidden bg-[#0c2d4a]">
              <img
                src={heroAsset.src}
                alt={heroAsset.alt}
                referrerPolicy="no-referrer"
                className={`w-full h-full object-cover ${heroAsset.bannerPosition} saturate-[0.88]`}
              />
            </div>
            <figcaption className="px-3.5 py-2 text-[12px] text-[#505a5f] flex flex-wrap items-center justify-between gap-2">
              <span>{heroAsset.caption} — MOD Secure by Design Continuous Assurance</span>
              <a
                href={DEFENCE_IMAGERY_URL}
                target="_blank"
                rel="noreferrer"
                className="govuk-link text-[12px] whitespace-nowrap"
              >
                UK MOD © Crown Copyright (OGL v3)
              </a>
            </figcaption>
          </figure>

          {/* Active Role Perspective selection (expandable GOV.UK radio group) */}
          <div className="bg-[#f3f2f1] border border-[#b1b4b6] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[15px] text-[#0b0c0c]">
                You will open the dashboard as:{' '}
                <strong className="font-bold">{ROLE_META[activeRole].label}</strong>
              </div>
              <button
                type="button"
                onClick={() => setRolePanelOpen((o) => !o)}
                aria-expanded={rolePanelOpen}
                className="govuk-link text-[14px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>{rolePanelOpen ? 'Hide role options' : 'Change sign-in role'}</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${rolePanelOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>

            {rolePanelOpen && (
              <fieldset className="pt-3 border-t border-[#b1b4b6] space-y-2.5">
                <legend className="text-[15px] font-bold text-[#0b0c0c] mb-1">
                  Select your RBAC stakeholder role
                </legend>
                {ROLE_OPTIONS.map((opt) => {
                  const checked = activeRole === opt.id;
                  return (
                    <label
                      key={opt.id}
                      className="flex items-start gap-3 cursor-pointer p-2 bg-white border border-[#b1b4b6] hover:border-[#0b0c0c]"
                    >
                      <input
                        type="radio"
                        name="start-rbac-role"
                        value={opt.id}
                        checked={checked}
                        onChange={() => onChangeRole(opt.id)}
                        className="mt-1 w-4 h-4 accent-[#0b0c0c] shrink-0"
                      />
                      <span className="text-[14px] leading-snug">
                        <strong className="block font-bold text-[#0b0c0c]">{opt.label}</strong>
                        <span className="text-[#505a5f]">{opt.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            )}
          </div>

          {/* Section 1 — mirrors "Which sign in details to use" on HMRC page */}
          <section className="pt-4 space-y-3 border-t border-[#b1b4b6]">
            <h2 className="text-[24px] font-bold text-[#0b0c0c] leading-tight">
              Which sign in details to use
            </h2>
            <p className="text-[16px] text-[#0b0c0c] leading-[1.55]">
              You can access the portal either with a persistent cloud account or directly in the
              local demonstration workspace:
            </p>
            <ul className="list-disc pl-5 space-y-2 text-[16px] text-[#0b0c0c] leading-[1.55]">
              <li>
                <strong>Cloud-synced workspace (Google Sign-In)</strong> — saves maturity score
                changes, vulnerability triage, time-bound waivers, and locked Statements of
                Assurance to your Firestore records.
              </li>
              <li>
                <strong>Local demonstration access</strong> — press <strong>Start now</strong> above
                to inspect all {TOTAL_SYNTHETIC_CAPABILITIES.toLocaleString()} synthetic MOD
                capabilities, interactive TLB views, and RBAC permission rules immediately.
              </li>
            </ul>
          </section>

          {/* Section 2 — mirrors "Before you start" inset note */}
          <section className="space-y-3">
            <h2 className="text-[24px] font-bold text-[#0b0c0c] leading-tight">
              Before you start
            </h2>
            <div className="bg-[#f3f2f1] px-4 py-3.5 text-[15.5px] text-[#0b0c0c] leading-[1.55] border-t border-b border-[#b1b4b6]">
              Under UK MOD <strong>Secure by Design</strong> (JSP 440 Leaflet 5C and JSP 604),
              Statements of Assurance recorded in CAAT are living risk-ownership records endorsed by
              the Senior Responsible Owner — they are not point-in-time legacy RMADS accreditation
              certificates.
            </div>
            <p className="text-[15.5px] text-[#0b0c0c] leading-[1.55]">
              If your team is retiring a legacy RMADS document set (CSV, JSON, or narrative text),
              you will need your existing HMG IA Standards 1&amp;2 reference numbers and legacy
              Business Impact Level (BIL) classifications before opening the{' '}
              <button
                type="button"
                onClick={() => onNavigateTab('migration')}
                className="govuk-link"
              >
                RMADS migration workbench
              </button>
              .
            </p>
          </section>

          {/* Section 3 — Direct interactive Command (TLB) entry links */}
          <section className="pt-4 space-y-3 border-t border-[#b1b4b6]">
            <h2 className="text-[24px] font-bold text-[#0b0c0c] leading-tight">
              Sign in to a specific Command (TLB)
            </h2>
            <p className="text-[15.5px] text-[#505a5f] leading-[1.5]">
              Go straight to an individual Top-Level Budget assurance detail view, benchmarked
              against the overall MOD estate mean.
            </p>

            <div className="divide-y divide-[#b1b4b6] border-t border-b border-[#b1b4b6]">
              {tlbRows.map((row) => (
                <div
                  key={row.tlb}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onOpenTlbDetail(row.tlb)}
                    className="govuk-link text-left text-[16px] font-bold inline-flex items-center gap-1"
                  >
                    <span>{row.tlb}</span>
                    <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                  <div className="text-[13.5px] text-[#505a5f] tabular-nums flex flex-wrap items-center gap-x-2">
                    <span>{row.count.toLocaleString()} capabilities</span>
                    <span aria-hidden="true">·</span>
                    <span>Maturity {row.meanMaturity.toFixed(2)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{row.compliancePercent}% compliant</span>
                    <span aria-hidden="true">·</span>
                    <span>{row.caatNativeOrMigratedPct}% CAAT</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 4 — Expandable GOV.UK details component & separate service links */}
          <section className="space-y-4">
            <h2 className="text-[24px] font-bold text-[#0b0c0c] leading-tight">
              What you can access separately
            </h2>
            <ul className="space-y-2.5 text-[16px]">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('vulnerabilities')}
                  className="govuk-link font-medium"
                >
                  Vulnerabilities and automated CI/CD feeds (SARIF / CycloneDX)
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('exceptions')}
                  className="govuk-link font-medium"
                >
                  Risk exceptions and living Statements of Assurance (SoA)
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('migration')}
                  className="govuk-link font-medium"
                >
                  Legacy RMADS to CAAT interoperability wizard
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('governance')}
                  className="govuk-link font-medium"
                >
                  RBAC permission matrix and immutable audit trail
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('architecture')}
                  className="govuk-link font-medium"
                >
                  Migration strategy and technical architecture specification
                </button>
              </li>
            </ul>

            <details className="govuk-details pt-2 group">
              <summary className="inline-flex items-center gap-1.5 text-[16px] text-[#1d70b8] underline underline-offset-[3px] hover:text-[#003078] hover:decoration-[3px]">
                <ChevronRight
                  className="w-4 h-4 shrink-0 transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
                <span>Help with RMADS migration and role permissions</span>
              </summary>
              <div className="mt-3 p-4 bg-[#f3f2f1] border border-[#b1b4b6] text-[15px] text-[#0b0c0c] leading-[1.55] space-y-2">
                <p>
                  Only the <strong>Senior Responsible Owner (SRO)</strong> can endorse a living
                  Statement of Assurance or approve time-bound risk waivers.
                </p>
                <p>
                  <strong>External Suppliers</strong> are automatically scoped to DEFSTAN 05-138
                  partner capabilities and cannot view internal MOD SoA balances or residual risk
                  notes.
                </p>
                <p>
                  Share direct Command links at any time using the{' '}
                  <code className="font-mono text-[13.5px] bg-white px-1.5 py-0.5 border border-[#b1b4b6]">
                    ?tlb=Royal+Navy
                  </code>{' '}
                  URL parameter.
                </p>
              </div>
            </details>
          </section>
        </article>

        {/* Right One-Third Column — Iconic GOV.UK "Related content" */}
        <aside
          aria-label="Related content"
          className="lg:col-span-4 space-y-6"
        >
          <div className="border-t-[2px] border-[#1d70b8] pt-3.5 space-y-3">
            <h2 className="text-[19px] font-bold text-[#0b0c0c]">
              Related content
            </h2>
            <ul className="space-y-2.5 text-[15px] leading-snug">
              <li>
                <button
                  type="button"
                  onClick={onStartDashboard}
                  className="govuk-link text-left"
                >
                  Open {TOTAL_SYNTHETIC_CAPABILITIES.toLocaleString()}-capability Overview Dashboard
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('migration')}
                  className="govuk-link text-left"
                >
                  Migrate legacy RMADS accreditation records
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('exceptions')}
                  className="govuk-link text-left"
                >
                  Review living Statements of Assurance
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('vulnerabilities')}
                  className="govuk-link text-left"
                >
                  Check vulnerability SLA breaches and feeds
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onExportBrief}
                  className="govuk-link text-left"
                >
                  Download executive assurance brief (.md)
                </button>
              </li>
            </ul>
          </div>

          <div className="border-t border-[#b1b4b6] pt-4 space-y-3">
            <h2 className="text-[16px] font-bold text-[#0b0c0c]">
              Explore MOD guidance
            </h2>
            <ul className="space-y-2.5 text-[14.5px] leading-snug">
              <li>
                <a
                  href={MOD_CAAT_GUIDANCE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="govuk-link"
                >
                  CAAT maturity assessments (digital.mod.uk)
                </a>
              </li>
              <li>
                <a
                  href={DEFENCE_IMAGERY_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="govuk-link"
                >
                  UK MOD Defence Imagery (OGL v3)
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigateTab('architecture')}
                  className="govuk-link text-left"
                >
                  7 Secure by Design principles and schema
                </button>
              </li>
            </ul>
          </div>

          <div className="border-t border-[#b1b4b6] pt-4 space-y-2.5">
            <h2 className="text-[16px] font-bold text-[#0b0c0c]">
              Live estate snapshot
            </h2>
            <dl className="divide-y divide-[#d8dce0] text-[14px] tabular-nums">
              <div className="py-2 flex items-baseline justify-between gap-2">
                <dt className="text-[#505a5f]">Tracked capabilities</dt>
                <dd className="font-bold text-[#0b0c0c]">
                  {estateSummary.capabilityCount.toLocaleString()}
                </dd>
              </div>
              <div className="py-2 flex items-baseline justify-between gap-2">
                <dt className="text-[#505a5f]">Mean maturity</dt>
                <dd className="font-bold text-[#0b0c0c]">
                  {estateSummary.meanMaturity.toFixed(2)} / {estateSummary.meanTarget.toFixed(2)}
                </dd>
              </div>
              <div className="py-2 flex items-baseline justify-between gap-2">
                <dt className="text-[#505a5f]">Control compliance</dt>
                <dd className="font-bold text-[#0b0c0c]">{estateSummary.compliancePercent}%</dd>
              </div>
              <div className="py-2 flex items-baseline justify-between gap-2">
                <dt className="text-[#505a5f]">CAAT transitioned</dt>
                <dd className="font-bold text-[#0b0c0c]">{estateSummary.caatTransitionedPct}%</dd>
              </div>
              <div className="py-2 flex items-baseline justify-between gap-2">
                <dt className="text-[#505a5f]">Open SLA breaches</dt>
                <dd className="font-bold text-[#d4351c]">
                  {estateSummary.slaBreaches.toLocaleString()}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
};
