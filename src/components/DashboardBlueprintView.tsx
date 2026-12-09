import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Database,
  Download,
  FileCheck2,
  Lock,
  Printer,
  Radar as RadarIcon,
  Search,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  X,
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
import { RecordAiAdvisoryInput, SoaEndorsementModal } from './SoaEndorsementModal';
import {
  isValidCapabilityTlb,
  SYNTHETIC_CAPABILITIES_BY_ID,
  TOTAL_SYNTHETIC_CAPABILITIES,
} from '../data/syntheticCapabilitiesDb';
import {
  AssuranceControl,
  CapabilityMeta,
  CapabilityTlb,
  CapabilityWorkspace,
  ControlStatus,
  PortalTab,
  StakeholderRole,
  SyntheticCapabilityRecord,
  TimeRange,
} from '../types/caat';
import {
  canRolePerform,
  computeDriftAlerts,
  computeOverallMaturity,
  computePrincipleMaturity,
  computeQuarterlyDiff,
  filterPrinciplesForRole,
  filterVulnerabilitySeries,
  getMaturityLabel,
} from '../utils/maturityCalc';
import { exportControlsCsv } from '../utils/rmadsMapper';
import { downloadTextFile } from '../utils/exportFile';
import { DefenceImageBanner } from './DefenceImageBanner';
import { PortfolioOverviewSection } from './PortfolioOverviewSection';
import { TlbDetailView } from './TlbDetailView';

interface DashboardBlueprintViewProps {
  workspace: CapabilityWorkspace;
  allCapabilities: CapabilityMeta[];
  activeCapabilityId: string;
  onSelectCapability: (id: string) => void;
  activeRole: StakeholderRole;
  onChangeRole: (role: StakeholderRole) => void;
  onUpdateControlLevel: (principleId: string, controlId: string, nextLevel: number) => void;
  onUpdateControlStatus: (principleId: string, controlId: string, nextStatus: ControlStatus) => void;
  onUpdateControlDetails: (
    principleId: string,
    controlId: string,
    rationale: string,
    sourceArtifact: string
  ) => void;
  onEndorseSoa: (payload: {
    signerName: string;
    signerTitle: string;
    residualRiskNotes: string;
    reviewCycleDays: number;
    quarter: string;
  }) => Promise<void>;
  onRecordDeniedAction: (action: string, entityType: string, entityRef: string, summary: string) => void;
  onRecordAiAdvisory: (input: RecordAiAdvisoryInput) => void;
  onNavigateTab: (tab: PortalTab) => void;
  viewScope: 'portfolio' | 'tlb' | 'capability';
  onChangeViewScope: (scope: 'portfolio' | 'tlb' | 'capability') => void;
  activeTlb: CapabilityTlb;
  onOpenTlbDetail: (tlb: CapabilityTlb) => void;
  returnToTlb: CapabilityTlb | null;
  onInspectCapability: (capability: SyntheticCapabilityRecord) => void;
}

const ROLE_ORDER: StakeholderRole[] = [
  'sro',
  'system_owner',
  'assurance',
  'operational',
  'supplier',
];

const STATUS_OPTIONS: ControlStatus[] = [
  'Compliant',
  'In Review',
  'Action Needed',
  'Overdue',
];

function getStatusColorClass(status: ControlStatus): string {
  switch (status) {
    case 'Compliant':
      return 'text-[#00703c] font-medium';
    case 'In Review':
      return 'text-[#1d70b8] font-medium';
    case 'Action Needed':
      return 'text-[#B45309] font-medium';
    case 'Overdue':
      return 'text-[#d4351c] font-semibold';
  }
}

function renderStatusIcon(status: ControlStatus) {
  switch (status) {
    case 'Compliant':
      return <CheckCircle2 className="w-3.5 h-3.5 text-[#00703c] shrink-0" aria-hidden="true" />;
    case 'In Review':
      return <Clock className="w-3.5 h-3.5 text-[#1d70b8] shrink-0" aria-hidden="true" />;
    case 'Action Needed':
      return <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] shrink-0" aria-hidden="true" />;
    case 'Overdue':
      return <ShieldAlert className="w-3.5 h-3.5 text-[#d4351c] shrink-0" aria-hidden="true" />;
  }
}

export const DashboardBlueprintView: React.FC<DashboardBlueprintViewProps> = ({
  workspace,
  allCapabilities,
  activeCapabilityId,
  onSelectCapability,
  activeRole,
  onChangeRole,
  onUpdateControlLevel,
  onUpdateControlStatus,
  onUpdateControlDetails,
  onEndorseSoa,
  onRecordDeniedAction,
  onRecordAiAdvisory,
  onNavigateTab,
  viewScope,
  onChangeViewScope,
  activeTlb,
  onOpenTlbDetail,
  returnToTlb,
  onInspectCapability,
}) => {
  const [chartMode, setChartMode] = useState<'radar' | 'bar'>('radar');
  const [vulnChartMode, setVulnChartMode] = useState<'severity' | 'burndown'>('severity');
  const [timeRange, setTimeRange] = useState<TimeRange>('6M');
  const [selectedPrincipleId, setSelectedPrincipleId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showQuarterlyDiff, setShowQuarterlyDiff] = useState<boolean>(false);

  // Control detail drawer
  const [activeControl, setActiveControl] = useState<AssuranceControl | null>(null);
  const [draftRationale, setDraftRationale] = useState('');
  const [draftArtifact, setDraftArtifact] = useState('');

  // SoA Endorsement Modal
  const [soaModalOpen, setSoaModalOpen] = useState(false);

  const visiblePrinciples = useMemo(
    () => filterPrinciplesForRole(workspace.principles, activeRole),
    [workspace.principles, activeRole]
  );

  const summary = useMemo(
    () => computeOverallMaturity(visiblePrinciples),
    [visiblePrinciples]
  );

  const quarterlyDiff = useMemo(
    () => computeQuarterlyDiff(visiblePrinciples),
    [visiblePrinciples]
  );

  const drift = useMemo(
    () =>
      computeDriftAlerts(
        workspace.principles,
        workspace.findings,
        workspace.exceptions,
        TODAY_ISO
      ),
    [workspace.principles, workspace.findings, workspace.exceptions]
  );

  const vulnData = useMemo(
    () => filterVulnerabilitySeries(workspace.vulnerabilitySeries, timeRange),
    [workspace.vulnerabilitySeries, timeRange]
  );

  const openCritHighFindings = useMemo(
    () =>
      workspace.findings.filter(
        (f) =>
          (f.severity === 'Critical' || f.severity === 'High') &&
          (f.status === 'Open' || f.status === 'In Progress')
      ).length,
    [workspace.findings]
  );

  const radarData = useMemo(
    () =>
      visiblePrinciples.map((p) => ({
        id: p.id,
        principle: `P${p.number} ${p.shortLabel}`,
        short: p.shortLabel,
        current: computePrincipleMaturity(p.controls),
        target: p.targetLevel,
        prior: p.priorQuarterLevel,
      })),
    [visiblePrinciples]
  );

  const canEditScore = canRolePerform(activeRole, 'edit_control_score');
  const canEditStatus = canRolePerform(activeRole, 'edit_control_status');
  const canEditEvidence = canRolePerform(activeRole, 'edit_control_evidence');
  const canSignOff = canRolePerform(activeRole, 'sign_off_soa');
  const canViewRiskBalance = canRolePerform(activeRole, 'view_risk_balance');
  const canExport = canRolePerform(activeRole, 'export_brief');

  const latestSoa = workspace.statements[0] ?? null;

  const filteredControls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visiblePrinciples
      .filter((p) => selectedPrincipleId === 'all' || p.id === selectedPrincipleId)
      .flatMap((p) => p.controls.map((c) => ({ ...c, principleLabel: `P${p.number} · ${p.shortLabel}` })))
      .filter((c) => statusFilter === 'all' || c.status === statusFilter)
      .filter(
        (c) =>
          !q ||
          c.code.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.owner.toLowerCase().includes(q) ||
          c.sourceArtifact.toLowerCase().includes(q)
      );
  }, [visiblePrinciples, selectedPrincipleId, statusFilter, searchQuery]);

  const openControlDrawer = (ctrl: AssuranceControl) => {
    setActiveControl(ctrl);
    setDraftRationale(ctrl.rationale);
    setDraftArtifact(ctrl.sourceArtifact);
  };

  const handleSaveControlDetail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeControl || !canEditEvidence) return;
    if (draftArtifact.trim().length < 2) return;
    onUpdateControlDetails(
      activeControl.principleId,
      activeControl.id,
      draftRationale.trim(),
      draftArtifact.trim()
    );
    setActiveControl(null);
  };

  const handleOpenSoaModal = () => {
    if (activeRole === 'supplier') {
      onRecordDeniedAction(
        'VIEW_SOA_MODAL',
        'StatementOfAssurance',
        workspace.meta.name,
        'Blocked external supplier attempt to access Statement of Assurance sign-off panel.'
      );
      return;
    }
    setSoaModalOpen(true);
  };

  const handleExportControlsCsv = () => {
    const allVisible = visiblePrinciples.flatMap((p) => p.controls);
    const csv = exportControlsCsv(allVisible);
    downloadTextFile(
      `${workspace.meta.id}-controls-${TODAY_ISO}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const matchedRecord = SYNTHETIC_CAPABILITIES_BY_ID[workspace.meta.id];
  const rawTlbPrefix = workspace.meta.tlb.split('·')[0]?.trim() ?? '';
  const capabilityTlb: CapabilityTlb | null = matchedRecord?.tlb
    ? matchedRecord.tlb
    : isValidCapabilityTlb(rawTlbPrefix)
      ? rawTlbPrefix
      : null;
  const capabilityBannerKey = matchedRecord
    ? matchedRecord.imageKey
    : getBannerImageKeyForScope(rawTlbPrefix);

  if (viewScope === 'portfolio') {
    return (
      <PortfolioOverviewSection
        activeRole={activeRole}
        onChangeRole={onChangeRole}
        activeCapabilityId={activeCapabilityId}
        activeCapabilityName={workspace.meta.name}
        onSwitchToCapabilityDetail={() => onChangeViewScope('capability')}
        onOpenTlbDetail={onOpenTlbDetail}
        onInspectCapability={(cap) => {
          onInspectCapability(cap);
          setSelectedPrincipleId('all');
          setStatusFilter('all');
          setSearchQuery('');
        }}
      />
    );
  }

  if (viewScope === 'tlb') {
    return (
      <TlbDetailView
        tlb={activeTlb}
        activeRole={activeRole}
        onChangeRole={onChangeRole}
        activeCapabilityId={activeCapabilityId}
        onSelectTlb={onOpenTlbDetail}
        onBackToPortfolio={() => onChangeViewScope('portfolio')}
        onInspectCapability={(cap) => {
          onInspectCapability(cap);
          setSelectedPrincipleId('all');
          setStatusFilter('all');
          setSearchQuery('');
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner with Official Defence Imagery, Mode Switch & RBAC Role Selector */}
      <div className="bg-white border border-[#E2E6EC]">
        <DefenceImageBanner
          imageKey={capabilityBannerKey}
          className="border-0"
          eyebrow={
            <>
              <button
                type="button"
                onClick={() => onChangeViewScope('portfolio')}
                className="inline-flex items-center gap-1 text-white/95 hover:text-white underline underline-offset-2 font-medium mr-1 whitespace-nowrap no-print"
              >
                <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                Portfolio ({TOTAL_SYNTHETIC_CAPABILITIES.toLocaleString()})
              </button>
              {returnToTlb && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onOpenTlbDetail(returnToTlb)}
                    className="inline-flex items-center gap-1 text-white/95 hover:text-white underline underline-offset-2 font-medium whitespace-nowrap no-print"
                  >
                    <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                    {returnToTlb}
                  </button>
                </>
              )}
              <span aria-hidden="true">·</span>
              {matchedRecord && (
                <>
                  <span className="font-mono font-semibold text-white whitespace-nowrap">
                    {matchedRecord.code}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className="font-mono font-medium text-white whitespace-nowrap">
                {workspace.meta.classification}
              </span>
              <span aria-hidden="true">·</span>
              {capabilityTlb ? (
                <button
                  type="button"
                  onClick={() => onOpenTlbDetail(capabilityTlb)}
                  className="text-white/95 hover:text-white underline underline-offset-2 whitespace-nowrap"
                >
                  {workspace.meta.tlb}
                </button>
              ) : (
                <span className="whitespace-nowrap">{workspace.meta.tlb}</span>
              )}
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">{workspace.meta.lifecycleStage}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono whitespace-nowrap">{workspace.meta.legacyRmadsId}</span>
            </>
          }
          title={workspace.meta.name}
          subtitle={workspace.meta.description}
          actions={
            <>
              <button
                type="button"
                onClick={() => onChangeViewScope('portfolio')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 transition-colors whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" aria-hidden="true" />
                All {TOTAL_SYNTHETIC_CAPABILITIES.toLocaleString()} Capabilities
              </button>

              <label htmlFor="capability-select" className="sr-only">
                Select opened capability
              </label>
              <select
                id="capability-select"
                value={activeCapabilityId}
                onChange={(e) => {
                  onSelectCapability(e.target.value);
                  setSelectedPrincipleId('all');
                }}
                className="px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-white/80 focus:outline-none max-w-[230px]"
              >
                {allCapabilities.map((cap) => (
                  <option key={cap.id} value={cap.id}>
                    {cap.name} ({cap.lifecycleStage})
                  </option>
                ))}
              </select>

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

              {activeRole !== 'supplier' && (
                <button
                  type="button"
                  onClick={handleOpenSoaModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#1d70b8] bg-white hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                  {canSignOff ? 'Sign Off SoA' : 'View SoA Status'}
                </button>
              )}
            </>
          }
        />

        {/* Active Role Perspective Bar */}
        <div className="px-6 py-3 border-t border-[#E2E6EC] flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 no-print">
          <div className="flex flex-wrap items-center gap-1.5 shrink-0" role="group" aria-label="RBAC perspective switcher">
            <span className="text-xs font-medium text-[#64748B] mr-1 whitespace-nowrap">
              Active role:
            </span>
            {ROLE_ORDER.map((role) => {
              const selected = activeRole === role;
              return (
                <button
                  key={role}
                  type="button"
                  onClick={() => onChangeRole(role)}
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
        <div className="bg-white border border-[#CBD3DE] px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#1d70b8] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs text-[#334155] leading-relaxed">
              <strong className="text-[#0b0c0c] font-semibold">
                Scoped External Partner View:
              </strong>{' '}
              Displaying {summary.totalControls} assigned work-package controls only (DCPP, SBOM, encryption & ITHC retest). Portfolio risk balance, exception approvals, Statement of Assurance sign-off, and audit logs are hidden under least-privilege RBAC.
            </div>
          </div>
        </div>
      )}

      {/* Proactive Drift & Decay Alert Strip (non-supplier roles) */}
      {activeRole !== 'supplier' && drift.totalAlerts > 0 && (
        <div
          aria-label="Continuous assurance drift alerts"
          className="bg-white border border-[#E2E6EC] px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#B45309]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Assurance Drift Flags
            </span>
            {drift.overdueControls > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('Overdue')}
                className="text-[#d4351c] hover:underline font-medium tabular-nums whitespace-nowrap"
              >
                {drift.overdueControls} overdue control{drift.overdueControls === 1 ? '' : 's'}
              </button>
            )}
            {drift.staleEvidence > 0 && (
              <span className="text-[#475569] tabular-nums whitespace-nowrap">
                · {drift.staleEvidence} evidence item{drift.staleEvidence === 1 ? '' : 's'} &gt;60d old
              </span>
            )}
            {drift.slaBreachedFindings > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('vulnerabilities')}
                className="text-[#d4351c] hover:underline font-medium tabular-nums whitespace-nowrap"
              >
                · {drift.slaBreachedFindings} High/Crit SLA breach{drift.slaBreachedFindings === 1 ? '' : 'es'}
              </button>
            )}
            {drift.expiringExceptions > 0 && canViewRiskBalance && (
              <button
                type="button"
                onClick={() => onNavigateTab('exceptions')}
                className="text-[#B45309] hover:underline font-medium tabular-nums whitespace-nowrap"
              >
                · {drift.expiringExceptions} exception expiring ≤14d
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('exceptions')}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1d70b8] hover:underline whitespace-nowrap shrink-0"
          >
            Review waivers & SoA
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 4-Column Executive KPI Strip */}
      <section
        aria-label="Key assurance metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-[#E2E6EC] divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6EC]"
      >
        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">
            {activeRole === 'supplier' ? 'Scoped Maturity Score' : 'Overall Capability Maturity'}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {summary.overallScore.toFixed(2)}
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              / {summary.targetScore.toFixed(2)} target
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
            <span className="text-[#64748B]">· Gap {summary.gap.toFixed(2)}</span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">
            Open Critical &amp; High Findings
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[28px] font-bold tracking-tight text-[#0b0c0c] tabular-nums">
              {openCritHighFindings}
            </span>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              MTTR {vulnData.latestMttr}d
            </span>
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-xs tabular-nums">
            <span
              className={
                drift.slaBreachedFindings > 0
                  ? 'text-[#d4351c] font-medium'
                  : 'text-[#00703c] font-medium'
              }
            >
              {drift.slaBreachedFindings} SLA breach{drift.slaBreachedFindings === 1 ? '' : 'es'}
            </span>
            <span className="text-[#64748B]">
              · {vulnData.deltaCriticalHigh} vs start ({timeRange})
            </span>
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
              {summary.compliantControls}/{summary.totalControls} controls
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs tabular-nums text-[#64748B]">
            <span className={summary.overdueControls > 0 ? 'text-[#d4351c] font-medium' : ''}>
              {summary.overdueControls} overdue
            </span>
            <span aria-hidden="true">·</span>
            <span>{summary.actionNeededControls} action</span>
            <span aria-hidden="true">·</span>
            <span>{summary.inReviewControls} review</span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[#64748B]">
            Living SoA Readiness
          </div>
          <div className="mt-2">
            {activeRole === 'supplier' ? (
              <span className="text-sm font-semibold text-[#64748B]">
                Restricted (SRO / Internal)
              </span>
            ) : (
              <span
                className={`text-[15px] font-bold leading-snug block ${
                  summary.readinessState === 'Ready for SRO Sign-Off'
                    ? 'text-[#00703c]'
                    : summary.readinessState === 'Pending Assurance Review'
                      ? 'text-[#1d70b8]'
                      : 'text-[#B45309]'
                }`}
              >
                {summary.readinessState}
              </span>
            )}
          </div>
          <div className="mt-2 text-xs text-[#64748B] tabular-nums truncate">
            {activeRole === 'supplier'
              ? 'Work-package evidence submission only'
              : latestSoa
                ? `Last endorsed: ${latestSoa.quarter} (${latestSoa.endorsedAt})`
                : 'No locked SoA snapshot yet'}
          </div>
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
              <p className="text-xs text-[#64748B] mt-0.5 truncate">
                {getMaturityLabel(summary.overallScore)} · 7 SbD principles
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
                <RadarChart data={radarData} outerRadius="72%">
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
                    name="Current Maturity"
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
                  data={radarData}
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
                  <Bar dataKey="current" name="Current Level" fill="#1d70b8" barSize={10} />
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
                  {quarterlyDiff.map((row) => (
                    <tr key={row.principleId}>
                      <td className="py-1.5 px-4 text-[#0b0c0c] font-medium">
                        P{row.number} · {row.shortLabel}
                      </td>
                      <td className="py-1.5 px-3 text-right text-[#64748B]">
                        {row.priorLevel.toFixed(1)}
                      </td>
                      <td className="py-1.5 px-3 text-right font-semibold text-[#0b0c0c]">
                        {row.currentLevel.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-3 text-right text-[#475569]">
                        {row.targetLevel.toFixed(1)}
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
                  ? `Open backlog by severity · MTTR ${vulnData.latestMttr}d`
                  : 'New vs remediated findings'}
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
              <div className="flex items-center border border-[#E2E6EC]" role="group" aria-label="Time window">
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
                  margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                >
                  <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#64748B', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#64748B', fontSize: 11 }} />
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
                  margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                >
                  <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#64748B', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#64748B', fontSize: 11 }} />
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
            <button
              type="button"
              onClick={() => onNavigateTab('vulnerabilities')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1d70b8] hover:underline no-print"
            >
              Open triage register ({workspace.findings.length})
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>

      {/* Real-Time Control Compliance Register */}
      <section className="bg-white border border-[#E2E6EC]">
        <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              Live Secure by Design Control Register
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              {canEditScore
                ? 'Inline maturity scoring and status moderation unlocked for your active role.'
                : canEditStatus
                  ? 'Compliance status updates enabled; score moderation restricted to Assurance / System Owner.'
                  : activeRole === 'supplier'
                    ? 'Scoped to your assigned work packages. Click any control row to submit updated evidence.'
                    : 'Read-only assurance view. Use Sign Off SoA above for executive endorsement.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search code, control, owner..."
                aria-label="Search controls"
                className="pl-8 pr-3 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE] w-52 focus:outline-none focus:border-[#1d70b8]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by compliance status"
              className="px-2.5 py-1.5 text-xs text-[#0b0c0c] bg-white border border-[#CBD3DE]"
            >
              <option value="all">All statuses</option>
              {STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            {canExport && (
              <button
                type="button"
                onClick={handleExportControlsCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                CSV
              </button>
            )}
          </div>
        </div>

        {/* Clickable P1–P7 Cross-Filter Strip */}
        <div className="px-6 py-2.5 bg-[#f3f2f1] border-b border-[#E2E6EC] flex flex-wrap items-center gap-1.5 no-print">
          <button
            type="button"
            onClick={() => setSelectedPrincipleId('all')}
            className={`px-2.5 py-1 text-xs font-medium border whitespace-nowrap shrink-0 ${
              selectedPrincipleId === 'all'
                ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                : 'bg-white text-[#475569] border-[#E2E6EC] hover:border-[#CBD3DE]'
            }`}
          >
            All ({summary.totalControls})
          </button>
          {visiblePrinciples.map((p) => {
            const active = selectedPrincipleId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPrincipleId(active ? 'all' : p.id)}
                className={`px-2.5 py-1 text-xs font-medium border whitespace-nowrap shrink-0 tabular-nums ${
                  active
                    ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                    : 'bg-white text-[#475569] border-[#E2E6EC] hover:border-[#CBD3DE]'
                }`}
              >
                P{p.number} {p.shortLabel} ({p.controls.length})
              </button>
            );
          })}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-xs text-[#475569]">
                <th className="py-2.5 px-6 font-semibold whitespace-nowrap">Code</th>
                <th className="py-2.5 px-4 font-semibold min-w-[260px]">Control &amp; Evidence Artifact</th>
                <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Owner</th>
                <th className="py-2.5 px-3 font-semibold text-center whitespace-nowrap">Level</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status</th>
                <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Age</th>
                <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap no-print">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6EC]">
              {filteredControls.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-6 text-center text-sm text-[#64748B]">
                    No controls match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                filteredControls.map((ctrl) => (
                  <tr key={ctrl.id} className="hover:bg-[#f3f2f1]/60">
                    <td className="py-3 px-6 font-mono text-xs font-semibold text-[#1d70b8] whitespace-nowrap align-top">
                      <div>{ctrl.code}</div>
                      <div className="font-sans font-normal text-[11px] text-[#64748B] mt-0.5">
                        {ctrl.principleLabel}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-medium text-[#0b0c0c]">{ctrl.title}</div>
                      <div className="text-xs text-[#64748B] mt-0.5">
                        {ctrl.sourceArtifact}
                        {ctrl.legacyRmadsRef ? ` · ${ctrl.legacyRmadsRef}` : ''}
                        {ctrl.migratedFromRmads ? ' · RMADS Lineage' : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#334155] whitespace-nowrap align-top">
                      {ctrl.owner}
                    </td>
                    <td className="py-3 px-3 text-center align-top whitespace-nowrap tabular-nums">
                      {canEditScore ? (
                        <select
                          value={ctrl.currentLevel}
                          aria-label={`Maturity level for ${ctrl.code}`}
                          onChange={(e) =>
                            onUpdateControlLevel(
                              ctrl.principleId,
                              ctrl.id,
                              Number(e.target.value)
                            )
                          }
                          className="px-2 py-1 text-xs font-mono font-semibold text-[#0b0c0c] bg-white border border-[#CBD3DE]"
                        >
                          {[1, 2, 3, 4, 5].map((lvl) => (
                            <option key={lvl} value={lvl}>
                              L{lvl} / L{ctrl.targetLevel}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="font-mono text-xs font-semibold text-[#0b0c0c]">
                          L{ctrl.currentLevel}{' '}
                          <span className="text-[#64748B] font-normal">/ L{ctrl.targetLevel}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      {canEditStatus ? (
                        <select
                          value={ctrl.status}
                          aria-label={`Compliance status for ${ctrl.code}`}
                          onChange={(e) =>
                            onUpdateControlStatus(
                              ctrl.principleId,
                              ctrl.id,
                              e.target.value as ControlStatus
                            )
                          }
                          className={`px-2 py-1 text-xs bg-white border border-[#CBD3DE] ${getStatusColorClass(
                            ctrl.status
                          )}`}
                        >
                          {STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st} className="text-[#0b0c0c]">
                              {st}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={`inline-flex items-center gap-1.5 text-xs ${getStatusColorClass(ctrl.status)}`}>
                          {renderStatusIcon(ctrl.status)}
                          {ctrl.status}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top">
                      <span
                        className={
                          ctrl.evidenceAgeDays > 60
                            ? 'text-[#d4351c] font-semibold'
                            : ctrl.evidenceAgeDays > 30
                              ? 'text-[#B45309]'
                              : 'text-[#475569]'
                        }
                      >
                        {ctrl.evidenceAgeDays}d
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right align-top whitespace-nowrap no-print">
                      <button
                        type="button"
                        onClick={() => openControlDrawer(ctrl)}
                        className="text-xs font-medium text-[#1d70b8] hover:underline"
                      >
                        {canEditEvidence ? 'Inspect / Edit' : 'Inspect'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Control Detail Drawer */}
      {activeControl && (
        <div
          className="fixed inset-0 z-50 bg-[#0b0c0c]/40 flex justify-end no-print"
          role="dialog"
          aria-modal="true"
          aria-label={`Control details for ${activeControl.code}`}
        >
          <div className="bg-white w-full max-w-lg h-full border-l border-[#E2E6EC] flex flex-col justify-between overflow-y-auto">
            <div>
              <div className="px-6 py-4 border-b border-[#E2E6EC] flex items-center justify-between">
                <div>
                  <div className="font-mono text-xs font-semibold text-[#1d70b8]">
                    {activeControl.code}
                    {activeControl.legacyRmadsRef ? ` · ${activeControl.legacyRmadsRef}` : ''}
                  </div>
                  <h3 className="text-base font-bold text-[#0b0c0c] mt-0.5">
                    Control Rationale &amp; Evidence
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveControl(null)}
                  aria-label="Close control drawer"
                  className="p-1.5 text-[#64748B] hover:text-[#0b0c0c]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form id="control-detail-form" onSubmit={handleSaveControlDetail} className="p-6 space-y-5">
                <div>
                  <div className="text-xs font-medium text-[#64748B]">Control Requirement</div>
                  <p className="mt-1 text-sm font-medium text-[#0b0c0c] leading-relaxed">
                    {activeControl.title}
                  </p>
                </div>

                <div className="grid grid-cols-3 border border-[#E2E6EC] divide-x divide-[#E2E6EC] text-xs">
                  <div className="p-3">
                    <div className="text-[#64748B]">Current</div>
                    <div className="font-mono font-bold text-[#0b0c0c] mt-0.5 tabular-nums">
                      Level {activeControl.currentLevel}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-[#64748B]">Target</div>
                    <div className="font-mono font-bold text-[#0b0c0c] mt-0.5 tabular-nums">
                      Level {activeControl.targetLevel}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-[#64748B]">Evidence Age</div>
                    <div className="font-mono font-bold text-[#0b0c0c] mt-0.5 tabular-nums">
                      {activeControl.evidenceAgeDays} days
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="ctrl-artifact" className="block text-xs font-semibold text-[#0b0c0c]">
                    Primary Evidence Artifact / Reference
                  </label>
                  <input
                    id="ctrl-artifact"
                    type="text"
                    value={draftArtifact}
                    onChange={(e) => setDraftArtifact(e.target.value)}
                    disabled={!canEditEvidence}
                    maxLength={180}
                    required
                    className="mt-1.5 w-full px-3 py-2 text-sm text-[#0b0c0c] bg-white border border-[#CBD3DE] disabled:bg-[#f3f2f1] disabled:text-[#64748B]"
                  />
                </div>

                <div>
                  <label htmlFor="ctrl-rationale" className="block text-xs font-semibold text-[#0b0c0c]">
                    Scoring Rationale &amp; Verification Notes
                  </label>
                  <textarea
                    id="ctrl-rationale"
                    rows={5}
                    value={draftRationale}
                    onChange={(e) => setDraftRationale(e.target.value)}
                    disabled={!canEditEvidence}
                    maxLength={1000}
                    className="mt-1.5 w-full px-3 py-2 text-sm text-[#0b0c0c] bg-white border border-[#CBD3DE] disabled:bg-[#f3f2f1] disabled:text-[#64748B]"
                  />
                  <p className="mt-1 text-xs text-[#64748B]">
                    Saving refreshes evidence age to 0 days and appends a tamper-evident entry to the audit trail.
                  </p>
                </div>

                <div className="text-xs text-[#64748B] border-t border-[#E2E6EC] pt-3 space-y-1">
                  <div>Owner: {activeControl.owner}</div>
                  <div>Last updated: {activeControl.lastUpdated}</div>
                  <div>
                    External Supplier Scope: {activeControl.supplierScoped ? 'Assigned work package' : 'Internal MOD only'}
                  </div>
                </div>
              </form>
            </div>

            <div className="px-6 py-4 border-t border-[#E2E6EC] flex items-center justify-end gap-2 bg-[#f3f2f1]">
              <button
                type="button"
                onClick={() => setActiveControl(null)}
                className="px-3.5 py-2 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1]"
              >
                Close
              </button>
              {canEditEvidence && (
                <button
                  type="submit"
                  form="control-detail-form"
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1d70b8] hover:bg-[#003078]"
                >
                  Save &amp; Refresh Evidence
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Statement of Assurance (SoA) Sign-Off Modal */}
      <SoaEndorsementModal
        open={soaModalOpen}
        onClose={() => setSoaModalOpen(false)}
        workspace={workspace}
        activeRole={activeRole}
        onEndorseSoa={onEndorseSoa}
        onRecordDeniedAction={onRecordDeniedAction}
        onRecordAiAdvisory={onRecordAiAdvisory}
      />
    </div>
  );
};
