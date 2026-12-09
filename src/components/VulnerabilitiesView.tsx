import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  ROLE_META,
  SAMPLE_CYCLONEDX_JSON,
  SAMPLE_SARIF_JSON,
  TODAY_ISO,
} from '../data/caatSeed';
import {
  AiApiError,
  AiFindingPlaybookResponse,
  AiSprintPlanResponse,
  fetchAiVulnerabilityPlaybook,
  fetchAiVulnerabilitySprintPlan,
} from '../lib/aiClient';
import {
  AiAdvisoryRecord,
  StakeholderRole,
  VulnerabilityFinding,
  VulnerabilitySeverity,
  VulnerabilitySource,
  VulnerabilityStatus,
} from '../types/caat';
import { canRolePerform, daysBetweenIso } from '../utils/maturityCalc';
import { escapeCsvCell, parseVulnerabilityFeedJson } from '../utils/rmadsMapper';
import { downloadTextFile } from '../utils/exportFile';
import { DefenceImageBanner } from './DefenceImageBanner';
import { RecordAiAdvisoryInput } from './SoaEndorsementModal';

interface VulnerabilitiesViewProps {
  capabilityName: string;
  findings: VulnerabilityFinding[];
  aiAdvisories: AiAdvisoryRecord[];
  activeRole: StakeholderRole;
  onUpdateFindingStatus: (findingId: string, status: VulnerabilityStatus, assignee: string) => void;
  onIngestFindings: (newFindings: VulnerabilityFinding[], formatLabel: string) => void;
  onRecordDeniedAction: (action: string, entityType: string, entityRef: string, summary: string) => void;
  onRecordAiAdvisory: (input: RecordAiAdvisoryInput) => void;
}

const SOURCES: VulnerabilitySource[] = ['ITHC', 'SAST', 'DAST', 'SBOM', 'CSPM'];
const SEVERITIES: VulnerabilitySeverity[] = ['Critical', 'High', 'Medium', 'Low'];
const STATUSES: VulnerabilityStatus[] = ['Open', 'In Progress', 'Remediated', 'Accepted'];

function getSeverityTextClass(sev: VulnerabilitySeverity): string {
  switch (sev) {
    case 'Critical':
      return 'text-[#d4351c] font-bold';
    case 'High':
      return 'text-[#B45309] font-semibold';
    case 'Medium':
      return 'text-[#1d70b8] font-medium';
    case 'Low':
      return 'text-[#64748B]';
  }
}

export const VulnerabilitiesView: React.FC<VulnerabilitiesViewProps> = ({
  capabilityName,
  findings,
  aiAdvisories,
  activeRole,
  onUpdateFindingStatus,
  onIngestFindings,
  onRecordDeniedAction,
  onRecordAiAdvisory,
}) => {
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [queryText, setQueryText] = useState('');

  const [showIngest, setShowIngest] = useState(false);
  const [feedText, setFeedText] = useState('');
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [ingestSuccess, setIngestSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [sprintPlanBusy, setSprintPlanBusy] = useState(false);
  const [localSprintPlan, setLocalSprintPlan] = useState<AiSprintPlanResponse | null>(null);
  const [sprintPlanHidden, setSprintPlanHidden] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [playbookBusyId, setPlaybookBusyId] = useState<string | null>(null);
  const [expandedFindingIds, setExpandedFindingIds] = useState<Record<string, boolean>>({});
  const [localPlaybooks, setLocalPlaybooks] = useState<Record<string, AiFindingPlaybookResponse>>({});

  const canIngest = canRolePerform(activeRole, 'ingest_vulnerabilities');
  const canTriage = canRolePerform(activeRole, 'edit_vulnerability_status');
  const canUseInternalAi = activeRole !== 'supplier';

  const savedSprintPlan = useMemo(() => {
    if (localSprintPlan) return localSprintPlan;
    const match = (aiAdvisories ?? []).find((a) => a.advisoryType === 'vuln_sprint_plan');
    if (!match) return null;
    try {
      return JSON.parse(match.payloadJson) as AiSprintPlanResponse;
    } catch {
      return null;
    }
  }, [aiAdvisories, localSprintPlan]);

  const playbooksByRef = useMemo(() => {
    const map: Record<string, AiFindingPlaybookResponse> = {};
    for (const adv of aiAdvisories ?? []) {
      if (adv.advisoryType === 'vuln_playbook' && adv.targetRef && !map[adv.targetRef]) {
        try {
          map[adv.targetRef] = JSON.parse(adv.payloadJson) as AiFindingPlaybookResponse;
        } catch {
          // Ignore malformed JSON
        }
      }
    }
    return { ...map, ...localPlaybooks };
  }, [aiAdvisories, localPlaybooks]);

  const counts = useMemo(() => {
    const active = findings.filter((f) => f.status === 'Open' || f.status === 'In Progress');
    const breached = active.filter((f) => daysBetweenIso(TODAY_ISO, f.slaDueAt) < 0);
    return {
      total: findings.length,
      openCritical: active.filter((f) => f.severity === 'Critical').length,
      openHigh: active.filter((f) => f.severity === 'High').length,
      remediated: findings.filter((f) => f.status === 'Remediated').length,
      slaBreached: breached.length,
    };
  }, [findings]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return findings.filter((f) => {
      if (sourceFilter !== 'all' && f.source !== sourceFilter) return false;
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (
        q &&
        !f.refCode.toLowerCase().includes(q) &&
        !f.title.toLowerCase().includes(q) &&
        !f.cve.toLowerCase().includes(q) &&
        !f.assignee.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [findings, sourceFilter, severityFilter, statusFilter, queryText]);

  const handleGenerateSprintPlan = async () => {
    setAiError(null);
    if (!canUseInternalAi) {
      onRecordDeniedAction(
        'AI_VULNERABILITY_TRIAGE',
        'VulnerabilityFinding',
        capabilityName,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to generate internal sprint remediation triage plan.`
      );
      setAiError('External Supplier accounts are restricted from internal capability-wide AI sprint triage.');
      return;
    }

    const activeFindings = findings.filter((f) => f.status === 'Open' || f.status === 'In Progress');
    if (activeFindings.length === 0) {
      setAiError('All tracked findings are already Remediated or Accepted — no active items to prioritise.');
      return;
    }

    setSprintPlanBusy(true);
    setSprintPlanHidden(false);
    try {
      const res = await fetchAiVulnerabilitySprintPlan(activeRole, {
        capabilityName,
        todayIso: TODAY_ISO,
        findings: activeFindings.map((f) => ({
          refCode: f.refCode,
          title: f.title,
          source: f.source,
          severity: f.severity,
          cve: f.cve,
          status: f.status,
          slaDueAt: f.slaDueAt,
        })),
      });

      setLocalSprintPlan(res.data);
      onRecordAiAdvisory({
        advisoryType: 'vuln_sprint_plan',
        targetRef: 'SPRINT-BACKLOG',
        modelId: res.modelId,
        region: res.region,
        summary: `Generated sprint triage plan prioritising ${res.data.prioritizedActions.length} finding${res.data.prioritizedActions.length === 1 ? '' : 's'} for ${capabilityName}.`,
        payload: res.data,
      });
    } catch (err) {
      if (err instanceof AiApiError && (err.status === 403 || err.code === 'PROHIBITED_CLASSIFICATION')) {
        onRecordDeniedAction('AI_VULNERABILITY_TRIAGE', 'VulnerabilityFinding', capabilityName, err.message);
      }
      setAiError(err instanceof Error ? err.message : 'Could not generate AI sprint triage plan.');
    } finally {
      setSprintPlanBusy(false);
    }
  };

  const handleTogglePlaybook = async (finding: VulnerabilityFinding) => {
    setAiError(null);
    const currentlyOpen = Boolean(expandedFindingIds[finding.id]);
    if (currentlyOpen) {
      setExpandedFindingIds((prev) => ({ ...prev, [finding.id]: false }));
      return;
    }

    if (!canUseInternalAi) {
      onRecordDeniedAction(
        'AI_FINDING_PLAYBOOK',
        'VulnerabilityFinding',
        finding.refCode,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to generate internal remediation playbook for ${finding.refCode}.`
      );
      setAiError('External Supplier accounts are restricted from internal AI control remediation playbooks.');
      return;
    }

    setExpandedFindingIds((prev) => ({ ...prev, [finding.id]: true }));
    if (playbooksByRef[finding.refCode]) {
      return;
    }

    setPlaybookBusyId(finding.id);
    try {
      const res = await fetchAiVulnerabilityPlaybook(activeRole, {
        capabilityName,
        todayIso: TODAY_ISO,
        finding: {
          refCode: finding.refCode,
          title: finding.title,
          source: finding.source,
          severity: finding.severity,
          cve: finding.cve,
          status: finding.status,
          slaDueAt: finding.slaDueAt,
        },
      });

      setLocalPlaybooks((prev) => ({ ...prev, [finding.refCode]: res.data }));
      onRecordAiAdvisory({
        advisoryType: 'vuln_playbook',
        targetRef: finding.refCode,
        modelId: res.modelId,
        region: res.region,
        summary: `Generated remediation playbook for ${finding.refCode} (mapped to ${res.data.mappedControlCode}).`,
        payload: res.data,
      });
    } catch (err) {
      if (err instanceof AiApiError && (err.status === 403 || err.code === 'PROHIBITED_CLASSIFICATION')) {
        onRecordDeniedAction('AI_FINDING_PLAYBOOK', 'VulnerabilityFinding', finding.refCode, err.message);
      }
      setExpandedFindingIds((prev) => ({ ...prev, [finding.id]: false }));
      setAiError(err instanceof Error ? err.message : `Could not generate playbook for ${finding.refCode}.`);
    } finally {
      setPlaybookBusyId(null);
    }
  };

  const handleIngest = () => {
    setIngestError(null);
    setIngestSuccess(null);
    if (!canIngest) {
      onRecordDeniedAction(
        'INGEST_VULNERABILITY_FEED',
        'VulnerabilityFinding',
        capabilityName,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to ingest scanner feed.`
      );
      setIngestError('Active role is not permitted to ingest automated scanner feeds.');
      return;
    }
    if (!feedText.trim()) {
      setIngestError('Paste a SARIF 2.1.0, CycloneDX SBOM, or CHECK ITHC JSON payload first.');
      return;
    }
    const parsed = parseVulnerabilityFeedJson(feedText, TODAY_ISO);
    if (parsed.error) {
      setIngestError(parsed.error);
      return;
    }
    const fmt = parsed.formatDetected ?? 'Scanner Feed';
    onIngestFindings(parsed.findings, fmt);
    setIngestSuccess(
      `Ingested ${parsed.findings.length} finding${parsed.findings.length === 1 ? '' : 's'} from ${fmt} with automatic MOD SLA dates.`
    );
    setFeedText('');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setIngestError('Scanner payload exceeds 2 MB browser limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setFeedText(String(reader.result ?? ''));
      setIngestError(null);
      setIngestSuccess(null);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportCsv = () => {
    const headers = ['refCode', 'source', 'severity', 'cve', 'title', 'status', 'assignee', 'detectedAt', 'slaDueAt'];
    const body = filtered.map((f) =>
      [f.refCode, f.source, f.severity, f.cve, f.title, f.status, f.assignee, f.detectedAt, f.slaDueAt]
        .map(escapeCsvCell)
        .join(',')
    );
    downloadTextFile(
      `caat-vulnerabilities-${TODAY_ISO}.csv`,
      [headers.join(','), ...body].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <DefenceImageBanner
        imageKey="cyber"
        compact
        title="Vulnerability Triage & Scanner Feeds"
        subtitle={`Continuous deterministic ingestion (SARIF 2.1.0, CycloneDX SBOM, CHECK ITHC JSON) paired with Gemini 3.5 sprint triage and remediation playbooks for ${capabilityName}.`}
        actions={
          <>
            {canUseInternalAi && (
              <button
                type="button"
                onClick={handleGenerateSprintPlan}
                disabled={sprintPlanBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0E223D]/80 border border-white/45 hover:bg-white/15 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {sprintPlanBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {sprintPlanBusy
                  ? 'Prioritising...'
                  : savedSprintPlan
                    ? 'Refresh AI Sprint Plan'
                    : 'AI Sprint Triage Plan'}
              </button>
            )}
            {activeRole !== 'supplier' && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export CSV
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowIngest((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#1d70b8] bg-white hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              {showIngest ? 'Hide Feed Ingest' : 'Ingest Scanner Feed'}
            </button>
          </>
        }
      />

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E2E6EC] divide-y lg:divide-y-0 divide-x divide-[#E2E6EC] tabular-nums">
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Open Critical</div>
          <div className={`mt-1.5 text-2xl font-bold ${counts.openCritical > 0 ? 'text-[#d4351c]' : 'text-[#0b0c0c]'}`}>
            {counts.openCritical}
          </div>
          <div className="mt-1 text-xs text-[#64748B]">7-day MOD remediation SLA</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Open High</div>
          <div className={`mt-1.5 text-2xl font-bold ${counts.openHigh > 0 ? 'text-[#B45309]' : 'text-[#0b0c0c]'}`}>
            {counts.openHigh}
          </div>
          <div className="mt-1 text-xs text-[#64748B]">14-day remediation SLA</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Active SLA Breaches</div>
          <div className={`mt-1.5 text-2xl font-bold ${counts.slaBreached > 0 ? 'text-[#d4351c]' : 'text-[#00703c]'}`}>
            {counts.slaBreached}
          </div>
          <div className="mt-1 text-xs text-[#64748B]">Past target due date</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Verified Remediated</div>
          <div className="mt-1.5 text-2xl font-bold text-[#00703c]">
            {counts.remediated}
          </div>
          <div className="mt-1 text-xs text-[#64748B]">Of {counts.total} tracked items</div>
        </div>
      </section>

      {aiError && (
        <div role="alert" className="bg-white border border-[#d4351c] px-5 py-3 text-xs text-[#d4351c] flex items-center justify-between gap-3">
          <span>{aiError}</span>
          <button
            type="button"
            onClick={() => setAiError(null)}
            className="text-[#0b0c0c] font-medium shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* AI Sprint Triage Plan Panel */}
      {canUseInternalAi && savedSprintPlan && !sprintPlanHidden && (
        <section className="bg-[#f4f8fb] border-l-4 border-[#1d70b8] border-y border-r border-[#CBD3DE] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#1d70b8]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#0b0c0c]">
                AI Sprint Remediation Triage Plan (gemini-3.5-flash · europe-west2)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setSprintPlanHidden(true)}
              className="text-xs text-[#475569] hover:text-[#0b0c0c] font-medium"
            >
              Hide Plan
            </button>
          </div>

          <p className="text-xs text-[#0b0c0c] leading-relaxed">
            {savedSprintPlan.executiveSummary}
          </p>

          {savedSprintPlan.systemicThemes.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-[#0b0c0c]">Systemic Root Causes:</span>
              {savedSprintPlan.systemicThemes.map((theme, idx) => (
                <span
                  key={idx}
                  className="px-2.5 py-0.5 bg-white border border-[#CBD3DE] text-[#334155]"
                >
                  {theme}
                </span>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {savedSprintPlan.prioritizedActions.map((act) => (
              <div
                key={`${act.priorityRank}-${act.refCode}`}
                className="bg-white border border-[#CBD3DE] p-3.5 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2 font-mono">
                  <span className="font-bold text-[#1d70b8]">
                    #{act.priorityRank} · {act.refCode}
                  </span>
                  <span className="px-2 py-0.5 bg-[#f3f2f1] text-[#0b0c0c] font-semibold">
                    {act.mappedControlCode}
                  </span>
                </div>
                <p className="text-[#475569]">{act.rationale}</p>
                <p className="text-[#0b0c0c] font-medium">
                  Action: <span className="font-normal">{act.immediateAction}</span>
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Scanner Ingestion Drawer Panel (Strictly Deterministic SARIF / CycloneDX / JSON) */}
      {showIngest && (
        <section className="bg-white border border-[#1d70b8] p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Automated Scanner Feed Ingestion (SARIF 2.1.0 / CycloneDX SBOM / CHECK ITHC JSON)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Deterministic schema validation computing MOD SLA target dates automatically. Permitted roles: Operational Team, Assurance Team, Supplier (SBOM).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setFeedText(SAMPLE_SARIF_JSON);
                  setIngestError(null);
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-[#1d70b8] bg-[#f4f8fb] hover:bg-[#E2E8F0] whitespace-nowrap"
              >
                Load SARIF Example
              </button>
              <button
                type="button"
                onClick={() => {
                  setFeedText(SAMPLE_CYCLONEDX_JSON);
                  setIngestError(null);
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-[#1d70b8] bg-[#f4f8fb] hover:bg-[#E2E8F0] whitespace-nowrap"
              >
                Load CycloneDX Example
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.sarif"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap"
              >
                Upload JSON
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={feedText}
            onChange={(e) => setFeedText(e.target.value)}
            placeholder='Paste SARIF 2.1.0 ("runs"), CycloneDX 1.5 ("vulnerabilities"), or CHECK ITHC JSON array...'
            className="w-full p-3 font-mono text-xs text-[#0b0c0c] bg-[#f3f2f1] border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
          />

          {ingestError && (
            <p role="alert" className="text-xs font-medium text-[#d4351c]">
              {ingestError}
            </p>
          )}
          {ingestSuccess && (
            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#00703c]">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              {ingestSuccess}
            </p>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-[#64748B]">
              Active role: <strong className="text-[#0b0c0c]">{ROLE_META[activeRole].shortLabel}</strong> ({canIngest ? 'Ingestion allowed' : 'Read-only — attempt will be logged'})
            </span>
            <button
              type="button"
              onClick={handleIngest}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1d70b8] hover:bg-[#003078] whitespace-nowrap"
            >
              Validate &amp; Ingest Findings
            </button>
          </div>
        </section>
      )}

      {/* Triage Table */}
      <section className="bg-white border border-[#E2E6EC]">
        <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSourceFilter('all')}
              className={`px-2.5 py-1 text-xs font-medium border whitespace-nowrap ${
                sourceFilter === 'all'
                  ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                  : 'bg-white text-[#475569] border-[#E2E6EC]'
              }`}
            >
              All Sources ({findings.length})
            </button>
            {SOURCES.map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(sourceFilter === src ? 'all' : src)}
                className={`px-2.5 py-1 text-xs font-mono font-medium border whitespace-nowrap ${
                  sourceFilter === src
                    ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                    : 'bg-white text-[#475569] border-[#E2E6EC]'
                }`}
              >
                {src}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Search CVE, ref, assignee..."
                aria-label="Search vulnerabilities"
                className="pl-8 pr-3 py-1.5 text-xs border border-[#CBD3DE] w-48"
              />
            </div>
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              aria-label="Filter severity"
              className="px-2.5 py-1.5 text-xs border border-[#CBD3DE] bg-white"
            >
              <option value="all">All severities</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter finding status"
              className="px-2.5 py-1.5 text-xs border border-[#CBD3DE] bg-white"
            >
              <option value="all">All statuses</option>
              {STATUSES.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-xs text-[#475569]">
                <th className="py-2.5 px-6 font-semibold whitespace-nowrap">Ref / Source</th>
                <th className="py-2.5 px-4 font-semibold min-w-[260px]">Finding Summary</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Severity</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Assignee</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">SLA Due</th>
                <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Status &amp; Playbook</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6EC]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-6 text-center text-sm text-[#64748B]">
                    No vulnerability findings match the current filters.
                  </td>
                </tr>
              ) : (
                filtered.map((f) => {
                  const daysLeft = daysBetweenIso(TODAY_ISO, f.slaDueAt);
                  const isClosed = f.status === 'Remediated' || f.status === 'Accepted';
                  const isBreached = !isClosed && daysLeft < 0;
                  const isExpanded = Boolean(expandedFindingIds[f.id]);
                  const playbook = playbooksByRef[f.refCode];
                  const isLoadingPlaybook = playbookBusyId === f.id;

                  return (
                    <React.Fragment key={f.id}>
                      <tr className="hover:bg-[#f3f2f1]/60">
                        <td className="py-3 px-6 font-mono text-xs whitespace-nowrap align-top">
                          <div className="font-semibold text-[#1d70b8]">{f.refCode}</div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {f.source}{f.cve ? ` · ${f.cve}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[#0b0c0c] font-medium align-top">
                          {f.title}
                          <div className="text-xs font-normal text-[#64748B] mt-0.5 tabular-nums">
                            Detected {f.detectedAt}
                          </div>
                        </td>
                        <td className={`py-3 px-3 text-xs whitespace-nowrap align-top ${getSeverityTextClass(f.severity)}`}>
                          {f.severity}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#334155] whitespace-nowrap align-top">
                          {f.assignee || 'Unassigned'}
                        </td>
                        <td className="py-3 px-3 font-mono text-xs tabular-nums whitespace-nowrap align-top">
                          <div className={isBreached ? 'text-[#d4351c] font-semibold' : 'text-[#334155]'}>
                            {f.slaDueAt}
                          </div>
                          {!isClosed && (
                            <div className={`text-[11px] font-sans ${isBreached ? 'text-[#d4351c]' : 'text-[#64748B]'}`}>
                              {isBreached ? (
                                <span className="inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                  {Math.abs(daysLeft)}d overdue
                                </span>
                              ) : (
                                `${daysLeft}d left`
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <div className="flex items-center gap-2">
                            {canTriage ? (
                              <select
                                value={f.status}
                                aria-label={`Status for ${f.refCode}`}
                                onChange={(e) =>
                                  onUpdateFindingStatus(
                                    f.id,
                                    e.target.value as VulnerabilityStatus,
                                    f.assignee
                                  )
                                }
                                className="px-2 py-1 text-xs border border-[#CBD3DE] bg-white text-[#0b0c0c]"
                              >
                                {STATUSES.map((st) => (
                                  <option key={st} value={st}>{st}</option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-xs font-medium text-[#334155]">{f.status}</span>
                            )}

                            {canUseInternalAi && (
                              <button
                                type="button"
                                onClick={() => handleTogglePlaybook(f)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#1d70b8] bg-[#f4f8fb] border border-[#CBD3DE] hover:bg-[#e2eef8]"
                              >
                                {isLoadingPlaybook ? (
                                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                ) : isExpanded ? (
                                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="w-3 h-3" aria-hidden="true" />
                                )}
                                Playbook
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#f4f8fb]/75">
                          <td colSpan={6} className="px-6 py-4 border-l-4 border-[#1d70b8]">
                            {isLoadingPlaybook || !playbook ? (
                              <div className="flex items-center gap-2 text-xs text-[#1d70b8] font-medium">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                Generating Secure by Design remediation playbook via Gemini 3.5 (europe-west2)...
                              </div>
                            ) : (
                              <div className="space-y-2.5 text-xs">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="font-semibold text-[#0b0c0c] flex items-center gap-1.5">
                                    <Sparkles className="w-3.5 h-3.5 text-[#1d70b8]" aria-hidden="true" />
                                    <span>Remediation Playbook for {f.refCode}</span>
                                  </div>
                                  <span className="font-mono px-2 py-0.5 bg-white border border-[#CBD3DE] font-semibold text-[#0b0c0c]">
                                    Impacted Control: {playbook.mappedControlCode}
                                  </span>
                                </div>
                                <p className="text-[#334155] leading-relaxed">
                                  <strong className="text-[#0b0c0c]">Exposure &amp; Root Cause:</strong>{' '}
                                  {playbook.rootCauseSummary}
                                </p>
                                <div>
                                  <div className="font-semibold text-[#0b0c0c] mb-1">
                                    Engineering Remediation Steps:
                                  </div>
                                  <ol className="list-decimal pl-4 space-y-0.5 text-[#334155]">
                                    {playbook.remediationSteps.map((step, idx) => (
                                      <li key={idx}>{step}</li>
                                    ))}
                                  </ol>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                                  <div className="bg-white border border-[#CBD3DE] p-2.5">
                                    <strong className="text-[#0b0c0c] block mb-0.5">
                                      Required CAAT Verification Artefact
                                    </strong>
                                    <span className="text-[#475569]">{playbook.verificationArtifact}</span>
                                  </div>
                                  <div className="bg-white border border-[#CBD3DE] p-2.5">
                                    <strong className="text-[#0b0c0c] block mb-0.5">
                                      Time-Bound Waiver Guidance
                                    </strong>
                                    <span className="text-[#475569]">{playbook.waiverGuidance}</span>
                                  </div>
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
