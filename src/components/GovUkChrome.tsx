import React, { useState } from 'react';
import { ChevronDown, ChevronRight, CloudUpload, Download, Menu, X } from 'lucide-react';
import { User } from 'firebase/auth';
import { DEFENCE_IMAGERY_URL } from '../data/defenceImagery';
import { CAPABILITY_TLBS, TOTAL_SYNTHETIC_CAPABILITIES } from '../data/syntheticCapabilitiesDb';
import { CapabilityTlb, PortalTab, StakeholderRole } from '../types/caat';
import { ROLE_META } from '../data/caatSeed';

export const MOD_CAAT_GUIDANCE_URL =
  'https://www.digital.mod.uk/policy-rules-standards-and-guidance/secure-by-design/implement-continuous-risk-management/caat-maturity-assessments';

export interface GovUkBreadcrumbItem {
  label: string;
  onClick?: () => void;
}

const SERVICE_NAV_ITEMS: { id: PortalTab; label: string }[] = [
  { id: 'start', label: 'Start' },
  { id: 'dashboard', label: 'Overview' },
  { id: 'vulnerabilities', label: 'Vulnerabilities' },
  { id: 'exceptions', label: 'Exceptions & SoA' },
  { id: 'migration', label: 'RMADS Migration' },
  { id: 'governance', label: 'RBAC & Audit' },
  { id: 'architecture', label: 'Architecture' },
];

/** Clean Tudor-inspired crown silhouette for GOV.UK header/footer branding. */
const CrownMark: React.FC<{ className?: string }> = ({ className = 'w-8 h-7' }) => (
  <svg
    viewBox="0 0 64 56"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
    className={className}
  >
    <path d="M30 4h4v5h5v4h-5v4.4c4.9.6 8.8 3.2 11.4 7.1 2.2-1.2 4.9-1.6 7.5-.7 4.2 1.4 6.6 5.9 5.5 10.3-.9 3.6-3.7 6.3-7.2 7.1l1.2 4.8H11.6l1.2-4.8c-3.5-.8-6.3-3.5-7.2-7.1-1.1-4.4 1.3-8.9 5.5-10.3 2.6-.9 5.3-.5 7.5.7C21.2 20.6 25.1 18 30 17.4V13h-5V9h5V4zm-17.8 26.2c-2 .7-3.1 2.8-2.6 4.9.5 1.9 2.2 3.3 4.2 3.3h4.5l-1.5-5.8c-.9-2-2.7-3-4.6-2.4zm39.6 0c-1.9-.6-3.7.4-4.6 2.4l-1.5 5.8h4.5c2 0 3.7-1.4 4.2-3.3.5-2.1-.6-4.2-2.6-4.9zM32 21.8c-5.4 0-9.7 4.2-10.4 9.7l-.8 6.9h22.4l-.8-6.9c-.7-5.5-5-9.7-10.4-9.7zM11 49h42v4.5H11V49z" />
  </svg>
);

/** Compact Open Government Licence (OGL) mark matching GOV.UK footer conventions. */
const OglMark: React.FC<{ className?: string }> = ({ className = 'h-4 w-auto' }) => (
  <svg
    viewBox="0 0 82 34"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
    className={className}
  >
    <path d="M17 2C8.7 2 2 8.7 2 17s6.7 15 15 15 15-6.7 15-15S25.3 2 17 2zm0 24.4c-5.2 0-9.4-4.2-9.4-9.4S11.8 7.6 17 7.6s9.4 4.2 9.4 9.4-4.2 9.4-9.4 9.4zM48.5 15.2v5.4h7.1c-.8 3.4-3.7 5.8-7.4 5.8-5.1 0-9-4.1-9-9.4s3.9-9.4 9.1-9.4c2.8 0 5.3 1.1 7 3.1l4.1-3.9C56.6 3.7 52.8 2 48.3 2c-8.4 0-14.8 6.6-14.8 15s6.4 15 14.7 15c8.6 0 14.2-6.1 14.2-14.8v-2h-13.9zM65.8 3.2v27.6H80v-5.6h-8.5V3.2h-5.7z" />
  </svg>
);

interface GovUkHeaderProps {
  activeTab: PortalTab;
  onSelectTab: (tab: PortalTab) => void;
  onGoHome: () => void;
  user: User | null;
  authReady: boolean;
  isCurrentCloudSynced: boolean;
  syncBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncWorkspace: () => void;
  onExportBrief: () => void;
  activeRole: StakeholderRole;
}

export const GovUkHeader: React.FC<GovUkHeaderProps> = ({
  activeTab,
  onSelectTab,
  onGoHome,
  user,
  authReady,
  isCurrentCloudSynced,
  syncBusy,
  onSignIn,
  onSignOut,
  onSyncWorkspace,
  onExportBrief,
  activeRole,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="no-print">
      {/* Skip to main content link (GOV.UK mandatory accessibility standard) */}
      <a href="#main-content" className="govuk-skip-link">
        Skip to main content
      </a>

      {/* GOV.UK Refreshed Blue Global Header (#1d70b8) */}
      <header className="bg-[#1d70b8] text-white">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 h-[60px] flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onGoHome}
            aria-label="GOV.UK — go to MOD CAAT start page"
            className="inline-flex items-center gap-2 text-white hover:underline decoration-2 underline-offset-4 shrink-0 whitespace-nowrap"
          >
            <CrownMark className="w-8 h-7 text-white shrink-0" />
            <span className="text-[26px] font-bold tracking-[-0.02em] leading-none">
              GOV
              <span className="inline-block w-[6px] h-[6px] rounded-full bg-[#00ffe0] mx-[2px] align-baseline" />
              UK
            </span>
          </button>

          <div className="flex items-center gap-3 sm:gap-5 text-[14px] shrink-0">
            {authReady && (
              user ? (
                <div className="hidden md:flex items-center gap-4">
                  <span
                    className="text-white/90 text-[13px] truncate max-w-[180px]"
                    title={user.email ?? ''}
                  >
                    {user.displayName || user.email}
                  </span>
                  {!isCurrentCloudSynced && (
                    <button
                      type="button"
                      onClick={onSyncWorkspace}
                      disabled={syncBusy}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px] font-semibold bg-white text-[#1d70b8] hover:bg-[#f4f8fb] whitespace-nowrap disabled:opacity-60"
                    >
                      <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                      {syncBusy ? 'Syncing…' : 'Save to cloud'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="text-white font-semibold hover:underline decoration-2 underline-offset-4 whitespace-nowrap"
                  >
                    Sign out
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="hidden sm:inline-flex items-center text-[14px] font-semibold text-white hover:underline decoration-2 underline-offset-4 whitespace-nowrap"
                >
                  Sign in
                </button>
              )
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="govuk-service-nav-mobile"
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[14px] font-semibold text-white border border-white/50 hover:bg-[#003078]/40 whitespace-nowrap"
            >
              {mobileMenuOpen ? (
                <X className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Menu className="w-4 h-4" aria-hidden="true" />
              )}
              <span>Menu</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${mobileMenuOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </header>

      {/* GOV.UK Service Navigation Strip (#f4f8fb) */}
      <div className="bg-[#f4f8fb] border-b border-[#b1cce3]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          <div className="flex items-center gap-6 lg:gap-8 min-w-0">
            <button
              type="button"
              onClick={onGoHome}
              className="py-3 text-[16px] font-bold text-[#0b0c0c] hover:underline decoration-2 underline-offset-4 whitespace-nowrap shrink-0 text-left"
            >
              MOD Cyber Assurance (CAAT)
            </button>

            <nav
              aria-label="Service navigation"
              className="hidden lg:flex items-center gap-5 min-w-0"
            >
              {SERVICE_NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`py-3 text-[14px] whitespace-nowrap shrink-0 border-b-[4px] transition-colors ${
                      isActive
                        ? 'border-[#1d70b8] font-bold text-[#0b0c0c]'
                        : 'border-transparent font-medium text-[#1d70b8] hover:text-[#003078] hover:border-[#003078]/40'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {activeTab !== 'start' && (
            <button
              type="button"
              onClick={onExportBrief}
              className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold govuk-button-secondary whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export brief
            </button>
          )}
        </div>

        {/* Mobile collapsible Service Navigation */}
        {mobileMenuOpen && (
          <nav
            id="govuk-service-nav-mobile"
            aria-label="Mobile service navigation"
            className="lg:hidden border-t border-[#b1cce3] bg-[#f4f8fb] px-4 py-3 space-y-1"
          >
            {SERVICE_NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full text-left px-3 py-2 text-[15px] block ${
                    isActive
                      ? 'bg-white font-bold text-[#0b0c0c] underline decoration-[#1d70b8] decoration-2 underline-offset-4'
                      : 'text-[#1d70b8] font-medium hover:bg-white/70'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
            <div className="pt-2.5 mt-2 border-t border-[#b1cce3] flex flex-wrap items-center justify-between gap-2 px-3 text-[13px]">
              <span className="text-[#505a5f]">
                Role: <strong className="text-[#0b0c0c]">{ROLE_META[activeRole].shortLabel}</strong>
              </span>
              {authReady && (
                user ? (
                  <div className="flex items-center gap-3">
                    {!isCurrentCloudSynced && (
                      <button
                        type="button"
                        onClick={() => {
                          onSyncWorkspace();
                          setMobileMenuOpen(false);
                        }}
                        className="govuk-link font-semibold"
                      >
                        {syncBusy ? 'Syncing…' : 'Save to cloud'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onSignOut();
                        setMobileMenuOpen(false);
                      }}
                      className="govuk-link font-semibold"
                    >
                      Sign out
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSignIn();
                      setMobileMenuOpen(false);
                    }}
                    className="govuk-link font-semibold"
                  >
                    Sign in to sync cloud
                  </button>
                )
              )}
            </div>
          </nav>
        )}
      </div>

      {/* GOV.UK Phase Banner (Beta) */}
      <div className="bg-white">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
          <div className="py-2.5 border-b border-[#b1b4b6] flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#0b0c0c]">
            <p className="flex flex-wrap items-center gap-2 leading-snug">
              <strong className="inline-block bg-[#d2e2f1] text-[#0c2d4a] text-[11px] font-bold tracking-[0.06em] px-2 py-0.5 uppercase">
                Beta
              </strong>
              <span>
                Ministry of Defence Secure by Design service (JSP 440 Leaflet 5C &amp; JSP 604) —{' '}
                {isCurrentCloudSynced
                  ? 'cloud synced workspace'
                  : '1,000-capability demonstration data'}.
              </span>
            </p>
            <span className="text-[12px] text-[#505a5f] font-mono tabular-nums whitespace-nowrap">
              {ROLE_META[activeRole].shortLabel} · OFFICIAL-SENSITIVE
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

interface GovUkBreadcrumbsProps {
  items: GovUkBreadcrumbItem[];
  narrow?: boolean;
}

export const GovUkBreadcrumbs: React.FC<GovUkBreadcrumbsProps> = ({ items }) => (
  <div className="bg-white no-print">
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-3.5 pb-1">
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13.5px] text-[#0b0c0c]">
          {items.map((item, idx) => {
            const isLast = idx === items.length - 1;
            return (
              <li key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5 min-w-0">
                {idx > 0 && (
                  <ChevronRight className="w-3.5 h-3.5 text-[#505a5f] shrink-0" aria-hidden="true" />
                )}
                {item.onClick && !isLast ? (
                  <button
                    type="button"
                    onClick={item.onClick}
                    className="text-[#0b0c0c] underline decoration-1 underline-offset-[3px] hover:decoration-[3px] hover:text-[#003078] truncate max-w-[240px]"
                  >
                    {item.label}
                  </button>
                ) : (
                  <span
                    aria-current={isLast ? 'page' : undefined}
                    className={`${isLast ? 'text-[#505a5f]' : 'text-[#0b0c0c]'} truncate max-w-[280px]`}
                  >
                    {item.label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  </div>
);

interface GovUkFooterProps {
  onSelectTab: (tab: PortalTab) => void;
  onOpenTlbDetail: (tlb: CapabilityTlb) => void;
  onExportBrief: () => void;
}

export const GovUkFooter: React.FC<GovUkFooterProps> = ({
  onSelectTab,
  onOpenTlbDetail,
  onExportBrief,
}) => (
  <footer className="bg-[#f4f8fb] border-t-[10px] border-[#1d70b8] text-[#0b0c0c] mt-12 no-print">
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Top Crown emblem row matching refreshed GOV.UK footer */}
      <div className="flex items-center gap-2 text-[#1d70b8]">
        <CrownMark className="w-7 h-6" />
        <span className="text-[14px] font-bold tracking-tight text-[#0b0c0c]">
          Ministry of Defence · Defence Digital
        </span>
      </div>

      {/* Multi-column navigation */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 pb-8 border-b border-[#b1cce3]">
        <div>
          <h2 className="text-[16px] font-bold text-[#0b0c0c] pb-2.5 mb-3 border-b border-[#b1cce3]">
            CAAT assurance service
          </h2>
          <ul className="space-y-2 text-[14px]">
            <li>
              <button type="button" onClick={() => onSelectTab('start')} className="govuk-link text-[#0b0c0c]">
                Service start page
              </button>
            </li>
            <li>
              <button type="button" onClick={() => onSelectTab('dashboard')} className="govuk-link text-[#0b0c0c]">
                Overview dashboard ({TOTAL_SYNTHETIC_CAPABILITIES.toLocaleString()} capabilities)
              </button>
            </li>
            <li>
              <button type="button" onClick={() => onSelectTab('vulnerabilities')} className="govuk-link text-[#0b0c0c]">
                Vulnerabilities and automated feeds
              </button>
            </li>
            <li>
              <button type="button" onClick={() => onSelectTab('exceptions')} className="govuk-link text-[#0b0c0c]">
                Risk exceptions and Statements of Assurance
              </button>
            </li>
            <li>
              <button type="button" onClick={() => onSelectTab('migration')} className="govuk-link text-[#0b0c0c]">
                Legacy RMADS to CAAT migration
              </button>
            </li>
            <li>
              <button type="button" onClick={() => onSelectTab('governance')} className="govuk-link text-[#0b0c0c]">
                RBAC permissions and audit trail
              </button>
            </li>
          </ul>
        </div>

        <div>
          <h2 className="text-[16px] font-bold text-[#0b0c0c] pb-2.5 mb-3 border-b border-[#b1cce3]">
            Assurance by Command (TLB)
          </h2>
          <ul className="space-y-2 text-[14px]">
            {CAPABILITY_TLBS.map((tlb) => (
              <li key={tlb}>
                <button
                  type="button"
                  onClick={() => onOpenTlbDetail(tlb)}
                  className="govuk-link text-[#0b0c0c]"
                >
                  {tlb} assurance detail
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-[16px] font-bold text-[#0b0c0c] pb-2.5 mb-3 border-b border-[#b1cce3]">
            MOD policy and documentation
          </h2>
          <ul className="space-y-2 text-[14px]">
            <li>
              <button type="button" onClick={() => onSelectTab('architecture')} className="govuk-link text-[#0b0c0c]">
                Strategy and technical architecture
              </button>
            </li>
            <li>
              <button type="button" onClick={onExportBrief} className="govuk-link text-[#0b0c0c]">
                Download executive assurance brief (.md)
              </button>
            </li>
            <li>
              <a
                href={MOD_CAAT_GUIDANCE_URL}
                target="_blank"
                rel="noreferrer"
                className="govuk-link text-[#0b0c0c]"
              >
                MOD CAAT maturity guidance (opens in new tab)
              </a>
            </li>
            <li>
              <a
                href={DEFENCE_IMAGERY_URL}
                target="_blank"
                rel="noreferrer"
                className="govuk-link text-[#0b0c0c]"
              >
                UK MOD Defence Imagery (opens in new tab)
              </a>
            </li>
          </ul>
        </div>
      </div>

      {/* Statutory OGL v3 + Crown copyright bottom row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 text-[13.5px] text-[#0b0c0c]">
        <div className="space-y-3 max-w-2xl">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]">
            <span>JSP 440 Leaflet 5C</span>
            <span>JSP 604</span>
            <span>DEFSTAN 05-138 (DCPP)</span>
            <span>WCAG 2.2 AA</span>
          </div>
          <div className="flex items-start sm:items-center gap-2.5 leading-relaxed">
            <OglMark className="h-[17px] w-auto shrink-0 mt-0.5 sm:mt-0 text-[#0b0c0c]" />
            <span>
              All photography is sourced from{' '}
              <a
                href={DEFENCE_IMAGERY_URL}
                target="_blank"
                rel="noreferrer"
                className="govuk-link text-[#0b0c0c]"
              >
                UK MOD Defence Imagery
              </a>{' '}
              and made available under the{' '}
              <a
                href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
                target="_blank"
                rel="noreferrer"
                className="govuk-link text-[#0b0c0c]"
              >
                Open Government Licence v3.0
              </a>
              , except where otherwise stated.
            </span>
          </div>
        </div>

        <div className="flex flex-col items-start md:items-center gap-1.5 shrink-0 text-[13px]">
          <CrownMark className="w-10 h-9 text-[#0b0c0c]" />
          <a
            href="https://www.nationalarchives.gov.uk/information-management/re-using-public-sector-information/uk-government-licensing-framework/crown-copyright/"
            target="_blank"
            rel="noreferrer"
            className="govuk-link text-[#0b0c0c] whitespace-nowrap"
          >
            © Crown copyright
          </a>
        </div>
      </div>
    </div>
  </footer>
);
