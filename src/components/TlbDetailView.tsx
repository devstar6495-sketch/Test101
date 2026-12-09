import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  ChevronLeft,
  ChevronRight,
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
import { getBannerImageKeyForScope, TLB_THUMBNAIL_KEY } from '../data/defenceImagery';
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
  CRITICALITY_TIERS,
  DEFAULT_PORTFOLIO_FILTERS,
  exportSyntheticCapabilitiesCsv,
  filterSyntheticCapabilities,
  getPriorityAttentionCapabilities,
  HOSTING_MODELS,
  LIFECYCLE_STAGES,
  MIGRATION_STATES,
  READINESS_STATES,
  SYNTHETIC_CAPABILITIES,
  TLB_PROFILES,
} from '../data/syntheticCapabilitiesDb';
import {
  CapabilityCriticality,
  CapabilityDomain,
  CapabilityTlb,
  HostingModel,
  LifecycleStage,
  MigrationState,
  PortfolioFilters,
  SoaReadinessState,
  StakeholderRole,
  SyntheticCapabilityRecord,
  TimeRange,
} from '../types/caat';
import { canRolePerform, getMaturityLabel, roundTo } from '../utils/maturityCalc';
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

interface TlbDetailViewProps {
  tlb: CapabilityTlb;
  activeRole: StakeholderRole;
  onChangeRole: (role: StakeholderRole) => void;
  activeCapabilityId: string;
  onSelectTlb: (tlb: CapabilityTlb) => void;
  onBackToPortfolio: () => void;
  onInspectCapability: (capability: SyntheticCapabilityRecord) => void;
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

export const TlbDetailView: React.FC<TlbDetailViewProps> = ({
  tlb,
  activeRole,
  onChangeRole,
  activeCapabilityId,
  onSelectTlb,
  onBackToPortfolio,
  onInspectCapability,
}) => {
  const registerRef = useRef<HTMLElement | null>(null);

  const [localFilters, setLocalFilters] = useState<Omit<PortfolioFilters, 'tlb'>>(() => {
    const { tlb: _ignored, ...rest } = DEFAULT_PORTFOLIO_FILTERS;
    return rest;
  });
  const [selectedSro, setSelectedSro] = useState<string>('all');
  const [chartMode, setChartMode] = useState<'radar' | 'bar'>('radar');
  const [vulnChartMode, setVulnChartMode] = useState<'severity' | 'burndown'>('severity');
  const [timeRange, setTimeRange] = useState<TimeRange>('6M');
  const [showDiffTable, setShowDiffTable] = useState(false);

  const [sortKey, setSortKey] = useState<SortKey>('overallMaturity');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<15 | 25 | 50>(15);

  const profile = TLB_PROFILES[tlb];
  const bannerImageKey = getBannerImageKeyForScope(tlb);
  const canExport = canRolePerform(activeRole, 'export_brief');

  // Role-scoped overall MOD estate baseline for side-by-side benchmarking
  const estateBaseline = useMemo(
    () =>
      activeRole === 'supplier'
        ? SYNTHETIC_CAPABILITIES.filter((c) => c.supplierScoped)
        : SYNTHETIC_CAPABILITIES,
    [activeRole]
  );

  const estateSummary = useMemo(
    () => aggregatePortfolioSummary(estateBaseline),
    [estateBaseline]
  );

  const estatePrinciples = useMemo(
    () => aggregatePortfolioPrinciples(estateBaseline),
    [estateBaseline]
  );

  // Full capabilities belonging to this TLB (within role scope)
  const tlbAllCapabilities = useMemo(
    () => estateBaseline.filter((c) => c.tlb === tlb),
    [estateBaseline, tlb]
  );

  const tlbSummary = useMemo(
    () => aggregatePortfolioSummary(tlbAllCapabilities),
    [tlbAllCapabilities]
  );

  // Sub-filtered capabilities inside this TLB register
  const filteredCapabilities = useMemo(() => {
    const base = filterSyntheticCapabilities(
      tlbAllCapabilities,
      { ...localFilters, tlb },
      activeRole
    );
    if (selectedSro === 'all') return base;
    return base.filter((c) => c.sroName === selectedSro);
  }, [tlbAllCapabilities, localFilters, tlb, activeRole, selectedSro]);

  const activeSubFilterCount = useMemo(() => {
    let n = 0;
    if (localFilters.search.trim()) n += 1;
    if (localFilters.domain !== 'all') n += 1;
    if (localFilters.stage !== 'all') n += 1;
    if (localFilters.migration !== 'all') n += 1;
    if (localFilters.classification !== 'all') n += 1;
    if (localFilters.readiness !== 'all') n += 1;
    if (localFilters.hosting !== 'all') n += 1;
    if (localFilters.criticality !== 'all') n += 1;
    if (localFilters.onlySlaBreach) n += 1;
    if (localFilters.onlyOverdue) n += 1;
    if (localFilters.onlyStaleEvidence) n += 1;
    if (localFilters.onlyExpiringWaivers) n += 1;
    if (selectedSro !== 'all') n += 1;
    return n;
  }, [localFilters, selectedSro]);

  const principleComparison = useMemo(() => {
    const tlbPts = aggregatePortfolioPrinciples(tlbAllCapabilities);
    return tlbPts.map((pt, idx) => ({
      ...pt,
      estate: estatePrinciples[idx]?.current ?? 0,
      vsEstate: roundTo(pt.current - (estatePrinciples[idx]?.current ?? 0), 2),
    }));
  }, [tlbAllCapabilities, estatePrinciples]);

  const vulnData = useMemo(
    () => aggregatePortfolioVulnerabilitySeries(tlbAllCapabilities, timeRange),
    [tlbAllCapabilities, timeRange]
  );

  const domainBreakdown = useMemo(
    () => aggregateAttributeBreakdown(tlbAllCapabilities, CAPABILITY_DOMAINS, (c) => c.domain),
    [tlbAllCapabilities]
  );

  const hostingBreakdown = useMemo(
    () => aggregateAttributeBreakdown(tlbAllCapabilities, HOSTING_MODELS, (c) => c.hostingModel),
    [tlbAllCapabilities]
  );

  const migrationBreakdown = useMemo(
    () => aggregateMigrationBreakdown(tlbAllCapabilities),
    [tlbAllCapabilities]
  );

  const sroRoster = useMemo(
    () => aggregateSroBreakdown(tlbAllCapabilities, 6),
    [tlbAllCapabilities]
  );

  const priorityCapabilities = useMemo(
    () => getPriorityAttentionCapabilities(tlbAllCapabilities, 5),
    [tlbAllCapabilities]
  );

  const siblingTlbs = useMemo(
    () => aggregateTlbBreakdown(estateBaseline),
    [estateBaseline]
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

  const scrollToRegister = () => {
    registerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const patchLocalFilters = (
    patch: Partial<Omit<PortfolioFilters, 'tlb'>>,
    shouldScroll = false
  ) => {
    setLocalFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
    if (shouldScroll) {
      scrollToRegister();
    }
  };

  const resetLocalFilters = () => {
    const { tlb: _ignored, ...rest } = DEFAULT_PORTFOLIO_FILTERS;
    setLocalFilters(rest);
    setSelectedSro('all');
    setPage(1);
  };

  const handleSwitchTlb = (nextTlb: CapabilityTlb) => {
    resetLocalFilters();
    onSelectTlb(nextTlb);
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'code' || key === 'name' || key === 'overallMaturity' ? 'asc' : 'desc');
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

  const handleExportCsv = () => {
    const csv = exportSyntheticCapabilitiesCsv(sortedCapabilities);
    downloadTextFile(
      `caat-tlb-${profile.slug}-${sortedCapabilities.length}-capabilities-${TODAY_ISO}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    const payload = {
      schema: 'uk.mod.sbd.caat-tlb-detail/1.0',
      generatedAt: TODAY_ISO,
      tlb,
      profile,
      roleScope: activeRole,
      summary: tlbSummary,
      estateBenchmark: {
        meanMaturity: estateSummary.meanMaturity,
        compliancePercent: estateSummary.compliancePercent,
        avgMttrDays: estateSummary.avgMttrDays,
      },
      filteredCount: sortedCapabilities.length,
      capabilities: sortedCapabilities,
    };
    downloadTextFile(
      `caat-tlb-${profile.slug}-${sortedCapabilities.length}-capabilities-${TODAY_ISO}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
  };

  const matDeltaVsEstate = roundTo(tlbSummary.meanMaturity - estateSummary.meanMaturity, 2);
  const compDeltaVsEstate = tlbSummary.compliancePercent - estateSummary.compliancePercent;
  const mttrDeltaVsEstate = roundTo(tlbSummary.avgMttrDays - estateSummary.avgMttrDays, 1);

  return (
    <div className="space-y-6">
      {/* Command Hero Banner + Quick TLB Switcher & RBAC Bar */}
      <div className="bg-white border border-[#E2E6EC]">
        <DefenceImageBanner
          imageKey={bannerImageKey}
          className="border-0"
          eyebrow={
            <>
              <button
                type="button"
                onClick={onBackToPortfolio}
                className="inline-flex items-center gap-1 text-white/95 hover:text-white underline underline-offset-2 font-medium mr-1 whitespace-nowrap no-print"
              >
                <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                All Commands ({estateBaseline.length.toLocaleString()})
              </button>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-white whitespace-nowrap">
                TLB · {profile.shortCode}
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">{profile.hq}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums whitespace-nowrap">
                {tlbAllCapabilities.length.toLocaleString()} capabilities (
                {estateBaseline.length > 0
                  ? Math.round((tlbAllCapabilities.length / estateBaseline.length) * 100)
                  : 0}
                % of estate)
              </span>
            </>
          }
          title={`${tlb} Assurance Detail`}
          subtitle={profile.mandate}
          actions={
            <>
              <label htmlFor="tlb-switcher" className="sr-only">
                Switch Top-Level Budget command
              </label>
              <select
                id="tlb-switcher"
                value={tlb}
                onChange={(e) => handleSwitchTlb(e.target.value as CapabilityTlb)}
                className="px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-white/80 focus:outline-none"
              >
                {CAPABILITY_TLBS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>

              {canExport && (
                <>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                    Print TLB Brief
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1d70b8] bg-white hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Export TLB CSV
                  </button>
                </>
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
            Lead: <span className="text-[#334155] font-medium">{profile.commandLead}</span>
          </p>
        </div>
      </div>

      {/* Supplier Scoped Notice */}
      {activeRole === 'supplier' && (
        <div className="bg-white border border-[#CBD3DE] px-5 py-3 flex items-start gap-2.5">
          <Lock className="w-4 h-4 text-[#1d70b8] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs text-[#334155] leading-relaxed">
            <strong className="text-[#0b0c0c] font-semibold">
              Scoped External Partner View ({tlb}):
            </strong>{' '}
            Showing{' '}
            <span className="font-mono font-semibold tabular-nums">{tlbAllCapabilities.length}</span>{' '}
            partner-scoped capabilities assigned inside {tlb}. Internal SoA readiness balances and
            non-scoped MOD capabilities are hidden under least-privilege RBAC.
          </div>
        </div>
      )}

      {/* Interactive TLB Drift Flags Strip */}
      {activeRole !== 'supplier' && (
        <div
          aria-label={`${tlb} assurance drift flags`}
          className="bg-white border border-[#E2E6EC] px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print"
        >
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#B45309]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {profile.shortCode} Drift Flags
            </span>
            <button
              type="button"
              onClick={() => patchLocalFilters({ onlyOverdue: !localFilters.onlyOverdue }, true)}
              className={`hover:underline font-medium tabular-nums whitespace-nowrap ${
                localFilters.onlyOverdue ? 'text-[#d4351c] underline' : 'text-[#d4351c]'
              }`}
            >
              {tlbSummary.overdueControls.toLocaleString()} overdue controls
              {localFilters.onlyOverdue ? ' ✓' : ''}
            </button>
            <button
              type="button"
              onClick={() =>
                patchLocalFilters({ onlyStaleEvidence: !localFilters.onlyStaleEvidence }, true)
              }
              className={`hover:underline tabular-nums whitespace-nowrap ${
                localFilters.onlyStaleEvidence
                  ? 'text-[#1d70b8] font-semibold underline'
                  : 'text-[#475569] hover:text-[#0b0c0c]'
              }`}
            >
              · {tlbSummary.staleEvidenceCount.toLocaleString()} evidence &gt;60d
              {localFilters.onlyStaleEvidence ? ' ✓' : ''}
            </button>
            <button
              type="button"
              onClick={() =>
                patchLocalFilters({ onlySlaBreach: !localFilters.onlySlaBreach }, true)
              }
              className={`hover:underline font-medium tabular-nums whitespace-nowrap ${
                localFilters.onlySlaBreach ? 'text-[#d4351c] underline' : 'text-[#d4351c]'
              }`}
            >
              · {tlbSummary.slaBreaches.toLocaleString()} High/Crit SLA breaches
              {localFilters.onlySlaBreach ? ' ✓' : ''}
            </button>
            <button
              type="button"
              onClick={() =>
                patchLocalFilters(
                  { onlyExpiringWaivers: !localFilters.onlyExpiringWaivers },
                  true
                )
              }
              className={`hover:underline font-medium tabular-nums whitespace-nowrap ${
                localFilters.onlyExpiringWaivers ? 'text-[#B45309] underline' : 'text-[#B45309]'
              }`}
            >
              · {tlbSummary.expiringExceptions.toLocaleString()} waivers ≤14d
              {localFilters.onlyExpiringWaivers ? ' ✓' : ''}
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              patchLocalFilters(
                {
                  readiness:
                    localFilters.readiness === 'Remediation Required'
                      ? 'all'
                      : 'Remediation Required',
                },
                true
              )
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1d70b8] hover:underline whitespace-nowrap shrink-0"
          >
            {localFilters.readiness === 'Remediation Required'
              ? 'Show all readiness states'
              : `View ${tlbSummary.remediationCount} remediation capabilities`}
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 4-Column Command KPI Strip (Benchmarked vs Overall MOD Estate) */}
      <section
        aria-label={`${tlb} key assurance metrics`}
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-[#E2E6EC] divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6EC]"
      >
        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">Command Mean Maturity</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {tlbSummary.meanMaturity.toFixed(2)}
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              / {tlbSummary.meanTarget.toFixed(2)} target
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] tabular-nums">
            <span
              className={`inline-flex items-center gap-1 font-medium ${
                tlbSummary.quarterDelta >= 0 ? 'text-[#00703c]' : 'text-[#d4351c]'
              }`}
            >
              {tlbSummary.quarterDelta >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {tlbSummary.quarterDelta >= 0 ? '+' : ''}
              {tlbSummary.quarterDelta.toFixed(2)} QoQ
            </span>
            <span className="text-[#64748B]">
              · {matDeltaVsEstate >= 0 ? '+' : ''}
              {matDeltaVsEstate.toFixed(2)} vs estate ({estateSummary.meanMaturity.toFixed(2)})
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">Open Critical &amp; High</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {tlbSummary.openCriticalHigh.toLocaleString()}
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              MTTR {tlbSummary.avgMttrDays.toFixed(1)}d
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[11.5px] tabular-nums">
            <button
              type="button"
              onClick={() => patchLocalFilters({ onlySlaBreach: true }, true)}
              className="text-[#d4351c] font-medium hover:underline"
            >
              {tlbSummary.slaBreaches} SLA breaches
            </button>
            <span className="text-[#64748B]">
              · {mttrDeltaVsEstate > 0 ? `+${mttrDeltaVsEstate.toFixed(1)}d` : `${mttrDeltaVsEstate.toFixed(1)}d`} vs estate
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">Control Compliance</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {tlbSummary.compliancePercent}%
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              {tlbSummary.compliantControls.toLocaleString()}/{tlbSummary.totalControls.toLocaleString()}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[11.5px] tabular-nums">
            <button
              type="button"
              onClick={() => patchLocalFilters({ onlyOverdue: true }, true)}
              className="text-[#d4351c] font-medium hover:underline"
            >
              {tlbSummary.overdueControls} overdue
            </button>
            <span className="text-[#64748B]">
              · {compDeltaVsEstate >= 0 ? '+' : ''}
              {compDeltaVsEstate}% vs estate ({estateSummary.compliancePercent}%)
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">Living SoA Readiness Mix</div>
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
                  onClick={() => patchLocalFilters({ readiness: 'Ready for SRO Sign-Off' }, true)}
                  className="text-[28px] font-bold tracking-tight text-[#00703c] hover:underline"
                >
                  {tlbSummary.readyCount}
                </button>
                <span className="text-xs text-[#64748B] font-mono">
                  ready (
                  {tlbSummary.capabilityCount > 0
                    ? Math.round((tlbSummary.readyCount / tlbSummary.capabilityCount) * 100)
                    : 0}
                  %)
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-[11.5px] tabular-nums">
                <button
                  type="button"
                  onClick={() =>
                    patchLocalFilters({ readiness: 'Pending Assurance Review' }, true)
                  }
                  className="text-[#1d70b8] font-medium hover:underline"
                >
                  {tlbSummary.pendingCount} review
                </button>
                <span className="text-[#64748B]" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => patchLocalFilters({ readiness: 'Remediation Required' }, true)}
                  className="text-[#B45309] font-medium hover:underline"
                >
                  {tlbSummary.remediationCount} remediation
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Two-Column Charts Row (TLB vs Estate Benchmark + Vulnerability Trends) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        <section className="bg-white border border-[#E2E6EC] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#0b0c0c] truncate">
                {tlb} Maturity vs MOD Estate Mean
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5 truncate tabular-nums">
                {getMaturityLabel(tlbSummary.meanMaturity)} · {tlbAllCapabilities.length} capabilities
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

          <div className="p-5 flex-1 min-h-[285px]">
            <ResponsiveContainer width="100%" height={270}>
              {chartMode === 'radar' ? (
                <RadarChart data={principleComparison} outerRadius="72%">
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
                    name="MOD Estate Mean"
                    dataKey="estate"
                    stroke="#94A3B8"
                    fill="#94A3B8"
                    fillOpacity={0.1}
                    strokeWidth={1.5}
                  />
                  <Radar
                    name={`${profile.shortCode} Current`}
                    dataKey="current"
                    stroke="#1d70b8"
                    fill="#1d70b8"
                    fillOpacity={0.24}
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
                  data={principleComparison}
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
                  <Bar dataKey="estate" name="MOD Estate Mean" fill="#CBD3DE" barSize={8} />
                  <Bar dataKey="current" name={`${profile.shortCode} Current`} fill="#1d70b8" barSize={10} />
                  <Bar dataKey="target" name="Target Level" fill="#64748B" barSize={6} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          <div className="px-5 py-3 border-t border-[#E2E6EC] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-[#475569]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-[#1d70b8] inline-block" />
                {profile.shortCode} Current
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-[#94A3B8] inline-block" />
                Estate Mean
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t border-dashed border-[#64748B] inline-block" />
                Target
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowDiffTable((p) => !p)}
              className="text-xs font-medium text-[#1d70b8] hover:underline no-print"
            >
              {showDiffTable ? 'Hide Benchmark Table' : 'Show Benchmark Table'}
            </button>
          </div>

          {showDiffTable && (
            <div className="border-t border-[#E2E6EC] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-[#475569]">
                    <th className="py-2 px-4 font-semibold">Principle</th>
                    <th className="py-2 px-2.5 font-semibold text-right">{profile.shortCode}</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Estate</th>
                    <th className="py-2 px-2.5 font-semibold text-right">vs Estate</th>
                    <th className="py-2 px-4 font-semibold text-right">QoQ Δ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC] tabular-nums">
                  {principleComparison.map((row) => (
                    <tr key={row.id}>
                      <td className="py-1.5 px-4 text-[#0b0c0c] font-medium">
                        P{row.number} · {row.short}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-semibold text-[#0b0c0c]">
                        {row.current.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-[#64748B]">
                        {row.estate.toFixed(2)}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-medium ${
                          row.vsEstate >= 0 ? 'text-[#00703c]' : 'text-[#d4351c]'
                        }`}
                      >
                        {row.vsEstate >= 0 ? '+' : ''}
                        {row.vsEstate.toFixed(2)}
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

        <section className="bg-white border border-[#E2E6EC] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#0b0c0c] truncate">
                {tlb} Vulnerability Trends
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

          <div className="p-5 flex-1 min-h-[285px]">
            <ResponsiveContainer width="100%" height={270}>
              {vulnChartMode === 'severity' ? (
                <AreaChart
                  data={vulnData.points}
                  margin={{ top: 8, right: 12, left: -4, bottom: 0 }}
                >
                  <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#64748B', fontSize: 11 }} />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    tickFormatter={(v: number) =>
                      v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v)
                    }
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
                  margin={{ top: 8, right: 12, left: -4, bottom: 0 }}
                >
                  <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#64748B', fontSize: 11 }} />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    tickFormatter={(v: number) =>
                      v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v)
                    }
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
              Δ C/H ({timeRange}): {vulnData.deltaCriticalHigh > 0 ? '+' : ''}
              {vulnData.deltaCriticalHigh.toLocaleString()}
            </span>
          </div>
        </section>
      </div>

      {/* Three-Column Interactive Attribute Breakdown (Click any row to filter register) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Operational Domains */}
        <section className="bg-white border border-[#E2E6EC] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">Operational Domains</h2>
            {localFilters.domain !== 'all' && (
              <button
                type="button"
                onClick={() => patchLocalFilters({ domain: 'all' })}
                className="text-[11px] font-medium text-[#1d70b8] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
          <div className="divide-y divide-[#E2E6EC] flex-1">
            {domainBreakdown.map((row) => {
              const active = localFilters.domain === row.label;
              return (
                <button
                  key={row.label}
                  type="button"
                  onClick={() =>
                    patchLocalFilters(
                      { domain: active ? 'all' : (row.label as CapabilityDomain) },
                      true
                    )
                  }
                  className={`w-full px-5 py-2.5 text-left transition-colors tabular-nums ${
                    active ? 'bg-[#f4f8fb]' : 'hover:bg-[#f3f2f1]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#0b0c0c]">{row.label}</span>
                    <span className="font-mono text-[#334155]">
                      {row.count} ({row.percent}%) · L{row.meanMaturity.toFixed(2)}
                    </span>
                  </div>
                  <div className="mt-1.5 w-full h-1.5 bg-[#E2E6EC] overflow-hidden">
                    <div
                      className="h-full bg-[#1d70b8]"
                      style={{ width: `${row.percent}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Hosting Models */}
        <section className="bg-white border border-[#E2E6EC] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">Hosting Models</h2>
            {localFilters.hosting !== 'all' && (
              <button
                type="button"
                onClick={() => patchLocalFilters({ hosting: 'all' })}
                className="text-[11px] font-medium text-[#1d70b8] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
          <div className="divide-y divide-[#E2E6EC] flex-1">
            {hostingBreakdown.map((row) => {
              const active = localFilters.hosting === row.label;
              return (
                <button
                  key={row.label}
                  type="button"
                  onClick={() =>
                    patchLocalFilters(
                      { hosting: active ? 'all' : (row.label as HostingModel) },
                      true
                    )
                  }
                  className={`w-full px-5 py-2.5 text-left transition-colors tabular-nums ${
                    active ? 'bg-[#f4f8fb]' : 'hover:bg-[#f3f2f1]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#0b0c0c]">{row.label}</span>
                    <span className="font-mono text-[#334155]">
                      {row.count} ({row.percent}%) · {row.compliancePercent}%
                    </span>
                  </div>
                  <div className="mt-1.5 w-full h-1.5 bg-[#E2E6EC] overflow-hidden">
                    <div
                      className="h-full bg-[#2E6295]"
                      style={{ width: `${row.percent}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* RMADS -> CAAT Transition & Telemetry */}
        <section className="bg-white border border-[#E2E6EC] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">RMADS → CAAT &amp; Telemetry</h2>
            {localFilters.migration !== 'all' && (
              <button
                type="button"
                onClick={() => patchLocalFilters({ migration: 'all' })}
                className="text-[11px] font-medium text-[#1d70b8] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
          <div className="divide-y divide-[#E2E6EC] flex-1">
            {migrationBreakdown.map((seg) => {
              const active = localFilters.migration === seg.state;
              return (
                <button
                  key={seg.state}
                  type="button"
                  onClick={() =>
                    patchLocalFilters(
                      { migration: active ? 'all' : seg.state },
                      true
                    )
                  }
                  className={`w-full px-5 py-2.5 text-left transition-colors tabular-nums flex items-center justify-between text-xs ${
                    active ? 'bg-[#f4f8fb]' : 'hover:bg-[#f3f2f1]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 font-medium text-[#0b0c0c]">
                    <span
                      className={`w-2.5 h-2.5 shrink-0 ${MIGRATION_SEGMENT_COLORS[seg.state]}`}
                      aria-hidden="true"
                    />
                    {seg.state}
                  </span>
                  <span className="font-mono text-[#334155]">
                    {seg.count} ({seg.percent}%) · L{seg.meanMaturity.toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="px-5 py-3 bg-[#f3f2f1] border-t border-[#E2E6EC] grid grid-cols-3 gap-2 text-center tabular-nums">
            <div>
              <div className="text-[10.5px] text-[#64748B]">SIEM Feed</div>
              <div className="text-xs font-mono font-semibold text-[#0b0c0c]">
                {tlbSummary.siemConnectedPct}%
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-[#64748B]">CI/CD Gates</div>
              <div className="text-xs font-mono font-semibold text-[#0b0c0c]">
                {tlbSummary.ciCdIntegratedPct}%
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-[#64748B]">DCPP Verified</div>
              <div className="text-xs font-mono font-semibold text-[#0b0c0c]">
                {tlbSummary.dcppVerifiedPct}%
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Two-Column SRO Roster & Priority Attention Systems */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* SRO Roster */}
        <section className="bg-white border border-[#E2E6EC]">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Top Senior Responsible Owners ({profile.shortCode})
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Select an SRO to filter the command capabilities register below.
              </p>
            </div>
            {selectedSro !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedSro('all')}
                className="text-xs font-medium text-[#1d70b8] hover:underline"
              >
                Show all SROs
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-[11px] text-[#475569]">
                  <th className="py-2 px-5 font-semibold">SRO</th>
                  <th className="py-2 px-3 font-semibold text-right">Capabilities</th>
                  <th className="py-2 px-3 font-semibold text-right">Mean Mat.</th>
                  <th className="py-2 px-3 font-semibold text-right">Open C/H</th>
                  {activeRole !== 'supplier' && (
                    <th className="py-2 px-5 font-semibold text-right">Remediation</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC] tabular-nums">
                {sroRoster.map((row) => {
                  const active = selectedSro === row.sroName;
                  return (
                    <tr
                      key={row.sroName}
                      className={active ? 'bg-[#f4f8fb]' : 'hover:bg-[#f3f2f1]'}
                    >
                      <td className="py-2 px-5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSro(active ? 'all' : row.sroName);
                            setPage(1);
                            scrollToRegister();
                          }}
                          className="font-medium text-[#1d70b8] hover:underline text-left"
                        >
                          {row.sroName}
                        </button>
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-[#0b0c0c]">
                        {row.capabilityCount}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-[#0b0c0c]">
                        {row.meanMaturity.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-[#475569]">
                        {row.openCriticalHigh}
                      </td>
                      {activeRole !== 'supplier' && (
                        <td className="py-2 px-5 text-right font-mono text-[#B45309]">
                          {row.remediationCount}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Priority Attention Capabilities */}
        <section className="bg-white border border-[#E2E6EC]">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC]">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              Priority Attention Capabilities ({profile.shortCode})
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Ranked by SLA breaches, overdue controls, open critical findings, and maturity gap.
            </p>
          </div>
          <div className="divide-y divide-[#E2E6EC] tabular-nums">
            {priorityCapabilities.map((cap) => (
              <div
                key={cap.id}
                className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#f3f2f1]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#1d70b8] shrink-0">
                      {cap.code}
                    </span>
                    <span className="font-medium text-[#0b0c0c] truncate">{cap.name}</span>
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5">
                    L{cap.overallMaturity.toFixed(2)}/{cap.targetMaturity.toFixed(1)} ·{' '}
                    <span className={cap.overdueControls > 0 ? 'text-[#d4351c] font-medium' : ''}>
                      {cap.overdueControls} overdue
                    </span>{' '}
                    ·{' '}
                    <span className={cap.slaBreaches > 0 ? 'text-[#d4351c] font-medium' : ''}>
                      {cap.slaBreaches} SLA
                    </span>{' '}
                    · {cap.domain}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectCapability(cap)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium text-[#1d70b8] bg-white border border-[#CBD3DE] hover:bg-[#f4f8fb] whitespace-nowrap shrink-0"
                >
                  Inspect
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Paginated, Filterable TLB Capabilities Register */}
      <section ref={registerRef} className="bg-white border border-[#E2E6EC] scroll-mt-16">
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              {tlb} Capabilities Register ({sortedCapabilities.length.toLocaleString()} of{' '}
              {tlbAllCapabilities.length.toLocaleString()})
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Click Inspect on any capability to launch its full 14-control assurance workspace.
            </p>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0 no-print">
            <label htmlFor="tlb-page-size" className="text-xs text-[#64748B] whitespace-nowrap">
              Rows:
            </label>
            <select
              id="tlb-page-size"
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

        {/* Inline TLB sub-filter bar */}
        <div className="px-5 py-3 bg-[#f3f2f1] border-b border-[#E2E6EC] flex flex-wrap items-center gap-2 no-print">
          <div className="relative flex-1 min-w-[190px] max-w-[260px]">
            <Search
              className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={localFilters.search}
              onChange={(e) => patchLocalFilters({ search: e.target.value })}
              placeholder={`Search ${profile.shortCode} capabilities, SRO...`}
              aria-label={`Search ${tlb} capabilities`}
              className="w-full pl-8 pr-3 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
            />
          </div>

          <select
            value={localFilters.domain}
            onChange={(e) =>
              patchLocalFilters({ domain: e.target.value as CapabilityDomain | 'all' })
            }
            aria-label="Filter TLB by domain"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE]"
          >
            <option value="all">All Domains</option>
            {CAPABILITY_DOMAINS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={localFilters.stage}
            onChange={(e) =>
              patchLocalFilters({ stage: e.target.value as LifecycleStage | 'all' })
            }
            aria-label="Filter TLB by stage"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE]"
          >
            <option value="all">All Stages</option>
            {LIFECYCLE_STAGES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={localFilters.migration}
            onChange={(e) =>
              patchLocalFilters({ migration: e.target.value as MigrationState | 'all' })
            }
            aria-label="Filter TLB by migration"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE]"
          >
            <option value="all">All Migration</option>
            {MIGRATION_STATES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={localFilters.criticality}
            onChange={(e) =>
              patchLocalFilters({ criticality: e.target.value as CapabilityCriticality | 'all' })
            }
            aria-label="Filter TLB by criticality"
            className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE]"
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
              value={localFilters.readiness}
              onChange={(e) =>
                patchLocalFilters({ readiness: e.target.value as SoaReadinessState | 'all' })
              }
              aria-label="Filter TLB by SoA readiness"
              className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE]"
            >
              <option value="all">All SoA States</option>
              {READINESS_STATES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}

          {activeSubFilterCount > 0 && (
            <button
              type="button"
              onClick={resetLocalFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1d70b8] bg-[#f4f8fb] hover:bg-[#E2E8F0] whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Reset ({activeSubFilterCount})
            </button>
          )}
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
                <th className="py-2.5 px-2 font-semibold min-w-[200px]">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center hover:text-[#0b0c0c]"
                  >
                    Capability &amp; SRO {renderSortIcon('name')}
                  </button>
                </th>
                <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Domain / Host</th>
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
                    className="py-10 px-6 text-center text-sm text-[#64748B]"
                  >
                    No {tlb} capabilities match these filters.{' '}
                    <button
                      type="button"
                      onClick={resetLocalFilters}
                      className="text-[#1d70b8] font-medium hover:underline ml-1"
                    >
                      Reset filters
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
                          className="font-medium text-[#0b0c0c] hover:text-[#1d70b8] hover:underline leading-snug truncate block max-w-full text-left"
                          title={cap.name}
                        >
                          {cap.name}
                        </button>
                        <div className="text-[10.5px] text-[#64748B] mt-0.5 truncate">
                          {cap.lifecycleStage} · {cap.sroName}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap align-top">
                        <div className="text-[#0b0c0c] font-medium">{cap.domain}</div>
                        <div className="text-[10.5px] text-[#64748B]">{cap.hostingModel}</div>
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

        <div className="px-5 py-3 bg-[#f3f2f1] border-t border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#475569] tabular-nums no-print">
          <div>
            {sortedCapabilities.length === 0
              ? '0 results'
              : `Showing ${(pageStart + 1).toLocaleString()}–${Math.min(
                  pageStart + pageSize,
                  sortedCapabilities.length
                ).toLocaleString()} of ${sortedCapabilities.length.toLocaleString()} ${tlb} capabilities`}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="inline-flex items-center gap-0.5 px-2.5 py-1 border border-[#CBD3DE] bg-white text-[#0b0c0c] hover:bg-[#f4f8fb] disabled:opacity-45"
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
              className="inline-flex items-center gap-0.5 px-2.5 py-1 border border-[#CBD3DE] bg-white text-[#0b0c0c] hover:bg-[#f4f8fb] disabled:opacity-45"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* Quick Command Switcher Strip */}
      <section aria-label="Switch to another UK MOD Command" className="space-y-2.5 no-print">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Explore Other Commands (TLBs)
          </h2>
          <button
            type="button"
            onClick={onBackToPortfolio}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1d70b8] hover:underline"
          >
            <ArrowLeft className="w-3 h-3" aria-hidden="true" />
            Return to full estate ({estateBaseline.length.toLocaleString()})
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {siblingTlbs.map((row) => {
            const current = row.tlb === tlb;
            return (
              <button
                key={row.tlb}
                type="button"
                onClick={() => handleSwitchTlb(row.tlb)}
                aria-current={current ? 'page' : undefined}
                className={`group text-left bg-white border overflow-hidden transition-colors ${
                  current
                    ? 'border-[#1d70b8] ring-1 ring-[#1d70b8]'
                    : 'border-[#E2E6EC] hover:border-[#1d70b8]'
                }`}
              >
                <DefenceThumbnail
                  imageKey={TLB_THUMBNAIL_KEY[row.tlb]}
                  label={row.tlb}
                  className="h-14"
                />
                <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] tabular-nums text-[#475569]">
                  <span className="font-mono font-semibold text-[#0b0c0c]">{row.count}</span>
                  <span>L{row.meanMaturity.toFixed(2)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
