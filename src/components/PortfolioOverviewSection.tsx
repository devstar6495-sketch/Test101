import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Lock,
  Printer,
  Radar as RadarIcon,
  RotateCcw,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ROLE_META, TODAY_ISO } from '../data/caatSeed';
import { getBannerImageKeyForScope } from '../data/defenceImagery';
import {
  aggregateMigrationBreakdown,
  aggregatePortfolioPrinciples,
  aggregatePortfolioSummary,
  aggregatePortfolioVulnerabilitySeries,
  aggregateTlbBreakdown,
  CAPABILITY_DOMAINS,
  CAPABILITY_TLBS,
  countActivePortfolioFilters,
  CRITICALITY_TIERS,
  DEFAULT_PORTFOLIO_FILTERS,
  exportSyntheticCapabilitiesCsv,
  filterSyntheticCapabilities,
  HOSTING_MODELS,
  LIFECYCLE_STAGES,
  MIGRATION_STATES,
  READINESS_STATES,
  SYNTHETIC_CAPABILITIES,
} from '../data/syntheticCapabilitiesDb';
import {
  CapabilityCriticality,
  CapabilityDomain,
  CapabilityTlb,
  ClassificationTier,
  HostingModel,
  LifecycleStage,
  MigrationState,
  PortfolioFilters,
  SoaReadinessState,
  StakeholderRole,
  SyntheticCapabilityRecord,
  TimeRange,
} from '../types/caat';
import { canRolePerform, getMaturityLabel } from '../utils/maturityCalc';
import { downloadTextFile } from '../utils/exportFile';
import { DefenceImageBanner, DefenceThumbnail } from './DefenceImageBanner';

type SortKey =
  | 'code'
  | 'name'
  | 'overallMaturity'
  | 'compliancePercent'
  | 'openCH'
  | 'mttrDays'
  | 'soaReadiness';

interface PortfolioOverviewSectionProps {
  activeRole: StakeholderRole;
  onChangeRole: (role: StakeholderRole) => void;
  activeCapabilityId: string;
  activeCapabilityName: string;
  onSwitchToCapabilityDetail: () => void;
  onInspectCapability: (capability: SyntheticCapabilityRecord) => void;
  onOpenTlbDetail: (tlb: CapabilityTlb) => void;
}

const ROLE_ORDER: StakeholderRole[] = [
  'sro',
  'system_owner',
  'assurance',
  'operational',
  'supplier',
];

const MIGRATION_SEGMENT_COLORS: Record<MigrationState, string> = {
  'CAAT Native': 'bg-[#1d70b8]',
  'Migrated from RMADS': 'bg-[#2E6295]',
  'In Migration': 'bg-[#B45309]',
  'Legacy RMADS': 'bg-[#94A3B8]',
};

const READINESS_RANK: Record<SoaReadinessState, number> = {
  'Ready for SRO Sign-Off': 3,
  'Pending Assurance Review': 2,
  'Remediation Required': 1,
};

function getReadinessClass(state: SoaReadinessState): string {
  if (state === 'Ready for SRO Sign-Off') return 'text-[#00703c] font-medium';
  if (state === 'Pending Assurance Review') return 'text-[#1d70b8] font-medium';
  return 'text-[#B45309] font-medium';
}

function getShortReadiness(state: SoaReadinessState): string {
  if (state === 'Ready for SRO Sign-Off') return 'Ready';
  if (state === 'Pending Assurance Review') return 'In Review';
  return 'Remediation';
}

export const PortfolioOverviewSection: React.FC<PortfolioOverviewSectionProps> = ({
  activeRole,
  onChangeRole,
  activeCapabilityId,
  activeCapabilityName,
  onSwitchToCapabilityDetail,
  onInspectCapability,
  onOpenTlbDetail,
}) => {
  const registerRef = useRef<HTMLElement | null>(null);
  const [filters, setFilters] = useState<PortfolioFilters>(DEFAULT_PORTFOLIO_FILTERS);
  const [chartMode, setChartMode] = useState<'radar' | 'bar'>('radar');
  const [vulnChartMode, setVulnChartMode] = useState<'severity' | 'burndown'>('severity');
  const [timeRange, setTimeRange] = useState<TimeRange>('6M');
  const [showQuarterlyDiff, setShowQuarterlyDiff] = useState(false);

  const [sortKey, setSortKey] = useState<SortKey>('code');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<15 | 25 | 50>(15);

  const roleBaselineCapabilities = useMemo(
    () =>
      activeRole === 'supplier'
        ? SYNTHETIC_CAPABILITIES.filter((c) => c.supplierScoped)
        : SYNTHETIC_CAPABILITIES,
    [activeRole]
  );

  const filteredCapabilities = useMemo(
    () => filterSyntheticCapabilities(SYNTHETIC_CAPABILITIES, filters, activeRole),
    [filters, activeRole]
  );

  const activeFilterCount = useMemo(() => countActivePortfolioFilters(filters), [filters]);

  const summary = useMemo(
    () => aggregatePortfolioSummary(filteredCapabilities),
    [filteredCapabilities]
  );

  const principlePoints = useMemo(
    () => aggregatePortfolioPrinciples(filteredCapabilities),
    [filteredCapabilities]
  );

  const vulnData = useMemo(
    () => aggregatePortfolioVulnerabilitySeries(filteredCapabilities, timeRange),
    [filteredCapabilities, timeRange]
  );

  // TLB visual strip shows baseline distribution with active filter cross-highlighting
  const tlbBreakdown = useMemo(() => {
    const baseWithoutTlb = filterSyntheticCapabilities(
      SYNTHETIC_CAPABILITIES,
      { ...filters, tlb: 'all' },
      activeRole
    );
    return aggregateTlbBreakdown(baseWithoutTlb);
  }, [filters, activeRole]);

  const migrationBreakdown = useMemo(
    () => aggregateMigrationBreakdown(filteredCapabilities),
    [filteredCapabilities]
  );

  const sortedCapabilities = useMemo(() => {
    const copy = [...filteredCapabilities];
    const mult = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      switch (sortKey) {
        case 'code':
          return a.code.localeCompare(b.code) * mult;
        case 'name':
          return a.name.localeCompare(b.name) * mult;
        case 'overallMaturity':
          return (a.overallMaturity - b.overallMaturity) * mult;
        case 'compliancePercent':
          return (a.compliancePercent - b.compliancePercent) * mult;
        case 'openCH':
          return (a.openCritical + a.openHigh - (b.openCritical + b.openHigh)) * mult;
        case 'mttrDays':
          return (a.mttrDays - b.mttrDays) * mult;
        case 'soaReadiness':
          return (READINESS_RANK[a.soaReadiness] - READINESS_RANK[b.soaReadiness]) * mult;
      }
    });
    return copy;
  }, [filteredCapabilities, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedCapabilities.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * pageSize;
  const pageRows = sortedCapabilities.slice(pageStart, pageStart + pageSize);

  const patchFilters = (patch: Partial<PortfolioFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
  };

  const scrollToRegister = () => {
    window.requestAnimationFrame(() => {
      registerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const patchAndScroll = (patch: Partial<PortfolioFilters>, shouldScroll = true) => {
    patchFilters(patch);
    if (shouldScroll) {
      scrollToRegister();
    }
  };

  const resetFilters = () => {
    setFilters(DEFAULT_PORTFOLIO_FILTERS);
    setPage(1);
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'code' || key === 'name' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 text-[#94A3B8] inline-block ml-1" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#1d70b8] inline-block ml-1" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#1d70b8] inline-block ml-1" aria-hidden="true" />
    );
  };

  const canExport = canRolePerform(activeRole, 'export_brief');

  const bannerImageKey = useMemo(
    () =>
      getBannerImageKeyForScope(
        filters.tlb !== 'all' ? filters.tlb : undefined,
        filters.domain !== 'all' ? filters.domain : undefined
      ),
    [filters.tlb, filters.domain]
  );

  const scopeTitle =
    filters.tlb !== 'all'
      ? `${filters.tlb} Cyber Assurance Portfolio`
      : filters.domain !== 'all'
        ? `${filters.domain} Domain Assurance Portfolio`
        : 'Defence Digital Capability Portfolio';

  const handleExportCsv = () => {
    const csv = exportSyntheticCapabilitiesCsv(sortedCapabilities);
    downloadTextFile(
      `caat-portfolio-${sortedCapabilities.length}-capabilities-${TODAY_ISO}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    const payload = {
      schema: 'uk.mod.sbd.caat-portfolio/1.0',
      generatedAt: TODAY_ISO,
      roleScope: activeRole,
      totalInDatabase: SYNTHETIC_CAPABILITIES.length,
      filteredCount: sortedCapabilities.length,
      summary,
      capabilities: sortedCapabilities,
    };
    downloadTextFile(
      `caat-portfolio-${sortedCapabilities.length}-capabilities-${TODAY_ISO}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
  };

  const driftTotal =
    summary.overdueControls +
    summary.staleEvidenceCount +
    summary.slaBreaches +
    summary.expiringExceptions;

  return (
    <div className="space-y-6">
      {/* Official UK MOD Defence Imagery Hero Banner + Mode & RBAC Strip */}
      <div className="border border-[#E2E6EC] bg-white">
        <DefenceImageBanner
          imageKey={bannerImageKey}
          className="border-0"
          eyebrow={
            <>
              <span className="font-mono font-semibold text-white whitespace-nowrap">
                OFFICIAL-SENSITIVE
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">JSP 440 Leaflet 5C &amp; JSP 604</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums whitespace-nowrap">
                {summary.capabilityCount.toLocaleString()} / {roleBaselineCapabilities.length.toLocaleString()} capabilities active
              </span>
            </>
          }
          title={scopeTitle}
          subtitle="Continuous Secure by Design maturity telemetry, live vulnerability burn-down, and RMADS estate transition driven by the 1,000-capability MOD synthetic assurance database."
          actions={
            <>
              <div
                className="inline-flex border border-white/35 bg-[#0E223D]/70 backdrop-blur-[2px]"
                role="tablist"
                aria-label="Dashboard scope mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={true}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white text-[#1d70b8] whitespace-nowrap shrink-0"
                >
                  <Database className="w-3.5 h-3.5" aria-hidden="true" />
                  Portfolio ({roleBaselineCapabilities.length.toLocaleString()})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  onClick={onSwitchToCapabilityDetail}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white/90 hover:text-white hover:bg-white/10 whitespace-nowrap shrink-0 max-w-[200px]"
                  title={`Inspect single capability: ${activeCapabilityName}`}
                >
                  <span className="truncate">Inspect Capability</span>
                </button>
              </div>

              {canExport && (
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 transition-colors whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                  Print Brief
                </button>
              )}
            </>
          }
        />

        {/* Active Role Perspective Bar */}
        <div className="px-6 py-3 bg-white border-t border-[#E2E6EC] flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 no-print">
          <div
            className="flex flex-wrap items-center gap-1.5 shrink-0"
            role="group"
            aria-label="RBAC perspective switcher"
          >
            <span className="text-xs font-medium text-[#64748B] mr-1 whitespace-nowrap">
              Active role:
            </span>
            {ROLE_ORDER.map((role) => {
              const selected = activeRole === role;
              return (
                <button
                  key={role}
                  type="button"
                  onClick={() => {
                    onChangeRole(role);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    selected
                      ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                      : 'bg-white text-[#475569] border-[#E2E6EC] hover:border-[#CBD3DE] hover:text-[#0b0c0c]'
                  }`}
                >
                  {ROLE_META[role].shortLabel}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-[#64748B] truncate min-w-0 xl:text-right">
            {ROLE_META[activeRole].focus}
          </p>
        </div>
      </div>

      {/* Supplier Scoped-Access Notice */}
      {activeRole === 'supplier' && (
        <div className="bg-white border border-[#CBD3DE] px-5 py-3 flex items-start gap-2.5">
          <Lock className="w-4 h-4 text-[#1d70b8] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs text-[#334155] leading-relaxed">
            <strong className="text-[#0b0c0c] font-semibold">
              Scoped External Partner View:
            </strong>{' '}
            Filtered under least-privilege RBAC to{' '}
            <span className="font-mono font-semibold tabular-nums">
              {roleBaselineCapabilities.length.toLocaleString()}
            </span>{' '}
            assigned partner-scoped capabilities (of {SYNTHETIC_CAPABILITIES.length.toLocaleString()} total in
            database). Internal MOD capabilities, SoA readiness balances, and residual risk registers are
            hidden.
          </div>
        </div>
      )}

      {/* Multi-Attribute Portfolio Filter Bar */}
      <section
        aria-label="Filter 1,000-capability portfolio database"
        className="bg-white border border-[#E2E6EC] px-5 py-3.5 space-y-2.5 no-print"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-[280px]">
            <Search
              className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => patchFilters({ search: e.target.value })}
              placeholder="Search code, capability, SRO, RMADS..."
              aria-label="Search capabilities database"
              className="w-full pl-8 pr-3 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
            />
          </div>

          <select
            value={filters.tlb}
            onChange={(e) => patchFilters({ tlb: e.target.value as CapabilityTlb | 'all' })}
            aria-label="Filter by TLB command"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          >
            <option value="all">All TLBs (6)</option>
            {CAPABILITY_TLBS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={filters.domain}
            onChange={(e) => patchFilters({ domain: e.target.value as CapabilityDomain | 'all' })}
            aria-label="Filter by operational domain"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          >
            <option value="all">All Domains</option>
            {CAPABILITY_DOMAINS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={filters.stage}
            onChange={(e) => patchFilters({ stage: e.target.value as LifecycleStage | 'all' })}
            aria-label="Filter by lifecycle stage"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          >
            <option value="all">All Stages</option>
            {LIFECYCLE_STAGES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={filters.migration}
            onChange={(e) => patchFilters({ migration: e.target.value as MigrationState | 'all' })}
            aria-label="Filter by RMADS migration state"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          >
            <option value="all">All Migration States</option>
            {MIGRATION_STATES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={filters.hosting}
            onChange={(e) => patchFilters({ hosting: e.target.value as HostingModel | 'all' })}
            aria-label="Filter by hosting model"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          >
            <option value="all">All Hosting</option>
            {HOSTING_MODELS.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>

          <select
            value={filters.classification}
            onChange={(e) =>
              patchFilters({ classification: e.target.value as ClassificationTier | 'all' })
            }
            aria-label="Filter by classification"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          >
            <option value="all">All Classifications</option>
            <option value="OFFICIAL">OFFICIAL</option>
            <option value="OFFICIAL-SENSITIVE">OFFICIAL-SENSITIVE</option>
          </select>

          <select
            value={filters.criticality}
            onChange={(e) =>
              patchFilters({ criticality: e.target.value as CapabilityCriticality | 'all' })
            }
            aria-label="Filter by mission criticality"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          >
            <option value="all">All Tiers</option>
            {CRITICALITY_TIERS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          {activeRole !== 'supplier' && (
            <select
              value={filters.readiness}
              onChange={(e) =>
                patchFilters({ readiness: e.target.value as SoaReadinessState | 'all' })
              }
              aria-label="Filter by SoA readiness"
              className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
            >
              <option value="all">All SoA States</option>
              {READINESS_STATES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E6EC] text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#475569] tabular-nums">
            <span>
              Showing{' '}
              <strong className="text-[#0b0c0c] font-semibold">
                {summary.capabilityCount.toLocaleString()}
              </strong>{' '}
              of {roleBaselineCapabilities.length.toLocaleString()} capabilities
            </span>
            <span className="text-[#CBD3DE]" aria-hidden="true">|</span>
            <span>SIEM {summary.siemConnectedPct}%</span>
            <span>CI/CD Gates {summary.ciCdIntegratedPct}%</span>
            <span>DCPP Verified {summary.dcppVerifiedPct}%</span>
            <span>CAAT Transitioned {summary.caatTransitionedPct}%</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {filters.tlb !== 'all' && (
              <button
                type="button"
                onClick={() => onOpenTlbDetail(filters.tlb as CapabilityTlb)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1d70b8] border border-[#CBD3DE] bg-white hover:bg-[#f4f8fb] whitespace-nowrap"
              >
                Open {filters.tlb} details
                <ArrowRight className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1d70b8] bg-[#f4f8fb] hover:bg-[#E2E8F0] whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Reset filters ({activeFilterCount})
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Proactive Estate Drift Alert Strip (non-supplier roles) */}
      {activeRole !== 'supplier' && driftTotal > 0 && (
        <div
          aria-label="Estate assurance drift alerts"
          className="bg-white border border-[#E2E6EC] px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#B45309]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Estate Drift Flags
            </span>
            <button
              type="button"
              onClick={() => {
                const next = !filters.onlyOverdue;
                patchAndScroll({ onlyOverdue: next }, next);
              }}
              aria-pressed={filters.onlyOverdue}
              className={`hover:underline font-medium tabular-nums whitespace-nowrap ${
                filters.onlyOverdue ? 'text-[#d4351c] underline' : 'text-[#d4351c]'
              }`}
            >
              {summary.overdueControls.toLocaleString()} overdue controls
              {filters.onlyOverdue ? ' (filtered)' : ''}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !filters.onlyStaleEvidence;
                patchAndScroll({ onlyStaleEvidence: next }, next);
              }}
              aria-pressed={filters.onlyStaleEvidence}
              className={`hover:underline tabular-nums whitespace-nowrap ${
                filters.onlyStaleEvidence
                  ? 'text-[#1d70b8] font-semibold underline'
                  : 'text-[#475569] hover:text-[#0b0c0c]'
              }`}
            >
              · {summary.staleEvidenceCount.toLocaleString()} evidence items &gt;60d old
              {filters.onlyStaleEvidence ? ' (filtered)' : ''}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !filters.onlySlaBreach;
                patchAndScroll({ onlySlaBreach: next }, next);
              }}
              aria-pressed={filters.onlySlaBreach}
              className={`hover:underline font-medium tabular-nums whitespace-nowrap ${
                filters.onlySlaBreach ? 'text-[#d4351c] underline' : 'text-[#d4351c]'
              }`}
            >
              · {summary.slaBreaches.toLocaleString()} High/Crit SLA breaches
              {filters.onlySlaBreach ? ' (filtered)' : ''}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !filters.onlyExpiringWaivers;
                patchAndScroll({ onlyExpiringWaivers: next }, next);
              }}
              aria-pressed={filters.onlyExpiringWaivers}
              className={`hover:underline font-medium tabular-nums whitespace-nowrap ${
                filters.onlyExpiringWaivers ? 'text-[#B45309] underline' : 'text-[#B45309]'
              }`}
            >
              · {summary.expiringExceptions.toLocaleString()} waivers expiring ≤14d
              {filters.onlyExpiringWaivers ? ' (filtered)' : ''}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const activating = filters.readiness !== 'Remediation Required';
              patchAndScroll(
                {
                  readiness: activating ? 'Remediation Required' : 'all',
                },
                activating
              );
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1d70b8] hover:underline whitespace-nowrap shrink-0"
          >
            {filters.readiness === 'Remediation Required'
              ? 'Show all readiness states'
              : `Focus ${summary.remediationCount.toLocaleString()} remediation capabilities`}
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 4-Column Executive KPI Strip */}
      <section
        aria-label="Portfolio assurance metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-[#E2E6EC] divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6EC]"
      >
        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">
            {activeRole === 'supplier' ? 'Scoped Mean Maturity' : 'Estate Mean Maturity'}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {summary.meanMaturity.toFixed(2)}
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              / {summary.meanTarget.toFixed(2)} target
            </span>
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-xs tabular-nums">
            {summary.quarterDelta >= 0 ? (
              <TrendingUp className="w-3.5 h-3.5 text-[#00703c]" aria-hidden="true" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5 text-[#d4351c]" aria-hidden="true" />
            )}
            <span
              className={
                summary.quarterDelta >= 0
                  ? 'text-[#00703c] font-medium'
                  : 'text-[#d4351c] font-medium'
              }
            >
              {summary.quarterDelta >= 0 ? '+' : ''}
              {summary.quarterDelta.toFixed(2)} QoQ
            </span>
            <span className="text-[#64748B]">· Gap {summary.gapToTarget.toFixed(2)}</span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">
            Open Critical &amp; High Findings
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {summary.openCriticalHigh.toLocaleString()}
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              MTTR {summary.avgMttrDays.toFixed(1)}d
            </span>
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-xs tabular-nums">
            <span
              className={
                summary.slaBreaches > 0
                  ? 'text-[#d4351c] font-medium'
                  : 'text-[#00703c] font-medium'
              }
            >
              {summary.openCritical.toLocaleString()} crit · {summary.openHigh.toLocaleString()} high
            </span>
            <span className="text-[#64748B]" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                const next = !filters.onlySlaBreach;
                patchAndScroll({ onlySlaBreach: next }, next);
              }}
              aria-pressed={filters.onlySlaBreach}
              className={`hover:underline whitespace-nowrap ${
                filters.onlySlaBreach
                  ? 'text-[#d4351c] font-semibold underline'
                  : 'text-[#1d70b8] font-medium'
              }`}
            >
              {summary.slaBreaches.toLocaleString()} SLA breaches
            </button>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">
            Real-Time Control Compliance
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {summary.compliancePercent}%
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              {summary.compliantControls.toLocaleString()}/{summary.totalControls.toLocaleString()}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums text-[#64748B] whitespace-nowrap">
            <button
              type="button"
              onClick={() => {
                const next = !filters.onlyOverdue;
                patchAndScroll({ onlyOverdue: next }, next);
              }}
              aria-pressed={filters.onlyOverdue}
              className={`hover:underline ${
                summary.overdueControls > 0
                  ? filters.onlyOverdue
                    ? 'text-[#d4351c] font-semibold underline'
                    : 'text-[#d4351c] font-medium'
                  : 'text-[#475569]'
              }`}
            >
              {summary.overdueControls.toLocaleString()} overdue
            </button>
            <span aria-hidden="true">·</span>
            <span>{summary.actionNeededControls.toLocaleString()} action</span>
            <span aria-hidden="true">·</span>
            <span>{summary.inReviewControls.toLocaleString()} review</span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">
            Living SoA Readiness Mix
          </div>
          {activeRole === 'supplier' ? (
            <>
              <div className="mt-2 text-sm font-semibold text-[#64748B]">
                Restricted (SRO / Internal)
              </div>
              <div className="mt-2 text-xs text-[#64748B]">
                Partner package submission scope only
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                <button
                  type="button"
                  onClick={() => {
                    const next = filters.readiness !== 'Ready for SRO Sign-Off';
                    patchAndScroll(
                      { readiness: next ? 'Ready for SRO Sign-Off' : 'all' },
                      next
                    );
                  }}
                  aria-pressed={filters.readiness === 'Ready for SRO Sign-Off'}
                  className="text-[28px] font-bold tracking-tight text-[#00703c] hover:underline leading-none"
                  title="Filter register to capabilities ready for SRO sign-off"
                >
                  {summary.readyCount.toLocaleString()}
                </button>
                <span className="text-xs text-[#64748B] font-mono">
                  ready ({summary.capabilityCount > 0 ? Math.round((summary.readyCount / summary.capabilityCount) * 100) : 0}%)
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-xs tabular-nums">
                <button
                  type="button"
                  onClick={() => {
                    const next = filters.readiness !== 'Pending Assurance Review';
                    patchAndScroll(
                      { readiness: next ? 'Pending Assurance Review' : 'all' },
                      next
                    );
                  }}
                  aria-pressed={filters.readiness === 'Pending Assurance Review'}
                  className={`text-[#1d70b8] font-medium hover:underline ${
                    filters.readiness === 'Pending Assurance Review' ? 'underline font-semibold' : ''
                  }`}
                >
                  {summary.pendingCount.toLocaleString()} review
                </button>
                <span className="text-[#64748B]" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    const next = filters.readiness !== 'Remediation Required';
                    patchAndScroll(
                      { readiness: next ? 'Remediation Required' : 'all' },
                      next
                    );
                  }}
                  aria-pressed={filters.readiness === 'Remediation Required'}
                  className={`text-[#B45309] font-medium hover:underline ${
                    filters.readiness === 'Remediation Required' ? 'underline font-semibold' : ''
                  }`}
                >
                  {summary.remediationCount.toLocaleString()} remediation
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Two-Column Analytical Charts Row */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        {/* Maturity Scores Visualisation */}
        <section className="bg-white border border-[#E2E6EC] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#0b0c0c] truncate">
                MOD Secure by Design Maturity
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5 truncate tabular-nums">
                {getMaturityLabel(summary.meanMaturity)} · Mean across{' '}
                {summary.capabilityCount.toLocaleString()} capabilities
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0 no-print">
              <button
                type="button"
                onClick={() => setChartMode('radar')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border whitespace-nowrap shrink-0 ${
                  chartMode === 'radar'
                    ? 'bg-[#f4f8fb] text-[#1d70b8] border-[#1d70b8]'
                    : 'bg-white text-[#475569] border-[#E2E6EC] hover:text-[#0b0c0c]'
                }`}
              >
                <RadarIcon className="w-3.5 h-3.5" aria-hidden="true" />
                Radar
              </button>
              <button
                type="button"
                onClick={() => setChartMode('bar')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border whitespace-nowrap shrink-0 ${
                  chartMode === 'bar'
                    ? 'bg-[#f4f8fb] text-[#1d70b8] border-[#1d70b8]'
                    : 'bg-white text-[#475569] border-[#E2E6EC] hover:text-[#0b0c0c]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                Bar Gap
              </button>
            </div>
          </div>

          <div className="p-5 flex-1 min-h-[295px]">
            <ResponsiveContainer width="100%" height={280}>
              {chartMode === 'radar' ? (
                <RadarChart data={principlePoints} outerRadius="72%">
                  <PolarGrid stroke="#E2E6EC" />
                  <PolarAngleAxis
                    dataKey="short"
                    tick={{ fill: '#334155', fontSize: 11, fontWeight: 500 }}
                  />
                  <PolarRadiusAxis
                    angle={90}
                    domain={[0, 5]}
                    tickCount={6}
                    tick={{ fill: '#64748B', fontSize: 10 }}
                  />
                  <Radar
                    name="Target Level"
                    dataKey="target"
                    stroke="#64748B"
                    strokeDasharray="4 4"
                    fill="transparent"
                    strokeWidth={1.5}
                  />
                  <Radar
                    name="Prior Quarter"
                    dataKey="prior"
                    stroke="#94A3B8"
                    fill="#94A3B8"
                    fillOpacity={0.08}
                    strokeWidth={1}
                  />
                  <Radar
                    name="Current Mean"
                    dataKey="current"
                    stroke="#1d70b8"
                    fill="#1d70b8"
                    fillOpacity={0.22}
                    strokeWidth={2}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD3DE',
                      fontSize: '12px',
                    }}
                  />
                </RadarChart>
              ) : (
                <BarChart
                  data={principlePoints}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" domain={[0, 5]} tick={{ fill: '#64748B', fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="short"
                    width={92}
                    tick={{ fill: '#334155', fontSize: 11 }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD3DE',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="prior" name="Prior Quarter" fill="#CBD3DE" barSize={8} />
                  <Bar dataKey="current" name="Current Mean" fill="#1d70b8" barSize={10} />
                  <Bar dataKey="target" name="Target Level" fill="#64748B" barSize={6} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          <div className="px-5 py-3 border-t border-[#E2E6EC] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-[#475569]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-[#1d70b8] inline-block" />
                Current
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t border-dashed border-[#64748B] inline-block" />
                Target
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-[#CBD3DE] inline-block" />
                Prior Qtr
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowQuarterlyDiff((prev) => !prev)}
              className="text-xs font-medium text-[#1d70b8] hover:underline no-print"
            >
              {showQuarterlyDiff ? 'Hide Quarterly Diff' : 'Show Quarterly Diff'}
            </button>
          </div>

          {showQuarterlyDiff && (
            <div className="border-t border-[#E2E6EC] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-[#475569]">
                    <th className="py-2 px-4 font-semibold">Principle</th>
                    <th className="py-2 px-3 font-semibold text-right">Prior</th>
                    <th className="py-2 px-3 font-semibold text-right">Current</th>
                    <th className="py-2 px-3 font-semibold text-right">Target</th>
                    <th className="py-2 px-4 font-semibold text-right">QoQ Δ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC] tabular-nums">
                  {principlePoints.map((row) => (
                    <tr key={row.id}>
                      <td className="py-1.5 px-4 text-[#0b0c0c] font-medium">
                        P{row.number} · {row.short}
                      </td>
                      <td className="py-1.5 px-3 text-right text-[#64748B]">
                        {row.prior.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-3 text-right font-semibold text-[#0b0c0c]">
                        {row.current.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-3 text-right text-[#475569]">
                        {row.target.toFixed(2)}
                      </td>
                      <td
                        className={`py-1.5 px-4 text-right font-medium ${
                          row.delta >= 0 ? 'text-[#00703c]' : 'text-[#d4351c]'
                        }`}
                      >
                        {row.delta >= 0 ? '+' : ''}
                        {row.delta.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Vulnerability Trends Visualisation */}
        <section className="bg-white border border-[#E2E6EC] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#0b0c0c] truncate">
                Identified Vulnerability Trends
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5 tabular-nums truncate">
                {vulnChartMode === 'severity'
                  ? `Backlog · MTTR ${vulnData.latestMttr.toFixed(1)}d`
                  : 'New vs remediated velocity'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 no-print">
              <div className="flex items-center border border-[#E2E6EC]">
                <button
                  type="button"
                  onClick={() => setVulnChartMode('severity')}
                  className={`px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                    vulnChartMode === 'severity'
                      ? 'bg-[#f4f8fb] text-[#1d70b8]'
                      : 'bg-white text-[#475569]'
                  }`}
                >
                  Severity
                </button>
                <button
                  type="button"
                  onClick={() => setVulnChartMode('burndown')}
                  className={`px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                    vulnChartMode === 'burndown'
                      ? 'bg-[#f4f8fb] text-[#1d70b8]'
                      : 'bg-white text-[#475569]'
                  }`}
                >
                  Burn-Down
                </button>
              </div>
              <div
                className="flex items-center border border-[#E2E6EC]"
                role="group"
                aria-label="Time window"
              >
                {(['30D', '90D', '6M', '1Y'] as TimeRange[]).map((range) => (
                  <button
                    key={range}
                    type="button"
                    onClick={() => setTimeRange(range)}
                    className={`px-2 py-1 text-[11px] font-mono font-medium whitespace-nowrap ${
                      timeRange === range
                        ? 'bg-[#1d70b8] text-white'
                        : 'bg-white text-[#475569] hover:text-[#0b0c0c]'
                    }`}
                  >
                    {range}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="p-5 flex-1 min-h-[295px]">
            <ResponsiveContainer width="100%" height={280}>
              {vulnChartMode === 'severity' ? (
                <AreaChart
                  data={vulnData.points}
                  margin={{ top: 8, right: 12, left: -2, bottom: 0 }}
                >
                  <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#64748B', fontSize: 11 }} />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD3DE',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="low"
                    stackId="1"
                    name="Low"
                    stroke="#94A3B8"
                    fill="#CBD3DE"
                    fillOpacity={0.55}
                  />
                  <Area
                    type="monotone"
                    dataKey="medium"
                    stackId="1"
                    name="Medium"
                    stroke="#64748B"
                    fill="#94A3B8"
                    fillOpacity={0.55}
                  />
                  <Area
                    type="monotone"
                    dataKey="high"
                    stackId="1"
                    name="High"
                    stroke="#B45309"
                    fill="#F59E0B"
                    fillOpacity={0.45}
                  />
                  <Area
                    type="monotone"
                    dataKey="critical"
                    stackId="1"
                    name="Critical"
                    stroke="#d4351c"
                    fill="#DC2626"
                    fillOpacity={0.55}
                  />
                </AreaChart>
              ) : (
                <BarChart
                  data={vulnData.points}
                  margin={{ top: 8, right: 12, left: -2, bottom: 0 }}
                >
                  <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#64748B', fontSize: 11 }} />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD3DE',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="newFindings" name="New Detected" fill="#B45309" barSize={14} />
                  <Bar dataKey="remediated" name="Remediated" fill="#00703c" barSize={14} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          <div className="px-5 py-3 border-t border-[#E2E6EC] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-[#475569]">
              {vulnChartMode === 'severity' ? (
                <>
                  <span className="text-[#d4351c] font-medium">Critical</span>
                  <span className="text-[#B45309] font-medium">High</span>
                  <span className="text-[#475569]">Medium</span>
                  <span className="text-[#64748B]">Low</span>
                </>
              ) : (
                <>
                  <span className="text-[#B45309] font-medium">New Detected</span>
                  <span className="text-[#00703c] font-medium">Remediated</span>
                </>
              )}
            </div>
            <span className="text-[#64748B] tabular-nums font-mono text-[11px]">
              Δ Crit/High ({timeRange}): {vulnData.deltaCriticalHigh > 0 ? '+' : ''}
              {vulnData.deltaCriticalHigh.toLocaleString()}
            </span>
          </div>
        </section>
      </div>

      {/* Top-Level Budget (TLB) Visual Breakdown with Official UK MOD Defence Imagery */}
      <section aria-label="Assurance by UK MOD Command / TLB" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              Assurance Posture by Command (TLB)
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Select any Top-Level Budget to open its dedicated command assurance detail view.
            </p>
          </div>
          {filters.tlb !== 'all' && (
            <div className="flex items-center gap-3 no-print">
              <button
                type="button"
                onClick={() => onOpenTlbDetail(filters.tlb as CapabilityTlb)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1d70b8] hover:underline"
              >
                Open {filters.tlb} detail
                <ArrowRight className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => patchFilters({ tlb: 'all' })}
                className="text-xs text-[#64748B] hover:text-[#0b0c0c] hover:underline"
              >
                Clear inline filter
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          {tlbBreakdown.map((row) => {
            const selected = filters.tlb === row.tlb;
            return (
              <button
                key={row.tlb}
                type="button"
                onClick={() => onOpenTlbDetail(row.tlb)}
                aria-label={`Open ${row.tlb} assurance details (${row.count.toLocaleString()} capabilities)`}
                className={`group text-left bg-white border transition-colors flex flex-col overflow-hidden cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1d70b8] focus:ring-offset-1 ${
                  selected
                    ? 'border-[#1d70b8] ring-1 ring-[#1d70b8]'
                    : 'border-[#E2E6EC] hover:border-[#1d70b8]'
                }`}
              >
                <DefenceThumbnail imageKey={row.imageKey} label={row.tlb} className="h-24" />
                <div className="p-3 flex-1 flex flex-col justify-between gap-1.5 tabular-nums w-full">
                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-[17px] font-bold text-[#0b0c0c] leading-none">
                        {row.count.toLocaleString()}
                      </span>
                      <span className="text-[10.5px] font-mono text-[#64748B] whitespace-nowrap">
                        capabilities
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11.5px] text-[#475569]">
                      <span>Mat {row.meanMaturity.toFixed(2)}</span>
                      <span className="font-medium text-[#0b0c0c]">{row.compliancePercent}%</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#64748B] pt-1 border-t border-[#F1F5F9]">
                      <span>{row.openCriticalHigh.toLocaleString()} C/H</span>
                      <span>{row.caatNativeOrMigratedPct}% CAAT</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#1d70b8] pt-1.5 mt-0.5 border-t border-[#E2E6EC] group-hover:underline">
                    <span>View details</span>
                    <ArrowRight
                      className="w-3 h-3 transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* RMADS -> CAAT Estate Transition Progress Strip */}
      <section className="bg-white border border-[#E2E6EC] px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              RMADS → CAAT Estate Transition Distribution
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5 tabular-nums">
              {summary.caatTransitionedPct}% of filtered estate operating on continuous CAAT assessments. Click any cohort to filter.
            </p>
          </div>
          {filters.migration !== 'all' && (
            <button
              type="button"
              onClick={() => patchFilters({ migration: 'all' })}
              className="text-xs font-medium text-[#1d70b8] hover:underline no-print"
            >
              Show all states
            </button>
          )}
        </div>

        {/* Segmented flat bar */}
        <div className="w-full h-3 bg-[#E2E6EC] flex overflow-hidden" role="img" aria-label="RMADS to CAAT transition bar">
          {migrationBreakdown.map((seg) =>
            seg.count > 0 ? (
              <button
                key={seg.state}
                type="button"
                title={`${seg.state}: ${seg.count} capabilities (${seg.percent}%)`}
                onClick={() =>
                  patchFilters({
                    migration: filters.migration === seg.state ? 'all' : seg.state,
                  })
                }
                style={{ width: `${(seg.count / Math.max(1, summary.capabilityCount)) * 100}%` }}
                className={`${MIGRATION_SEGMENT_COLORS[seg.state]} h-full transition-opacity hover:opacity-85`}
                aria-label={`Filter by ${seg.state} (${seg.count} capabilities)`}
              />
            ) : null
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          {migrationBreakdown.map((seg) => {
            const active = filters.migration === seg.state;
            return (
              <button
                key={seg.state}
                type="button"
                onClick={() =>
                  patchFilters({ migration: active ? 'all' : seg.state })
                }
                className={`text-left px-3 py-2 border transition-colors tabular-nums ${
                  active
                    ? 'border-[#1d70b8] bg-[#f4f8fb]'
                    : 'border-[#E2E6EC] bg-[#f3f2f1]/60 hover:border-[#CBD3DE]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-medium text-[#0b0c0c]">
                  <span
                    className={`w-2.5 h-2.5 shrink-0 ${MIGRATION_SEGMENT_COLORS[seg.state]}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{seg.state}</span>
                </div>
                <div className="mt-1 flex items-baseline justify-between text-xs text-[#475569]">
                  <span className="font-mono font-semibold text-[#0b0c0c]">
                    {seg.count.toLocaleString()} ({seg.percent}%)
                  </span>
                  <span className="text-[11px] text-[#64748B]">
                    Avg L{seg.meanMaturity.toFixed(2)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Paginated, Sortable 1,000-Capability Database Table */}
      <section ref={registerRef} className="bg-white border border-[#E2E6EC] scroll-mt-20">
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              Defence Capabilities Assurance Register ({sortedCapabilities.length.toLocaleString()} records)
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Select any Command to open its TLB assurance view, or click a capability name / Inspect to open its 14-control Secure by Design workspace.
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0 no-print">
            <label htmlFor="page-size-select" className="text-xs text-[#64748B] whitespace-nowrap">
              Rows:
            </label>
            <select
              id="page-size-select"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) as 15 | 25 | 50);
                setPage(1);
              }}
              className="px-2 py-1.5 text-xs font-mono text-[#0b0c0c] bg-white border border-[#CBD3DE]"
            >
              <option value={15}>15</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>

            {canExport && (
              <>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  JSON
                </button>
              </>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-[11px] text-[#475569]">
                <th className="py-2.5 pl-4 pr-2 font-semibold whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('code')}
                    className="inline-flex items-center hover:text-[#0b0c0c]"
                  >
                    Code {renderSortIcon('code')}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-semibold min-w-[185px]">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center hover:text-[#0b0c0c]"
                  >
                    Capability &amp; Attributes {renderSortIcon('name')}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Command</th>
                <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Migration</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('overallMaturity')}
                    className="inline-flex items-center hover:text-[#0b0c0c]"
                  >
                    Maturity {renderSortIcon('overallMaturity')}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('compliancePercent')}
                    className="inline-flex items-center hover:text-[#0b0c0c]"
                  >
                    Comp. {renderSortIcon('compliancePercent')}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('openCH')}
                    className="inline-flex items-center hover:text-[#0b0c0c]"
                  >
                    C / H {renderSortIcon('openCH')}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('mttrDays')}
                    className="inline-flex items-center hover:text-[#0b0c0c]"
                  >
                    MTTR {renderSortIcon('mttrDays')}
                  </button>
                </th>
                {activeRole !== 'supplier' && (
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('soaReadiness')}
                      className="inline-flex items-center hover:text-[#0b0c0c]"
                    >
                      SoA {renderSortIcon('soaReadiness')}
                    </button>
                  </th>
                )}
                <th className="py-2.5 pl-2 pr-4 font-semibold text-right whitespace-nowrap no-print">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6EC] tabular-nums">
              {pageRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={activeRole !== 'supplier' ? 10 : 9}
                    className="py-12 px-6 text-center text-sm text-[#64748B]"
                  >
                    No capabilities match the current filter combination.{' '}
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="text-[#1d70b8] font-medium hover:underline ml-1"
                    >
                      Reset all filters
                    </button>
                  </td>
                </tr>
              ) : (
                pageRows.map((cap) => {
                  const isActive = cap.id === activeCapabilityId;
                  const openCH = cap.openCritical + cap.openHigh;
                  return (
                    <tr
                      key={cap.id}
                      className={`hover:bg-[#f3f2f1] transition-colors ${
                        isActive ? 'bg-[#f4f8fb]/55' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2 font-mono text-[11.5px] font-semibold text-[#1d70b8] whitespace-nowrap align-top">
                        <div>{cap.code}</div>
                        <div className="text-[10px] font-normal text-[#64748B] mt-0.5">
                          {cap.classification === 'OFFICIAL-SENSITIVE' ? 'OFF-SENS' : 'OFFICIAL'}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 align-top max-w-[240px]">
                        <button
                          type="button"
                          onClick={() => onInspectCapability(cap)}
                          className="text-left font-medium text-[#0b0c0c] hover:text-[#1d70b8] hover:underline leading-snug truncate block w-full"
                          title={cap.name}
                        >
                          {cap.name}
                        </button>
                        <div className="text-[10.5px] text-[#64748B] mt-0.5 truncate">
                          {cap.hostingModel} · {cap.lifecycleStage} · {cap.sroName}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap align-top">
                        <button
                          type="button"
                          onClick={() => onOpenTlbDetail(cap.tlb)}
                          aria-label={`Open ${cap.tlb} assurance details`}
                          className="text-left text-[#1d70b8] font-medium hover:underline block"
                        >
                          {cap.tlb}
                        </button>
                        <div className="text-[10.5px] text-[#64748B]">{cap.domain}</div>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap align-top">
                        <div className="text-[#334155]">{cap.migrationState}</div>
                        <div className="text-[10px] font-mono text-[#64748B]">
                          {cap.legacyRmadsId}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right whitespace-nowrap align-top font-mono">
                        <span className="font-semibold text-[#0b0c0c]">
                          {cap.overallMaturity.toFixed(2)}
                        </span>
                        <span className="text-[10.5px] text-[#64748B]">
                          /{cap.targetMaturity.toFixed(1)}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right whitespace-nowrap align-top font-mono">
                        <div className="font-medium text-[#0b0c0c]">{cap.compliancePercent}%</div>
                        {cap.overdueControls > 0 && (
                          <div className="text-[10px] text-[#d4351c]">
                            {cap.overdueControls} overdue
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right whitespace-nowrap align-top font-mono">
                        <span
                          className={
                            cap.openCritical > 0
                              ? 'font-semibold text-[#d4351c]'
                              : openCH > 0
                                ? 'font-medium text-[#B45309]'
                                : 'text-[#00703c]'
                          }
                        >
                          {cap.openCritical}/{cap.openHigh}
                        </span>
                        {cap.slaBreaches > 0 && (
                          <div className="text-[10px] text-[#d4351c]">
                            {cap.slaBreaches} SLA
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right whitespace-nowrap align-top font-mono text-[#334155]">
                        {cap.mttrDays.toFixed(1)}d
                      </td>
                      {activeRole !== 'supplier' && (
                        <td className="py-2.5 px-2 whitespace-nowrap align-top text-[11.5px]">
                          <span className={getReadinessClass(cap.soaReadiness)}>
                            {getShortReadiness(cap.soaReadiness)}
                          </span>
                          <div className="text-[10px] text-[#64748B] font-mono">
                            {cap.lastSoaQuarter}
                          </div>
                        </td>
                      )}
                      <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap align-top no-print">
                        <button
                          type="button"
                          onClick={() => onInspectCapability(cap)}
                          aria-label={`Inspect ${cap.code} ${cap.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium text-[#1d70b8] bg-white border border-[#CBD3DE] hover:bg-[#f4f8fb] transition-colors whitespace-nowrap"
                        >
                          Inspect
                          <ArrowRight className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-6 py-3 bg-[#f3f2f1] border-t border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#475569] tabular-nums no-print">
          <div>
            {sortedCapabilities.length === 0
              ? '0 results'
              : `Showing ${(pageStart + 1).toLocaleString()}–${Math.min(
                  pageStart + pageSize,
                  sortedCapabilities.length
                ).toLocaleString()} of ${sortedCapabilities.length.toLocaleString()} capabilities`}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage(1)}
              disabled={safePage <= 1}
              className="px-2 py-1 border border-[#CBD3DE] bg-white text-[#0b0c0c] hover:bg-[#f4f8fb] disabled:opacity-45 disabled:hover:bg-white"
            >
              First
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              aria-label="Previous page"
              className="inline-flex items-center gap-0.5 px-2.5 py-1 border border-[#CBD3DE] bg-white text-[#0b0c0c] hover:bg-[#f4f8fb] disabled:opacity-45 disabled:hover:bg-white"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Prev
            </button>
            <span className="px-2.5 py-1 font-mono text-xs text-[#0b0c0c]">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              aria-label="Next page"
              className="inline-flex items-center gap-0.5 px-2.5 py-1 border border-[#CBD3DE] bg-white text-[#0b0c0c] hover:bg-[#f4f8fb] disabled:opacity-45 disabled:hover:bg-white"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setPage(totalPages)}
              disabled={safePage >= totalPages}
              className="px-2 py-1 border border-[#CBD3DE] bg-white text-[#0b0c0c] hover:bg-[#f4f8fb] disabled:opacity-45 disabled:hover:bg-white"
            >
              Last
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
