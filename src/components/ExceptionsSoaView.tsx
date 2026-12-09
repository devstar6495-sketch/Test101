import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { ROLE_META, TODAY_ISO } from '../data/caatSeed';
import {
  AiApiError,
  AiSroBriefResponse,
  fetchAiExceptionDraft,
  fetchAiExceptionSroBrief,
} from '../lib/aiClient';
import {
  CapabilityWorkspace,
  ExceptionStatus,
  RiskException,
  SoaSnapshot,
  StakeholderRole,
} from '../types/caat';
import { canRolePerform, daysBetweenIso } from '../utils/maturityCalc';
import { downloadTextFile } from '../utils/exportFile';
import { DefenceImageBanner } from './DefenceImageBanner';
import { RecordAiAdvisoryInput, SoaEndorsementModal } from './SoaEndorsementModal';

interface ExceptionsSoaViewProps {
  workspace: CapabilityWorkspace;
  controlCodes: string[];
  activeRole: StakeholderRole;
  onCreateException: (payload: {
    controlCode: string;
    title: string;
    rationale: string;
    compensatingControls: string;
    expiresAt: string;
  }) => void;
  onDecideException: (exceptionId: string, decision: 'Approved' | 'Rejected') => void;
  onEndorseSoa: (payload: {
    signerName: string;
    signerTitle: string;
    residualRiskNotes: string;
    reviewCycleDays: number;
    quarter: string;
  }) => Promise<void>;
  onRecordDeniedAction: (action: string, entityType: string, entityRef: string, summary: string) => void;
  onRecordAiAdvisory: (input: RecordAiAdvisoryInput) => void;
}

function getExceptionStatusStyle(status: ExceptionStatus): string {
  switch (status) {
    case 'Approved':
      return 'text-[#00703c] font-semibold';
    case 'Pending':
      return 'text-[#B45309] font-semibold';
    case 'Rejected':
      return 'text-[#d4351c] font-semibold';
    case 'Expired':
      return 'text-[#64748B] font-medium';
  }
}

function addDaysIso(baseIso: string, days: number): string {
  const dt = new Date(`${baseIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export const ExceptionsSoaView: React.FC<ExceptionsSoaViewProps> = ({
  workspace,
  controlCodes,
  activeRole,
  onCreateException,
  onDecideException,
  onEndorseSoa,
  onRecordDeniedAction,
  onRecordAiAdvisory,
}) => {
  const capability = workspace.meta;
  const exceptions = workspace.exceptions;
  const statements = workspace.statements;

  const [showForm, setShowForm] = useState(false);
  const [soaModalOpen, setSoaModalOpen] = useState(false);
  const [controlCode, setControlCode] = useState(controlCodes[0] ?? 'SBD-3.2');
  const [title, setTitle] = useState('');
  const [rationale, setRationale] = useState('');
  const [compensating, setCompensating] = useState('');
  const [expiresAt, setExpiresAt] = useState('2027-03-08');
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [draftingExc, setDraftingExc] = useState(false);
  const [draftAttribution, setDraftAttribution] = useState<string | null>(null);
  const [briefBusyId, setBriefBusyId] = useState<string | null>(null);
  const [localBriefs, setLocalBriefs] = useState<Record<string, AiSroBriefResponse>>({});

  // Rehydrate previously saved SRO briefs from workspace.aiAdvisories
  const savedBriefsByCode = useMemo(() => {
    const map: Record<string, AiSroBriefResponse> = {};
    for (const adv of workspace.aiAdvisories ?? []) {
      if (adv.advisoryType === 'sro_brief' && adv.targetRef && !map[adv.targetRef]) {
        try {
          map[adv.targetRef] = JSON.parse(adv.payloadJson) as AiSroBriefResponse;
        } catch {
          // Ignore malformed JSON
        }
      }
    }
    return { ...map, ...localBriefs };
  }, [workspace.aiAdvisories, localBriefs]);

  const canView = canRolePerform(activeRole, 'view_risk_balance') || activeRole === 'operational';
  const canSubmit = canRolePerform(activeRole, 'submit_exception');
  const canApprove = canRolePerform(activeRole, 'approve_exception');
  const canViewRiskBalance = canRolePerform(activeRole, 'view_risk_balance');

  if (!canView) {
    return (
      <div className="bg-white border border-[#E2E6EC] p-10 text-center space-y-3">
        <Lock className="w-6 h-6 text-[#1d70b8] mx-auto" aria-hidden="true" />
        <h1 className="text-lg font-bold text-[#0b0c0c]">
          Restricted Governance Area
        </h1>
        <p className="text-sm text-[#475569] max-w-md mx-auto">
          External Supplier accounts cannot view residual risk exceptions, waiver approvals, or internal Statement of Assurance records under MOD least-privilege RBAC.
        </p>
      </div>
    );
  }

  const handleAiSuggestWaiver = async () => {
    setFormError(null);
    if (!canSubmit) {
      onRecordDeniedAction(
        'AI_EXCEPTION_DRAFT',
        'RiskException',
        controlCode,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to invoke AI waiver drafter.`
      );
      setFormError('Your active role is not permitted to draft or submit new risk exceptions.');
      return;
    }

    setDraftingExc(true);
    try {
      const matchedCtrl = workspace.principles
        .flatMap((p) => p.controls)
        .find((c) => c.code === controlCode);

      const res = await fetchAiExceptionDraft(activeRole, {
        capabilityName: capability.name,
        classification: capability.classification,
        controlCode,
        controlTitle: matchedCtrl?.title,
        controlRationale: matchedCtrl?.rationale,
        deliveryConstraintHint: title.trim() || rationale.trim() || undefined,
      });

      if (!title.trim()) {
        setTitle(res.data.suggestedTitle);
      }
      setRationale(res.data.rationale);
      setCompensating(res.data.compensatingControls);
      setExpiresAt(addDaysIso(TODAY_ISO, res.data.suggestedDurationDays));
      setDraftAttribution(
        `Suggested via ${res.modelId} (${res.region}) — review and tailor before submitting.`
      );

      onRecordAiAdvisory({
        advisoryType: 'exception_draft',
        targetRef: controlCode,
        modelId: res.modelId,
        region: res.region,
        summary: `Drafted time-bound waiver rationale & compensating controls for ${controlCode} (${res.data.suggestedDurationDays}d).`,
        payload: res.data,
      });
    } catch (err) {
      if (err instanceof AiApiError && (err.status === 403 || err.code === 'PROHIBITED_CLASSIFICATION')) {
        onRecordDeniedAction('AI_EXCEPTION_DRAFT', 'RiskException', controlCode, err.message);
      }
      setFormError(err instanceof Error ? err.message : 'Could not generate AI waiver draft.');
    } finally {
      setDraftingExc(false);
    }
  };

  const handleRequestSroBrief = async (exc: RiskException) => {
    setNotice(null);
    if (!canViewRiskBalance) {
      onRecordDeniedAction(
        'AI_SRO_BRIEF',
        'RiskException',
        exc.code,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to generate SRO risk advisory brief.`
      );
      setNotice('SRO risk advisory briefs are restricted to SRO, Assurance Team, and System Owner roles.');
      return;
    }

    setBriefBusyId(exc.id);
    try {
      const res = await fetchAiExceptionSroBrief(activeRole, {
        capabilityName: capability.name,
        classification: capability.classification,
        exception: {
          code: exc.code,
          controlCode: exc.controlCode,
          title: exc.title,
          rationale: exc.rationale,
          compensatingControls: exc.compensatingControls,
          expiresAt: exc.expiresAt,
        },
      });

      setLocalBriefs((prev) => ({ ...prev, [exc.code]: res.data }));
      onRecordAiAdvisory({
        advisoryType: 'sro_brief',
        targetRef: exc.code,
        modelId: res.modelId,
        region: res.region,
        summary: `Generated SRO risk advisory brief for ${exc.code}: ${res.data.recommendation} (${res.data.residualExposureRating} exposure).`,
        payload: res.data,
      });
    } catch (err) {
      if (err instanceof AiApiError && (err.status === 403 || err.code === 'PROHIBITED_CLASSIFICATION')) {
        onRecordDeniedAction('AI_SRO_BRIEF', 'RiskException', exc.code, err.message);
      }
      setNotice(err instanceof Error ? err.message : 'Could not generate SRO risk advisory brief.');
    } finally {
      setBriefBusyId(null);
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!canSubmit) {
      onRecordDeniedAction(
        'CREATE_EXCEPTION',
        'RiskException',
        controlCode,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to submit risk exception request.`
      );
      setFormError('Your active role is not permitted to submit new risk exceptions.');
      return;
    }
    if (title.trim().length < 5) {
      setFormError('Enter a clear exception title (at least 5 characters).');
      return;
    }
    if (rationale.trim().length < 10) {
      setFormError('Explain why the baseline control cannot be met immediately (at least 10 characters).');
      return;
    }
    if (compensating.trim().length < 10) {
      setFormError('Document active compensating controls (at least 10 characters).');
      return;
    }
    const duration = daysBetweenIso(TODAY_ISO, expiresAt);
    if (duration < 7 || duration > 180) {
      setFormError('MOD Secure by Design requires time-bound exceptions between 7 and 180 days from today.');
      return;
    }

    onCreateException({
      controlCode,
      title: title.trim(),
      rationale: rationale.trim(),
      compensatingControls: compensating.trim(),
      expiresAt,
    });
    setTitle('');
    setRationale('');
    setCompensating('');
    setDraftAttribution(null);
    setShowForm(false);
    setNotice('Submitted time-bound risk exception request for SRO decision.');
  };

  const handleDecision = (exc: RiskException, decision: 'Approved' | 'Rejected') => {
    if (!canApprove) {
      onRecordDeniedAction(
        decision === 'Approved' ? 'APPROVE_EXCEPTION' : 'REJECT_EXCEPTION',
        'RiskException',
        exc.code,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to ${decision.toLowerCase()} exception ${exc.code}.`
      );
      setNotice('Action denied and recorded in audit log: only the Senior Responsible Owner (SRO) can decide risk exceptions.');
      return;
    }
    onDecideException(exc.id, decision);
    setNotice(`Exception ${exc.code} marked ${decision} and locked against further tampering.`);
  };

  const exportSoaMarkdown = (soa: SoaSnapshot) => {
    const md = `# Living Statement of Assurance (SoA) — ${soa.quarter}

- **Capability:** ${capability.name} (${capability.classification})
- **TLB / Command:** ${capability.tlb}
- **Legacy RMADS Superseded:** ${capability.legacyRmadsId}
- **Notice:** *This is a living risk-ownership record under UK MOD Secure by Design (JSP 440 Leaflet 5C) — NOT a static point-in-time accreditation certificate.*

## Quantitative Snapshot
- **Overall Maturity Score:** ${soa.overallScore.toFixed(2)} / ${soa.targetScore.toFixed(2)}
- **Control Compliance:** ${soa.compliancePercent}%
- **Overdue Controls at Endorsement:** ${soa.overdueCount}
- **Review Cadence:** ${soa.reviewCycleDays} days

## Endorsement Details
- **Endorsed By:** ${soa.signerName} (${soa.signerTitle})
- **Endorsed Date:** ${soa.endorsedAt}
- **Immutable Status:** Locked (${soa.locked ? 'TRUE' : 'FALSE'})
- **SHA-256 Digest:** \`${soa.hashDigest}\`

## Residual Risk Ownership Statement
${soa.residualRiskNotes}
`;
    downloadTextFile(
      `soa-${capability.id}-${soa.quarter.replace(/\s+/g, '-').toLowerCase()}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <DefenceImageBanner
        imageKey="aviation"
        compact
        title="Risk Exceptions & Living SoA Archive"
        subtitle="Time-bound waivers replace indefinite legacy RMADS risk acceptances. Once an SRO decides an exception or endorses a Statement of Assurance, the record locks permanently."
        actions={
          <>
            <button
              type="button"
              onClick={() => setSoaModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 whitespace-nowrap shrink-0"
            >
              <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
              Endorse Living SoA
            </button>
            <button
              type="button"
              onClick={() => {
                setShowForm((prev) => !prev);
                setFormError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#1d70b8] bg-white hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              {showForm ? 'Cancel Request' : 'Request Exception'}
            </button>
          </>
        }
      />

      {notice && (
        <div className="bg-white border border-[#CBD3DE] px-5 py-3 text-xs text-[#0b0c0c] flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#64748B] hover:text-[#0b0c0c] font-medium"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Request Exception Form */}
      {showForm && (
        <form onSubmit={handleCreate} className="bg-white border border-[#1d70b8] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              New Time-Bound Risk Exception Request (Max 180 Days)
            </h2>
            <button
              type="button"
              onClick={handleAiSuggestWaiver}
              disabled={draftingExc}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1d70b8] bg-[#f4f8fb] border border-[#1d70b8]/40 hover:bg-[#e2eef8] disabled:opacity-60"
            >
              {draftingExc ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {draftingExc
                ? 'Drafting Controls...'
                : 'AI Suggest Rationale & Compensating Controls'}
            </button>
          </div>

          {draftAttribution && (
            <p className="text-[11px] text-[#1d70b8] font-medium">{draftAttribution}</p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="exc-ctrl" className="block text-xs font-semibold text-[#0b0c0c]">
                Target Control Code
              </label>
              <select
                id="exc-ctrl"
                value={controlCode}
                onChange={(e) => setControlCode(e.target.value)}
                className="mt-1 w-full px-3 py-2 text-xs font-mono border border-[#CBD3DE] bg-white"
              >
                {controlCodes.map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="exc-title" className="block text-xs font-semibold text-[#0b0c0c]">
                Exception Summary Title
              </label>
              <input
                id="exc-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Temporary exemption for legacy batch key rotation"
                maxLength={200}
                className="mt-1 w-full px-3 py-2 text-sm border border-[#CBD3DE]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="exc-rationale" className="block text-xs font-semibold text-[#0b0c0c]">
                Operational / Delivery Rationale
              </label>
              <textarea
                id="exc-rationale"
                rows={3}
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                maxLength={1000}
                placeholder="Explain delivery constraint and planned remediation milestone..."
                className="mt-1 w-full px-3 py-2 text-sm border border-[#CBD3DE]"
              />
            </div>
            <div>
              <label htmlFor="exc-comp" className="block text-xs font-semibold text-[#0b0c0c]">
                Compensating Controls
              </label>
              <textarea
                id="exc-comp"
                rows={3}
                value={compensating}
                onChange={(e) => setCompensating(e.target.value)}
                maxLength={1000}
                placeholder="Document network isolation, SIEM alerting, MFA, or read-only scoping..."
                className="mt-1 w-full px-3 py-2 text-sm border border-[#CBD3DE]"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <label htmlFor="exc-expiry" className="block text-xs font-semibold text-[#0b0c0c]">
                Mandatory Expiry Date (7–180 days from {TODAY_ISO})
              </label>
              <input
                id="exc-expiry"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="mt-1 px-3 py-2 text-xs font-mono border border-[#CBD3DE]"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-[#1d70b8] hover:bg-[#003078] whitespace-nowrap"
            >
              Submit Pending Exception
            </button>
          </div>

          {formError && (
            <p role="alert" className="text-xs font-medium text-[#d4351c]">
              {formError}
            </p>
          )}
        </form>
      )}

      {/* Exceptions Register */}
      <section className="bg-white border border-[#E2E6EC]">
        <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              Time-Bound Risk Exceptions Register
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              {canApprove
                ? 'SRO approval authority active. Decisions lock the record permanently.'
                : 'Viewing as non-SRO role. Only the SRO can approve or reject pending waivers.'}
            </p>
          </div>
          <span className="font-mono text-xs text-[#64748B] tabular-nums">
            {exceptions.filter((e) => e.status === 'Pending').length} pending · {exceptions.length} total
          </span>
        </div>

        <div className="divide-y divide-[#E2E6EC]">
          {exceptions.length === 0 ? (
            <div className="py-10 px-6 text-center text-sm text-[#64748B]">
              No active or historical risk exceptions recorded for this capability.
            </div>
          ) : (
            exceptions.map((exc) => {
              const daysLeft = daysBetweenIso(TODAY_ISO, exc.expiresAt);
              const expiringSoon =
                (exc.status === 'Approved' || exc.status === 'Pending') && daysLeft <= 14;
              const brief = savedBriefsByCode[exc.code];
              const isGeneratingBrief = briefBusyId === exc.id;

              return (
                <article key={exc.id} className="p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-2 max-w-3xl">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                        <span className="font-mono font-semibold text-[#1d70b8]">{exc.code}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#475569]">{exc.controlCode}</span>
                        <span aria-hidden="true">·</span>
                        <span className={getExceptionStatusStyle(exc.status)}>{exc.status}</span>
                        {expiringSoon && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[#d4351c] font-semibold tabular-nums">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              Expires in {daysLeft}d ({exc.expiresAt})
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-[14.5px] font-semibold text-[#0b0c0c]">{exc.title}</h3>
                      <p className="text-xs text-[#475569] leading-relaxed">
                        <strong className="text-[#0b0c0c]">Rationale:</strong> {exc.rationale}
                      </p>
                      <p className="text-xs text-[#475569] leading-relaxed">
                        <strong className="text-[#0b0c0c]">Compensating controls:</strong> {exc.compensatingControls}
                      </p>
                      <div className="text-[11.5px] text-[#64748B] tabular-nums">
                        Requested by {exc.requestedBy} · Expiry {exc.expiresAt}
                        {exc.approvedBySro ? ` · Decided by ${exc.approvedBySro}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {exc.status === 'Pending' ? (
                        <>
                          {canViewRiskBalance && (
                            <button
                              type="button"
                              onClick={() => handleRequestSroBrief(exc)}
                              disabled={isGeneratingBrief}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1d70b8] bg-[#f4f8fb] border border-[#1d70b8]/40 hover:bg-[#e2eef8] disabled:opacity-60 whitespace-nowrap"
                            >
                              {isGeneratingBrief ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              {brief ? 'Refresh AI Brief' : 'AI SRO Risk Brief'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDecision(exc, 'Approved')}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border whitespace-nowrap ${
                              canApprove
                                ? 'bg-[#00703c] text-white border-[#00703c] hover:bg-[#166534]'
                                : 'bg-white text-[#64748B] border-[#E2E6EC] hover:border-[#CBD3DE]'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecision(exc, 'Rejected')}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border whitespace-nowrap ${
                              canApprove
                                ? 'bg-white text-[#d4351c] border-[#d4351c] hover:bg-[#FEF2F2]'
                                : 'bg-white text-[#64748B] border-[#E2E6EC] hover:border-[#CBD3DE]'
                            }`}
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            Reject
                          </button>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-[#64748B] font-mono">
                          <Lock className="w-3 h-3" aria-hidden="true" />
                          Locked
                        </span>
                      )}
                    </div>
                  </div>

                  {brief && (
                    <div className="bg-[#f4f8fb] border-l-4 border-[#1d70b8] p-4 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-[#0b0c0c] flex items-center gap-2">
                          <Sparkles className="w-3.5 h-3.5 text-[#1d70b8]" aria-hidden="true" />
                          <span>Independent AI Assurance Advisory (SRO Decision Support)</span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span className="px-2 py-0.5 bg-white border border-[#CBD3DE] text-[#0b0c0c]">
                            Exposure: {brief.residualExposureRating}
                          </span>
                          <span
                            className={`px-2 py-0.5 border font-semibold ${
                              brief.recommendation === 'Approve with Conditions'
                                ? 'bg-[#ecfdf5] border-[#00703c] text-[#00703c]'
                                : brief.recommendation === 'Reject'
                                  ? 'bg-[#fef2f2] border-[#d4351c] text-[#d4351c]'
                                  : 'bg-[#fffbeb] border-[#B45309] text-[#B45309]'
                            }`}
                          >
                            Advisory: {brief.recommendation}
                          </span>
                        </div>
                      </div>
                      <p className="text-[#334155] leading-relaxed">{brief.advisorySummary}</p>
                      {brief.scrutinyPoints.length > 0 && (
                        <div>
                          <div className="font-semibold text-[#0b0c0c] mb-1">
                            SRO Scrutiny Conditions:
                          </div>
                          <ul className="list-disc pl-4 space-y-0.5 text-[#475569]">
                            {brief.scrutinyPoints.map((pt, idx) => (
                              <li key={idx}>{pt}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </section>

      {/* Immutable Statement of Assurance Archive */}
      <section className="bg-white border border-[#E2E6EC]">
        <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0b0c0c]">
              Immutable Statement of Assurance (SoA) Archive
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Each endorsed snapshot is cryptographically fingerprinted (SHA-256) and stored as an append-only living risk-ownership record — never a legacy point-in-time accreditation certificate.
            </p>
          </div>
          <span className="font-mono text-xs text-[#64748B] tabular-nums">
            {statements.length} locked snapshot{statements.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="divide-y divide-[#E2E6EC]">
          {statements.map((soa) => (
            <article key={soa.id} className="p-6 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="space-y-2 max-w-3xl">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#1d70b8]">
                    <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {soa.quarter}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#00703c] font-medium">Locked Snapshot</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[#0b0c0c]">
                    Score {soa.overallScore.toFixed(2)} / {soa.targetScore.toFixed(2)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[#475569]">
                    {soa.compliancePercent}% compliant ({soa.overdueCount} overdue)
                  </span>
                </div>
                <p className="text-xs text-[#334155] leading-relaxed">
                  {soa.residualRiskNotes}
                </p>
                <div className="text-[11.5px] text-[#64748B] tabular-nums">
                  Endorsed by <strong className="text-[#0b0c0c]">{soa.signerName}</strong> ({soa.signerTitle}) on {soa.endorsedAt} · Review cycle {soa.reviewCycleDays} days
                </div>
                <div className="font-mono text-[11px] text-[#64748B] break-all">
                  SHA-256: {soa.hashDigest}
                </div>
              </div>

              <button
                type="button"
                onClick={() => exportSoaMarkdown(soa)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export .md
              </button>
            </article>
          ))}
        </div>
      </section>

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
